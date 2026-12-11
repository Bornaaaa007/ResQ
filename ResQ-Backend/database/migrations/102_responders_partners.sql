-- 102_responders_partners.sql  (M7 responder_profiles, M6 partner_businesses, Phase 2)
CREATE TABLE responder_profiles (
  user_id          TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE RESTRICT,
  status           VARCHAR(10) NOT NULL DEFAULT 'APPLIED' CHECK (status IN ('APPLIED','VERIFIED','SUSPENDED','WITHDRAWN')),
  consent_at       TIMESTAMPTZ NOT NULL,
  verified_by      TEXT REFERENCES users(user_id) ON DELETE SET NULL,
  verified_at      TIMESTAMPTZ,
  is_on_duty       BOOLEAN NOT NULL DEFAULT false,
  max_radius_m     INT NOT NULL DEFAULT 1000 CHECK (max_radius_m BETWEEN 200 AND 3000),
  last_location    GEOGRAPHY(Point,4326),
  last_location_at TIMESTAMPTZ,
  CHECK (is_on_duty = false OR status = 'VERIFIED'),
  CHECK (is_on_duty OR last_location IS NULL)          -- location stored only while on duty
);
CREATE INDEX ix_responders_geo      ON responder_profiles USING gist (last_location) WHERE is_on_duty;
CREATE INDEX ix_responders_verifier ON responder_profiles (verified_by) WHERE verified_by IS NOT NULL;

CREATE TABLE partner_businesses (
  partner_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  place_id          BIGINT NOT NULL UNIQUE REFERENCES places(place_id) ON DELETE RESTRICT,
  owner_user_id     TEXT NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
  status            VARCHAR(10) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','VERIFIED','SUSPENDED','REJECTED')),
  guidelines_ack_at TIMESTAMPTZ,
  is_available      BOOLEAN NOT NULL DEFAULT true,
  verified_by       TEXT REFERENCES users(user_id) ON DELETE SET NULL,
  verified_at       TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status <> 'VERIFIED' OR (verified_at IS NOT NULL AND guidelines_ack_at IS NOT NULL))
);
CREATE INDEX ix_partners_owner    ON partner_businesses (owner_user_id);
CREATE INDEX ix_partners_verifier ON partner_businesses (verified_by) WHERE verified_by IS NOT NULL;

-- Q2. Never returns the SOS owner's exact location to responders; only ids + distance.
CREATE FUNCTION fn_eligible_responders(p_sos_id UUID) RETURNS TABLE (user_id TEXT, distance_m DOUBLE PRECISION)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, extensions AS $$
BEGIN  -- plpgsql: abuse_flags is created later (103) and is bound at run time
  RETURN QUERY
  SELECT rp.user_id, ST_Distance(rp.last_location, s.start_location)
  FROM sos_events s
  JOIN responder_profiles rp ON rp.status = 'VERIFIED' AND rp.is_on_duty
       AND rp.last_location_at > now() - interval '10 minutes'
       AND ST_DWithin(rp.last_location, s.start_location, rp.max_radius_m)
  WHERE s.sos_id = p_sos_id AND s.status = 'ACTIVE' AND s.start_location IS NOT NULL
    AND rp.user_id <> s.user_id
    AND NOT EXISTS (SELECT 1 FROM abuse_flags f WHERE f.target_user_id = rp.user_id AND f.status = 'UPHELD'
                    AND f.created_at > now() - interval '30 days')
  ORDER BY 2 LIMIT 5;
END $$;

