# Data dictionary (generated from the live schema)

Types are PostgreSQL types. `user_id` columns are **TEXT = Firebase UID**. Regenerate with `node scripts/gen-schema-docs.js`.

## M1 Access & Identity

### users

| Column | Type | Null | Default |
|---|---|---|---|
| user_id | text | NO |  |
| full_name | character varying(120) | NO |  |
| phone | character varying(20) | yes |  |
| email | character varying(150) | yes |  |
| preferred_language | character(2) | NO | 'bn'::bpchar |
| phone_verified_at | timestamp with time zone | yes |  |
| avatar_url | character varying(255) | yes |  |
| identity_mode | character varying(10) | NO | 'ANONYMOUS'::character varying |
| anonymous_label | character varying(40) | yes |  |
| onboarding_completed_at | timestamp with time zone | yes |  |
| account_status | character varying(10) | NO | 'ACTIVE'::character varying |
| created_at | timestamp with time zone | NO | now() |
| updated_at | timestamp with time zone | NO | now() |
| deleted_at | timestamp with time zone | yes |  |

**Constraints**

- CHECK: `CHECK (((account_status)::text = ANY ((ARRAY['ACTIVE'::character varying, 'SUSPENDED'::character varying, 'DELETED'::character varying])::text[])))`
- CHECK: `CHECK (((phone_verified_at IS NULL) OR (phone IS NOT NULL)))`
- CHECK: `CHECK (((email)::text ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'::text))`
- CHECK: `CHECK ((length(btrim((full_name)::text)) >= 2))`
- CHECK: `CHECK (((identity_mode)::text = ANY ((ARRAY['FIRST_NAME'::character varying, 'ANONYMOUS'::character varying])::text[])))`
- CHECK: `CHECK (((phone)::text ~ '^\+[1-9][0-9]{6,14}$'::text))`
- CHECK: `CHECK ((preferred_language = ANY (ARRAY['bn'::bpchar, 'en'::bpchar])))`
- CHECK: `CHECK (((length(user_id) >= 1) AND (length(user_id) <= 128)))`
- PK: `PRIMARY KEY (user_id)`

**Indexes**

- `CREATE UNIQUE INDEX ux_users_email ON users USING btree (lower((email)::text)) WHERE (email IS NOT NULL)`
- `CREATE UNIQUE INDEX ux_users_phone_verified ON users USING btree (phone) WHERE (phone_verified_at IS NOT NULL)`

### roles

| Column | Type | Null | Default |
|---|---|---|---|
| role_id | smallint | NO |  |
| code | character varying(20) | NO |  |
| description | character varying(200) | yes |  |

**Constraints**

- PK: `PRIMARY KEY (role_id)`
- UNIQUE: `UNIQUE (code)`

### permissions

| Column | Type | Null | Default |
|---|---|---|---|
| permission_id | smallint | NO |  |
| code | character varying(50) | NO |  |
| description | character varying(200) | yes |  |

**Constraints**

- PK: `PRIMARY KEY (permission_id)`
- UNIQUE: `UNIQUE (code)`

### role_permissions

| Column | Type | Null | Default |
|---|---|---|---|
| role_id | smallint | NO |  |
| permission_id | smallint | NO |  |

**Constraints**

- FK: `FOREIGN KEY (permission_id) REFERENCES permissions(permission_id) ON DELETE CASCADE`
- FK: `FOREIGN KEY (role_id) REFERENCES roles(role_id) ON DELETE CASCADE`
- PK: `PRIMARY KEY (role_id, permission_id)`

**Indexes**

- `CREATE INDEX ix_role_perm_perm ON role_permissions USING btree (permission_id)`

### user_roles

| Column | Type | Null | Default |
|---|---|---|---|
| user_id | text | NO |  |
| role_id | smallint | NO |  |
| granted_by | text | yes |  |
| granted_at | timestamp with time zone | NO | now() |

**Constraints**

- FK: `FOREIGN KEY (granted_by) REFERENCES users(user_id) ON DELETE SET NULL`
- FK: `FOREIGN KEY (role_id) REFERENCES roles(role_id) ON DELETE RESTRICT`
- FK: `FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE`
- PK: `PRIMARY KEY (user_id, role_id)`

**Indexes**

- `CREATE INDEX ix_user_roles_granter ON user_roles USING btree (granted_by) WHERE (granted_by IS NOT NULL)`
- `CREATE INDEX ix_user_roles_role ON user_roles USING btree (role_id)`

### user_settings

| Column | Type | Null | Default |
|---|---|---|---|
| user_id | text | NO |  |
| shake_enabled | boolean | NO | true |
| shake_sensitivity | smallint | NO | 3 |
| shake_count_required | smallint | NO | 4 |
| sos_countdown_seconds | smallint | NO | 5 |
| notify_push | boolean | NO | true |
| notify_sms | boolean | NO | true |
| default_share_minutes | integer | NO | 120 |
| auto_low_power_pct | smallint | NO | 15 |
| high_contrast | boolean | NO | false |
| voice_guidance | boolean | NO | false |
| discreet_mode | boolean | NO | false |
| share_location_on_journey | boolean | NO | true |
| updated_at | timestamp with time zone | NO | now() |

**Constraints**

- CHECK: `CHECK (((auto_low_power_pct >= 0) AND (auto_low_power_pct <= 100)))`
- CHECK: `CHECK (((default_share_minutes >= 5) AND (default_share_minutes <= 1440)))`
- CHECK: `CHECK (((shake_count_required >= 3) AND (shake_count_required <= 6)))`
- CHECK: `CHECK (((shake_sensitivity >= 1) AND (shake_sensitivity <= 5)))`
- CHECK: `CHECK (((sos_countdown_seconds >= 3) AND (sos_countdown_seconds <= 15)))`
- FK: `FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE`
- PK: `PRIMARY KEY (user_id)`

### devices

| Column | Type | Null | Default |
|---|---|---|---|
| device_id | uuid | NO | gen_random_uuid() |
| user_id | text | NO |  |
| platform | character varying(10) | NO |  |
| push_token | character varying(255) | NO |  |
| app_version | character varying(20) | yes |  |
| last_seen_at | timestamp with time zone | yes |  |
| created_at | timestamp with time zone | NO | now() |
| revoked_at | timestamp with time zone | yes |  |

**Constraints**

- CHECK: `CHECK (((platform)::text = ANY ((ARRAY['ANDROID'::character varying, 'IOS'::character varying])::text[])))`
- FK: `FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE`
- PK: `PRIMARY KEY (device_id)`
- UNIQUE: `UNIQUE (push_token)`

**Indexes**

- `CREATE INDEX ix_devices_user ON devices USING btree (user_id)`

### auth_sessions

| Column | Type | Null | Default |
|---|---|---|---|
| session_id | uuid | NO | gen_random_uuid() |
| user_id | text | NO |  |
| device_id | uuid | yes |  |
| issued_at | timestamp with time zone | NO | now() |
| expires_at | timestamp with time zone | NO |  |
| revoked_at | timestamp with time zone | yes |  |
| ip_address | inet | yes |  |
| user_agent | character varying(200) | yes |  |

