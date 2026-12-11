-- 011_indexes.sql  (blueprint 11.1) -- every FK is indexed; hot filters get partial indexes.

-- M1
CREATE INDEX ix_user_roles_role     ON user_roles (role_id);
CREATE INDEX ix_user_roles_granter  ON user_roles (granted_by) WHERE granted_by IS NOT NULL;
CREATE INDEX ix_role_perm_perm      ON role_permissions (permission_id);
CREATE INDEX ix_devices_user        ON devices (user_id);
CREATE INDEX ix_sessions_user       ON auth_sessions (user_id, issued_at DESC);
CREATE INDEX ix_sessions_device     ON auth_sessions (device_id) WHERE device_id IS NOT NULL;
CREATE INDEX ix_sessions_expiry     ON auth_sessions (expires_at);
-- M2
CREATE INDEX ix_contacts_user_prio  ON emergency_contacts (user_id, priority);
CREATE INDEX ix_contacts_reltype    ON emergency_contacts (relationship_type_id);
-- M3
CREATE UNIQUE INDEX ux_sos_one_open_per_user ON sos_events (user_id) WHERE status IN ('COUNTDOWN','ACTIVE');
CREATE INDEX ix_sos_user_history    ON sos_events (user_id, triggered_at DESC);
CREATE INDEX ix_sos_trigger_type    ON sos_events (trigger_type_id);
CREATE INDEX ix_sosn_sos            ON sos_notifications (sos_id);
CREATE INDEX ix_sosn_contact        ON sos_notifications (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX ix_sosn_responder      ON sos_notifications (responder_user_id, sent_at DESC) WHERE responder_user_id IS NOT NULL;
CREATE INDEX ix_pings_user_time     ON location_pings (user_id, recorded_at DESC);
CREATE INDEX ix_pings_sos           ON location_pings (sos_id) WHERE sos_id IS NOT NULL;
CREATE INDEX ix_pings_geo           ON location_pings USING gist (location);
CREATE INDEX ix_links_user          ON location_share_links (user_id);
CREATE INDEX ix_links_contact       ON location_share_links (contact_id);
CREATE INDEX ix_links_sos           ON location_share_links (sos_id) WHERE sos_id IS NOT NULL;
CREATE INDEX ix_links_expiry        ON location_share_links (expires_at) WHERE revoked_at IS NULL;
-- M5
CREATE INDEX ix_nodes_geo           ON road_nodes USING gist (location);
CREATE INDEX ix_segments_geo        ON road_segments USING gist (geometry);
CREATE INDEX ix_segments_start      ON road_segments (start_node_id);
CREATE INDEX ix_segments_end        ON road_segments (end_node_id);
CREATE INDEX ix_segments_type       ON road_segments (road_type_id);
CREATE INDEX ix_scores_band         ON segment_safety_scores (time_band_id);
CREATE INDEX ix_scores_config       ON segment_safety_scores (config_id);
CREATE INDEX ix_score_factors_f     ON segment_score_factors (factor_id);
CREATE INDEX ix_cfgitems_factor     ON safety_weight_config_items (factor_id);
CREATE INDEX ix_cfg_creator         ON safety_weight_configs (created_by) WHERE created_by IS NOT NULL;
CREATE INDEX ix_routes_user         ON route_options (user_id, created_at DESC);
CREATE INDEX ix_routes_band         ON route_options (time_band_id);
CREATE INDEX ix_routes_config       ON route_options (config_id);
CREATE INDEX ix_routeseg_segment    ON route_option_segments (segment_id);
-- M6
CREATE INDEX ix_places_geo          ON places USING gist (location);
CREATE INDEX ix_places_category     ON places (category_id) WHERE is_active;
CREATE INDEX ix_places_verifier     ON places (verified_by) WHERE verified_by IS NOT NULL;
-- M7 / M9
CREATE INDEX ix_reports_geo         ON incident_reports USING gist (location);
CREATE INDEX ix_reports_segment     ON incident_reports (segment_id, occurred_at DESC) WHERE status IN ('SUBMITTED','UNDER_REVIEW','VERIFIED');
CREATE INDEX ix_reports_status      ON incident_reports (status, created_at);
CREATE INDEX ix_reports_reporter    ON incident_reports (reporter_id, created_at DESC);
CREATE INDEX ix_reports_category    ON incident_reports (category_id);
CREATE INDEX ix_reports_dup         ON incident_reports (duplicate_of) WHERE duplicate_of IS NOT NULL;
CREATE INDEX ix_reports_reviewer    ON incident_reports (reviewed_by) WHERE reviewed_by IS NOT NULL;
CREATE INDEX ix_media_report        ON report_media (report_id);
CREATE INDEX ix_notif_inbox         ON notifications (user_id, created_at DESC) WHERE is_read = false;
CREATE INDEX ix_notif_user          ON notifications (user_id, created_at DESC);
CREATE INDEX ix_notif_segment       ON notifications (segment_id) WHERE segment_id IS NOT NULL;
CREATE INDEX ix_notif_expiry        ON notifications (expires_at);
-- M10
CREATE INDEX ix_audit_actor         ON audit_logs (actor_user_id, created_at DESC);
CREATE INDEX ix_audit_entity        ON audit_logs (entity_type, entity_id);
