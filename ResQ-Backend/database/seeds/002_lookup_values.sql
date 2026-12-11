INSERT INTO relationship_types (code, name_en, name_bn) VALUES
  ('PARENT','Parent','অভিভাবক'), ('SIBLING','Sibling','ভাইবোন'), ('GUARDIAN','Guardian','গার্ডিয়ান'), ('FRIEND','Friend','বন্ধু'),
  ('SPOUSE','Spouse','স্বামী/স্ত্রী'), ('RELATIVE','Relative','আত্মীয়'), ('ROOMMATE','Roommate','রুমমেট'), ('OTHER','Other','অন্যান্য')
ON CONFLICT (code) DO NOTHING;

-- BUTTON = hold-to-send already is the confirmation, so no extra countdown; SHAKE needs one (accidental shakes).
INSERT INTO sos_trigger_types (code, requires_countdown, description) VALUES
  ('BUTTON', false, 'Hold-to-send SOS button'), ('SHAKE', true, 'Shake-to-SOS, cancellable countdown'),
  ('JOURNEY_TIMEOUT', false, 'Raised automatically when a journey is not confirmed safe')
ON CONFLICT (code) DO NOTHING;

INSERT INTO road_types (code, name, base_activity_factor) VALUES
  ('MAIN_ROAD','Main road',0.90), ('SECONDARY','Secondary road',0.70), ('RESIDENTIAL','Residential street',0.50),
  ('LANE','Lane / alley',0.30), ('FOOTPATH','Footpath',0.40)
ON CONFLICT (code) DO NOTHING;

INSERT INTO time_bands (code, start_time, end_time) VALUES
  ('LATE_NIGHT','00:00','05:00'), ('MORNING','05:00','11:00'), ('DAY','11:00','17:00'), ('EVENING','17:00','21:00'), ('NIGHT','21:00','24:00')
ON CONFLICT (code) DO NOTHING;

INSERT INTO place_categories (code, name_en, name_bn, kind) VALUES
  ('POLICE','Police station','থানা','HELP'), ('HOSPITAL','Hospital','হাসপাতাল','HELP'), ('FIRE_STATION','Fire station','ফায়ার স্টেশন','HELP'),
  ('PHARMACY','Pharmacy','ফার্মেসি','HELP'), ('CAMPUS','Campus security','ক্যাম্পাস','HELP'), ('SECURITY_BOOTH','Security booth','সিকিউরিটি বুথ','HELP'),
  ('SAFE_HAVEN','Verified safe place','নিরাপদ স্থান','HELP'),
  ('SHOP','Shop','দোকান','ACTIVITY'), ('RESTAURANT','Restaurant','রেস্টুরেন্ট','ACTIVITY'), ('BUS_STOP','Bus stop','বাস স্টপ','ACTIVITY')
ON CONFLICT (code) DO NOTHING;

-- Blueprint categories + four the existing UI offers (ACCIDENT, THEFT, ROAD_HAZARD, UNSAFE_AREA).
-- Cyber harassment must never move a road score (affects_safety_score = false).
INSERT INTO incident_categories (code, name_en, name_bn, default_severity, affects_safety_score, is_location_based) VALUES
  ('HARASSMENT','Harassment','হয়রানি',4,true,true), ('THREAT','Threat','হুমকি',5,true,true),
  ('UNSAFE_ROAD','Unsafe road','অনিরাপদ সড়ক',3,true,true), ('SUSPICIOUS_ACTIVITY','Suspicious activity','সন্দেহজনক কার্যকলাপ',3,true,true),
  ('POOR_LIGHTING','Poor lighting','অপর্যাপ্ত আলো',2,true,true), ('ISOLATED_AREA','Isolated area','নির্জন এলাকা',2,true,true),
  ('CYBER_HARASSMENT','Cyber harassment','সাইবার হয়রানি',3,false,false), ('STALKING','Stalking','পিছু নেওয়া',4,true,true),
  ('UNSAFE_AREA','Unsafe area','অনিরাপদ এলাকা',3,true,true), ('ACCIDENT','Accident','দুর্ঘটনা',3,false,true),
  ('THEFT','Theft','চুরি',3,true,true), ('ROAD_HAZARD','Road hazard','সড়কের বিপদ',2,false,true),
  ('OTHER','Other','অন্যান্য',2,false,false)
ON CONFLICT (code) DO NOTHING;
