-- 003_identity_access.sql  (M1)
-- DEVIATION D1: users.user_id is the Firebase UID (TEXT), not UUID.
-- DEVIATION D2: no password_hash (Firebase owns credentials).
-- DEVIATION D3: phone is optional (Google sign-in users) and unique only once verified.

CREATE TABLE users (
  user_id            TEXT PRIMARY KEY CHECK (length(user_id) BETWEEN 1 AND 128),
  full_name          VARCHAR(120) NOT NULL CHECK (length(btrim(full_name)) >= 2),
  phone              VARCHAR(20)  CHECK (phone ~ '^\+[1-9][0-9]{6,14}$'),
  email              VARCHAR(150) CHECK (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  preferred_language CHAR(2) NOT NULL DEFAULT 'bn' CHECK (preferred_language IN ('bn','en')),
  phone_verified_at  TIMESTAMPTZ,
  avatar_url         VARCHAR(255),
  identity_mode      VARCHAR(10) NOT NULL DEFAULT 'ANONYMOUS' CHECK (identity_mode IN ('FIRST_NAME','ANONYMOUS')),
  anonymous_label    VARCHAR(40),
  onboarding_completed_at TIMESTAMPTZ,
  account_status     VARCHAR(10) NOT NULL DEFAULT 'ACTIVE' CHECK (account_status IN ('ACTIVE','SUSPENDED','DELETED')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at         TIMESTAMPTZ,
  CHECK (phone_verified_at IS NULL OR phone IS NOT NULL)
);
-- Unique only when verified: an unverified claim on someone else's number can't lock them out.
CREATE UNIQUE INDEX ux_users_phone_verified ON users (phone) WHERE phone_verified_at IS NOT NULL;
CREATE UNIQUE INDEX ux_users_email ON users (lower(email)) WHERE email IS NOT NULL;

CREATE TABLE user_roles (
  user_id    TEXT     NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  role_id    SMALLINT NOT NULL REFERENCES roles(role_id) ON DELETE RESTRICT,
  granted_by TEXT     REFERENCES users(user_id) ON DELETE SET NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role_id)
);

CREATE TABLE role_permissions (
  role_id       SMALLINT NOT NULL REFERENCES roles(role_id) ON DELETE CASCADE,
  permission_id SMALLINT NOT NULL REFERENCES permissions(permission_id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE user_settings (
  user_id               TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  shake_enabled         BOOLEAN  NOT NULL DEFAULT true,
  shake_sensitivity     SMALLINT NOT NULL DEFAULT 3 CHECK (shake_sensitivity BETWEEN 1 AND 5),
  shake_count_required  SMALLINT NOT NULL DEFAULT 4 CHECK (shake_count_required BETWEEN 3 AND 6),
  sos_countdown_seconds SMALLINT NOT NULL DEFAULT 5 CHECK (sos_countdown_seconds BETWEEN 3 AND 15),
  notify_push           BOOLEAN NOT NULL DEFAULT true,
  notify_sms            BOOLEAN NOT NULL DEFAULT true,
  default_share_minutes INT     NOT NULL DEFAULT 120 CHECK (default_share_minutes BETWEEN 5 AND 1440),
  auto_low_power_pct    SMALLINT NOT NULL DEFAULT 15 CHECK (auto_low_power_pct BETWEEN 0 AND 100),
  high_contrast         BOOLEAN NOT NULL DEFAULT false,
  voice_guidance        BOOLEAN NOT NULL DEFAULT false,
  -- DEVIATION D4: two UI settings that the blueprint has no column for
  discreet_mode            BOOLEAN NOT NULL DEFAULT false,
  share_location_on_journey BOOLEAN NOT NULL DEFAULT true,
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE devices (
  device_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  platform     VARCHAR(10) NOT NULL CHECK (platform IN ('ANDROID','IOS')),
  push_token   VARCHAR(255) NOT NULL UNIQUE,
  app_version  VARCHAR(20),
  last_seen_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at   TIMESTAMPTZ
);

-- DEVIATION D5: session METADATA only. Firebase owns refresh tokens, so
-- refresh_token_hash is dropped. Used for "where am I logged in" and audit.
CREATE TABLE auth_sessions (
  session_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  device_id  UUID REFERENCES devices(device_id) ON DELETE SET NULL,
  issued_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  ip_address INET,
  user_agent VARCHAR(200),
  CHECK (expires_at > issued_at)
);
