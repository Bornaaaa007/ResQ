-- 005_emergency_location.sql  (M3). journey_id columns are added in 101_journeys.sql.

CREATE TABLE sos_events (
  sos_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         TEXT NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
  trigger_type_id SMALLINT NOT NULL REFERENCES sos_trigger_types(trigger_type_id) ON DELETE RESTRICT,
  status          VARCHAR(12) NOT NULL CHECK (status IN ('COUNTDOWN','ACTIVE','CANCELLED','RESOLVED','FALSE_ALARM')),
  triggered_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  activated_at    TIMESTAMPTZ,
  cancelled_at    TIMESTAMPTZ,
  resolved_at     TIMESTAMPTZ,
  start_location  GEOGRAPHY(Point,4326),
  start_accuracy_m REAL CHECK (start_accuracy_m IS NULL OR start_accuracy_m >= 0),
  battery_pct     SMALLINT CHECK (battery_pct IS NULL OR battery_pct BETWEEN 0 AND 100),
  was_offline     BOOLEAN NOT NULL DEFAULT false,
  client_event_id UUID NOT NULL UNIQUE,
  resolution_note VARCHAR(255),
  reference_no    VARCHAR(20) NOT NULL UNIQUE,   -- RQ-SOS-XXXXXXXX, derived from sos_id by fn_start_sos
  CHECK (status <> 'ACTIVE'    OR activated_at IS NOT NULL),
  CHECK (status <> 'RESOLVED'  OR resolved_at  IS NOT NULL),
  CHECK (status <> 'CANCELLED' OR cancelled_at IS NOT NULL)
);

CREATE TABLE sos_notifications (
  notification_id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sos_id            UUID NOT NULL REFERENCES sos_events(sos_id) ON DELETE CASCADE,
  level             SMALLINT NOT NULL CHECK (level BETWEEN 1 AND 3),
  contact_id        UUID REFERENCES emergency_contacts(contact_id) ON DELETE SET NULL,
  responder_user_id TEXT REFERENCES users(user_id) ON DELETE RESTRICT,
  channel           VARCHAR(8)  NOT NULL CHECK (channel IN ('PUSH','SMS','CALL')),
  delivery_status   VARCHAR(12) NOT NULL DEFAULT 'QUEUED' CHECK (delivery_status IN ('QUEUED','SENT','DELIVERED','FAILED')),
  response_status   VARCHAR(12) NOT NULL DEFAULT 'NONE'   CHECK (response_status IN ('NONE','ACKNOWLEDGED','ACCEPTED','DECLINED','ARRIVED')),
  sent_at           TIMESTAMPTZ,
  responded_at      TIMESTAMPTZ,
  provider_ref      VARCHAR(100),
  -- "at most one recipient": contact_id may become NULL (SET NULL) when a contact is deleted
  CHECK (num_nonnulls(contact_id, responder_user_id) <= 1)
);

CREATE SEQUENCE location_pings_ping_id_seq;
CREATE TABLE location_pings (
  ping_id     BIGINT NOT NULL DEFAULT nextval('location_pings_ping_id_seq'),
  recorded_at TIMESTAMPTZ NOT NULL,
  user_id     TEXT NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
  sos_id      UUID REFERENCES sos_events(sos_id) ON DELETE SET NULL,
  location    GEOGRAPHY(Point,4326) NOT NULL,
  accuracy_m  REAL CHECK (accuracy_m IS NULL OR accuracy_m >= 0),
  speed_mps   REAL CHECK (speed_mps IS NULL OR speed_mps >= 0),
  battery_pct SMALLINT CHECK (battery_pct IS NULL OR battery_pct BETWEEN 0 AND 100),
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (ping_id, recorded_at)
) PARTITION BY RANGE (recorded_at);
ALTER SEQUENCE location_pings_ping_id_seq OWNED BY location_pings.ping_id;

-- Monthly partition helper. Called by the monthly job AND lazily by fn_record_pings,
-- so a missing partition can never reject an emergency location point.
CREATE FUNCTION fn_ensure_ping_partition(p_month DATE)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_start DATE := date_trunc('month', p_month)::date;
  v_end   DATE := (date_trunc('month', p_month) + interval '1 month')::date;
  v_name  TEXT := 'location_pings_' || to_char(v_start, 'YYYY_MM');
BEGIN
  IF to_regclass('public.' || v_name) IS NULL THEN
    EXECUTE format('CREATE TABLE public.%I PARTITION OF public.location_pings FOR VALUES FROM (%L) TO (%L)',
                   v_name, v_start, v_end);
    -- every partition is born locked down: RLS on, no direct grants (access only through the parent)
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_name);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', v_name);
  END IF;
  RETURN v_name;
END $$;

SELECT fn_ensure_ping_partition((now() + (m || ' month')::interval)::date) FROM generate_series(-1, 3) m;

CREATE TABLE location_share_links (
  link_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  contact_id     UUID NOT NULL REFERENCES emergency_contacts(contact_id) ON DELETE CASCADE,
  sos_id         UUID REFERENCES sos_events(sos_id) ON DELETE CASCADE,
  token_hash     CHAR(64) NOT NULL UNIQUE,
  expires_at     TIMESTAMPTZ NOT NULL,
  revoked_at     TIMESTAMPTZ,
  last_viewed_at TIMESTAMPTZ,
  view_count     INT NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);
