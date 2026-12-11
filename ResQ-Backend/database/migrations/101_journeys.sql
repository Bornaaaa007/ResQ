-- 101_journeys.sql  (M4, Phase 2) + journey_id columns on Phase-1 tables.
-- DEVIATION D10: destination is nullable and route_pref is added because the app has no geocoder/routing
-- engine yet; destination_label (text typed by the user) is always required.
CREATE TABLE journeys (
  journey_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           TEXT NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
  origin_label      VARCHAR(150),
  destination_label VARCHAR(150) NOT NULL CHECK (length(btrim(destination_label)) >= 2),
  origin            GEOGRAPHY(Point,4326),
  destination       GEOGRAPHY(Point,4326),
  route_option_id   UUID REFERENCES route_options(route_option_id) ON DELETE SET NULL,
  route_pref        VARCHAR(10) CHECK (route_pref IN ('SAFER','FASTEST')),
  status            VARCHAR(12) NOT NULL DEFAULT 'PLANNED' CHECK (status IN ('PLANNED','ACTIVE','COMPLETED','OVERDUE','ESCALATED','CANCELLED')),
  started_at        TIMESTAMPTZ,
  expected_arrival_at TIMESTAMPTZ NOT NULL,
  grace_minutes     SMALLINT NOT NULL DEFAULT 10 CHECK (grace_minutes BETWEEN 0 AND 120),
  arrived_at        TIMESTAMPTZ,
  ended_at          TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (started_at IS NULL OR expected_arrival_at > started_at),
  CHECK (status <> 'COMPLETED' OR arrived_at IS NOT NULL)
);
CREATE UNIQUE INDEX ux_journeys_one_live_per_user ON journeys (user_id) WHERE status IN ('ACTIVE','OVERDUE','ESCALATED');
CREATE INDEX ix_journeys_overdue ON journeys (expected_arrival_at) WHERE status = 'ACTIVE';
CREATE INDEX ix_journeys_user    ON journeys (user_id, created_at DESC);
CREATE INDEX ix_journeys_route   ON journeys (route_option_id) WHERE route_option_id IS NOT NULL;

CREATE TABLE journey_checkins (
  checkin_id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  journey_id   UUID NOT NULL REFERENCES journeys(journey_id) ON DELETE CASCADE,
  checkin_type VARCHAR(16) NOT NULL CHECK (checkin_type IN ('REMINDER','SAFETY_PROMPT','USER_CONFIRMED','CONTACT_NOTIFIED')),
  sent_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  responded_at TIMESTAMPTZ,
  note         VARCHAR(120)
);
CREATE INDEX ix_checkins_journey ON journey_checkins (journey_id, sent_at DESC);

-- journey_id columns on Phase-1 tables
ALTER TABLE sos_events          ADD COLUMN journey_id UUID REFERENCES journeys(journey_id) ON DELETE SET NULL;
ALTER TABLE location_pings      ADD COLUMN journey_id UUID REFERENCES journeys(journey_id) ON DELETE SET NULL;
ALTER TABLE location_share_links ADD COLUMN journey_id UUID REFERENCES journeys(journey_id) ON DELETE CASCADE;
ALTER TABLE notifications       ADD COLUMN journey_id UUID REFERENCES journeys(journey_id) ON DELETE SET NULL;
ALTER TABLE location_pings      ADD CONSTRAINT chk_ping_one_context CHECK (num_nonnulls(sos_id, journey_id) >= 1);
ALTER TABLE location_share_links ADD CONSTRAINT chk_link_one_context CHECK (num_nonnulls(sos_id, journey_id) = 1);
CREATE INDEX ix_sos_journey     ON sos_events (journey_id) WHERE journey_id IS NOT NULL;
CREATE INDEX ix_pings_journey   ON location_pings (journey_id) WHERE journey_id IS NOT NULL;
CREATE INDEX ix_links_journey   ON location_share_links (journey_id) WHERE journey_id IS NOT NULL;
CREATE INDEX ix_notif_journey   ON notifications (journey_id) WHERE journey_id IS NOT NULL;

-- Journey state machine: PLANNED->ACTIVE|CANCELLED ; ACTIVE->COMPLETED|OVERDUE|CANCELLED ;
-- OVERDUE->ACTIVE|COMPLETED|ESCALATED|CANCELLED ; ESCALATED->COMPLETED|CANCELLED.
CREATE FUNCTION fn_journey_status_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.user_id <> OLD.user_id THEN RAISE EXCEPTION 'RESQ_JOURNEY_IMMUTABLE: owner cannot change'; END IF;
  IF OLD.status IN ('COMPLETED','CANCELLED') AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'RESQ_JOURNEY_INVALID_TRANSITION: journey is already %', OLD.status;
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'PLANNED'   AND NEW.status IN ('ACTIVE','CANCELLED'))
    OR (OLD.status = 'ACTIVE'    AND NEW.status IN ('COMPLETED','OVERDUE','CANCELLED'))
    OR (OLD.status = 'OVERDUE'   AND NEW.status IN ('ACTIVE','COMPLETED','ESCALATED','CANCELLED'))   -- ACTIVE: user confirmed they are still travelling
    OR (OLD.status = 'ESCALATED' AND NEW.status IN ('COMPLETED','CANCELLED'))) THEN
    RAISE EXCEPTION 'RESQ_JOURNEY_INVALID_TRANSITION: % -> % is not allowed', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_journey_status_guard BEFORE UPDATE ON journeys FOR EACH ROW EXECUTE FUNCTION fn_journey_status_guard();

