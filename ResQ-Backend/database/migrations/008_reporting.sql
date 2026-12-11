-- 008_reporting.sql  (M7 phase 1 + M9 notifications). journey_id on notifications is added in 101.

CREATE TABLE incident_reports (
  report_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id      TEXT NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
  category_id      SMALLINT NOT NULL REFERENCES incident_categories(category_id) ON DELETE RESTRICT,
  severity         SMALLINT NOT NULL CHECK (severity BETWEEN 1 AND 5),
  description      TEXT CHECK (description IS NULL OR length(description) <= 2000),
  landmark         VARCHAR(150),                -- DEVIATION D9: UI requires a landmark text
  occurred_at      TIMESTAMPTZ NOT NULL CHECK (occurred_at <= now() + interval '5 minutes'),
  location         GEOGRAPHY(Point,4326),       -- snapped to ~50 m by trg_fuzz_report_location
  segment_id       BIGINT REFERENCES road_segments(segment_id) ON DELETE SET NULL,
  status           VARCHAR(12) NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED','UNDER_REVIEW','VERIFIED','REJECTED','DUPLICATE')),
  duplicate_of     UUID REFERENCES incident_reports(report_id) ON DELETE SET NULL,
  reviewed_by      TEXT REFERENCES users(user_id) ON DELETE SET NULL,
  reviewed_at      TIMESTAMPTZ,
  rejection_reason VARCHAR(255),
  client_report_id UUID NOT NULL UNIQUE,
  reference_no     VARCHAR(20) NOT NULL UNIQUE,  -- RQ-REP-XXXXXXXX
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (duplicate_of IS NULL OR duplicate_of <> report_id),
  CHECK (status NOT IN ('VERIFIED','REJECTED') OR reviewed_at IS NOT NULL)
);

-- Blueprint 10.6: exact point is never kept. Snap to a 0.0005 degree grid (~50 m).
CREATE FUNCTION fn_fuzz_report_location() RETURNS trigger LANGUAGE plpgsql SET search_path = public, extensions AS $$
BEGIN
  IF NEW.location IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.location IS DISTINCT FROM OLD.location) THEN
    NEW.location := ST_SnapToGrid(NEW.location::geometry, 0.0005)::geography;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_fuzz_report_location BEFORE INSERT OR UPDATE OF location ON incident_reports
  FOR EACH ROW EXECUTE FUNCTION fn_fuzz_report_location();

CREATE TABLE report_media (
  media_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id   UUID NOT NULL REFERENCES incident_reports(report_id) ON DELETE CASCADE,
  storage_key VARCHAR(255) NOT NULL,
  mime_type   VARCHAR(50)  NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','image/webp')),
  size_bytes  INT NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  sha256      CHAR(64) NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
  notification_id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  notification_type VARCHAR(12) NOT NULL CHECK (notification_type IN ('SAFETY_ALERT','JOURNEY','SOS','SYSTEM','MODERATION')),
  title       VARCHAR(120) NOT NULL,
  body        VARCHAR(500) NOT NULL,
  segment_id  BIGINT REFERENCES road_segments(segment_id) ON DELETE SET NULL,
  is_read     BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at     TIMESTAMPTZ,
  expires_at  TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '90 days')
);