**Constraints**

- CHECK: `CHECK ((expires_at > issued_at))`
- FK: `FOREIGN KEY (device_id) REFERENCES devices(device_id) ON DELETE SET NULL`
- FK: `FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE`
- PK: `PRIMARY KEY (session_id)`

**Indexes**

- `CREATE INDEX ix_sessions_device ON auth_sessions USING btree (device_id) WHERE (device_id IS NOT NULL)`
- `CREATE INDEX ix_sessions_expiry ON auth_sessions USING btree (expires_at)`
- `CREATE INDEX ix_sessions_user ON auth_sessions USING btree (user_id, issued_at DESC)`

## M2 Trusted Circle

### relationship_types

| Column | Type | Null | Default |
|---|---|---|---|
| relationship_type_id | smallint | NO |  |
| code | character varying(20) | NO |  |
| name_en | character varying(50) | NO |  |
| name_bn | character varying(50) | NO |  |

**Constraints**

- PK: `PRIMARY KEY (relationship_type_id)`
- UNIQUE: `UNIQUE (code)`

### emergency_contacts

| Column | Type | Null | Default |
|---|---|---|---|
| contact_id | uuid | NO | gen_random_uuid() |
| user_id | text | NO |  |
| contact_name | character varying(120) | NO |  |
| phone | character varying(20) | NO |  |
| relationship_type_id | smallint | NO |  |
| relation_label | character varying(40) | NO | ''::character varying |
| circle_role | character varying(12) | NO | 'Co-responder'::character varying |
| priority | smallint | NO |  |
| notify_sms | boolean | NO | true |
| can_view_live_location | boolean | NO | true |
| consent_status | character varying(10) | NO | 'PENDING'::character varying |
| created_at | timestamp with time zone | NO | now() |
| updated_at | timestamp with time zone | NO | now() |
| deleted_at | timestamp with time zone | yes |  |

**Constraints**

- CHECK: `CHECK (((circle_role)::text = ANY ((ARRAY['Primary'::character varying, 'Co-responder'::character varying, 'Guardian'::character varying])::text[])))`
- CHECK: `CHECK (((consent_status)::text = ANY ((ARRAY['PENDING'::character varying, 'ACCEPTED'::character varying, 'DECLINED'::character varying])::text[])))`
- CHECK: `CHECK ((length(btrim((contact_name)::text)) >= 2))`
- CHECK: `CHECK (((phone)::text ~ '^\+[1-9][0-9]{6,14}$'::text))`
- CHECK: `CHECK (((priority >= 1) AND (priority <= 20)))`
- FK: `FOREIGN KEY (relationship_type_id) REFERENCES relationship_types(relationship_type_id) ON DELETE RESTRICT`
- FK: `FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE`
- PK: `PRIMARY KEY (contact_id)`

**Indexes**

- `CREATE INDEX ix_contacts_reltype ON emergency_contacts USING btree (relationship_type_id)`
- `CREATE INDEX ix_contacts_user_prio ON emergency_contacts USING btree (user_id, priority)`
- `CREATE UNIQUE INDEX ux_contacts_user_phone ON emergency_contacts USING btree (user_id, phone) WHERE (deleted_at IS NULL)`

## M3 Emergency & Live Location

### sos_trigger_types

| Column | Type | Null | Default |
|---|---|---|---|
| trigger_type_id | smallint | NO |  |
| code | character varying(20) | NO |  |
| requires_countdown | boolean | NO |  |
| description | character varying(200) | yes |  |

**Constraints**

- PK: `PRIMARY KEY (trigger_type_id)`
- UNIQUE: `UNIQUE (code)`

### sos_events

| Column | Type | Null | Default |
|---|---|---|---|
| sos_id | uuid | NO | gen_random_uuid() |
| user_id | text | NO |  |
| trigger_type_id | smallint | NO |  |
| status | character varying(12) | NO |  |
| triggered_at | timestamp with time zone | NO | now() |
| activated_at | timestamp with time zone | yes |  |
| cancelled_at | timestamp with time zone | yes |  |
| resolved_at | timestamp with time zone | yes |  |
| start_location | extensions.geography(Point,4326) | yes |  |
| start_accuracy_m | real | yes |  |
| battery_pct | smallint | yes |  |
| was_offline | boolean | NO | false |
| client_event_id | uuid | NO |  |
| resolution_note | character varying(255) | yes |  |
| reference_no | character varying(20) | NO |  |
| journey_id | uuid | yes |  |

**Constraints**

- CHECK: `CHECK (((battery_pct IS NULL) OR ((battery_pct >= 0) AND (battery_pct <= 100))))`
- CHECK: `CHECK ((((status)::text <> 'ACTIVE'::text) OR (activated_at IS NOT NULL)))`
- CHECK: `CHECK ((((status)::text <> 'RESOLVED'::text) OR (resolved_at IS NOT NULL)))`
- CHECK: `CHECK ((((status)::text <> 'CANCELLED'::text) OR (cancelled_at IS NOT NULL)))`
- CHECK: `CHECK (((start_accuracy_m IS NULL) OR (start_accuracy_m >= (0)::double precision)))`
- CHECK: `CHECK (((status)::text = ANY ((ARRAY['COUNTDOWN'::character varying, 'ACTIVE'::character varying, 'CANCELLED'::character varying, 'RESOLVED'::character varying, 'FALSE_ALARM'::character varying])::text[])))`
- FK: `FOREIGN KEY (journey_id) REFERENCES journeys(journey_id) ON DELETE SET NULL`
- FK: `FOREIGN KEY (trigger_type_id) REFERENCES sos_trigger_types(trigger_type_id) ON DELETE RESTRICT`
- FK: `FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE RESTRICT`
- PK: `PRIMARY KEY (sos_id)`
- UNIQUE: `UNIQUE (client_event_id)`
- UNIQUE: `UNIQUE (reference_no)`

**Indexes**

- `CREATE INDEX ix_sos_journey ON sos_events USING btree (journey_id) WHERE (journey_id IS NOT NULL)`
- `CREATE INDEX ix_sos_trigger_type ON sos_events USING btree (trigger_type_id)`
- `CREATE INDEX ix_sos_user_history ON sos_events USING btree (user_id, triggered_at DESC)`
- `CREATE UNIQUE INDEX ux_sos_one_open_per_user ON sos_events USING btree (user_id) WHERE ((status)::text = ANY ((ARRAY['COUNTDOWN'::character varying, 'ACTIVE'::character varying])::text[]))`

### sos_notifications

| Column | Type | Null | Default |
|---|---|---|---|
| notification_id | bigint | NO |  |
| sos_id | uuid | NO |  |
| level | smallint | NO |  |
| contact_id | uuid | yes |  |
| responder_user_id | text | yes |  |
| channel | character varying(8) | NO |  |
| delivery_status | character varying(12) | NO | 'QUEUED'::character varying |
| response_status | character varying(12) | NO | 'NONE'::character varying |
| sent_at | timestamp with time zone | yes |  |
| responded_at | timestamp with time zone | yes |  |
| provider_ref | character varying(100) | yes |  |

