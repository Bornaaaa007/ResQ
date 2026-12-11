-- 107_alert_delivery.sql  (Day 2: make an SOS actually reach people, with free channels only)
--
-- Channels used (no paid service):
--   * PUSH  : Expo push service (free) to contacts who use ResQ with a verified phone number, and to the user.
--   * SMS   : composed on the user's OWN phone (their SIM, their plan) with one circle-wide live link.
--             A server-side SMS gateway (Twilio, BulkSMS BD ...) costs money and is intentionally not wired in.
-- No new tables: the 44-table design stays as it is.

-- ------------------------------------------------------------ 1. countdown fail-safe
-- Presentation: "Hold 3 s or shake. A 10 s countdown lets the user cancel a false alarm."
-- BUTTON keeps its server behaviour (the 3 s hold is the confirmation); the app shows the 10 s cancel window before it
-- sends. SHAKE is created as COUNTDOWN on the server (it may be accidental, the phone may be in a pocket), so:
-- Fail-safe: a countdown that nobody confirmed or cancelled becomes a real alert (app killed, phone dropped ...).
-- Run by the scheduler every few seconds. Returns the ids it activated so the dispatcher can send them at once.
CREATE FUNCTION fn_activate_due_countdowns(p_after_seconds INT DEFAULT 15) RETURNS UUID[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r RECORD; v_ids UUID[] := '{}';
BEGIN
  FOR r IN SELECT sos_id FROM sos_events WHERE status = 'COUNTDOWN'
             AND triggered_at < now() - make_interval(secs => GREATEST(p_after_seconds, 5))
           FOR UPDATE SKIP LOCKED LOOP
    UPDATE sos_events SET status = 'ACTIVE', activated_at = now() WHERE sos_id = r.sos_id;
    PERFORM fn_fanout_sos(r.sos_id);
    v_ids := v_ids || r.sos_id;
  END LOOP;
  RETURN v_ids;
END $$;

-- ------------------------------------------------------------ 2. delivery bookkeeping
ALTER TABLE sos_notifications ADD COLUMN dispatched_at TIMESTAMPTZ;      -- the dispatcher has handled this row
UPDATE sos_notifications SET dispatched_at = COALESCE(sent_at, now());   -- never re-send history
CREATE INDEX ix_sosn_undispatched ON sos_notifications (sos_id) WHERE dispatched_at IS NULL;

ALTER TABLE notifications ADD COLUMN pushed_at TIMESTAMPTZ;              -- in-app notification also sent as a push
UPDATE notifications SET pushed_at = created_at;
CREATE INDEX ix_notif_unpushed ON notifications (created_at) WHERE pushed_at IS NULL;

CREATE INDEX ix_devices_user_active ON devices (user_id) WHERE revoked_at IS NULL;

-- ------------------------------------------------------------ 3. circle-wide link for the SMS sent from the user's phone
-- One group SMS carries one link. contact_id is NULL for that link; whoever opens it says who they are on "I'm on my way".
ALTER TABLE location_share_links ALTER COLUMN contact_id DROP NOT NULL;
ALTER TABLE location_share_links ADD CONSTRAINT chk_link_circle_only_for_sos CHECK (contact_id IS NOT NULL OR sos_id IS NOT NULL);

CREATE FUNCTION fn_create_circle_link(p_sos_id UUID, p_minutes INT, p_token_hash TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid TEXT := fn_require_uid(); v_exp TIMESTAMPTZ; v_id UUID;
BEGIN
  IF p_token_hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: token hash must be SHA-256 hex'; END IF;
  IF NOT EXISTS (SELECT 1 FROM sos_events WHERE sos_id = p_sos_id AND user_id = v_uid AND status IN ('COUNTDOWN','ACTIVE')) THEN
    RAISE EXCEPTION 'RESQ_NOT_FOUND: no open SOS with that id';
  END IF;
  v_exp := now() + make_interval(mins => LEAST(GREATEST(COALESCE(p_minutes, 240), 5), 1440));
  INSERT INTO location_share_links (user_id, contact_id, sos_id, token_hash, expires_at)
  VALUES (v_uid, NULL, p_sos_id, p_token_hash, v_exp) RETURNING link_id INTO v_id;
  RETURN jsonb_build_object('linkId', v_id, 'expiresAt', v_exp, 'contactId', NULL);
END $$;

-- Marks the circle rows as sent once the user's own messaging app was opened with the text.
-- Honest: the phone does not report whether the SMS left; provider_ref says it was sent from the device.
CREATE FUNCTION fn_mark_device_sms(p_sos_id UUID, p_contact_ids UUID[]) RETURNS INT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n INT;
BEGIN
  PERFORM fn_owned_sos(p_sos_id);
  UPDATE sos_notifications SET delivery_status = 'SENT', sent_at = COALESCE(sent_at, now()),
         provider_ref = COALESCE(provider_ref, 'device-sms')
   WHERE sos_id = p_sos_id AND level = 1 AND contact_id = ANY(p_contact_ids) AND delivery_status IN ('QUEUED','FAILED');
  GET DIAGNOSTICS n = ROW_COUNT; RETURN n;
END $$;

-- ------------------------------------------------------------ 4. what the contact's page shows
-- Adds: the sharer's display name, whether the alert is still open, the trail since the link was made (map line),
-- and for a circle link the first names to pick from. Still service-only and still keyed by the token hash.
CREATE OR REPLACE FUNCTION fn_view_share_link(p_token_hash TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE l location_share_links%ROWTYPE; p RECORD; v_ctx TEXT; v_name TEXT; v_open BOOLEAN; v_trail JSONB; v_circle JSONB; v_ack BOOLEAN := false; v_status TEXT;
BEGIN
  SELECT * INTO l FROM location_share_links WHERE token_hash = p_token_hash;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_ctx := CASE WHEN l.sos_id IS NOT NULL THEN 'SOS' ELSE 'JOURNEY' END;
  -- an SOS that ended revokes its links; tell the contact it ended instead of a bare "expired" (no location is returned)
  IF l.revoked_at IS NOT NULL OR l.expires_at <= now() THEN
    IF l.sos_id IS NOT NULL THEN
      SELECT status INTO v_status FROM sos_events WHERE sos_id = l.sos_id;
      IF v_status IN ('RESOLVED','FALSE_ALARM','CANCELLED') AND l.revoked_at > now() - interval '24 hours' THEN
        RETURN jsonb_build_object('context', v_ctx, 'ended', true, 'status', v_status);
      END IF;
    END IF;
    RETURN NULL;
  END IF;
  UPDATE location_share_links SET view_count = view_count + 1, last_viewed_at = now() WHERE link_id = l.link_id;

  SELECT CASE WHEN u.identity_mode = 'FIRST_NAME' THEN split_part(u.full_name, ' ', 1) ELSE NULL END INTO v_name FROM users u WHERE u.user_id = l.user_id;

  SELECT lp.location, lp.accuracy_m, lp.recorded_at INTO p FROM location_pings lp
   WHERE lp.user_id = l.user_id AND lp.recorded_at > l.created_at - interval '2 minutes'
     AND ((l.sos_id IS NOT NULL AND lp.sos_id = l.sos_id) OR (l.journey_id IS NOT NULL AND lp.journey_id = l.journey_id))
   ORDER BY lp.recorded_at DESC LIMIT 1;
  IF p.location IS NULL AND l.sos_id IS NOT NULL THEN
    SELECT s.start_location, s.start_accuracy_m, s.triggered_at INTO p FROM sos_events s WHERE s.sos_id = l.sos_id;
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_array(round(ST_Y(t.location::geometry)::numeric, 6), round(ST_X(t.location::geometry)::numeric, 6)) ORDER BY t.recorded_at), '[]'::jsonb)
    INTO v_trail
    FROM (SELECT lp.location, lp.recorded_at FROM location_pings lp
           WHERE lp.user_id = l.user_id AND lp.recorded_at > l.created_at - interval '2 minutes'
             AND ((l.sos_id IS NOT NULL AND lp.sos_id = l.sos_id) OR (l.journey_id IS NOT NULL AND lp.journey_id = l.journey_id))
           ORDER BY lp.recorded_at DESC LIMIT 60) t;

  IF l.sos_id IS NOT NULL THEN
    SELECT status = 'ACTIVE' INTO v_open FROM sos_events WHERE sos_id = l.sos_id;
    IF l.contact_id IS NULL THEN
      SELECT COALESCE(jsonb_agg(jsonb_build_object('contactId', c.contact_id, 'name', split_part(c.contact_name, ' ', 1)) ORDER BY c.priority, c.created_at), '[]'::jsonb)
        INTO v_circle FROM emergency_contacts c WHERE c.user_id = l.user_id AND c.deleted_at IS NULL;
    ELSE
      SELECT EXISTS (SELECT 1 FROM sos_notifications n WHERE n.sos_id = l.sos_id AND n.contact_id = l.contact_id AND n.response_status = 'ACKNOWLEDGED') INTO v_ack;
    END IF;
  ELSE
    SELECT status IN ('ACTIVE','OVERDUE','ESCALATED') INTO v_open FROM journeys WHERE journey_id = l.journey_id;
  END IF;

  RETURN jsonb_build_object('context', v_ctx, 'expiresAt', l.expires_at, 'sharerName', v_name, 'open', COALESCE(v_open, false),
    'canAcknowledge', l.sos_id IS NOT NULL AND COALESCE(v_open, false), 'acknowledged', v_ack, 'circle', v_circle, 'trail', v_trail,
    'location', CASE WHEN p.location IS NULL THEN NULL
                     ELSE jsonb_build_object('lat', ST_Y(p.location::geometry), 'lng', ST_X(p.location::geometry),
                                             'accuracyM', p.accuracy_m, 'recordedAt', p.recorded_at) END);
END $$;

-- ------------------------------------------------------------ 5. "I'm on my way" from the contact's page (sequence step 4-5)
-- Service-only (public page, token is the credential). Returns NULL for an unknown, expired or closed link.
CREATE FUNCTION fn_ack_share_link(p_token_hash TEXT, p_contact_id UUID DEFAULT NULL) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE l location_share_links%ROWTYPE; v_cid UUID; v_name TEXT; v_n INT := 0; v_first TEXT;
BEGIN
  SELECT * INTO l FROM location_share_links WHERE token_hash = p_token_hash AND revoked_at IS NULL AND expires_at > now();
  IF NOT FOUND OR l.sos_id IS NULL THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM sos_events WHERE sos_id = l.sos_id AND status = 'ACTIVE') THEN RETURN NULL; END IF;
  v_cid := COALESCE(l.contact_id, p_contact_id);              -- a personal link ignores any contact id sent by the page
  SELECT contact_name INTO v_name FROM emergency_contacts WHERE contact_id = v_cid AND user_id = l.user_id AND deleted_at IS NULL;
  IF v_name IS NULL THEN v_cid := NULL; END IF;
  IF v_cid IS NOT NULL THEN
    UPDATE sos_notifications SET response_status = 'ACKNOWLEDGED', responded_at = now()
     WHERE sos_id = l.sos_id AND contact_id = v_cid AND level = 1 AND response_status = 'NONE';
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n = 0 AND EXISTS (SELECT 1 FROM sos_notifications WHERE sos_id = l.sos_id AND contact_id = v_cid AND response_status = 'ACKNOWLEDGED') THEN
      RETURN jsonb_build_object('acknowledged', true, 'already', true);          -- repeated tap: no second notification
    END IF;
  ELSIF EXISTS (SELECT 1 FROM notifications WHERE user_id = l.user_id AND notification_type = 'SOS' AND title LIKE '% is on the way'
                 AND created_at > now() - interval '2 minutes') THEN
    RETURN jsonb_build_object('acknowledged', true, 'already', true);
  END IF;
  v_first := COALESCE(NULLIF(split_part(v_name, ' ', 1), ''), 'Someone from your circle');
  PERFORM fn_notify(l.user_id, 'SOS', v_first || ' is on the way', v_first || ' opened your live location and is coming to help.');
  RETURN jsonb_build_object('acknowledged', true, 'already', false, 'contactName', split_part(v_name, ' ', 1));
