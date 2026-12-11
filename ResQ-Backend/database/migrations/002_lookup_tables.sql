-- 002_lookup_tables.sql  (blueprint 13.3: lookup tables first)

CREATE TABLE roles (
  role_id     SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        VARCHAR(20)  NOT NULL UNIQUE,
  description VARCHAR(200)
);

CREATE TABLE permissions (
  permission_id SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code          VARCHAR(50) NOT NULL UNIQUE,
  description   VARCHAR(200)
);

CREATE TABLE relationship_types (
  relationship_type_id SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code    VARCHAR(20) NOT NULL UNIQUE,
  name_en VARCHAR(50) NOT NULL,
  name_bn VARCHAR(50) NOT NULL
);

CREATE TABLE sos_trigger_types (
  trigger_type_id    SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code               VARCHAR(20) NOT NULL UNIQUE,
  requires_countdown BOOLEAN NOT NULL,
  description        VARCHAR(200)
);

CREATE TABLE road_types (
  road_type_id         SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code                 VARCHAR(20) NOT NULL UNIQUE,
  name                 VARCHAR(50) NOT NULL,
  base_activity_factor NUMERIC(3,2) NOT NULL DEFAULT 0.5 CHECK (base_activity_factor BETWEEN 0 AND 1)
);

CREATE TABLE time_bands (
  time_band_id SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code         VARCHAR(12) NOT NULL UNIQUE,
  start_time   TIME NOT NULL,
  end_time     TIME NOT NULL,           -- exclusive; 24:00 allowed
  CHECK (start_time < end_time)
);

CREATE TABLE place_categories (
  category_id SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        VARCHAR(20) NOT NULL UNIQUE,
  name_en     VARCHAR(60) NOT NULL,
  name_bn     VARCHAR(60) NOT NULL,
  kind        VARCHAR(8)  NOT NULL CHECK (kind IN ('HELP','ACTIVITY'))
);

CREATE TABLE incident_categories (
  category_id          SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code                 VARCHAR(30) NOT NULL UNIQUE,
  name_en              VARCHAR(60) NOT NULL,
  name_bn              VARCHAR(60) NOT NULL,
  default_severity     SMALLINT NOT NULL CHECK (default_severity BETWEEN 1 AND 5),
  affects_safety_score BOOLEAN  NOT NULL,
  is_location_based    BOOLEAN  NOT NULL
);

CREATE TABLE safety_factors (
  factor_id   SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        VARCHAR(30) NOT NULL UNIQUE,
  name        VARCHAR(60) NOT NULL,
  description VARCHAR(200)
);
