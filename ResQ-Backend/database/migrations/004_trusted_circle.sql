-- 004_trusted_circle.sql  (M2)
-- DEVIATION D6: relation_label keeps the user's own words ("Father"); circle_role is the
-- UI label (Primary / Co-responder / Guardian). relationship_type_id is the controlled lookup.
CREATE TABLE emergency_contacts (
  contact_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  contact_name         VARCHAR(120) NOT NULL CHECK (length(btrim(contact_name)) >= 2),
  phone                VARCHAR(20)  NOT NULL CHECK (phone ~ '^\+[1-9][0-9]{6,14}$'),
  relationship_type_id SMALLINT NOT NULL REFERENCES relationship_types(relationship_type_id) ON DELETE RESTRICT,
  relation_label       VARCHAR(40)  NOT NULL DEFAULT '',
  circle_role          VARCHAR(12)  NOT NULL DEFAULT 'Co-responder' CHECK (circle_role IN ('Primary','Co-responder','Guardian')),
  priority             SMALLINT NOT NULL CHECK (priority BETWEEN 1 AND 20),
  notify_sms           BOOLEAN NOT NULL DEFAULT true,
  can_view_live_location BOOLEAN NOT NULL DEFAULT true,
  consent_status       VARCHAR(10) NOT NULL DEFAULT 'PENDING' CHECK (consent_status IN ('PENDING','ACCEPTED','DECLINED')),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at           TIMESTAMPTZ
);
-- The API hard-deletes (privacy: the number is erased). deleted_at is kept for blueprint parity.
CREATE UNIQUE INDEX ux_contacts_user_phone ON emergency_contacts (user_id, phone) WHERE deleted_at IS NULL;