**Constraints**

- CHECK: `CHECK (((channel)::text = ANY ((ARRAY['PUSH'::character varying, 'SMS'::character varying, 'CALL'::character varying])::text[])))`
- CHECK: `CHECK ((num_nonnulls(contact_id, responder_user_id) <= 1))`
- CHECK: `CHECK (((delivery_status)::text = ANY ((ARRAY['QUEUED'::character varying, 'SENT'::character varying, 'DELIVERED'::character varying, 'FAILED'::character varying])::text[])))`
- CHECK: `CHECK (((level >= 1) AND (level <= 3)))`
- CHECK: `CHECK (((response_status)::text = ANY ((ARRAY['NONE'::character varying, 'ACKNOWLEDGED'::character varying, 'ACCEPTED'::character varying, 'DECLINED'::character varying, 'ARRIVED'::character varying])::text[])))`
- FK: `FOREIGN KEY (contact_id) REFERENCES emergency_contacts(contact_id) ON DELETE SET NULL`
- FK: `FOREIGN KEY (responder_user_id) REFERENCES users(user_id) ON DELETE RESTRICT`
- FK: `FOREIGN KEY (sos_id) REFERENCES sos_events(sos_id) ON DELETE CASCADE`
- PK: `PRIMARY KEY (notification_id)`

**Indexes**

- `CREATE INDEX ix_sosn_contact ON sos_notifications USING btree (contact_id) WHERE (contact_id IS NOT NULL)`
- `CREATE INDEX ix_sosn_responder ON sos_notifications USING btree (responder_user_id, sent_at DESC) WHERE (responder_user_id IS NOT NULL)`
- `CREATE INDEX ix_sosn_sos ON sos_notifications USING btree (sos_id)`

### location_pings

| Column | Type | Null | Default |
|---|---|---|---|
| ping_id | bigint | NO | nextval('location_pings_ping_id_seq'::regclass) |
| recorded_at | timestamp with time zone | NO |  |
| user_id | text | NO |  |
| sos_id | uuid | yes |  |
| location | extensions.geography(Point,4326) | NO |  |
| accuracy_m | real | yes |  |
| speed_mps | real | yes |  |
| battery_pct | smallint | yes |  |
| received_at | timestamp with time zone | NO | now() |
| journey_id | uuid | yes |  |

**Constraints**

- CHECK: `CHECK ((num_nonnulls(sos_id, journey_id) >= 1))`
- CHECK: `CHECK (((accuracy_m IS NULL) OR (accuracy_m >= (0)::double precision)))`
- CHECK: `CHECK (((battery_pct IS NULL) OR ((battery_pct >= 0) AND (battery_pct <= 100))))`
- CHECK: `CHECK (((speed_mps IS NULL) OR (speed_mps >= (0)::double precision)))`
- FK: `FOREIGN KEY (journey_id) REFERENCES journeys(journey_id) ON DELETE SET NULL`
- FK: `FOREIGN KEY (sos_id) REFERENCES sos_events(sos_id) ON DELETE SET NULL`
- FK: `FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE RESTRICT`
- PK: `PRIMARY KEY (ping_id, recorded_at)`

**Indexes**

- `CREATE INDEX ix_pings_geo ON ONLY location_pings USING gist (location)`
- `CREATE INDEX ix_pings_journey ON ONLY location_pings USING btree (journey_id) WHERE (journey_id IS NOT NULL)`
- `CREATE INDEX ix_pings_sos ON ONLY location_pings USING btree (sos_id) WHERE (sos_id IS NOT NULL)`
- `CREATE INDEX ix_pings_user_time ON ONLY location_pings USING btree (user_id, recorded_at DESC)`

### location_share_links

| Column | Type | Null | Default |
|---|---|---|---|
| link_id | uuid | NO | gen_random_uuid() |
| user_id | text | NO |  |
| contact_id | uuid | NO |  |
| sos_id | uuid | yes |  |
| token_hash | character(64) | NO |  |
| expires_at | timestamp with time zone | NO |  |
| revoked_at | timestamp with time zone | yes |  |
| last_viewed_at | timestamp with time zone | yes |  |
| view_count | integer | NO | 0 |
| created_at | timestamp with time zone | NO | now() |
| journey_id | uuid | yes |  |

**Constraints**

- CHECK: `CHECK ((num_nonnulls(sos_id, journey_id) = 1))`
- CHECK: `CHECK ((expires_at > created_at))`
- FK: `FOREIGN KEY (contact_id) REFERENCES emergency_contacts(contact_id) ON DELETE CASCADE`
- FK: `FOREIGN KEY (journey_id) REFERENCES journeys(journey_id) ON DELETE CASCADE`
- FK: `FOREIGN KEY (sos_id) REFERENCES sos_events(sos_id) ON DELETE CASCADE`
- FK: `FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE`
- PK: `PRIMARY KEY (link_id)`
- UNIQUE: `UNIQUE (token_hash)`

**Indexes**

- `CREATE INDEX ix_links_contact ON location_share_links USING btree (contact_id)`
- `CREATE INDEX ix_links_expiry ON location_share_links USING btree (expires_at) WHERE (revoked_at IS NULL)`
- `CREATE INDEX ix_links_journey ON location_share_links USING btree (journey_id) WHERE (journey_id IS NOT NULL)`
- `CREATE INDEX ix_links_sos ON location_share_links USING btree (sos_id) WHERE (sos_id IS NOT NULL)`
- `CREATE INDEX ix_links_user ON location_share_links USING btree (user_id)`

## M4 Journey Guardian

### journeys

| Column | Type | Null | Default |
|---|---|---|---|
| journey_id | uuid | NO | gen_random_uuid() |
| user_id | text | NO |  |
| origin_label | character varying(150) | yes |  |
| destination_label | character varying(150) | NO |  |
| origin | extensions.geography(Point,4326) | yes |  |
| destination | extensions.geography(Point,4326) | yes |  |
| route_option_id | uuid | yes |  |
| route_pref | character varying(10) | yes |  |
| status | character varying(12) | NO | 'PLANNED'::character varying |
| started_at | timestamp with time zone | yes |  |
| expected_arrival_at | timestamp with time zone | NO |  |
| grace_minutes | smallint | NO | 10 |
| arrived_at | timestamp with time zone | yes |  |
| ended_at | timestamp with time zone | yes |  |
| created_at | timestamp with time zone | NO | now() |

**Constraints**

