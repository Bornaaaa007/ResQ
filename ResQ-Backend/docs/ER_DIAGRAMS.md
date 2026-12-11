# ER diagrams (generated from foreign keys)

Render with any Mermaid viewer (GitHub, VS Code Mermaid preview). Cardinality shown is parent 1 : N child.

## M1 Access & Identity

```mermaid
erDiagram
  devices ||--o{ auth_sessions : "device_id (SET NULL)"
  users ||--o{ auth_sessions : "user_id (CASCADE)"
  users ||--o{ devices : "user_id (CASCADE)"
  permissions ||--o{ role_permissions : "permission_id (CASCADE)"
  roles ||--o{ role_permissions : "role_id (CASCADE)"
  users ||--o{ user_roles : "granted_by (SET NULL)"
  roles ||--o{ user_roles : "role_id (RESTRICT)"
  users ||--o{ user_roles : "user_id (CASCADE)"
  users ||--o{ user_settings : "user_id (CASCADE)"
  users {
    text user_id
    character_varying_120_ full_name
    character_varying_20_ phone
    character_varying_150_ email
    character_2_ preferred_language
    timestamp_with_time_zone phone_verified_at
  }
  roles {
    smallint role_id
    character_varying_20_ code
    character_varying_200_ description
  }
  permissions {
    smallint permission_id
    character_varying_50_ code
    character_varying_200_ description
  }
  role_permissions {
    smallint role_id
    smallint permission_id
  }
  user_roles {
    text user_id
    smallint role_id
    text granted_by
    timestamp_with_time_zone granted_at
  }
  user_settings {
    text user_id
    boolean shake_enabled
    smallint shake_sensitivity
    smallint shake_count_required
    smallint sos_countdown_seconds
    boolean notify_push
  }
  devices {
    uuid device_id
    text user_id
    character_varying_10_ platform
    character_varying_255_ push_token
    character_varying_20_ app_version
    timestamp_with_time_zone last_seen_at
  }
  auth_sessions {
    uuid session_id
    text user_id
    uuid device_id
    timestamp_with_time_zone issued_at
    timestamp_with_time_zone expires_at
    timestamp_with_time_zone revoked_at
  }
```

## M2 Trusted Circle

```mermaid
erDiagram
  relationship_types ||--o{ emergency_contacts : "relationship_type_id (RESTRICT)"
  users ||--o{ emergency_contacts : "user_id (CASCADE)"
  relationship_types {
    smallint relationship_type_id
    character_varying_20_ code
    character_varying_50_ name_en
    character_varying_50_ name_bn
  }
  emergency_contacts {
    uuid contact_id
    text user_id
    character_varying_120_ contact_name
    character_varying_20_ phone
    smallint relationship_type_id
    character_varying_40_ relation_label
  }
```

## M3 Emergency & Live Location

```mermaid
erDiagram
  journeys ||--o{ location_pings : "journey_id (SET NULL)"
  sos_events ||--o{ location_pings : "sos_id (SET NULL)"
  users ||--o{ location_pings : "user_id (RESTRICT)"
  emergency_contacts ||--o{ location_share_links : "contact_id (CASCADE)"
  journeys ||--o{ location_share_links : "journey_id (CASCADE)"
  sos_events ||--o{ location_share_links : "sos_id (CASCADE)"
  users ||--o{ location_share_links : "user_id (CASCADE)"
  journeys ||--o{ sos_events : "journey_id (SET NULL)"
  sos_trigger_types ||--o{ sos_events : "trigger_type_id (RESTRICT)"
  users ||--o{ sos_events : "user_id (RESTRICT)"
  emergency_contacts ||--o{ sos_notifications : "contact_id (SET NULL)"
  users ||--o{ sos_notifications : "responder_user_id (RESTRICT)"
  sos_events ||--o{ sos_notifications : "sos_id (CASCADE)"
  sos_trigger_types {
    smallint trigger_type_id
    character_varying_20_ code
    boolean requires_countdown
    character_varying_200_ description
  }
  sos_events {
    uuid sos_id
    text user_id
    smallint trigger_type_id
    character_varying_12_ status
    timestamp_with_time_zone triggered_at
    timestamp_with_time_zone activated_at
  }
  sos_notifications {
    bigint notification_id
    uuid sos_id
    smallint level
    uuid contact_id
    text responder_user_id
    character_varying_8_ channel
  }
  location_pings {
    bigint ping_id
    timestamp_with_time_zone recorded_at
    text user_id
    uuid sos_id
    extensions_geography_Point_4326_ location
    real accuracy_m
  }
  location_share_links {
    uuid link_id
    text user_id
    uuid contact_id
    uuid sos_id
    character_64_ token_hash
    timestamp_with_time_zone expires_at
  }
```

