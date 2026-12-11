-- 010_views_functions_triggers.sql
-- Conventions
--  * User-facing functions take the caller from fn_uid() (verified JWT `sub`), never from a parameter.
--  * Errors the API maps to HTTP codes are raised as  RAISE EXCEPTION 'RESQ_<CODE>: text' (SQLSTATE P0001).
--  * Functions that must bypass RLS are SECURITY DEFINER with a pinned search_path and check authority inside.

-- ---------------------------------------------------------------- identity helpers
CREATE FUNCTION fn_uid() RETURNS TEXT LANGUAGE sql STABLE AS $$
  SELECT NULLIF(auth.jwt() ->> 'sub', '')
$$;

CREATE FUNCTION fn_has_permission(p_code TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM user_roles ur
    JOIN users u            ON u.user_id = ur.user_id AND u.account_status = 'ACTIVE'
    JOIN role_permissions rp ON rp.role_id = ur.role_id
    JOIN permissions p       ON p.permission_id = rp.permission_id
    WHERE ur.user_id = fn_uid() AND p.code = p_code)
$$;

CREATE FUNCTION fn_has_role(p_code TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM user_roles ur JOIN roles r ON r.role_id = ur.role_id
    JOIN users u ON u.user_id = ur.user_id AND u.account_status = 'ACTIVE'
    WHERE ur.user_id = fn_uid() AND r.code = p_code)
$$;

CREATE FUNCTION fn_require_uid() RETURNS TEXT LANGUAGE plpgsql STABLE AS $$
DECLARE v TEXT := fn_uid();
BEGIN
  IF v IS NULL THEN RAISE EXCEPTION 'RESQ_UNAUTHENTICATED: no verified identity on this request'; END IF;
  RETURN v;
END $$;

CREATE FUNCTION fn_make_point(p_lat DOUBLE PRECISION, p_lng DOUBLE PRECISION) RETURNS GEOGRAPHY
LANGUAGE plpgsql IMMUTABLE SET search_path = public, extensions AS $$
BEGIN
  IF p_lat IS NULL OR p_lng IS NULL THEN RETURN NULL; END IF;
  IF p_lat NOT BETWEEN -90 AND 90 OR p_lng NOT BETWEEN -180 AND 180 THEN
    RAISE EXCEPTION 'RESQ_INVALID_COORDINATES: latitude/longitude out of range (%, %)', p_lat, p_lng;
  END IF;
  RETURN ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography;
END $$;

-- ---------------------------------------------------------------- generic triggers
CREATE FUNCTION fn_set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;

CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON users              FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON user_settings      FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON emergency_contacts FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON places             FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON road_segments      FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();

-- Contact limit (blueprint 5.2.2: enforced by a trigger, not by schema shape)
CREATE FUNCTION fn_max_contacts() RETURNS INT LANGUAGE sql IMMUTABLE AS $$ SELECT 5 $$;
CREATE FUNCTION fn_limit_contacts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT count(*) FROM emergency_contacts WHERE user_id = NEW.user_id AND deleted_at IS NULL) >= fn_max_contacts() THEN
    RAISE EXCEPTION 'RESQ_CONTACT_LIMIT: a trusted circle can hold at most % contacts', fn_max_contacts();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_limit_contacts BEFORE INSERT ON emergency_contacts FOR EACH ROW EXECUTE FUNCTION fn_limit_contacts();

-- ---------------------------------------------------------------- SOS state machine
-- COUNTDOWN -> ACTIVE | CANCELLED ; ACTIVE -> RESOLVED | FALSE_ALARM | CANCELLED ; the rest is terminal.
CREATE FUNCTION fn_sos_status_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.user_id <> OLD.user_id OR NEW.client_event_id <> OLD.client_event_id OR NEW.triggered_at <> OLD.triggered_at
     OR NEW.start_location IS DISTINCT FROM OLD.start_location OR NEW.reference_no <> OLD.reference_no
     OR NEW.trigger_type_id <> OLD.trigger_type_id THEN
    RAISE EXCEPTION 'RESQ_SOS_IMMUTABLE: identity, trigger and start location of an SOS never change';
  END IF;
  IF OLD.status IN ('CANCELLED','RESOLVED','FALSE_ALARM') AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'RESQ_SOS_INVALID_TRANSITION: SOS is already % and cannot be changed', OLD.status;
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'COUNTDOWN' AND NEW.status IN ('ACTIVE','CANCELLED'))
    OR (OLD.status = 'ACTIVE'    AND NEW.status IN ('RESOLVED','FALSE_ALARM','CANCELLED'))) THEN
    RAISE EXCEPTION 'RESQ_SOS_INVALID_TRANSITION: % -> % is not allowed', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_sos_status_guard BEFORE UPDATE ON sos_events FOR EACH ROW EXECUTE FUNCTION fn_sos_status_guard();