- CHECK: `CHECK (((started_at IS NULL) OR (expected_arrival_at > started_at)))`
- CHECK: `CHECK ((((status)::text <> 'COMPLETED'::text) OR (arrived_at IS NOT NULL)))`
- CHECK: `CHECK ((length(btrim((destination_label)::text)) >= 2))`
- CHECK: `CHECK (((grace_minutes >= 0) AND (grace_minutes <= 120)))`
- CHECK: `CHECK (((route_pref)::text = ANY ((ARRAY['SAFER'::character varying, 'FASTEST'::character varying])::text[])))`
- CHECK: `CHECK (((status)::text = ANY ((ARRAY['PLANNED'::character varying, 'ACTIVE'::character varying, 'COMPLETED'::character varying, 'OVERDUE'::character varying, 'ESCALATED'::character varying, 'CANCELLED'::character varying])::text[])))`
- FK: `FOREIGN KEY (route_option_id) REFERENCES route_options(route_option_id) ON DELETE SET NULL`
- FK: `FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE RESTRICT`
- PK: `PRIMARY KEY (journey_id)`

**Indexes**

- `CREATE INDEX ix_journeys_overdue ON journeys USING btree (expected_arrival_at) WHERE ((status)::text = 'ACTIVE'::text)`
- `CREATE INDEX ix_journeys_route ON journeys USING btree (route_option_id) WHERE (route_option_id IS NOT NULL)`
- `CREATE INDEX ix_journeys_user ON journeys USING btree (user_id, created_at DESC)`
- `CREATE UNIQUE INDEX ux_journeys_one_live_per_user ON journeys USING btree (user_id) WHERE ((status)::text = ANY ((ARRAY['ACTIVE'::character varying, 'OVERDUE'::character varying, 'ESCALATED'::character varying])::text[]))`

### journey_checkins

| Column | Type | Null | Default |
|---|---|---|---|
| checkin_id | bigint | NO |  |
| journey_id | uuid | NO |  |
| checkin_type | character varying(16) | NO |  |
| sent_at | timestamp with time zone | NO | now() |
| responded_at | timestamp with time zone | yes |  |
| note | character varying(120) | yes |  |

**Constraints**

- CHECK: `CHECK (((checkin_type)::text = ANY ((ARRAY['REMINDER'::character varying, 'SAFETY_PROMPT'::character varying, 'USER_CONFIRMED'::character varying, 'CONTACT_NOTIFIED'::character varying])::text[])))`
- FK: `FOREIGN KEY (journey_id) REFERENCES journeys(journey_id) ON DELETE CASCADE`
- PK: `PRIMARY KEY (checkin_id)`

**Indexes**

- `CREATE INDEX ix_checkins_journey ON journey_checkins USING btree (journey_id, sent_at DESC)`

## M5 Road Network & Safety Engine

### road_types

| Column | Type | Null | Default |
|---|---|---|---|
| road_type_id | smallint | NO |  |
| code | character varying(20) | NO |  |
| name | character varying(50) | NO |  |
| base_activity_factor | numeric(3,2) | NO | 0.5 |

**Constraints**

- CHECK: `CHECK (((base_activity_factor >= (0)::numeric) AND (base_activity_factor <= (1)::numeric)))`
- PK: `PRIMARY KEY (road_type_id)`
- UNIQUE: `UNIQUE (code)`

### road_nodes

| Column | Type | Null | Default |
|---|---|---|---|
| node_id | bigint | NO |  |
| osm_node_id | bigint | yes |  |
| location | extensions.geography(Point,4326) | NO |  |

**Constraints**

- PK: `PRIMARY KEY (node_id)`
- UNIQUE: `UNIQUE (osm_node_id)`

**Indexes**

- `CREATE INDEX ix_nodes_geo ON road_nodes USING gist (location)`

### road_segments

| Column | Type | Null | Default |
|---|---|---|---|
| segment_id | bigint | NO |  |
| osm_way_id | bigint | yes |  |
| start_node_id | bigint | NO |  |
| end_node_id | bigint | NO |  |
| geometry | extensions.geography(LineString,4326) | NO |  |
| length_m | real | NO |  |
| road_type_id | smallint | NO |  |
| name | character varying(150) | yes |  |
| name_bn | character varying(150) | yes |  |
| width_m | numeric(4,1) | yes |  |
| has_street_lighting | boolean | yes |  |
| is_one_way | boolean | NO | false |
| updated_at | timestamp with time zone | NO | now() |

**Constraints**

- CHECK: `CHECK ((start_node_id <> end_node_id))`
- CHECK: `CHECK ((length_m > (0)::double precision))`
- CHECK: `CHECK (((width_m IS NULL) OR (width_m > (0)::numeric)))`
- FK: `FOREIGN KEY (end_node_id) REFERENCES road_nodes(node_id) ON DELETE RESTRICT`
- FK: `FOREIGN KEY (road_type_id) REFERENCES road_types(road_type_id) ON DELETE RESTRICT`
- FK: `FOREIGN KEY (start_node_id) REFERENCES road_nodes(node_id) ON DELETE RESTRICT`
- PK: `PRIMARY KEY (segment_id)`

**Indexes**

- `CREATE INDEX ix_segments_end ON road_segments USING btree (end_node_id)`
- `CREATE INDEX ix_segments_geo ON road_segments USING gist (geometry)`
- `CREATE INDEX ix_segments_start ON road_segments USING btree (start_node_id)`
- `CREATE INDEX ix_segments_type ON road_segments USING btree (road_type_id)`

### time_bands

| Column | Type | Null | Default |
|---|---|---|---|
| time_band_id | smallint | NO |  |
| code | character varying(12) | NO |  |
| start_time | time without time zone | NO |  |
| end_time | time without time zone | NO |  |

**Constraints**

- CHECK: `CHECK ((start_time < end_time))`
- PK: `PRIMARY KEY (time_band_id)`
- UNIQUE: `UNIQUE (code)`

### safety_factors

| Column | Type | Null | Default |
|---|---|---|---|
| factor_id | smallint | NO |  |
| code | character varying(30) | NO |  |
| name | character varying(60) | NO |  |
| description | character varying(200) | yes |  |

**Constraints**

- PK: `PRIMARY KEY (factor_id)`
- UNIQUE: `UNIQUE (code)`

### safety_weight_configs

| Column | Type | Null | Default |
|---|---|---|---|
| config_id | smallint | NO |  |
| name | character varying(60) | NO |  |
| version | integer | NO |  |
| is_active | boolean | NO | false |
| created_by | text | yes |  |
| created_at | timestamp with time zone | NO | now() |

**Constraints**

- CHECK: `CHECK ((version > 0))`
- FK: `FOREIGN KEY (created_by) REFERENCES users(user_id) ON DELETE SET NULL`
- PK: `PRIMARY KEY (config_id)`
- UNIQUE: `UNIQUE (name, version)`

**Indexes**

- `CREATE INDEX ix_cfg_creator ON safety_weight_configs USING btree (created_by) WHERE (created_by IS NOT NULL)`
- `CREATE UNIQUE INDEX ux_weight_config_one_active ON safety_weight_configs USING btree (is_active) WHERE is_active`

### safety_weight_config_items

| Column | Type | Null | Default |
|---|---|---|---|
| config_id | smallint | NO |  |
| factor_id | smallint | NO |  |
| weight | numeric(5,2) | NO |  |

**Constraints**