## M4 Journey Guardian

```mermaid
erDiagram
  journeys ||--o{ journey_checkins : "journey_id (CASCADE)"
  route_options ||--o{ journeys : "route_option_id (SET NULL)"
  users ||--o{ journeys : "user_id (RESTRICT)"
  journeys {
    uuid journey_id
    text user_id
    character_varying_150_ origin_label
    character_varying_150_ destination_label
    extensions_geography_Point_4326_ origin
    extensions_geography_Point_4326_ destination
  }
  journey_checkins {
    bigint checkin_id
    uuid journey_id
    character_varying_16_ checkin_type
    timestamp_with_time_zone sent_at
    timestamp_with_time_zone responded_at
    character_varying_120_ note
  }
```

## M5 Road Network & Safety Engine

```mermaid
erDiagram
  road_nodes ||--o{ road_segments : "end_node_id (RESTRICT)"
  road_types ||--o{ road_segments : "road_type_id (RESTRICT)"
  road_nodes ||--o{ road_segments : "start_node_id (RESTRICT)"
  route_options ||--o{ route_option_segments : "route_option_id (CASCADE)"
  road_segments ||--o{ route_option_segments : "segment_id (RESTRICT)"
  safety_weight_configs ||--o{ route_options : "config_id (RESTRICT)"
  time_bands ||--o{ route_options : "time_band_id (RESTRICT)"
  users ||--o{ route_options : "user_id (CASCADE)"
  safety_weight_configs ||--o{ safety_weight_config_items : "config_id (CASCADE)"
  safety_factors ||--o{ safety_weight_config_items : "factor_id (RESTRICT)"
  users ||--o{ safety_weight_configs : "created_by (SET NULL)"
  safety_weight_configs ||--o{ segment_safety_scores : "config_id (RESTRICT)"
  road_segments ||--o{ segment_safety_scores : "segment_id (CASCADE)"
  time_bands ||--o{ segment_safety_scores : "time_band_id (RESTRICT)"
  safety_factors ||--o{ segment_score_factors : "factor_id (RESTRICT)"
  segment_safety_scores ||--o{ segment_score_factors : "score_id (CASCADE)"
  road_types {
    smallint road_type_id
    character_varying_20_ code
    character_varying_50_ name
    numeric_3_2_ base_activity_factor
  }
  road_nodes {
    bigint node_id
    bigint osm_node_id
    extensions_geography_Point_4326_ location
  }
  road_segments {
    bigint segment_id
    bigint osm_way_id
    bigint start_node_id
    bigint end_node_id
    extensions_geography_LineString_4326_ geometry
    real length_m
  }
  time_bands {
    smallint time_band_id
    character_varying_12_ code
    time_without_time_zone start_time
    time_without_time_zone end_time
  }
  safety_factors {
    smallint factor_id
    character_varying_30_ code
    character_varying_60_ name
    character_varying_200_ description
  }
  safety_weight_configs {
    smallint config_id
    character_varying_60_ name
    integer version
    boolean is_active
    text created_by
    timestamp_with_time_zone created_at
  }
  safety_weight_config_items {
    smallint config_id
    smallint factor_id
    numeric_5_2_ weight
  }
  segment_safety_scores {
    bigint score_id
    bigint segment_id
    smallint time_band_id
    smallint config_id
    smallint safety_score
    numeric_3_2_ data_confidence
  }
  segment_score_factors {
    bigint score_id
    smallint factor_id
    numeric_4_3_ normalized_value
  }
  route_options {
    uuid route_option_id
    text user_id
    extensions_geography_Point_4326_ origin
    extensions_geography_Point_4326_ destination
    character_varying_10_ route_kind
    smallint time_band_id
  }
  route_option_segments {
    uuid route_option_id
    integer seq_no
    bigint segment_id
  }
```

## M6 Places & Partners

```mermaid
erDiagram
  users ||--o{ partner_businesses : "owner_user_id (RESTRICT)"
  places ||--o{ partner_businesses : "place_id (RESTRICT)"
  users ||--o{ partner_businesses : "verified_by (SET NULL)"
  places ||--o{ place_opening_hours : "place_id (CASCADE)"
  place_categories ||--o{ places : "category_id (RESTRICT)"
  users ||--o{ places : "verified_by (SET NULL)"
  place_categories {
    smallint category_id
    character_varying_20_ code
    character_varying_60_ name_en
    character_varying_60_ name_bn
    character_varying_8_ kind
  }
  places {
    bigint place_id
    smallint category_id
    character_varying_150_ name
    character_varying_150_ name_bn
    extensions_geography_Point_4326_ location
    character_varying_255_ address
  }
  place_opening_hours {
    bigint place_id
    smallint day_of_week
    time_without_time_zone open_time
    time_without_time_zone close_time
  }
  partner_businesses {
    uuid partner_id
    bigint place_id
    text owner_user_id
    character_varying_10_ status
    timestamp_with_time_zone guidelines_ack_at
    boolean is_available
  }
```

