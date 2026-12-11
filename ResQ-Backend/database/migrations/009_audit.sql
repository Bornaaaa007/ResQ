-- 009_audit.sql  (M10)
CREATE TABLE audit_logs (
  audit_id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id TEXT REFERENCES users(user_id) ON DELETE SET NULL,
  action        VARCHAR(60) NOT NULL,
  entity_type   VARCHAR(40) NOT NULL,
  entity_id     VARCHAR(64) NOT NULL,
  ip_address    INET,
  details       JSONB,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- trg_audit_immutable: append-only. (Privileges are also revoked in 106.)
CREATE FUNCTION fn_audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- ON DELETE SET NULL on actor_user_id (account anonymisation) is the only permitted change.
  IF TG_OP = 'UPDATE' AND NEW.actor_user_id IS NULL AND OLD.actor_user_id IS NOT NULL
     AND (NEW.audit_id, NEW.action, NEW.entity_type, NEW.entity_id, NEW.created_at)
         IS NOT DISTINCT FROM (OLD.audit_id, OLD.action, OLD.entity_type, OLD.entity_id, OLD.created_at)
     AND pg_trigger_depth() > 1 THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'audit_logs is append-only (% blocked)', TG_OP USING ERRCODE = '42501';
END $$;
CREATE TRIGGER trg_audit_immutable BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION fn_audit_immutable();
CREATE TRIGGER trg_audit_no_truncate BEFORE TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION fn_audit_immutable();