-- one open SOS per user + idempotency key index live in 011_indexes.sql (names referenced below)

-- ---------------------------------------------------------------- audit helper (internal)
CREATE FUNCTION fn_audit(p_actor TEXT, p_action TEXT, p_entity_type TEXT, p_entity_id TEXT, p_details JSONB DEFAULT NULL, p_ip INET DEFAULT NULL)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, details, ip_address)
  VALUES (p_actor, p_action, p_entity_type, p_entity_id, p_details, p_ip)
$$;

-- ---------------------------------------------------------------- notifications helper (internal)
CREATE FUNCTION fn_notify(p_user TEXT, p_type TEXT, p_title TEXT, p_body TEXT)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO notifications (user_id, notification_type, title, body) VALUES (p_user, p_type, left(p_title,120), left(p_body,500))
$$;

-- ---------------------------------------------------------------- registration
-- Called by the backend through the privileged connection with the uid taken from the VERIFIED token.
CREATE FUNCTION fn_register_user(p_uid TEXT, p_full_name TEXT, p_phone TEXT, p_email TEXT, p_lang TEXT, p_phone_verified BOOLEAN)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_created BOOLEAN := false;
BEGIN
  IF p_uid IS NULL OR btrim(p_uid) = '' THEN RAISE EXCEPTION 'RESQ_UNAUTHENTICATED: uid required'; END IF;
  IF EXISTS (SELECT 1 FROM users WHERE user_id = p_uid) THEN
    UPDATE users SET
      full_name = COALESCE(NULLIF(btrim(p_full_name), ''), full_name),
      email     = COALESCE(email, p_email)
    WHERE user_id = p_uid AND account_status <> 'DELETED';
  ELSE
    INSERT INTO users (user_id, full_name, phone, email, preferred_language, anonymous_label,
                       phone_verified_at)
    VALUES (p_uid, btrim(p_full_name), p_phone, p_email, COALESCE(p_lang, 'bn'),
            'Commuter #' || lpad((floor(random() * 9000) + 1000)::int::text, 4, '0'),
            CASE WHEN p_phone_verified AND p_phone IS NOT NULL THEN now() END);
    INSERT INTO user_settings (user_id) VALUES (p_uid);
    INSERT INTO user_roles (user_id, role_id) SELECT p_uid, role_id FROM roles WHERE code = 'USER';
    v_created := true;
  END IF;
  RETURN v_created;
END $$;

-- Phone verification is a fact established by Firebase (phone_number claim). Service-only.
CREATE FUNCTION fn_mark_phone_verified(p_uid TEXT, p_phone TEXT) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- another account may already hold this verified number
  IF EXISTS (SELECT 1 FROM users WHERE phone = p_phone AND phone_verified_at IS NOT NULL AND user_id <> p_uid) THEN
    RAISE EXCEPTION 'RESQ_PHONE_TAKEN: this number is verified on another account';
  END IF;
  UPDATE users SET phone = p_phone, phone_verified_at = COALESCE(phone_verified_at, now())
   WHERE user_id = p_uid AND account_status = 'ACTIVE';
  RETURN FOUND;
END $$;

-- Account deletion (blueprint 10.4). Self or service only.
CREATE FUNCTION fn_anonymise_user(p_uid TEXT) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF fn_uid() IS NOT NULL AND fn_uid() <> p_uid THEN
    RAISE EXCEPTION 'RESQ_FORBIDDEN: you can only delete your own account';
  END IF;
  DELETE FROM location_share_links WHERE user_id = p_uid;
  DELETE FROM emergency_contacts   WHERE user_id = p_uid;
  DELETE FROM devices              WHERE user_id = p_uid;
  DELETE FROM auth_sessions        WHERE user_id = p_uid;
  DELETE FROM notifications        WHERE user_id = p_uid;
  DELETE FROM route_options        WHERE user_id = p_uid;
  DELETE FROM evidence_items       WHERE user_id = p_uid;
  DELETE FROM location_pings       WHERE user_id = p_uid;
  DELETE FROM user_roles           WHERE user_id = p_uid;
  DELETE FROM user_settings        WHERE user_id = p_uid;
  UPDATE users SET full_name = 'Deleted user', phone = NULL, email = NULL, avatar_url = NULL,
         phone_verified_at = NULL, identity_mode = 'ANONYMOUS', anonymous_label = NULL,
         account_status = 'DELETED', deleted_at = now()
   WHERE user_id = p_uid;
  PERFORM fn_audit(p_uid, 'user.anonymise', 'user', p_uid, NULL);
END $$;

