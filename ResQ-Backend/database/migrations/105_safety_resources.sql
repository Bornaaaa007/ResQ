-- 105_safety_resources.sql  (M9)
CREATE TABLE safety_resources (
  resource_id   INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  resource_type VARCHAR(16) NOT NULL CHECK (resource_type IN ('ARTICLE','HELPLINE','REPORT_CHANNEL','INSTRUCTION')),
  topic         VARCHAR(40),
  title_en      VARCHAR(150) NOT NULL,
  title_bn      VARCHAR(150) NOT NULL,
  body_en       TEXT,
  body_bn       TEXT,
  contact_phone VARCHAR(30),
  url           VARCHAR(255),
  is_offline_cached BOOLEAN NOT NULL DEFAULT false,
  is_published  BOOLEAN NOT NULL DEFAULT false,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_resources_pub ON safety_resources (resource_type, topic) WHERE is_published;
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON safety_resources FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();

-- Retention (blueprint 10.4). Run daily by the scheduler (privileged connection). Returns the row counts.
CREATE FUNCTION fn_purge_expired() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE a INT; b INT; c INT; d INT; e INT; f INT;
BEGIN
  DELETE FROM location_share_links WHERE COALESCE(revoked_at, expires_at) < now() - interval '7 days';          GET DIAGNOSTICS a = ROW_COUNT;
  DELETE FROM route_options r WHERE r.created_at < now() - interval '30 days'
    AND NOT EXISTS (SELECT 1 FROM journeys j WHERE j.route_option_id = r.route_option_id);                      GET DIAGNOSTICS b = ROW_COUNT;
  DELETE FROM auth_sessions WHERE expires_at < now() - interval '30 days';                                        GET DIAGNOSTICS c = ROW_COUNT;
  DELETE FROM notifications WHERE expires_at < now();                                                             GET DIAGNOSTICS d = ROW_COUNT;
  DELETE FROM location_pings p WHERE p.journey_id IN (SELECT journey_id FROM journeys WHERE ended_at < now() - interval '24 hours'
                                                       OR (status IN ('COMPLETED','CANCELLED') AND COALESCE(arrived_at, created_at) < now() - interval '24 hours'));
  GET DIAGNOSTICS e = ROW_COUNT;
  DELETE FROM location_pings p WHERE p.sos_id IN (SELECT sos_id FROM sos_events WHERE resolved_at < now() - interval '90 days'
                                                   OR cancelled_at < now() - interval '90 days');               GET DIAGNOSTICS f = ROW_COUNT;
  PERFORM fn_ensure_ping_partition((now() + interval '1 month')::date);
  PERFORM fn_ensure_ping_partition((now() + interval '2 months')::date);
  RETURN jsonb_build_object('shareLinks', a, 'routeOptions', b, 'sessions', c, 'notifications', d, 'journeyPings', e, 'sosPings', f);
END $$;