- CHECK: `CHECK (((weight >= (0)::numeric) AND (weight <= (100)::numeric)))`
- FK: `FOREIGN KEY (config_id) REFERENCES safety_weight_configs(config_id) ON DELETE CASCADE`
- FK: `FOREIGN KEY (factor_id) REFERENCES safety_factors(factor_id) ON DELETE RESTRICT`
- PK: `PRIMARY KEY (config_id, factor_id)`
- t: `TRIGGER DEFERRABLE INITIALLY DEFERRED`

**Indexes**

- `CREATE INDEX ix_cfgitems_factor ON safety_weight_config_items USING btree (factor_id)`

### segment_safety_scores

| Column | Type | Null | Default |
|---|---|---|---|
| score_id | bigint | NO |  |
| segment_id | bigint | NO |  |
| time_band_id | smallint | NO |  |
| config_id | smallint | NO |  |
| safety_score | smallint | NO |  |
| data_confidence | numeric(3,2) | NO |  |
| computed_at | timestamp with time zone | NO | now() |

**Constraints**

- CHECK: `CHECK (((data_confidence >= (0)::numeric) AND (data_confidence <= (1)::numeric)))`
- CHECK: `CHECK (((safety_score >= 0) AND (safety_score <= 100)))`
- FK: `FOREIGN KEY (config_id) REFERENCES safety_weight_configs(config_id) ON DELETE RESTRICT`
- FK: `FOREIGN KEY (segment_id) REFERENCES road_segments(segment_id) ON DELETE CASCADE`
- FK: `FOREIGN KEY (time_band_id) REFERENCES time_bands(time_band_id) ON DELETE RESTRICT`
- PK: `PRIMARY KEY (score_id)`
- UNIQUE: `UNIQUE (segment_id, time_band_id, config_id)`

**Indexes**

- `CREATE INDEX ix_scores_band ON segment_safety_scores USING btree (time_band_id)`
- `CREATE INDEX ix_scores_config ON segment_safety_scores USING btree (config_id)`

### segment_score_factors

| Column | Type | Null | Default |
|---|---|---|---|
| score_id | bigint | NO |  |
| factor_id | smallint | NO |  |
| normalized_value | numeric(4,3) | NO |  |

**Constraints**

- CHECK: `CHECK (((normalized_value >= (0)::numeric) AND (normalized_value <= (1)::numeric)))`
- FK: `FOREIGN KEY (factor_id) REFERENCES safety_factors(factor_id) ON DELETE RESTRICT`
- FK: `FOREIGN KEY (score_id) REFERENCES segment_safety_scores(score_id) ON DELETE CASCADE`
- PK: `PRIMARY KEY (score_id, factor_id)`

**Indexes**

- `CREATE INDEX ix_score_factors_f ON segment_score_factors USING btree (factor_id)`

### route_options

| Column | Type | Null | Default |
|---|---|---|---|
| route_option_id | uuid | NO | gen_random_uuid() |
| user_id | text | NO |  |
| origin | extensions.geography(Point,4326) | NO |  |
| destination | extensions.geography(Point,4326) | NO |  |
| route_kind | character varying(10) | NO |  |
| time_band_id | smallint | NO |  |
| config_id | smallint | NO |  |
| safety_lambda | numeric(3,2) | yes |  |
| distance_m | integer | NO |  |
| duration_s | integer | NO |  |
| avg_safety_score | numeric(5,2) | yes |  |
| min_segment_score | smallint | yes |  |
| created_at | timestamp with time zone | NO | now() |

**Constraints**

- CHECK: `CHECK (((avg_safety_score IS NULL) OR ((avg_safety_score >= (0)::numeric) AND (avg_safety_score <= (100)::numeric))))`
- CHECK: `CHECK ((distance_m > 0))`
- CHECK: `CHECK ((duration_s > 0))`
- CHECK: `CHECK (((min_segment_score IS NULL) OR ((min_segment_score >= 0) AND (min_segment_score <= 100))))`
- CHECK: `CHECK (((route_kind)::text = ANY ((ARRAY['FASTEST'::character varying, 'SAFER'::character varying, 'BALANCED'::character varying])::text[])))`
- CHECK: `CHECK (((safety_lambda IS NULL) OR (safety_lambda >= (0)::numeric)))`
- FK: `FOREIGN KEY (config_id) REFERENCES safety_weight_configs(config_id) ON DELETE RESTRICT`
- FK: `FOREIGN KEY (time_band_id) REFERENCES time_bands(time_band_id) ON DELETE RESTRICT`
- FK: `FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE`
- PK: `PRIMARY KEY (route_option_id)`

**Indexes**

- `CREATE INDEX ix_routes_band ON route_options USING btree (time_band_id)`
- `CREATE INDEX ix_routes_config ON route_options USING btree (config_id)`
- `CREATE INDEX ix_routes_user ON route_options USING btree (user_id, created_at DESC)`

### route_option_segments

| Column | Type | Null | Default |
|---|---|---|---|
| route_option_id | uuid | NO |  |
| seq_no | integer | NO |  |
| segment_id | bigint | NO |  |

**Constraints**

- CHECK: `CHECK ((seq_no > 0))`
- FK: `FOREIGN KEY (route_option_id) REFERENCES route_options(route_option_id) ON DELETE CASCADE`
- FK: `FOREIGN KEY (segment_id) REFERENCES road_segments(segment_id) ON DELETE RESTRICT`
- PK: `PRIMARY KEY (route_option_id, seq_no)`

**Indexes**

- `CREATE INDEX ix_routeseg_segment ON route_option_segments USING btree (segment_id)`

## M6 Places & Partners

### place_categories

| Column | Type | Null | Default |
|---|---|---|---|
| category_id | smallint | NO |  |
| code | character varying(20) | NO |  |
| name_en | character varying(60) | NO |  |
| name_bn | character varying(60) | NO |  |
| kind | character varying(8) | NO |  |

**Constraints**

- CHECK: `CHECK (((kind)::text = ANY ((ARRAY['HELP'::character varying, 'ACTIVITY'::character varying])::text[])))`
- PK: `PRIMARY KEY (category_id)`
- UNIQUE: `UNIQUE (code)`

### places

| Column | Type | Null | Default |
|---|---|---|---|
| place_id | bigint | NO |  |
| category_id | smallint | NO |  |
| name | character varying(150) | NO |  |
| name_bn | character varying(150) | yes |  |
| location | extensions.geography(Point,4326) | NO |  |
| address | character varying(255) | yes |  |
| phone | character varying(20) | yes |  |
| is_24h | boolean | NO | false |
| verification_status | character varying(10) | NO | 'UNVERIFIED'::character varying |
| verified_by | text | yes |  |
| verified_at | timestamp with time zone | yes |  |
| source | character varying(10) | NO | 'MANUAL'::character varying |
| osm_id | bigint | yes |  |
| is_active | boolean | NO | true |
| details | jsonb | NO | '{}'::jsonb |
| is_synthetic | boolean | NO | false |
| created_at | timestamp with time zone | NO | now() |
| updated_at | timestamp with time zone | NO | now() |

**Constraints**