-- ---------------------------------------------------------------- SOS functions
CREATE FUNCTION fn_sos_json(p_sos_id UUID) RETURNS JSONB LANGUAGE sql STABLE SET search_path = public, extensions AS $$
  SELECT jsonb_build_object(
    'sosId', s.sos_id, 'referenceNo', s.reference_no, 'status', s.status, 'trigger', t.code,
    'triggeredAt', s.triggered_at, 'activatedAt', s.activated_at, 'cancelledAt', s.cancelled_at, 'resolvedAt', s.resolved_at,
    'startLocation', CASE WHEN s.start_location IS NULL THEN NULL
                          ELSE jsonb_build_object('lat', ST_Y(s.start_location::geometry), 'lng', ST_X(s.start_location::geometry)) END,
    'startAccuracyM', s.start_accuracy_m, 'batteryPct', s.battery_pct, 'wasOffline', s.was_offline,
    'clientEventId', s.client_event_id, 'resolutionNote', s.resolution_note,
    'notifications', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'notificationId', n.notification_id, 'level', n.level, 'channel', n.channel,
               'deliveryStatus', n.delivery_status, 'responseStatus', n.response_status,
               'contactId', n.contact_id, 'contactName', c.contact_name, 'sentAt', n.sent_at)
             ORDER BY n.notification_id)
      FROM sos_notifications n LEFT JOIN emergency_contacts c ON c.contact_id = n.contact_id
      WHERE n.sos_id = s.sos_id), '[]'::jsonb))
  FROM sos_events s JOIN sos_trigger_types t ON t.trigger_type_id = s.trigger_type_id
  WHERE s.sos_id = p_sos_id
$$;

-- Level-1 fan-out (circle). 102_responders_partners.sql replaces this to add level 2.
CREATE FUNCTION fn_fanout_sos(p_sos_id UUID) RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user TEXT; v_n INT;
BEGIN
  SELECT user_id INTO v_user FROM sos_events WHERE sos_id = p_sos_id;
  INSERT INTO sos_notifications (sos_id, level, contact_id, channel, delivery_status)
  SELECT p_sos_id, 1, c.contact_id, CASE WHEN c.notify_sms THEN 'SMS' ELSE 'CALL' END, 'QUEUED'
    FROM emergency_contacts c WHERE c.user_id = v_user AND c.deleted_at IS NULL ORDER BY c.priority, c.created_at;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM fn_notify(v_user, 'SOS', 'SOS started',
    CASE WHEN v_n = 0 THEN 'SOS is active. You have no trusted contacts yet.'
         ELSE v_n || ' trusted contact(s) are queued to be alerted.' END);
  RETURN v_n;
END $$;