-- Pings for an open SOS or a live journey. Creates the month partition on demand.
CREATE FUNCTION fn_record_pings(p_sos_id UUID, p_journey_id UUID, p_pings JSONB) RETURNS INT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE v_uid TEXT := fn_require_uid(); v_n INT := 0; r JSONB; v_at TIMESTAMPTZ; v_lat DOUBLE PRECISION; v_lng DOUBLE PRECISION;
BEGIN
  IF num_nonnulls(p_sos_id, p_journey_id) <> 1 THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: provide exactly one of sosId / journeyId'; END IF;
  IF jsonb_typeof(p_pings) <> 'array' OR jsonb_array_length(p_pings) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'RESQ_INVALID_INPUT: pings must be an array of 1-200 points';
  END IF;
  IF p_sos_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM sos_events WHERE sos_id = p_sos_id AND user_id = v_uid AND status = 'ACTIVE') THEN
    RAISE EXCEPTION 'RESQ_SHARING_NOT_ACTIVE: location is only recorded while your SOS is active';
  END IF;
  IF p_journey_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM journeys WHERE journey_id = p_journey_id AND user_id = v_uid AND status IN ('ACTIVE','OVERDUE','ESCALATED')) THEN
    RAISE EXCEPTION 'RESQ_SHARING_NOT_ACTIVE: location is only recorded during a live journey';
  END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(p_pings) LOOP
    v_lat := (r ->> 'lat')::double precision; v_lng := (r ->> 'lng')::double precision;
    v_at  := COALESCE((r ->> 'recordedAt')::timestamptz, now());
    IF v_at > now() + interval '5 minutes' OR v_at < now() - interval '30 days' THEN
      RAISE EXCEPTION 'RESQ_INVALID_INPUT: recordedAt out of range';
    END IF;
    PERFORM fn_ensure_ping_partition(v_at::date);
    INSERT INTO location_pings (recorded_at, user_id, sos_id, journey_id, location, accuracy_m, speed_mps, battery_pct)
    VALUES (v_at, v_uid, p_sos_id, p_journey_id, fn_make_point(v_lat, v_lng),
            (r ->> 'accuracyM')::real, (r ->> 'speedMps')::real, (r ->> 'batteryPct')::smallint);
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END $$;

-- Q3: moves ACTIVE journeys past expected arrival + grace to OVERDUE; OVERDUE journeys unanswered for
-- another grace period are ESCALATED and raise a JOURNEY_TIMEOUT SOS (blueprint Figure 1: "timeout raises SOS").
-- Run every minute by the scheduler (privileged connection).
CREATE FUNCTION fn_detect_overdue_journeys() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE j RECORD; v_over INT := 0; v_esc INT := 0; v_sos UUID; v_type SMALLINT;
BEGIN
  SELECT trigger_type_id INTO v_type FROM sos_trigger_types WHERE code = 'JOURNEY_TIMEOUT';
  FOR j IN SELECT * FROM journeys WHERE status = 'ACTIVE' AND expected_arrival_at + make_interval(mins => grace_minutes) < now() FOR UPDATE SKIP LOCKED LOOP
    UPDATE journeys SET status = 'OVERDUE' WHERE journey_id = j.journey_id;
    INSERT INTO journey_checkins (journey_id, checkin_type) VALUES (j.journey_id, 'SAFETY_PROMPT');
    PERFORM fn_notify(j.user_id, 'JOURNEY', 'Are you safe?', 'You have not arrived at ' || j.destination_label || '. Confirm you are safe or your circle will be alerted.');
    v_over := v_over + 1;
  END LOOP;
  FOR j IN SELECT jr.* FROM journeys jr WHERE jr.status = 'OVERDUE'
             AND EXISTS (SELECT 1 FROM journey_checkins k WHERE k.journey_id = jr.journey_id AND k.checkin_type = 'SAFETY_PROMPT'
                         AND k.sent_at + make_interval(mins => jr.grace_minutes) < now())
             FOR UPDATE OF jr SKIP LOCKED LOOP
    UPDATE journeys SET status = 'ESCALATED' WHERE journey_id = j.journey_id;
    INSERT INTO journey_checkins (journey_id, checkin_type) VALUES (j.journey_id, 'CONTACT_NOTIFIED');
    IF NOT EXISTS (SELECT 1 FROM sos_events WHERE user_id = j.user_id AND status IN ('COUNTDOWN','ACTIVE')) THEN
      v_sos := gen_random_uuid();
      INSERT INTO sos_events (sos_id, user_id, trigger_type_id, status, activated_at, journey_id, client_event_id, reference_no, start_location)
      VALUES (v_sos, j.user_id, v_type, 'ACTIVE', now(), j.journey_id, gen_random_uuid(),
              'RQ-SOS-' || upper(left(replace(v_sos::text, '-', ''), 8)),
              (SELECT location FROM location_pings WHERE user_id = j.user_id AND journey_id = j.journey_id ORDER BY recorded_at DESC LIMIT 1));
      PERFORM fn_fanout_sos(v_sos);
    END IF;
    v_esc := v_esc + 1;
  END LOOP;
  RETURN jsonb_build_object('overdue', v_over, 'escalated', v_esc);
END $$;

-- Ending a journey ends the sharing: all links of that journey are revoked (owner only).
CREATE FUNCTION fn_revoke_journey_links(p_journey_id UUID) RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n INT;
BEGIN
  UPDATE location_share_links SET revoked_at = now() WHERE journey_id = p_journey_id AND user_id = fn_require_uid() AND revoked_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT; RETURN n;
END $$;
