-- 007_places.sql  (M6)
CREATE TABLE places (
  place_id    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  category_id SMALLINT NOT NULL REFERENCES place_categories(category_id) ON DELETE RESTRICT,
  name        VARCHAR(150) NOT NULL,
  name_bn     VARCHAR(150),
  location    GEOGRAPHY(Point,4326) NOT NULL,
  address     VARCHAR(255),
  phone       VARCHAR(20),
  is_24h      BOOLEAN NOT NULL DEFAULT false,
  verification_status VARCHAR(10) NOT NULL DEFAULT 'UNVERIFIED' CHECK (verification_status IN ('UNVERIFIED','VERIFIED')),
  verified_by TEXT REFERENCES users(user_id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ,
  source      VARCHAR(10) NOT NULL DEFAULT 'MANUAL' CHECK (source IN ('OSM','MANUAL','PARTNER')),
  osm_id      BIGINT,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  -- DEVIATION D7: the UI shows services/safeguards/highlights per Help Zone.
  details      JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- DEVIATION D8: marks development-only rows so the UI can label them. Never true in production.
  is_synthetic BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (verification_status <> 'VERIFIED' OR verified_at IS NOT NULL)
);

CREATE TABLE place_opening_hours (
  place_id    BIGINT   NOT NULL REFERENCES places(place_id) ON DELETE CASCADE,
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  open_time   TIME NOT NULL,
  close_time  TIME NOT NULL,
  PRIMARY KEY (place_id, day_of_week, open_time),
  CHECK (close_time > open_time)
);