- CHECK: `CHECK ((((verification_status)::text <> 'VERIFIED'::text) OR (verified_at IS NOT NULL)))`
- CHECK: `CHECK (((source)::text = ANY ((ARRAY['OSM'::character varying, 'MANUAL'::character varying, 'PARTNER'::character varying])::text[])))`
- CHECK: `CHECK (((verification_status)::text = ANY ((ARRAY['UNVERIFIED'::character varying, 'VERIFIED'::character varying])::text[])))`
- FK: `FOREIGN KEY (category_id) REFERENCES place_categories(category_id) ON DELETE RESTRICT`
- FK: `FOREIGN KEY (verified_by) REFERENCES users(user_id) ON DELETE SET NULL`
- PK: `PRIMARY KEY (place_id)`

**Indexes**

- `CREATE INDEX ix_places_category ON places USING btree (category_id) WHERE is_active`
- `CREATE INDEX ix_places_geo ON places USING gist (location)`
- `CREATE INDEX ix_places_verifier ON places USING btree (verified_by) WHERE (verified_by IS NOT NULL)`

### place_opening_hours

| Column | Type | Null | Default |
|---|---|---|---|
| place_id | bigint | NO |  |
| day_of_week | smallint | NO |  |
| open_time | time without time zone | NO |  |
| close_time | time without time zone | NO |  |

**Constraints**

- CHECK: `CHECK ((close_time > open_time))`
- CHECK: `CHECK (((day_of_week >= 0) AND (day_of_week <= 6)))`
- FK: `FOREIGN KEY (place_id) REFERENCES places(place_id) ON DELETE CASCADE`
- PK: `PRIMARY KEY (place_id, day_of_week, open_time)`

### partner_businesses

| Column | Type | Null | Default |
|---|---|---|---|
| partner_id | uuid | NO | gen_random_uuid() |
| place_id | bigint | NO |  |
| owner_user_id | text | NO |  |
| status | character varying(10) | NO | 'PENDING'::character varying |
| guidelines_ack_at | timestamp with time zone | yes |  |
| is_available | boolean | NO | true |
| verified_by | text | yes |  |
| verified_at | timestamp with time zone | yes |  |
| created_at | timestamp with time zone | NO | now() |

**Constraints**

- CHECK: `CHECK ((((status)::text <> 'VERIFIED'::text) OR ((verified_at IS NOT NULL) AND (guidelines_ack_at IS NOT NULL))))`
- CHECK: `CHECK (((status)::text = ANY ((ARRAY['PENDING'::character varying, 'VERIFIED'::character varying, 'SUSPENDED'::character varying, 'REJECTED'::character varying])::text[])))`
- FK: `FOREIGN KEY (owner_user_id) REFERENCES users(user_id) ON DELETE RESTRICT`
- FK: `FOREIGN KEY (place_id) REFERENCES places(place_id) ON DELETE RESTRICT`
- FK: `FOREIGN KEY (verified_by) REFERENCES users(user_id) ON DELETE SET NULL`
- PK: `PRIMARY KEY (partner_id)`
- UNIQUE: `UNIQUE (place_id)`

**Indexes**

- `CREATE INDEX ix_partners_owner ON partner_businesses USING btree (owner_user_id)`
- `CREATE INDEX ix_partners_verifier ON partner_businesses USING btree (verified_by) WHERE (verified_by IS NOT NULL)`

## M7 Community & Reporting

### incident_categories

| Column | Type | Null | Default |
|---|---|---|---|
| category_id | smallint | NO |  |
| code | character varying(30) | NO |  |
| name_en | character varying(60) | NO |  |
| name_bn | character varying(60) | NO |  |
| default_severity | smallint | NO |  |
| affects_safety_score | boolean | NO |  |
| is_location_based | boolean | NO |  |

**Constraints**

- CHECK: `CHECK (((default_severity >= 1) AND (default_severity <= 5)))`
- PK: `PRIMARY KEY (category_id)`
- UNIQUE: `UNIQUE (code)`

### incident_reports

| Column | Type | Null | Default |
|---|---|---|---|
| report_id | uuid | NO | gen_random_uuid() |
| reporter_id | text | NO |  |
| category_id | smallint | NO |  |
| severity | smallint | NO |  |
| description | text | yes |  |
| landmark | character varying(150) | yes |  |
| occurred_at | timestamp with time zone | NO |  |
| location | extensions.geography(Point,4326) | yes |  |
| segment_id | bigint | yes |  |
| status | character varying(12) | NO | 'SUBMITTED'::character varying |
| duplicate_of | uuid | yes |  |
| reviewed_by | text | yes |  |
| reviewed_at | timestamp with time zone | yes |  |
| rejection_reason | character varying(255) | yes |  |
| client_report_id | uuid | NO |  |
| reference_no | character varying(20) | NO |  |
| created_at | timestamp with time zone | NO | now() |

**Constraints**

- CHECK: `CHECK (((duplicate_of IS NULL) OR (duplicate_of <> report_id)))`
- CHECK: `CHECK ((((status)::text <> ALL ((ARRAY['VERIFIED'::character varying, 'REJECTED'::character varying])::text[])) OR (reviewed_at IS NOT NULL)))`
- CHECK: `CHECK (((description IS NULL) OR (length(description) <= 2000)))`
- CHECK: `CHECK ((occurred_at <= (now() + '00:05:00'::interval)))`
- CHECK: `CHECK (((severity >= 1) AND (severity <= 5)))`
- CHECK: `CHECK (((status)::text = ANY ((ARRAY['SUBMITTED'::character varying, 'UNDER_REVIEW'::character varying, 'VERIFIED'::character varying, 'REJECTED'::character varying, 'DUPLICATE'::character varying])::text[])))`
- FK: `FOREIGN KEY (category_id) REFERENCES incident_categories(category_id) ON DELETE RESTRICT`
- FK: `FOREIGN KEY (duplicate_of) REFERENCES incident_reports(report_id) ON DELETE SET NULL`
- FK: `FOREIGN KEY (reporter_id) REFERENCES users(user_id) ON DELETE RESTRICT`
- FK: `FOREIGN KEY (reviewed_by) REFERENCES users(user_id) ON DELETE SET NULL`
- FK: `FOREIGN KEY (segment_id) REFERENCES road_segments(segment_id) ON DELETE SET NULL`
- PK: `PRIMARY KEY (report_id)`
- UNIQUE: `UNIQUE (client_report_id)`
- UNIQUE: `UNIQUE (reference_no)`

**Indexes**

- `CREATE INDEX ix_reports_category ON incident_reports USING btree (category_id)`
- `CREATE INDEX ix_reports_dup ON incident_reports USING btree (duplicate_of) WHERE (duplicate_of IS NOT NULL)`
- `CREATE INDEX ix_reports_geo ON incident_reports USING gist (location)`
- `CREATE INDEX ix_reports_reporter ON incident_reports USING btree (reporter_id, created_at DESC)`
- `CREATE INDEX ix_reports_reviewer ON incident_reports USING btree (reviewed_by) WHERE (reviewed_by IS NOT NULL)`
- `CREATE INDEX ix_reports_segment ON incident_reports USING btree (segment_id, occurred_at DESC) WHERE ((status)::text = ANY ((ARRAY['SUBMITTED'::character varying, 'UNDER_REVIEW'::character varying, 'VERIFIED'::character varying])::text[]))`
- `CREATE INDEX ix_reports_status ON incident_reports USING btree (status, created_at)`

