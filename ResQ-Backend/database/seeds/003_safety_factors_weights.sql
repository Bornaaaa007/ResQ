-- Proposed starting values from blueprint 8.1; configurable and testable, not facts.
INSERT INTO safety_factors (code, name, description) VALUES
  ('PEDESTRIAN_ACTIVITY','Pedestrian activity','Open activity places near the segment'), ('LIGHTING','Street lighting','Mapped lighting; unknown is neutral'),
  ('NEARBY_BUSINESSES','Nearby businesses','Businesses open in this time band'), ('HISTORICAL_REPORTS','Historical reports','Verified reports older than 30 days'),
  ('PUBLIC_PROXIMITY','Proximity to help','Distance to verified help places'), ('ROAD_TYPE','Road type','Typical activity of this road class'),
  ('RECENT_REPORTS','Recent reports','Reports in the last 30 days'), ('OTHER_CONTEXT','Other context','Reserved; unused in phase 1')
ON CONFLICT (code) DO NOTHING;

INSERT INTO safety_weight_configs (name, version, is_active) VALUES ('default', 1, true) ON CONFLICT (name, version) DO NOTHING;

INSERT INTO safety_weight_config_items (config_id, factor_id, weight)
SELECT c.config_id, f.factor_id, w.weight
FROM (VALUES ('PEDESTRIAN_ACTIVITY',20),('LIGHTING',15),('NEARBY_BUSINESSES',15),('HISTORICAL_REPORTS',15),
             ('PUBLIC_PROXIMITY',10),('ROAD_TYPE',10),('RECENT_REPORTS',10),('OTHER_CONTEXT',5)) AS w(code, weight)
JOIN safety_factors f ON f.code = w.code
JOIN safety_weight_configs c ON c.name = 'default' AND c.version = 1
ON CONFLICT DO NOTHING;