-- Atomic, idempotent SOS creation. Returns {created, sos}.
CREATE FUNCTION fn_start_sos(
  p_client_event_id UUID, p_trigger_code TEXT,
  p_lat DOUBLE PRECISION DEFAULT NULL, p_lng DOUBLE PRECISION DEFAULT NULL,
  p_accuracy_m REAL DEFAULT NULL, p_battery_pct SMALLINT DEFAULT NULL,
  p_was_offline BOOLEAN DEFAULT false, p_triggered_at TIMESTAMPTZ DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_uid TEXT := fn_require_uid();
  v_type sos_trigger_types%ROWTYPE;
  v_ex sos_events%ROWTYPE;
  v_id UUID := gen_random_uuid();
  v_status TEXT; v_cname TEXT; v_open UUID;
  v_trig TIMESTAMPTZ := LEAST(COALESCE(p_triggered_at, now()), now());
BEGIN
  -- Emergency use is never blocked by the database (blueprint 10.1): only deleted accounts are refused.
  IF NOT EXISTS (SELECT 1 FROM users WHERE user_id = v_uid AND account_status <> 'DELETED') THEN
    RAISE EXCEPTION 'RESQ_FORBIDDEN: account does not exist or was deleted';
  END IF;
  IF v_trig < now() - interval '3 days' THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: triggeredAt is too old'; END IF;

  SELECT * INTO v_ex FROM sos_events WHERE client_event_id = p_client_event_id;
  IF FOUND THEN
    IF v_ex.user_id <> v_uid THEN RAISE EXCEPTION 'RESQ_CLIENT_EVENT_CONFLICT: id already used'; END IF;
    RETURN jsonb_build_object('created', false, 'sos', fn_sos_json(v_ex.sos_id));
  END IF;

  SELECT * INTO v_type FROM sos_trigger_types WHERE code = upper(p_trigger_code);
  IF NOT FOUND THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: unknown trigger type %', p_trigger_code; END IF;
  v_status := CASE WHEN v_type.requires_countdown THEN 'COUNTDOWN' ELSE 'ACTIVE' END;

  BEGIN
    INSERT INTO sos_events (sos_id, user_id, trigger_type_id, status, triggered_at, activated_at, start_location,
                            start_accuracy_m, battery_pct, was_offline, client_event_id, reference_no)
    VALUES (v_id, v_uid, v_type.trigger_type_id, v_status, v_trig,
            CASE WHEN v_status = 'ACTIVE' THEN now() END,
            fn_make_point(p_lat, p_lng), p_accuracy_m, p_battery_pct, COALESCE(p_was_offline, false),
            p_client_event_id, 'RQ-SOS-' || upper(left(replace(v_id::text, '-', ''), 8)));
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_cname = CONSTRAINT_NAME;
    SELECT * INTO v_ex FROM sos_events WHERE client_event_id = p_client_event_id AND user_id = v_uid;
    IF FOUND THEN RETURN jsonb_build_object('created', false, 'sos', fn_sos_json(v_ex.sos_id)); END IF;
    SELECT sos_id INTO v_open FROM sos_events WHERE user_id = v_uid AND status IN ('COUNTDOWN','ACTIVE');
    RAISE EXCEPTION 'RESQ_SOS_ALREADY_ACTIVE: an SOS is already open (%)', v_open USING DETAIL = v_open::text;
  END;

  IF v_status = 'ACTIVE' THEN PERFORM fn_fanout_sos(v_id); END IF;
  RETURN jsonb_build_object('created', true, 'sos', fn_sos_json(v_id));
END $$;

CREATE FUNCTION fn_owned_sos(p_sos_id UUID) RETURNS sos_events LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v sos_events%ROWTYPE;
BEGIN
  SELECT * INTO v FROM sos_events WHERE sos_id = p_sos_id AND user_id = fn_require_uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RESQ_NOT_FOUND: SOS not found'; END IF;
  RETURN v;
END $$;

CREATE FUNCTION fn_activate_sos(p_sos_id UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v sos_events%ROWTYPE;
BEGIN
  v := fn_owned_sos(p_sos_id);
  IF v.status = 'ACTIVE' THEN RETURN fn_sos_json(p_sos_id); END IF;
  UPDATE sos_events SET status = 'ACTIVE', activated_at = now() WHERE sos_id = p_sos_id;  -- guard rejects invalid sources
  PERFORM fn_fanout_sos(p_sos_id);
  RETURN fn_sos_json(p_sos_id);
END $$;

CREATE FUNCTION fn_cancel_sos(p_sos_id UUID, p_note TEXT DEFAULT NULL) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v sos_events%ROWTYPE;
BEGIN
  v := fn_owned_sos(p_sos_id);
  IF v.status = 'CANCELLED' THEN RETURN fn_sos_json(p_sos_id); END IF;
  UPDATE sos_events SET status = 'CANCELLED', cancelled_at = now(), resolution_note = left(p_note, 255) WHERE sos_id = p_sos_id;
  UPDATE location_share_links SET revoked_at = now() WHERE sos_id = p_sos_id AND revoked_at IS NULL;
  RETURN fn_sos_json(p_sos_id);
END $$;

CREATE FUNCTION fn_resolve_sos(p_sos_id UUID, p_note TEXT DEFAULT NULL, p_false_alarm BOOLEAN DEFAULT false)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v sos_events%ROWTYPE;
BEGIN
  v := fn_owned_sos(p_sos_id);
  IF v.status IN ('RESOLVED','FALSE_ALARM') THEN RETURN fn_sos_json(p_sos_id); END IF;
  UPDATE sos_events SET status = CASE WHEN p_false_alarm THEN 'FALSE_ALARM' ELSE 'RESOLVED' END,
         resolved_at = now(), resolution_note = left(p_note, 255) WHERE sos_id = p_sos_id;
  UPDATE location_share_links SET revoked_at = now() WHERE sos_id = p_sos_id AND revoked_at IS NULL;
  PERFORM fn_notify(v.user_id, 'SOS', 'SOS ended', 'Your SOS was marked ' || CASE WHEN p_false_alarm THEN 'as a false alarm.' ELSE 'resolved.' END);
  RETURN fn_sos_json(p_sos_id);
END $$;

-- ---------------------------------------------------------------- share links (Q7)
CREATE FUNCTION fn_create_share_link(p_sos_id UUID, p_journey_id UUID, p_contact_id UUID, p_minutes INT, p_token_hash TEXT, p_require_consent BOOLEAN DEFAULT false)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid TEXT := fn_require_uid(); v_c emergency_contacts%ROWTYPE; v_exp TIMESTAMPTZ; v_id UUID;
BEGIN
  IF num_nonnulls(p_sos_id, p_journey_id) <> 1 THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: provide exactly one of sosId / journeyId'; END IF;
  IF p_token_hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: token hash must be SHA-256 hex'; END IF;
  SELECT * INTO v_c FROM emergency_contacts WHERE contact_id = p_contact_id AND user_id = v_uid AND deleted_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'RESQ_NOT_FOUND: contact not found'; END IF;
  IF NOT v_c.can_view_live_location THEN RAISE EXCEPTION 'RESQ_FORBIDDEN: this contact may not view live location'; END IF;
  IF p_require_consent AND v_c.consent_status <> 'ACCEPTED' THEN RAISE EXCEPTION 'RESQ_CONSENT_REQUIRED: contact has not accepted the invitation'; END IF;
  IF p_sos_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM sos_events WHERE sos_id = p_sos_id AND user_id = v_uid AND status IN ('COUNTDOWN','ACTIVE')) THEN
    RAISE EXCEPTION 'RESQ_NOT_FOUND: no open SOS with that id';
  END IF;
  IF p_journey_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM journeys WHERE journey_id = p_journey_id AND user_id = v_uid AND status IN ('ACTIVE','OVERDUE','ESCALATED')) THEN
    RAISE EXCEPTION 'RESQ_NOT_FOUND: no active journey with that id';
  END IF;
  v_exp := now() + make_interval(mins => LEAST(GREATEST(COALESCE(p_minutes, 120), 5), 1440));
  INSERT INTO location_share_links (user_id, contact_id, sos_id, journey_id, token_hash, expires_at)
  VALUES (v_uid, p_contact_id, p_sos_id, p_journey_id, p_token_hash, v_exp) RETURNING link_id INTO v_id;
  RETURN jsonb_build_object('linkId', v_id, 'expiresAt', v_exp, 'contactId', p_contact_id);
