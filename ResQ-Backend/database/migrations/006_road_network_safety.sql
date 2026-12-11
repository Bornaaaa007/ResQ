-- 006_road_network_safety.sql  (M5)
-- ETHICAL RULE (blueprint 8.1): the database never stores "safe"/"unsafe".
-- It stores a score, how much data supports it (data_confidence) and the factor breakdown.

CREATE TABLE road_nodes (
  node_id     BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  osm_node_id BIGINT UNIQUE,
  location    GEOGRAPHY(Point,4326) NOT NULL
);

CREATE TABLE road_segments (
  segment_id    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  osm_way_id    BIGINT,
  start_node_id BIGINT NOT NULL REFERENCES road_nodes(node_id) ON DELETE RESTRICT,
  end_node_id   BIGINT NOT NULL REFERENCES road_nodes(node_id) ON DELETE RESTRICT,
  geometry      GEOGRAPHY(LineString,4326) NOT NULL,
  length_m      REAL NOT NULL CHECK (length_m > 0),
  road_type_id  SMALLINT NOT NULL REFERENCES road_types(road_type_id) ON DELETE RESTRICT,
  name          VARCHAR(150),
  name_bn       VARCHAR(150),
  width_m       NUMERIC(4,1) CHECK (width_m IS NULL OR width_m > 0),
  has_street_lighting BOOLEAN,            -- NULL = unknown (common in Bangladesh map data)
  is_one_way    BOOLEAN NOT NULL DEFAULT false,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (start_node_id <> end_node_id)
);

CREATE TABLE safety_weight_configs (
  config_id  SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name       VARCHAR(60) NOT NULL,
  version    INT NOT NULL CHECK (version > 0),
  is_active  BOOLEAN NOT NULL DEFAULT false,
  created_by TEXT REFERENCES users(user_id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (name, version)
);
CREATE UNIQUE INDEX ux_weight_config_one_active ON safety_weight_configs (is_active) WHERE is_active;

CREATE TABLE safety_weight_config_items (
  config_id SMALLINT NOT NULL REFERENCES safety_weight_configs(config_id) ON DELETE CASCADE,
  factor_id SMALLINT NOT NULL REFERENCES safety_factors(factor_id) ON DELETE RESTRICT,
  weight    NUMERIC(5,2) NOT NULL CHECK (weight BETWEEN 0 AND 100),
  PRIMARY KEY (config_id, factor_id)
);

CREATE TABLE segment_safety_scores (
  score_id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  segment_id      BIGINT   NOT NULL REFERENCES road_segments(segment_id) ON DELETE CASCADE,
  time_band_id    SMALLINT NOT NULL REFERENCES time_bands(time_band_id) ON DELETE RESTRICT,
  config_id       SMALLINT NOT NULL REFERENCES safety_weight_configs(config_id) ON DELETE RESTRICT,
  safety_score    SMALLINT NOT NULL CHECK (safety_score BETWEEN 0 AND 100),
  data_confidence NUMERIC(3,2) NOT NULL CHECK (data_confidence BETWEEN 0 AND 1),
  computed_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (segment_id, time_band_id, config_id)
);

CREATE TABLE segment_score_factors (
  score_id         BIGINT   NOT NULL REFERENCES segment_safety_scores(score_id) ON DELETE CASCADE,
  factor_id        SMALLINT NOT NULL REFERENCES safety_factors(factor_id) ON DELETE RESTRICT,
  normalized_value NUMERIC(4,3) NOT NULL CHECK (normalized_value BETWEEN 0 AND 1),
  PRIMARY KEY (score_id, factor_id)
);

CREATE TABLE route_options (
  route_option_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  origin            GEOGRAPHY(Point,4326) NOT NULL,
  destination       GEOGRAPHY(Point,4326) NOT NULL,
  route_kind        VARCHAR(10) NOT NULL CHECK (route_kind IN ('FASTEST','SAFER','BALANCED')),
  time_band_id      SMALLINT NOT NULL REFERENCES time_bands(time_band_id) ON DELETE RESTRICT,
  config_id         SMALLINT NOT NULL REFERENCES safety_weight_configs(config_id) ON DELETE RESTRICT,
  safety_lambda     NUMERIC(3,2) CHECK (safety_lambda IS NULL OR safety_lambda >= 0),
  distance_m        INT NOT NULL CHECK (distance_m > 0),
  duration_s        INT NOT NULL CHECK (duration_s > 0),
  avg_safety_score  NUMERIC(5,2) CHECK (avg_safety_score IS NULL OR avg_safety_score BETWEEN 0 AND 100),
  min_segment_score SMALLINT CHECK (min_segment_score IS NULL OR min_segment_score BETWEEN 0 AND 100),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE route_option_segments (
  route_option_id UUID   NOT NULL REFERENCES route_options(route_option_id) ON DELETE CASCADE,
  seq_no          INT    NOT NULL CHECK (seq_no > 0),
  segment_id      BIGINT NOT NULL REFERENCES road_segments(segment_id) ON DELETE RESTRICT,
  PRIMARY KEY (route_option_id, seq_no)
);

-- trg_check_weight_sum: DEFERRABLE, weights of a configuration must total 100 at commit.
CREATE FUNCTION fn_check_weight_sum() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_cfg SMALLINT; v_sum NUMERIC; v_n INT;
BEGIN
  v_cfg := COALESCE(NEW.config_id, OLD.config_id);
  SELECT COALESCE(sum(weight),0), count(*) INTO v_sum, v_n FROM safety_weight_config_items WHERE config_id = v_cfg;
  IF v_n > 0 AND v_sum <> 100 THEN
    RAISE EXCEPTION 'Safety weights of config % add up to %, expected 100', v_cfg, v_sum USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER trg_check_weight_sum
  AFTER INSERT OR UPDATE OR DELETE ON safety_weight_config_items
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fn_check_weight_sum();