END $$;

-- ------------------------------------------------------------ 6. wellbeing check-in after the SOS (presentation, slide 4 step 8)
-- Stored on the SOS itself (no new table). The status guard is relaxed for these two columns only.
ALTER TABLE sos_events ADD COLUMN wellbeing VARCHAR(10) CHECK (wellbeing IN ('SAFE','NEED_HELP')),
                       ADD COLUMN wellbeing_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION fn_sos_status_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.user_id <> OLD.user_id OR NEW.client_event_id <> OLD.client_event_id OR NEW.triggered_at <> OLD.triggered_at
     OR NEW.start_location IS DISTINCT FROM OLD.start_location OR NEW.reference_no <> OLD.reference_no
     OR NEW.trigger_type_id <> OLD.trigger_type_id THEN
    RAISE EXCEPTION 'RESQ_SOS_IMMUTABLE: identity, trigger and start location of an SOS never change';
  END IF;
  IF OLD.status IN ('CANCELLED','RESOLVED','FALSE_ALARM')
     AND (to_jsonb(NEW) - 'wellbeing' - 'wellbeing_at') IS DISTINCT FROM (to_jsonb(OLD) - 'wellbeing' - 'wellbeing_at') THEN
    RAISE EXCEPTION 'RESQ_SOS_INVALID_TRANSITION: SOS is already % and cannot be changed', OLD.status;
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'COUNTDOWN' AND NEW.status IN ('ACTIVE','CANCELLED'))
    OR (OLD.status = 'ACTIVE'    AND NEW.status IN ('RESOLVED','FALSE_ALARM','CANCELLED'))) THEN
    RAISE EXCEPTION 'RESQ_SOS_INVALID_TRANSITION: % -> % is not allowed', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION fn_sos_checkin(p_sos_id UUID, p_feeling TEXT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v sos_events%ROWTYPE;
BEGIN
  v := fn_owned_sos(p_sos_id);
  IF v.status NOT IN ('RESOLVED','FALSE_ALARM') THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: end the SOS before checking in'; END IF;
  IF upper(p_feeling) NOT IN ('SAFE','NEED_HELP') THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: feeling must be SAFE or NEED_HELP'; END IF;
  UPDATE sos_events SET wellbeing = upper(p_feeling), wellbeing_at = now() WHERE sos_id = p_sos_id;
  RETURN jsonb_build_object('sosId', p_sos_id, 'wellbeing', upper(p_feeling));
END $$;

-- The SOS JSON now carries the response status per contact (for "Help is on the way") and the check-in.
CREATE OR REPLACE FUNCTION fn_sos_json(p_sos_id UUID) RETURNS JSONB LANGUAGE sql STABLE SET search_path = public, extensions AS $$
  SELECT jsonb_build_object(
    'sosId', s.sos_id, 'referenceNo', s.reference_no, 'status', s.status, 'trigger', t.code,
    'triggeredAt', s.triggered_at, 'activatedAt', s.activated_at, 'cancelledAt', s.cancelled_at, 'resolvedAt', s.resolved_at,
    'startLocation', CASE WHEN s.start_location IS NULL THEN NULL
                          ELSE jsonb_build_object('lat', ST_Y(s.start_location::geometry), 'lng', ST_X(s.start_location::geometry)) END,
    'startAccuracyM', s.start_accuracy_m, 'batteryPct', s.battery_pct, 'wasOffline', s.was_offline,
    'clientEventId', s.client_event_id, 'resolutionNote', s.resolution_note, 'wellbeing', s.wellbeing,
    'notifications', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'notificationId', n.notification_id, 'level', n.level, 'channel', n.channel,
               'deliveryStatus', n.delivery_status, 'responseStatus', n.response_status, 'respondedAt', n.responded_at,
               'contactId', n.contact_id, 'contactName', c.contact_name, 'sentAt', n.sent_at, 'providerRef', n.provider_ref)
             ORDER BY n.notification_id)
      FROM sos_notifications n LEFT JOIN emergency_contacts c ON c.contact_id = n.contact_id
      WHERE n.sos_id = s.sos_id), '[]'::jsonb))
  FROM sos_events s JOIN sos_trigger_types t ON t.trigger_type_id = s.trigger_type_id
  WHERE s.sos_id = p_sos_id
$$;

-- ------------------------------------------------------------ 7. journeys remember the chosen route and destination point
GRANT UPDATE (route_option_id) ON journeys TO authenticated;

-- ------------------------------------------------------------ privileges (default-deny, as in 106)
REVOKE EXECUTE ON FUNCTION fn_activate_due_countdowns(INT), fn_view_share_link(TEXT), fn_ack_share_link(TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION fn_create_circle_link(UUID, INT, TEXT), fn_mark_device_sms(UUID, UUID[]), fn_sos_checkin(UUID, TEXT) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION fn_create_circle_link(UUID, INT, TEXT), fn_mark_device_sms(UUID, UUID[]), fn_sos_checkin(UUID, TEXT) TO authenticated;
GRANT  EXECUTE ON FUNCTION fn_sos_json(UUID) TO authenticated;