## M7 Community & Reporting

```mermaid
erDiagram
  users ||--o{ abuse_flags : "flagged_by (RESTRICT)"
  users ||--o{ abuse_flags : "handled_by (SET NULL)"
  incident_reports ||--o{ abuse_flags : "report_id (CASCADE)"
  sos_events ||--o{ abuse_flags : "sos_id (CASCADE)"
  users ||--o{ abuse_flags : "target_user_id (SET NULL)"
  incident_categories ||--o{ incident_reports : "category_id (RESTRICT)"
  incident_reports ||--o{ incident_reports : "duplicate_of (SET NULL)"
  users ||--o{ incident_reports : "reporter_id (RESTRICT)"
  users ||--o{ incident_reports : "reviewed_by (SET NULL)"
  road_segments ||--o{ incident_reports : "segment_id (SET NULL)"
  incident_reports ||--o{ report_confirmations : "report_id (CASCADE)"
  users ||--o{ report_confirmations : "user_id (CASCADE)"
  incident_reports ||--o{ report_media : "report_id (CASCADE)"
  abuse_flags ||--o{ reputation_events : "flag_id (SET NULL)"
  incident_reports ||--o{ reputation_events : "report_id (SET NULL)"
  users ||--o{ reputation_events : "user_id (RESTRICT)"
  users ||--o{ responder_profiles : "user_id (RESTRICT)"
  users ||--o{ responder_profiles : "verified_by (SET NULL)"
  incident_categories {
    smallint category_id
    character_varying_30_ code
    character_varying_60_ name_en
    character_varying_60_ name_bn
    smallint default_severity
    boolean affects_safety_score
  }
  incident_reports {
    uuid report_id
    text reporter_id
    smallint category_id
    smallint severity
    text description
    character_varying_150_ landmark
  }
  report_media {
    uuid media_id
    uuid report_id
    character_varying_255_ storage_key
    character_varying_50_ mime_type
    integer size_bytes
    character_64_ sha256
  }
  report_confirmations {
    uuid report_id
    text user_id
    character_varying_8_ vote
    timestamp_with_time_zone created_at
  }
  abuse_flags {
    bigint flag_id
    text flagged_by
    uuid report_id
    uuid sos_id
    text target_user_id
    character_varying_25_ reason_code
  }
  reputation_events {
    bigint event_id
    text user_id
    character_varying_30_ event_type
    smallint delta
    uuid report_id
    bigint flag_id
  }
  responder_profiles {
    text user_id
    character_varying_10_ status
    timestamp_with_time_zone consent_at
    text verified_by
    timestamp_with_time_zone verified_at
    boolean is_on_duty
  }
```

## M8 Evidence Vault

```mermaid
erDiagram
  evidence_items ||--o{ evidence_files : "evidence_id (CASCADE)"
  incident_reports ||--o{ evidence_items : "report_id (SET NULL)"
  users ||--o{ evidence_items : "user_id (CASCADE)"
  evidence_items {
    uuid evidence_id
    text user_id
    uuid report_id
    character_varying_150_ title
    bytea note_ciphertext
    timestamp_with_time_zone incident_at
  }
  evidence_files {
    uuid file_id
    uuid evidence_id
    character_varying_255_ storage_key
    character_varying_50_ mime_type
    integer size_bytes
    character_64_ sha256
  }
```

## M9 Content & Alerts

```mermaid
erDiagram
  journeys ||--o{ notifications : "journey_id (SET NULL)"
  road_segments ||--o{ notifications : "segment_id (SET NULL)"
  users ||--o{ notifications : "user_id (CASCADE)"
  notifications {
    bigint notification_id
    text user_id
    character_varying_12_ notification_type
    character_varying_120_ title
    character_varying_500_ body
    bigint segment_id
  }
  safety_resources {
    integer resource_id
    character_varying_16_ resource_type
    character_varying_40_ topic
    character_varying_150_ title_en
    character_varying_150_ title_bn
    text body_en
  }
```

## M10 Administration & Audit

```mermaid
erDiagram
  users ||--o{ audit_logs : "actor_user_id (SET NULL)"
  audit_logs {
    bigint audit_id
    text actor_user_id
    character_varying_60_ action
    character_varying_40_ entity_type
    character_varying_64_ entity_id
    inet ip_address
  }
```