### report_media

| Column | Type | Null | Default |
|---|---|---|---|
| media_id | uuid | NO | gen_random_uuid() |
| report_id | uuid | NO |  |
| storage_key | character varying(255) | NO |  |
| mime_type | character varying(50) | NO |  |
| size_bytes | integer | NO |  |
| sha256 | character(64) | NO |  |
| uploaded_at | timestamp with time zone | NO | now() |

**Constraints**

- CHECK: `CHECK (((mime_type)::text = ANY ((ARRAY['image/jpeg'::character varying, 'image/png'::character varying, 'image/webp'::character varying])::text[])))`
- CHECK: `CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text))`
- CHECK: `CHECK (((size_bytes >= 1) AND (size_bytes <= 10485760)))`
- FK: `FOREIGN KEY (report_id) REFERENCES incident_reports(report_id) ON DELETE CASCADE`
- PK: `PRIMARY KEY (media_id)`

**Indexes**

- `CREATE INDEX ix_media_report ON report_media USING btree (report_id)`

### report_confirmations

| Column | Type | Null | Default |
|---|---|---|---|
| report_id | uuid | NO |  |
| user_id | text | NO |  |
| vote | character varying(8) | NO |  |
| created_at | timestamp with time zone | NO | now() |

**Constraints**

- CHECK: `CHECK (((vote)::text = ANY ((ARRAY['CONFIRM'::character varying, 'DISPUTE'::character varying])::text[])))`
- FK: `FOREIGN KEY (report_id) REFERENCES incident_reports(report_id) ON DELETE CASCADE`
- FK: `FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE`
- PK: `PRIMARY KEY (report_id, user_id)`

**Indexes**

- `CREATE INDEX ix_conf_user ON report_confirmations USING btree (user_id)`

### abuse_flags

| Column | Type | Null | Default |
|---|---|---|---|
| flag_id | bigint | NO |  |
| flagged_by | text | NO |  |
| report_id | uuid | yes |  |
| sos_id | uuid | yes |  |
| target_user_id | text | yes |  |
| reason_code | character varying(25) | NO |  |
| details | character varying(500) | yes |  |
| status | character varying(10) | NO | 'OPEN'::character varying |
| handled_by | text | yes |  |
| handled_at | timestamp with time zone | yes |  |
| created_at | timestamp with time zone | NO | now() |

**Constraints**

- CHECK: `CHECK ((num_nonnulls(report_id, sos_id, target_user_id) = 1))`
- CHECK: `CHECK ((((status)::text = 'OPEN'::text) OR (handled_at IS NOT NULL)))`
- CHECK: `CHECK (((reason_code)::text = ANY ((ARRAY['FAKE_REPORT'::character varying, 'FALSE_SOS'::character varying, 'RESPONDER_MISCONDUCT'::character varying, 'HARASSMENT'::character varying, 'SPAM'::character varying, 'OTHER'::character varying])::text[])))`
- CHECK: `CHECK (((status)::text = ANY ((ARRAY['OPEN'::character varying, 'UPHELD'::character varying, 'DISMISSED'::character varying])::text[])))`
- FK: `FOREIGN KEY (flagged_by) REFERENCES users(user_id) ON DELETE RESTRICT`
- FK: `FOREIGN KEY (handled_by) REFERENCES users(user_id) ON DELETE SET NULL`
- FK: `FOREIGN KEY (report_id) REFERENCES incident_reports(report_id) ON DELETE CASCADE`
- FK: `FOREIGN KEY (sos_id) REFERENCES sos_events(sos_id) ON DELETE CASCADE`
- FK: `FOREIGN KEY (target_user_id) REFERENCES users(user_id) ON DELETE SET NULL`
- PK: `PRIMARY KEY (flag_id)`

**Indexes**

- `CREATE INDEX ix_flags_flagger ON abuse_flags USING btree (flagged_by)`
- `CREATE INDEX ix_flags_handler ON abuse_flags USING btree (handled_by) WHERE (handled_by IS NOT NULL)`
- `CREATE INDEX ix_flags_open ON abuse_flags USING btree (status) WHERE ((status)::text = 'OPEN'::text)`
- `CREATE INDEX ix_flags_report ON abuse_flags USING btree (report_id) WHERE (report_id IS NOT NULL)`
- `CREATE INDEX ix_flags_sos ON abuse_flags USING btree (sos_id) WHERE (sos_id IS NOT NULL)`
- `CREATE INDEX ix_flags_target ON abuse_flags USING btree (target_user_id) WHERE (target_user_id IS NOT NULL)`

### reputation_events

| Column | Type | Null | Default |
|---|---|---|---|
| event_id | bigint | NO |  |
| user_id | text | NO |  |
| event_type | character varying(30) | NO |  |
| delta | smallint | NO |  |
| report_id | uuid | yes |  |
| flag_id | bigint | yes |  |
| created_at | timestamp with time zone | NO | now() |

**Constraints**

- CHECK: `CHECK ((delta <> 0))`
- CHECK: `CHECK (((event_type)::text = ANY ((ARRAY['REPORT_VERIFIED'::character varying, 'REPORT_REJECTED'::character varying, 'CONFIRMATION_AGREED'::character varying, 'FLAG_UPHELD'::character varying, 'RESPONDER_ARRIVED'::character varying, 'MANUAL_ADJUST'::character varying])::text[])))`
- FK: `FOREIGN KEY (flag_id) REFERENCES abuse_flags(flag_id) ON DELETE SET NULL`
- FK: `FOREIGN KEY (report_id) REFERENCES incident_reports(report_id) ON DELETE SET NULL`
- FK: `FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE RESTRICT`
- PK: `PRIMARY KEY (event_id)`

**Indexes**

- `CREATE INDEX ix_rep_flag ON reputation_events USING btree (flag_id) WHERE (flag_id IS NOT NULL)`
- `CREATE INDEX ix_rep_report ON reputation_events USING btree (report_id) WHERE (report_id IS NOT NULL)`
- `CREATE INDEX ix_rep_user ON reputation_events USING btree (user_id, created_at DESC)`

### responder_profiles

| Column | Type | Null | Default |
|---|---|---|---|
| user_id | text | NO |  |
| status | character varying(10) | NO | 'APPLIED'::character varying |
| consent_at | timestamp with time zone | NO |  |
| verified_by | text | yes |  |
| verified_at | timestamp with time zone | yes |  |
| is_on_duty | boolean | NO | false |
| max_radius_m | integer | NO | 1000 |
| last_location | extensions.geography(Point,4326) | yes |  |
| last_location_at | timestamp with time zone | yes |  |

**Constraints**

