-- DEVELOPMENT ONLY (npm run db:seed:dev). Synthetic: no real users, no real facilities, no real phone numbers.
-- Names carry "(synthetic)" and is_synthetic = true so the app labels them. Never run in production.
WITH data(name, cat, lat, lng, addr, phone, h24, details) AS (VALUES
  ('Sample Police Desk (synthetic)','POLICE', 23.7490, 90.3720, 'Synthetic address A, Dhanmondi', '000-0000001', true,
    '{"highlights":["24-hour desk"],"services":[{"title":"Walk-in Desk","text":"Synthetic sample entry","icon":"headphones"}],"safeguards":["Sample data"]}'::jsonb),
  ('Sample Hospital ER (synthetic)','HOSPITAL', 23.7430, 90.3790, 'Synthetic address B, Dhanmondi', '000-0000002', true,
    '{"highlights":["Emergency unit (sample)"],"services":[{"title":"Emergency Unit","text":"Synthetic sample entry","icon":"activity"}],"safeguards":["Sample data"]}'::jsonb),
  ('Sample Safe Pharmacy (synthetic)','SAFE_HAVEN', 23.7452, 90.3755, 'Synthetic address C, Dhanmondi', '000-0000003', false,
    '{"highlights":["Staffed late (sample)"],"services":[{"title":"Refuge Point","text":"Synthetic sample entry","icon":"home"}],"safeguards":["Sample data"]}'::jsonb),
  ('Sample Safe Cafe (synthetic)','SAFE_HAVEN', 23.7470, 90.3731, 'Synthetic address D, Dhanmondi', '000-0000004', false,
    '{"highlights":["Visible from walkway (sample)"],"services":[{"title":"Refuge Point","text":"Synthetic sample entry","icon":"coffee"}],"safeguards":["Sample data"]}'::jsonb),
  ('Sample Corner Shop (synthetic)','SHOP', 23.7458, 90.3748, 'Synthetic address E', NULL, false, '{}'::jsonb)
)
INSERT INTO places (category_id, name, location, address, phone, is_24h, verification_status, verified_at, source, details, is_synthetic)
SELECT c.category_id, d.name, ST_SetSRID(ST_MakePoint(d.lng, d.lat), 4326)::geography, d.addr, d.phone, d.h24,
       'VERIFIED', now(), 'MANUAL', d.details, true
FROM data d JOIN place_categories c ON c.code = d.cat
WHERE NOT EXISTS (SELECT 1 FROM places p WHERE p.name = d.name);

INSERT INTO place_opening_hours (place_id, day_of_week, open_time, close_time)
SELECT p.place_id, dow, '08:00', '24:00' FROM places p CROSS JOIN generate_series(0,6) dow
WHERE p.is_synthetic AND NOT p.is_24h
ON CONFLICT DO NOTHING;

-- two synthetic road segments for exercising the scoring job
INSERT INTO road_nodes (osm_node_id, location) SELECT NULL, ST_SetSRID(ST_MakePoint(x, y), 4326)::geography
FROM (VALUES (90.3740, 23.7450), (90.3760, 23.7450), (90.3760, 23.7470)) v(x, y)
WHERE NOT EXISTS (SELECT 1 FROM road_nodes);
INSERT INTO road_segments (start_node_id, end_node_id, geometry, length_m, road_type_id, name)
SELECT n1.node_id, n2.node_id, ST_MakeLine(n1.location::geometry, n2.location::geometry)::geography,
       ST_Distance(n1.location, n2.location), (SELECT road_type_id FROM road_types WHERE code = 'RESIDENTIAL'), s.nm
FROM (VALUES (1, 2, 'Synthetic Road 1'), (2, 3, 'Synthetic Road 2')) s(a, b, nm)
JOIN LATERAL (SELECT * FROM road_nodes ORDER BY node_id OFFSET s.a - 1 LIMIT 1) n1 ON true
JOIN LATERAL (SELECT * FROM road_nodes ORDER BY node_id OFFSET s.b - 1 LIMIT 1) n2 ON true
WHERE NOT EXISTS (SELECT 1 FROM road_segments);