-- Replaces the level-1-only fan-out of 010: adds level-2 responder rows.
CREATE OR REPLACE FUNCTION fn_fanout_sos(p_sos_id UUID) RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user TEXT; v_n INT; v_r INT;
BEGIN
  SELECT user_id INTO v_user FROM sos_events WHERE sos_id = p_sos_id;
  INSERT INTO sos_notifications (sos_id, level, contact_id, channel, delivery_status)
  SELECT p_sos_id, 1, c.contact_id, CASE WHEN c.notify_sms THEN 'SMS' ELSE 'CALL' END, 'QUEUED'
    FROM emergency_contacts c WHERE c.user_id = v_user AND c.deleted_at IS NULL ORDER BY c.priority, c.created_at;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  INSERT INTO sos_notifications (sos_id, level, responder_user_id, channel, delivery_status)
  SELECT p_sos_id, 2, e.user_id, 'PUSH', 'QUEUED' FROM fn_eligible_responders(p_sos_id) e;
  GET DIAGNOSTICS v_r = ROW_COUNT;
  PERFORM fn_notify(v_user, 'SOS', 'SOS started',
    CASE WHEN v_n = 0 THEN 'SOS is active. You have no trusted contacts yet.'
         ELSE v_n || ' trusted contact(s) are queued to be alerted.' END
    || CASE WHEN v_r > 0 THEN ' ' || v_r || ' nearby verified responder(s) were notified.' ELSE '' END);
  RETURN v_n + v_r;
END $$;

CREATE FUNCTION fn_apply_responder(p_consent BOOLEAN) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid TEXT := fn_require_uid();
BEGIN
  IF NOT COALESCE(p_consent, false) THEN RAISE EXCEPTION 'RESQ_CONSENT_REQUIRED: explicit consent is required'; END IF;
  INSERT INTO responder_profiles (user_id, consent_at) VALUES (v_uid, now())
  ON CONFLICT (user_id) DO UPDATE SET status = 'APPLIED', consent_at = now() WHERE responder_profiles.status = 'WITHDRAWN';
END $$;

CREATE FUNCTION fn_set_responder_duty(p_on BOOLEAN, p_lat DOUBLE PRECISION DEFAULT NULL, p_lng DOUBLE PRECISION DEFAULT NULL, p_radius INT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE v_uid TEXT := fn_require_uid();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM responder_profiles WHERE user_id = v_uid AND status = 'VERIFIED') THEN
    RAISE EXCEPTION 'RESQ_FORBIDDEN: only verified responders can go on duty';
  END IF;
  IF p_on AND (p_lat IS NULL OR p_lng IS NULL) THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: location is required to go on duty'; END IF;
  UPDATE responder_profiles SET is_on_duty = p_on,
         last_location = CASE WHEN p_on THEN fn_make_point(p_lat, p_lng) END,
         last_location_at = CASE WHEN p_on THEN now() END,
         max_radius_m = COALESCE(p_radius, max_radius_m)
   WHERE user_id = v_uid;
END $$;

-- Admin approval (responder.approve / partner.approve), audited.
CREATE FUNCTION fn_decide_responder(p_target TEXT, p_status TEXT) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_actor TEXT := fn_require_uid();
BEGIN
  IF NOT fn_has_permission('responder.approve') THEN RAISE EXCEPTION 'RESQ_FORBIDDEN: responder.approve permission required'; END IF;
  IF p_status NOT IN ('VERIFIED','SUSPENDED') THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: status must be VERIFIED or SUSPENDED'; END IF;
  IF p_target = v_actor THEN RAISE EXCEPTION 'RESQ_FORBIDDEN: you cannot approve your own application'; END IF;
  UPDATE responder_profiles SET status = p_status, verified_by = v_actor, verified_at = now(),
         is_on_duty = CASE WHEN p_status = 'VERIFIED' THEN is_on_duty ELSE false END,
         last_location = CASE WHEN p_status = 'VERIFIED' THEN last_location END
   WHERE user_id = p_target;
  IF NOT FOUND THEN RAISE EXCEPTION 'RESQ_NOT_FOUND: responder profile'; END IF;
  IF p_status = 'VERIFIED' THEN
    INSERT INTO user_roles (user_id, role_id, granted_by) SELECT p_target, role_id, v_actor FROM roles WHERE code = 'RESPONDER' ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM user_roles WHERE user_id = p_target AND role_id = (SELECT role_id FROM roles WHERE code = 'RESPONDER');
  END IF;
  PERFORM fn_audit(v_actor, 'responder.' || lower(p_status), 'user', p_target, NULL);
