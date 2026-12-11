-- Idempotent. Blueprint 10.3 capability matrix. "Own data" needs no permission row (enforced by RLS).
INSERT INTO roles (code, description) VALUES
  ('USER','Every registered account'), ('RESPONDER','Verified community responder'), ('PARTNER','Safe Haven partner'),
  ('MODERATOR','Reviews reports and abuse flags'), ('ADMIN','Platform administration')
ON CONFLICT (code) DO NOTHING;

INSERT INTO permissions (code, description) VALUES
  ('report.review','Move a report into review'), ('report.verify','Verify a report'), ('report.reject','Reject / mark duplicate'),
  ('flag.handle','Resolve abuse flags'), ('partner.approve','Approve Safe Haven partners'), ('responder.approve','Approve responders'),
  ('place.manage','Create and verify places'), ('config.manage','Manage safety weight configurations'),
  ('user.suspend','View and suspend accounts'), ('role.grant','Grant and revoke roles'), ('stats.view','View aggregated statistics'),
  ('audit.view','Read the audit log'), ('resource.manage','Manage safety resources (extra: not in blueprint table)')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.role_id, p.permission_id FROM roles r JOIN permissions p ON
  (r.code = 'MODERATOR' AND p.code IN ('report.review','report.verify','report.reject','flag.handle','stats.view'))
  OR (r.code = 'ADMIN')
ON CONFLICT DO NOTHING;