- CHECK: `CHECK (((is_on_duty = false) OR ((status)::text = 'VERIFIED'::text)))`
- CHECK: `CHECK ((is_on_duty OR (last_location IS NULL)))`
- CHECK: `CHECK (((max_radius_m >= 200) AND (max_radius_m <= 3000)))`
- CHECK: `CHECK (((status)::text = ANY ((ARRAY['APPLIED'::character varying, 'VERIFIED'::character varying, 'SUSPENDED'::character varying, 'WITHDRAWN'::character varying])::text[])))`
- FK: `FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE RESTRICT`
- FK: `FOREIGN KEY (verified_by) REFERENCES users(user_id) ON DELETE SET NULL`
- PK: `PRIMARY KEY (user_id)`

**Indexes**

- `CREATE INDEX ix_responders_geo ON responder_profiles USING gist (last_location) WHERE is_on_duty`
- `CREATE INDEX ix_responders_verifier ON responder_profiles USING btree (verified_by) WHERE (verified_by IS NOT NULL)`

## M8 Evidence Vault

### evidence_items

| Column | Type | Null | Default |
|---|---|---|---|
| evidence_id | uuid | NO | gen_random_uuid() |
| user_id | text | NO |  |
| report_id | uuid | yes |  |
| title | character varying(150) | NO |  |
| note_ciphertext | bytea | yes |  |
| incident_at | timestamp with time zone | yes |  |
| location | extensions.geography(Point,4326) | yes |  |
| reference_no | character varying(20) | NO | ((('EV-'::text \|\| to_char(now(), 'YYYY'::text))  |
| created_at | timestamp with time zone | NO | now() |
| updated_at | timestamp with time zone | NO | now() |
| deleted_at | timestamp with time zone | yes |  |

**Constraints**

- CHECK: `CHECK (((note_ciphertext IS NULL) OR (length(note_ciphertext) <= 65536)))`
- CHECK: `CHECK ((length(btrim((title)::text)) >= 1))`
- FK: `FOREIGN KEY (report_id) REFERENCES incident_reports(report_id) ON DELETE SET NULL`
- FK: `FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE`
- PK: `PRIMARY KEY (evidence_id)`
- UNIQUE: `UNIQUE (reference_no)`

**Indexes**

- `CREATE INDEX ix_evidence_report ON evidence_items USING btree (report_id) WHERE (report_id IS NOT NULL)`
- `CREATE INDEX ix_evidence_user ON evidence_items USING btree (user_id, created_at DESC) WHERE (deleted_at IS NULL)`

### evidence_files

| Column | Type | Null | Default |
|---|---|---|---|
| file_id | uuid | NO | gen_random_uuid() |
| evidence_id | uuid | NO |  |
| storage_key | character varying(255) | NO |  |
| mime_type | character varying(50) | NO |  |
| size_bytes | integer | NO |  |
| sha256 | character(64) | NO |  |
| encryption_key_ref | character varying(100) | yes |  |
| uploaded_at | timestamp with time zone | NO | now() |

**Constraints**

- CHECK: `CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text))`
- CHECK: `CHECK ((size_bytes > 0))`
- FK: `FOREIGN KEY (evidence_id) REFERENCES evidence_items(evidence_id) ON DELETE CASCADE`
- PK: `PRIMARY KEY (file_id)`

**Indexes**

- `CREATE INDEX ix_evidence_files_item ON evidence_files USING btree (evidence_id)`

## M9 Content & Alerts

### notifications

| Column | Type | Null | Default |
|---|---|---|---|
| notification_id | bigint | NO |  |
| user_id | text | NO |  |
| notification_type | character varying(12) | NO |  |
| title | character varying(120) | NO |  |
| body | character varying(500) | NO |  |
| segment_id | bigint | yes |  |
| is_read | boolean | NO | false |
| created_at | timestamp with time zone | NO | now() |
| read_at | timestamp with time zone | yes |  |
| expires_at | timestamp with time zone | NO | (now() + '90 days'::interval) |
| journey_id | uuid | yes |  |

**Constraints**

- CHECK: `CHECK (((notification_type)::text = ANY ((ARRAY['SAFETY_ALERT'::character varying, 'JOURNEY'::character varying, 'SOS'::character varying, 'SYSTEM'::character varying, 'MODERATION'::character varying])::text[])))`
- FK: `FOREIGN KEY (journey_id) REFERENCES journeys(journey_id) ON DELETE SET NULL`
- FK: `FOREIGN KEY (segment_id) REFERENCES road_segments(segment_id) ON DELETE SET NULL`
- FK: `FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE`
- PK: `PRIMARY KEY (notification_id)`

**Indexes**

- `CREATE INDEX ix_notif_expiry ON notifications USING btree (expires_at)`
- `CREATE INDEX ix_notif_inbox ON notifications USING btree (user_id, created_at DESC) WHERE (is_read = false)`
- `CREATE INDEX ix_notif_journey ON notifications USING btree (journey_id) WHERE (journey_id IS NOT NULL)`
- `CREATE INDEX ix_notif_segment ON notifications USING btree (segment_id) WHERE (segment_id IS NOT NULL)`
- `CREATE INDEX ix_notif_user ON notifications USING btree (user_id, created_at DESC)`

### safety_resources

| Column | Type | Null | Default |
|---|---|---|---|
| resource_id | integer | NO |  |
| resource_type | character varying(16) | NO |  |
| topic | character varying(40) | yes |  |
| title_en | character varying(150) | NO |  |
| title_bn | character varying(150) | NO |  |
| body_en | text | yes |  |
| body_bn | text | yes |  |
| contact_phone | character varying(30) | yes |  |
| url | character varying(255) | yes |  |
| is_offline_cached | boolean | NO | false |
| is_published | boolean | NO | false |
| updated_at | timestamp with time zone | NO | now() |

**Constraints**

- CHECK: `CHECK (((resource_type)::text = ANY ((ARRAY['ARTICLE'::character varying, 'HELPLINE'::character varying, 'REPORT_CHANNEL'::character varying, 'INSTRUCTION'::character varying])::text[])))`
- PK: `PRIMARY KEY (resource_id)`

**Indexes**

- `CREATE INDEX ix_resources_pub ON safety_resources USING btree (resource_type, topic) WHERE is_published`

## M10 Administration & Audit

### audit_logs

| Column | Type | Null | Default |
|---|---|---|---|
| audit_id | bigint | NO |  |
| actor_user_id | text | yes |  |
| action | character varying(60) | NO |  |
| entity_type | character varying(40) | NO |  |
| entity_id | character varying(64) | NO |  |
| ip_address | inet | yes |  |
| details | jsonb | yes |  |
| created_at | timestamp with time zone | NO | now() |

**Constraints**

- FK: `FOREIGN KEY (actor_user_id) REFERENCES users(user_id) ON DELETE SET NULL`
- PK: `PRIMARY KEY (audit_id)`

**Indexes**

- `CREATE INDEX ix_audit_actor ON audit_logs USING btree (actor_user_id, created_at DESC)`
- `CREATE INDEX ix_audit_entity ON audit_logs USING btree (entity_type, entity_id)`

_44 tables._
