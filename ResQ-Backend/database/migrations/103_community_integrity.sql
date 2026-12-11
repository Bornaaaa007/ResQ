-- 103_community_integrity.sql  (M7 phase 2)
CREATE TABLE abuse_flags (
  flag_id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  flagged_by     TEXT NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
  report_id      UUID REFERENCES incident_reports(report_id) ON DELETE CASCADE,
  sos_id         UUID REFERENCES sos_events(sos_id) ON DELETE CASCADE,
  target_user_id TEXT REFERENCES users(user_id) ON DELETE SET NULL,
  reason_code    VARCHAR(25) NOT NULL CHECK (reason_code IN ('FAKE_REPORT','FALSE_SOS','RESPONDER_MISCONDUCT','HARASSMENT','SPAM','OTHER')),
  details        VARCHAR(500),
  status         VARCHAR(10) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','UPHELD','DISMISSED')),
  handled_by     TEXT REFERENCES users(user_id) ON DELETE SET NULL,
  handled_at     TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(report_id, sos_id, target_user_id) = 1),             -- exactly one target
  CHECK (status = 'OPEN' OR handled_at IS NOT NULL)
);
CREATE INDEX ix_flags_open      ON abuse_flags (status) WHERE status = 'OPEN';
CREATE INDEX ix_flags_target    ON abuse_flags (target_user_id) WHERE target_user_id IS NOT NULL;
CREATE INDEX ix_flags_flagger   ON abuse_flags (flagged_by);
CREATE INDEX ix_flags_report    ON abuse_flags (report_id) WHERE report_id IS NOT NULL;
CREATE INDEX ix_flags_sos       ON abuse_flags (sos_id) WHERE sos_id IS NOT NULL;
CREATE INDEX ix_flags_handler   ON abuse_flags (handled_by) WHERE handled_by IS NOT NULL;