END $$;

CREATE FUNCTION fn_revoke_share_link(p_link_id UUID) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE location_share_links SET revoked_at = now() WHERE link_id = p_link_id AND user_id = fn_require_uid() AND revoked_at IS NULL;
  RETURN FOUND;
END $$;

-- Public viewer (contact opens link). Service-only. Returns ONLY the latest ping of the shared context.
CREATE FUNCTION fn_view_share_link(p_token_hash TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE l location_share_links%ROWTYPE; p RECORD; v_ctx TEXT;
BEGIN
  SELECT * INTO l FROM location_share_links WHERE token_hash = p_token_hash AND revoked_at IS NULL AND expires_at > now();
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE location_share_links SET view_count = view_count + 1, last_viewed_at = now() WHERE link_id = l.link_id;
  SELECT lp.location, lp.accuracy_m, lp.recorded_at INTO p FROM location_pings lp
   WHERE lp.user_id = l.user_id AND lp.recorded_at > l.created_at - interval '2 minutes'
     AND ((l.sos_id IS NOT NULL AND lp.sos_id = l.sos_id) OR (l.journey_id IS NOT NULL AND lp.journey_id = l.journey_id))
   ORDER BY lp.recorded_at DESC LIMIT 1;
  v_ctx := CASE WHEN l.sos_id IS NOT NULL THEN 'SOS' ELSE 'JOURNEY' END;
  IF p.location IS NULL AND l.sos_id IS NOT NULL THEN  -- fall back to the SOS start point
    SELECT s.start_location, s.start_accuracy_m, s.triggered_at INTO p FROM sos_events s WHERE s.sos_id = l.sos_id;
  END IF;
  RETURN jsonb_build_object('context', v_ctx, 'expiresAt', l.expires_at,
    'location', CASE WHEN p.location IS NULL THEN NULL
                     ELSE jsonb_build_object('lat', ST_Y(p.location::geometry), 'lng', ST_X(p.location::geometry),
                                             'accuracyM', p.accuracy_m, 'recordedAt', p.recorded_at) END);
END $$;

-- ---------------------------------------------------------------- places (Q1)
CREATE FUNCTION fn_nearby_places(p_lat DOUBLE PRECISION, p_lng DOUBLE PRECISION, p_radius_m INT DEFAULT 2500, p_kind TEXT DEFAULT 'HELP', p_limit INT DEFAULT 20)
RETURNS TABLE (place_id BIGINT, name VARCHAR, name_bn VARCHAR, category_code VARCHAR, category_name VARCHAR, lat DOUBLE PRECISION, lng DOUBLE PRECISION,
               address VARCHAR, phone VARCHAR, is_24h BOOLEAN, open_now BOOLEAN, closes_at TIME, details JSONB, is_synthetic BOOLEAN, distance_m DOUBLE PRECISION)
LANGUAGE sql STABLE SET search_path = public, extensions AS $$
  WITH pt AS (SELECT fn_make_point(p_lat, p_lng) AS g),
       now_l AS (SELECT (now() AT TIME ZONE 'Asia/Dhaka') AS ts)
  SELECT p.place_id, p.name, p.name_bn, c.code, c.name_en,
         ST_Y(p.location::geometry), ST_X(p.location::geometry), p.address, p.phone, p.is_24h,
         (p.is_24h OR h.close_time IS NOT NULL), h.close_time, p.details, p.is_synthetic,
         ST_Distance(p.location, pt.g)
  FROM places p
  JOIN place_categories c ON c.category_id = p.category_id AND c.kind = upper(p_kind)
  CROSS JOIN pt CROSS JOIN now_l
  LEFT JOIN LATERAL (SELECT oh.close_time FROM place_opening_hours oh
                      WHERE oh.place_id = p.place_id AND oh.day_of_week = EXTRACT(DOW FROM now_l.ts)::int
                        AND now_l.ts::time >= oh.open_time AND now_l.ts::time < oh.close_time
                      ORDER BY oh.close_time DESC LIMIT 1) h ON true
  WHERE p.is_active AND p.verification_status = 'VERIFIED'
    AND ST_DWithin(p.location, pt.g, LEAST(GREATEST(p_radius_m, 50), 50000))
  ORDER BY ST_Distance(p.location, pt.g)
  LIMIT LEAST(GREATEST(p_limit, 1), 100)
$$;

-- ---------------------------------------------------------------- safety engine
CREATE FUNCTION fn_reporter_factor(p_user TEXT) RETURNS NUMERIC LANGUAGE sql STABLE AS $$ SELECT 1.0::numeric $$;  -- replaced in 103

CREATE VIEW v_score_level AS
SELECT s.score_id, s.segment_id, s.time_band_id, s.safety_score, s.data_confidence,
       CASE WHEN s.data_confidence < 0.35 THEN 'limited_data'
            WHEN s.safety_score >= 70 THEN 'higher_confidence'
            WHEN s.safety_score >= 40 THEN 'moderate'
            ELSE 'lower_confidence' END AS level
FROM segment_safety_scores s;

CREATE VIEW v_segment_current_score AS
SELECT sc.segment_id, sc.safety_score, sc.data_confidence, tb.code AS time_band, l.level
FROM time_bands tb
JOIN segment_safety_scores sc ON sc.time_band_id = tb.time_band_id
JOIN safety_weight_configs cfg ON cfg.config_id = sc.config_id AND cfg.is_active
JOIN v_score_level l ON l.score_id = sc.score_id
WHERE (now() AT TIME ZONE 'Asia/Dhaka')::time >= tb.start_time AND (now() AT TIME ZONE 'Asia/Dhaka')::time < tb.end_time;

-- Matches reports to the nearest road segment (<= 40 m). Job-only.
CREATE FUNCTION fn_match_reports_to_segments() RETURNS INT LANGUAGE plpgsql SET search_path = public, extensions AS $$
DECLARE n INT;
BEGIN
  UPDATE incident_reports r SET segment_id = x.segment_id
  FROM (SELECT r2.report_id, (SELECT s.segment_id FROM road_segments s WHERE ST_DWithin(s.geometry, r2.location, 40)
                              ORDER BY s.geometry <-> r2.location LIMIT 1) AS segment_id
        FROM incident_reports r2 WHERE r2.location IS NOT NULL AND r2.segment_id IS NULL) x
  WHERE r.report_id = x.report_id AND x.segment_id IS NOT NULL;
  GET DIAGNOSTICS n = ROW_COUNT; RETURN n;
END $$;

-- Scoring job (blueprint 8.1 / 8.3). Computes one time band for the ACTIVE weight config.
-- Missing data => neutral 0.5 AND counted against data_confidence (never presented as certain).
CREATE FUNCTION fn_compute_segment_scores(p_time_band_id SMALLINT) RETURNS INT
LANGUAGE plpgsql SET search_path = public, extensions AS $$
DECLARE v_cfg SMALLINT; v_band time_bands%ROWTYPE; v_n INT := 0; v_ref TIMESTAMPTZ := now();
BEGIN
  SELECT config_id INTO v_cfg FROM safety_weight_configs WHERE is_active;
  IF v_cfg IS NULL THEN RAISE EXCEPTION 'RESQ_CONFIG_MISSING: no active safety weight configuration'; END IF;
  SELECT * INTO v_band FROM time_bands WHERE time_band_id = p_time_band_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'RESQ_NOT_FOUND: time band'; END IF;
  PERFORM fn_match_reports_to_segments();

  DROP TABLE IF EXISTS _f;
  CREATE TEMP TABLE _f ON COMMIT DROP AS
  WITH seg AS (SELECT s.segment_id, s.geometry, s.has_street_lighting, rt.base_activity_factor FROM road_segments s JOIN road_types rt USING (road_type_id)),
  act AS (  -- open ACTIVITY places near the segment in this band (mid-band time, weekday 3 as a typical day)
    SELECT seg.segment_id, count(DISTINCT p.place_id) AS n
    FROM seg JOIN places p ON ST_DWithin(p.location, seg.geometry, 120) AND p.is_active
    JOIN place_categories pc ON pc.category_id = p.category_id AND pc.kind = 'ACTIVITY'
    WHERE p.is_24h OR EXISTS (SELECT 1 FROM place_opening_hours h WHERE h.place_id = p.place_id
                              AND (v_band.start_time + (v_band.end_time - v_band.start_time) / 2) >= h.open_time
                              AND (v_band.start_time + (v_band.end_time - v_band.start_time) / 2) <  h.close_time)
    GROUP BY seg.segment_id),
  help AS (
    SELECT seg.segment_id, (SELECT min(ST_Distance(p.location, seg.geometry)) FROM places p
                            JOIN place_categories pc ON pc.category_id = p.category_id AND pc.kind = 'HELP'
                            WHERE p.is_active AND p.verification_status = 'VERIFIED' AND ST_DWithin(p.location, seg.geometry, 1000)) AS d
    FROM seg),
  rep AS (
    SELECT r.segment_id,
      sum(CASE WHEN r.occurred_at >  v_ref - interval '30 days' THEN w END) AS recent_w,
      sum(CASE WHEN r.occurred_at <= v_ref - interval '30 days' AND r.status = 'VERIFIED' THEN w END) AS hist_w
    FROM (SELECT r.segment_id, r.occurred_at, r.status,
                 r.severity * CASE r.status WHEN 'VERIFIED' THEN 1.0 ELSE 0.3 END
                   * exp(-(extract(epoch FROM (v_ref - r.occurred_at)) / 86400.0) / 30.0) * fn_reporter_factor(r.reporter_id) AS w
          FROM incident_reports r JOIN incident_categories c ON c.category_id = r.category_id AND c.affects_safety_score
          WHERE r.segment_id IS NOT NULL AND r.status IN ('SUBMITTED','UNDER_REVIEW','VERIFIED') AND r.occurred_at > v_ref - interval '90 days') r
    GROUP BY r.segment_id)
  SELECT seg.segment_id, f.factor_id, f.code,
    CASE f.code
      WHEN 'PEDESTRIAN_ACTIVITY' THEN LEAST(COALESCE(act.n, 0) / 5.0, 1.0)
      WHEN 'NEARBY_BUSINESSES'   THEN LEAST(COALESCE(act.n, 0) / 4.0, 1.0)
      WHEN 'LIGHTING'            THEN CASE seg.has_street_lighting WHEN true THEN 1.0 WHEN false THEN 0.0 ELSE 0.5 END
      WHEN 'PUBLIC_PROXIMITY'    THEN CASE WHEN help.d IS NULL THEN 0.5 ELSE 1 - LEAST(help.d / 1000.0, 1.0) END
      WHEN 'ROAD_TYPE'          THEN seg.base_activity_factor
      WHEN 'RECENT_REPORTS'     THEN 1 - (1 - exp(-COALESCE(rep.recent_w, 0) / 10.0))
      WHEN 'HISTORICAL_REPORTS' THEN 1 - (1 - exp(-COALESCE(rep.hist_w, 0) / 10.0))
      ELSE 0.5 END AS v,
    CASE f.code
      WHEN 'PEDESTRIAN_ACTIVITY' THEN COALESCE(act.n, 0) > 0
      WHEN 'NEARBY_BUSINESSES'   THEN COALESCE(act.n, 0) > 0
      WHEN 'LIGHTING'            THEN seg.has_street_lighting IS NOT NULL
      WHEN 'PUBLIC_PROXIMITY'    THEN help.d IS NOT NULL
      WHEN 'ROAD_TYPE'           THEN true
      WHEN 'RECENT_REPORTS'      THEN rep.recent_w IS NOT NULL
      WHEN 'HISTORICAL_REPORTS'  THEN rep.hist_w IS NOT NULL
      ELSE false END AS has_data,
    wi.weight
  FROM seg CROSS JOIN safety_weight_config_items wi
  JOIN safety_factors f ON f.factor_id = wi.factor_id AND wi.config_id = v_cfg
  LEFT JOIN act  ON act.segment_id  = seg.segment_id
  LEFT JOIN help ON help.segment_id = seg.segment_id
  LEFT JOIN rep  ON rep.segment_id  = seg.segment_id;

  -- a score with no active 'real data' factors beyond road type is allowed but gets low confidence
  INSERT INTO segment_safety_scores (segment_id, time_band_id, config_id, safety_score, data_confidence, computed_at)
  SELECT segment_id, p_time_band_id, v_cfg,
         round(sum(weight * CASE WHEN has_data THEN v ELSE 0.5 END))::smallint,
         round((count(*) FILTER (WHERE has_data AND code <> 'OTHER_CONTEXT'))::numeric
               / NULLIF(count(*) FILTER (WHERE code <> 'OTHER_CONTEXT'), 0), 2),
         now()
  FROM _f GROUP BY segment_id
  ON CONFLICT (segment_id, time_band_id, config_id)
  DO UPDATE SET safety_score = EXCLUDED.safety_score, data_confidence = EXCLUDED.data_confidence, computed_at = EXCLUDED.computed_at;
  GET DIAGNOSTICS v_n = ROW_COUNT;

  DELETE FROM segment_score_factors WHERE score_id IN
    (SELECT score_id FROM segment_safety_scores WHERE time_band_id = p_time_band_id AND config_id = v_cfg);
  INSERT INTO segment_score_factors (score_id, factor_id, normalized_value)
  SELECT sc.score_id, f.factor_id, round((CASE WHEN f.has_data THEN f.v ELSE 0.5 END)::numeric, 3)
  FROM _f f JOIN segment_safety_scores sc ON sc.segment_id = f.segment_id AND sc.time_band_id = p_time_band_id AND sc.config_id = v_cfg;
  RETURN v_n;
END $$;

-- ---------------------------------------------------------------- public / staff views
-- Public map layer: VERIFIED only, fuzzed location, NO reporter data (blueprint 10.6).
CREATE VIEW v_public_reports AS
SELECT r.report_id, c.code AS category_code, c.name_en AS category_name, r.severity, r.landmark, r.occurred_at,
       ST_Y(r.location::geometry) AS lat, ST_X(r.location::geometry) AS lng
FROM incident_reports r JOIN incident_categories c ON c.category_id = r.category_id
WHERE r.status = 'VERIFIED' AND r.location IS NOT NULL;

-- Moderator queue: no reporter identity. Rows only appear for holders of report.review.
CREATE VIEW v_moderation_queue AS
SELECT r.report_id, c.code AS category_code, r.severity, r.description, r.landmark, r.occurred_at, r.status, r.created_at,
       ST_Y(r.location::geometry) AS lat, ST_X(r.location::geometry) AS lng
FROM incident_reports r JOIN incident_categories c ON c.category_id = r.category_id
WHERE r.status IN ('SUBMITTED','UNDER_REVIEW') AND fn_has_permission('report.review');

-- Aggregated counts only, with a minimum-count rule (>= 5). Rows only for stats.view holders.
CREATE VIEW v_admin_stats AS
SELECT c.code AS category, date_trunc('week', r.created_at) AS week, count(*) AS reports,
       count(*) FILTER (WHERE r.status = 'VERIFIED') AS verified
FROM incident_reports r JOIN incident_categories c ON c.category_id = r.category_id
WHERE r.created_at > now() - interval '12 weeks' AND fn_has_permission('stats.view')
GROUP BY c.code, date_trunc('week', r.created_at)
HAVING count(*) >= 5;

CREATE VIEW v_active_sos WITH (security_invoker = true) AS
SELECT s.sos_id, s.user_id, s.status, s.triggered_at, s.reference_no,
       (SELECT count(*) FROM sos_notifications n WHERE n.sos_id = s.sos_id AND n.level = 1) AS contacts_notified,
       (SELECT jsonb_build_object('recordedAt', p.recorded_at, 'accuracyM', p.accuracy_m) FROM location_pings p
         WHERE p.sos_id = s.sos_id ORDER BY p.recorded_at DESC LIMIT 1) AS last_ping
FROM sos_events s WHERE s.status IN ('COUNTDOWN','ACTIVE');

-- ---------------------------------------------------------------- RBAC administration
CREATE FUNCTION fn_grant_role(p_target TEXT, p_role_code TEXT) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_actor TEXT := fn_require_uid(); v_role SMALLINT;
BEGIN
  IF NOT fn_has_permission('role.grant') THEN RAISE EXCEPTION 'RESQ_FORBIDDEN: role.grant permission required'; END IF;
  SELECT role_id INTO v_role FROM roles WHERE code = upper(p_role_code);
  IF v_role IS NULL THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: unknown role %', p_role_code; END IF;
  IF NOT EXISTS (SELECT 1 FROM users WHERE user_id = p_target AND account_status = 'ACTIVE') THEN RAISE EXCEPTION 'RESQ_NOT_FOUND: user'; END IF;
  INSERT INTO user_roles (user_id, role_id, granted_by) VALUES (p_target, v_role, v_actor) ON CONFLICT DO NOTHING;
  PERFORM fn_audit(v_actor, 'role.grant', 'user', p_target, jsonb_build_object('role', upper(p_role_code)));
END $$;

CREATE FUNCTION fn_revoke_role(p_target TEXT, p_role_code TEXT) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_actor TEXT := fn_require_uid();
BEGIN
  IF NOT fn_has_permission('role.grant') THEN RAISE EXCEPTION 'RESQ_FORBIDDEN: role.grant permission required'; END IF;
  IF upper(p_role_code) = 'USER' THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: the USER role cannot be revoked'; END IF;
  DELETE FROM user_roles WHERE user_id = p_target AND role_id = (SELECT role_id FROM roles WHERE code = upper(p_role_code));
  PERFORM fn_audit(v_actor, 'role.revoke', 'user', p_target, jsonb_build_object('role', upper(p_role_code)));
END $$;