END $$;

CREATE FUNCTION fn_decide_partner(p_partner UUID, p_status TEXT) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_actor TEXT := fn_require_uid(); v_p partner_businesses%ROWTYPE;
BEGIN
  IF NOT fn_has_permission('partner.approve') THEN RAISE EXCEPTION 'RESQ_FORBIDDEN: partner.approve permission required'; END IF;
  IF p_status NOT IN ('VERIFIED','SUSPENDED','REJECTED') THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: bad status'; END IF;
  SELECT * INTO v_p FROM partner_businesses WHERE partner_id = p_partner FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RESQ_NOT_FOUND: partner'; END IF;
  IF p_status = 'VERIFIED' AND v_p.guidelines_ack_at IS NULL THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: partner has not acknowledged the guidelines'; END IF;
  UPDATE partner_businesses SET status = p_status, verified_by = v_actor, verified_at = CASE WHEN p_status = 'VERIFIED' THEN now() END WHERE partner_id = p_partner;
  UPDATE places SET verification_status = CASE WHEN p_status = 'VERIFIED' THEN 'VERIFIED' ELSE 'UNVERIFIED' END,
         verified_by = CASE WHEN p_status = 'VERIFIED' THEN v_actor END, verified_at = CASE WHEN p_status = 'VERIFIED' THEN now() END
   WHERE place_id = v_p.place_id;
  IF p_status = 'VERIFIED' THEN
    INSERT INTO user_roles (user_id, role_id, granted_by) SELECT v_p.owner_user_id, role_id, v_actor FROM roles WHERE code = 'PARTNER' ON CONFLICT DO NOTHING;
  END IF;
  PERFORM fn_audit(v_actor, 'partner.' || lower(p_status), 'partner', p_partner::text, NULL);
END $$;

-- Partner self-registration: creates an UNVERIFIED place + PENDING partner in one step (users cannot insert places directly).
CREATE FUNCTION fn_apply_partner(p_name TEXT, p_category TEXT, p_lat DOUBLE PRECISION, p_lng DOUBLE PRECISION, p_address TEXT, p_phone TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE v_uid TEXT := fn_require_uid(); v_place BIGINT; v_id UUID;
BEGIN
  INSERT INTO places (category_id, name, location, address, phone, source, verification_status)
  SELECT category_id, btrim(p_name), fn_make_point(p_lat, p_lng), left(p_address, 255), left(p_phone, 20), 'PARTNER', 'UNVERIFIED'
    FROM place_categories WHERE code = upper(p_category) AND kind = 'HELP' RETURNING place_id INTO v_place;
  IF v_place IS NULL THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: unknown help category %', p_category; END IF;
  INSERT INTO partner_businesses (place_id, owner_user_id) VALUES (v_place, v_uid) RETURNING partner_id INTO v_id;
  RETURN v_id;
END $$;

-- user.suspend: suspension never blocks emergency features (see fn_start_sos) but is audited.
CREATE FUNCTION fn_set_account_status(p_target TEXT, p_status TEXT, p_reason TEXT) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_actor TEXT := fn_require_uid();
BEGIN
  IF NOT fn_has_permission('user.suspend') THEN RAISE EXCEPTION 'RESQ_FORBIDDEN: user.suspend permission required'; END IF;
  IF p_status NOT IN ('ACTIVE','SUSPENDED') THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: status must be ACTIVE or SUSPENDED'; END IF;
  IF p_target = v_actor THEN RAISE EXCEPTION 'RESQ_FORBIDDEN: you cannot change your own status'; END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: a reason is required'; END IF;
  UPDATE users SET account_status = p_status WHERE user_id = p_target AND account_status <> 'DELETED';
  IF NOT FOUND THEN RAISE EXCEPTION 'RESQ_NOT_FOUND: user'; END IF;
  PERFORM fn_audit(v_actor, 'user.' || lower(p_status), 'user', p_target, jsonb_build_object('reason', left(p_reason, 200)));
END $$;
