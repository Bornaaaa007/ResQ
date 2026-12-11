-- 104_evidence_vault.sql  (M8)  Notes are encrypted ON THE DEVICE (AES-256-GCM); the server only stores ciphertext.
CREATE SEQUENCE evidence_reference_seq;
CREATE TABLE evidence_items (
  evidence_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  report_id       UUID REFERENCES incident_reports(report_id) ON DELETE SET NULL,
  title           VARCHAR(150) NOT NULL CHECK (length(btrim(title)) >= 1),
  note_ciphertext BYTEA CHECK (note_ciphertext IS NULL OR length(note_ciphertext) <= 65536),
  incident_at     TIMESTAMPTZ,
  location        GEOGRAPHY(Point,4326),
  reference_no    VARCHAR(20) NOT NULL UNIQUE DEFAULT ('EV-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('evidence_reference_seq')::text, 6, '0')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at      TIMESTAMPTZ
);
CREATE INDEX ix_evidence_user   ON evidence_items (user_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX ix_evidence_report ON evidence_items (report_id) WHERE report_id IS NOT NULL;
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON evidence_items FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();

CREATE TABLE evidence_files (
  file_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  evidence_id        UUID NOT NULL REFERENCES evidence_items(evidence_id) ON DELETE CASCADE,
  storage_key        VARCHAR(255) NOT NULL,
  mime_type          VARCHAR(50)  NOT NULL,
  size_bytes         INT NOT NULL CHECK (size_bytes > 0),
  sha256             CHAR(64) NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  encryption_key_ref VARCHAR(100),
  uploaded_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_evidence_files_item ON evidence_files (evidence_id);