CREATE TABLE reputation_events (
  event_id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
  event_type VARCHAR(30) NOT NULL CHECK (event_type IN ('REPORT_VERIFIED','REPORT_REJECTED','CONFIRMATION_AGREED','FLAG_UPHELD','RESPONDER_ARRIVED','MANUAL_ADJUST')),
  delta      SMALLINT NOT NULL CHECK (delta <> 0),
  report_id  UUID REFERENCES incident_reports(report_id) ON DELETE SET NULL,
  flag_id    BIGINT REFERENCES abuse_flags(flag_id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_rep_user   ON reputation_events (user_id, created_at DESC);
CREATE INDEX ix_rep_report ON reputation_events (report_id) WHERE report_id IS NOT NULL;
CREATE INDEX ix_rep_flag   ON reputation_events (flag_id) WHERE flag_id IS NOT NULL;

CREATE TABLE report_confirmations (
  report_id  UUID NOT NULL REFERENCES incident_reports(report_id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  vote       VARCHAR(8) NOT NULL CHECK (vote IN ('CONFIRM','DISPUTE')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (report_id, user_id)
);
CREATE INDEX ix_conf_user ON report_confirmations (user_id);

CREATE FUNCTION fn_block_self_confirmation() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM incident_reports WHERE report_id = NEW.report_id AND reporter_id = NEW.user_id) THEN
    RAISE EXCEPTION 'RESQ_SELF_CONFIRMATION: you cannot confirm or dispute your own report';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_block_self_confirmation BEFORE INSERT OR UPDATE ON report_confirmations
  FOR EACH ROW EXECUTE FUNCTION fn_block_self_confirmation();

-- Reputation is never stored as a number (blueprint 5.7.6)
CREATE VIEW v_user_reputation AS SELECT user_id, COALESCE(sum(delta), 0)::int AS score FROM reputation_events GROUP BY user_id;

-- Real reporter factor (0.5 .. 1.5) replacing the neutral stub of 010
CREATE OR REPLACE FUNCTION fn_reporter_factor(p_user TEXT) RETURNS NUMERIC LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT LEAST(GREATEST(1 + COALESCE((SELECT sum(delta) FROM reputation_events WHERE user_id = p_user), 0) / 100.0, 0.5), 1.5)
$$;

-- Moderator decision (report.review / report.verify / report.reject), audited, with reputation ledger entry.
CREATE FUNCTION fn_review_report(p_report_id UUID, p_decision TEXT, p_reason TEXT DEFAULT NULL, p_duplicate_of UUID DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_actor TEXT := fn_require_uid(); r incident_reports%ROWTYPE; v_new TEXT; v_perm TEXT;
BEGIN
    v_new := CASE upper(p_decision) WHEN 'START_REVIEW' THEN 'UNDER_REVIEW' WHEN 'VERIFY' THEN 'VERIFIED' WHEN 'REJECT' THEN 'REJECTED' WHEN 'DUPLICATE' THEN 'DUPLICATE' END;
    v_perm := CASE upper(p_decision) WHEN 'START_REVIEW' THEN 'report.review' WHEN 'VERIFY' THEN 'report.verify' WHEN 'REJECT' THEN 'report.reject' WHEN 'DUPLICATE' THEN 'report.reject' END;
  IF v_new IS NULL THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: decision must be START_REVIEW, VERIFY, REJECT or DUPLICATE'; END IF;
  IF NOT fn_has_permission(v_perm) THEN RAISE EXCEPTION 'RESQ_FORBIDDEN: % permission required', v_perm; END IF;
  SELECT * INTO r FROM incident_reports WHERE report_id = p_report_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RESQ_NOT_FOUND: report'; END IF;
  IF r.reporter_id = v_actor THEN RAISE EXCEPTION 'RESQ_FORBIDDEN: you cannot moderate your own report'; END IF;
  IF r.status IN ('VERIFIED','REJECTED','DUPLICATE') THEN RAISE EXCEPTION 'RESQ_REPORT_FINAL: report is already %', r.status; END IF;
  IF v_new = 'REJECTED' AND (p_reason IS NULL OR btrim(p_reason) = '') THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: a rejection reason is required'; END IF;
  IF v_new = 'DUPLICATE' AND (p_duplicate_of IS NULL OR p_duplicate_of = p_report_id OR NOT EXISTS (SELECT 1 FROM incident_reports WHERE report_id = p_duplicate_of)) THEN
    RAISE EXCEPTION 'RESQ_INVALID_INPUT: a valid duplicateOf report is required';
  END IF;
  UPDATE incident_reports SET status = v_new, reviewed_by = v_actor, reviewed_at = now(),
         rejection_reason = CASE WHEN v_new = 'REJECTED' THEN left(p_reason, 255) END,
         duplicate_of = CASE WHEN v_new = 'DUPLICATE' THEN p_duplicate_of ELSE duplicate_of END
   WHERE report_id = p_report_id;
  IF v_new = 'VERIFIED' THEN
    INSERT INTO reputation_events (user_id, event_type, delta, report_id) VALUES (r.reporter_id, 'REPORT_VERIFIED', 2, p_report_id);
    PERFORM fn_notify(r.reporter_id, 'MODERATION', 'Report published', 'Your report ' || r.reference_no || ' was verified and now appears on the community map.');
  ELSIF v_new = 'REJECTED' THEN
    INSERT INTO reputation_events (user_id, event_type, delta, report_id) VALUES (r.reporter_id, 'REPORT_REJECTED', -3, p_report_id);
    PERFORM fn_notify(r.reporter_id, 'MODERATION', 'Report not published', 'Your report ' || r.reference_no || ' was not published.');
  END IF;
  PERFORM fn_audit(v_actor, 'report.' || lower(p_decision), 'report', p_report_id::text, jsonb_build_object('from', r.status, 'to', v_new));
  RETURN jsonb_build_object('reportId', p_report_id, 'status', v_new);
END $$;

-- Community confirmation of a VERIFIED (public) report. Reporter identity is never disclosed.
CREATE FUNCTION fn_vote_report(p_report_id UUID, p_vote TEXT) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid TEXT := fn_require_uid();
BEGIN
  IF upper(p_vote) NOT IN ('CONFIRM','DISPUTE') THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: vote must be CONFIRM or DISPUTE'; END IF;
  IF NOT EXISTS (SELECT 1 FROM incident_reports WHERE report_id = p_report_id AND status = 'VERIFIED') THEN
    RAISE EXCEPTION 'RESQ_NOT_FOUND: report not found or not public';
  END IF;
  INSERT INTO report_confirmations (report_id, user_id, vote) VALUES (p_report_id, v_uid, upper(p_vote))
  ON CONFLICT (report_id, user_id) DO UPDATE SET vote = EXCLUDED.vote;
END $$;

CREATE FUNCTION fn_flag_abuse(p_report UUID, p_sos UUID, p_target TEXT, p_reason TEXT, p_details TEXT DEFAULT NULL) RETURNS BIGINT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid TEXT := fn_require_uid(); v_id BIGINT;
BEGIN
  IF p_sos IS NOT NULL AND NOT EXISTS (SELECT 1 FROM sos_events WHERE sos_id = p_sos) THEN RAISE EXCEPTION 'RESQ_NOT_FOUND: target'; END IF;
  IF p_report IS NOT NULL AND NOT EXISTS (SELECT 1 FROM incident_reports WHERE report_id = p_report AND status = 'VERIFIED') THEN RAISE EXCEPTION 'RESQ_NOT_FOUND: target'; END IF;
  IF p_target = v_uid THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: you cannot flag yourself'; END IF;
  INSERT INTO abuse_flags (flagged_by, report_id, sos_id, target_user_id, reason_code, details)
  VALUES (v_uid, p_report, p_sos, p_target, upper(p_reason), left(p_details, 500)) RETURNING flag_id INTO v_id;
  RETURN v_id;
END $$;

CREATE FUNCTION fn_handle_flag(p_flag_id BIGINT, p_status TEXT) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_actor TEXT := fn_require_uid(); f abuse_flags%ROWTYPE; v_offender TEXT;
BEGIN
  IF NOT fn_has_permission('flag.handle') THEN RAISE EXCEPTION 'RESQ_FORBIDDEN: flag.handle permission required'; END IF;
  IF p_status NOT IN ('UPHELD','DISMISSED') THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: status must be UPHELD or DISMISSED'; END IF;
  SELECT * INTO f FROM abuse_flags WHERE flag_id = p_flag_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RESQ_NOT_FOUND: flag'; END IF;
  IF f.status <> 'OPEN' THEN RAISE EXCEPTION 'RESQ_REPORT_FINAL: flag already handled'; END IF;
  IF f.flagged_by = v_actor THEN RAISE EXCEPTION 'RESQ_FORBIDDEN: you cannot handle a flag you raised'; END IF;
  UPDATE abuse_flags SET status = p_status, handled_by = v_actor, handled_at = now() WHERE flag_id = p_flag_id;
  IF p_status = 'UPHELD' THEN
    v_offender := COALESCE(f.target_user_id,
                           (SELECT reporter_id FROM incident_reports WHERE report_id = f.report_id),
                           (SELECT user_id FROM sos_events WHERE sos_id = f.sos_id));
    IF v_offender IS NOT NULL THEN
      INSERT INTO reputation_events (user_id, event_type, delta, flag_id, report_id) VALUES (v_offender, 'FLAG_UPHELD', -5, p_flag_id, f.report_id);
    END IF;
  END IF;
  PERFORM fn_audit(v_actor, 'flag.' || lower(p_status), 'flag', p_flag_id::text, NULL);
END $$;

-- ---------------------------------------------------------------- report submission (SECURITY INVOKER: RLS applies)
CREATE FUNCTION fn_report_json(p_id UUID) RETURNS JSONB LANGUAGE sql STABLE SET search_path = public, extensions AS $$
  SELECT jsonb_build_object('reportId', r.report_id, 'referenceNo', r.reference_no, 'category', c.code, 'severity', r.severity,
    'landmark', r.landmark, 'description', r.description, 'occurredAt', r.occurred_at, 'createdAt', r.created_at,
    'status', r.status, 'rejectionReason', r.rejection_reason,
    'location', CASE WHEN r.location IS NULL THEN NULL ELSE jsonb_build_object('lat', ST_Y(r.location::geometry), 'lng', ST_X(r.location::geometry)) END)
  FROM incident_reports r JOIN incident_categories c ON c.category_id = r.category_id WHERE r.report_id = p_id
$$;

-- Idempotent (client_report_id), rate limited, duplicate-aware. A DUPLICATE row has status_factor 0, so it cannot move a score.
CREATE FUNCTION fn_submit_report(p_client_report_id UUID, p_category TEXT, p_severity SMALLINT, p_description TEXT, p_landmark TEXT,
                                 p_occurred_at TIMESTAMPTZ, p_lat DOUBLE PRECISION, p_lng DOUBLE PRECISION)
RETURNS JSONB LANGUAGE plpgsql SET search_path = public, extensions AS $$
DECLARE v_uid TEXT := fn_require_uid(); v_cat incident_categories%ROWTYPE; v_ex UUID; v_id UUID := gen_random_uuid();
        v_pt GEOGRAPHY; v_dup UUID; v_status TEXT := 'SUBMITTED';
BEGIN
  SELECT report_id INTO v_ex FROM incident_reports WHERE client_report_id = p_client_report_id;
  IF FOUND THEN RETURN jsonb_build_object('created', false, 'report', fn_report_json(v_ex)); END IF;
  SELECT * INTO v_cat FROM incident_categories WHERE code = upper(p_category);
  IF NOT FOUND THEN RAISE EXCEPTION 'RESQ_INVALID_INPUT: unknown category %', p_category; END IF;
  IF v_cat.is_location_based AND (p_lat IS NULL OR p_lng IS NULL) THEN
    RAISE EXCEPTION 'RESQ_LOCATION_REQUIRED: this category needs a location';
  END IF;
  IF (SELECT count(*) FROM incident_reports WHERE reporter_id = v_uid AND created_at > now() - interval '1 hour') >= 10 THEN
    RAISE EXCEPTION 'RESQ_RATE_LIMIT: too many reports in the last hour';
  END IF;
  v_pt := fn_make_point(p_lat, p_lng);
  IF v_pt IS NOT NULL THEN
    SELECT report_id INTO v_dup FROM incident_reports
     WHERE reporter_id = v_uid AND category_id = v_cat.category_id AND status <> 'REJECTED'
       AND created_at > now() - interval '24 hours'
       AND ST_Equals(location::geometry, ST_SnapToGrid(v_pt::geometry, 0.0005)) ORDER BY created_at LIMIT 1;
    IF v_dup IS NOT NULL THEN v_status := 'DUPLICATE'; END IF;
  END IF;
  BEGIN
    INSERT INTO incident_reports (report_id, reporter_id, category_id, severity, description, landmark, occurred_at, location,
                                  status, duplicate_of, client_report_id, reference_no, reviewed_at)
    VALUES (v_id, v_uid, v_cat.category_id, COALESCE(p_severity, v_cat.default_severity), NULLIF(btrim(p_description), ''),
            NULLIF(btrim(p_landmark), ''), COALESCE(p_occurred_at, now()), v_pt, v_status, v_dup, p_client_report_id,
            'RQ-REP-' || upper(left(replace(v_id::text, '-', ''), 8)), NULL);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'RESQ_CLIENT_EVENT_CONFLICT: id already used';
  END;
  RETURN jsonb_build_object('created', true, 'report', fn_report_json(v_id));
END $$;
