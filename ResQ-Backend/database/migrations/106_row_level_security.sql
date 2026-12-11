-- 106_row_level_security.sql
-- Identity for every policy = public.fn_uid() = auth.jwt()->>'sub' (Firebase UID, TEXT).
-- Default-deny: privileges are revoked from anon/authenticated and re-granted table by table.

REVOKE ALL ON ALL TABLES    IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

DO $$
DECLARE t TEXT;
BEGIN
  FOR t IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND NOT c.relispartition LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
-- partitions inherit the parent's policies only through the parent; block direct access
DO $$
DECLARE t TEXT;
BEGIN
  FOR t IN SELECT c.relname FROM pg_class c WHERE c.relispartition AND c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- ------------------------------------------------------------ reference / lookup data (read-only)
GRANT SELECT ON roles, permissions, role_permissions, relationship_types, sos_trigger_types, road_types, time_bands,
      place_categories, incident_categories, safety_factors, road_nodes, road_segments, segment_safety_scores,
      segment_score_factors TO authenticated;
CREATE POLICY ref_read ON roles                 FOR SELECT TO authenticated USING (true);
CREATE POLICY ref_read ON permissions           FOR SELECT TO authenticated USING (true);
CREATE POLICY ref_read ON role_permissions      FOR SELECT TO authenticated USING (true);
CREATE POLICY ref_read ON relationship_types    FOR SELECT TO authenticated USING (true);
CREATE POLICY ref_read ON sos_trigger_types     FOR SELECT TO authenticated USING (true);
CREATE POLICY ref_read ON road_types            FOR SELECT TO authenticated USING (true);
CREATE POLICY ref_read ON time_bands            FOR SELECT TO authenticated USING (true);
CREATE POLICY ref_read ON place_categories      FOR SELECT TO authenticated USING (true);
CREATE POLICY ref_read ON incident_categories   FOR SELECT TO authenticated USING (true);
CREATE POLICY ref_read ON safety_factors        FOR SELECT TO authenticated USING (true);
CREATE POLICY ref_read ON road_nodes            FOR SELECT TO authenticated USING (true);
CREATE POLICY ref_read ON road_segments         FOR SELECT TO authenticated USING (true);
CREATE POLICY ref_read ON segment_safety_scores FOR SELECT TO authenticated USING (true);
CREATE POLICY ref_read ON segment_score_factors FOR SELECT TO authenticated USING (true);

-- config.manage: safety weights
GRANT SELECT, INSERT, UPDATE, DELETE ON safety_weight_configs, safety_weight_config_items TO authenticated;
CREATE POLICY cfg_read  ON safety_weight_configs      FOR SELECT TO authenticated USING (true);
CREATE POLICY cfg_write ON safety_weight_configs      FOR ALL    TO authenticated USING (fn_has_permission('config.manage')) WITH CHECK (fn_has_permission('config.manage'));
CREATE POLICY cfgi_read ON safety_weight_config_items FOR SELECT TO authenticated USING (true);
CREATE POLICY cfgi_write ON safety_weight_config_items FOR ALL   TO authenticated USING (fn_has_permission('config.manage')) WITH CHECK (fn_has_permission('config.manage'));

-- ------------------------------------------------------------ M1 identity
-- users: own row; staff with user.suspend may read (no location is reachable from here).
GRANT SELECT ON users TO authenticated;
GRANT UPDATE (full_name, preferred_language, avatar_url, identity_mode, onboarding_completed_at) ON users TO authenticated;
CREATE POLICY users_self_read   ON users FOR SELECT TO authenticated USING (user_id = fn_uid());
CREATE POLICY users_staff_read  ON users FOR SELECT TO authenticated USING (fn_has_permission('user.suspend'));
CREATE POLICY users_self_update ON users FOR UPDATE TO authenticated USING (user_id = fn_uid() AND account_status = 'ACTIVE') WITH CHECK (user_id = fn_uid());
-- no INSERT/DELETE policy: rows are created by fn_register_user and anonymised by fn_anonymise_user.

GRANT SELECT, UPDATE ON user_settings TO authenticated;
CREATE POLICY settings_own_read   ON user_settings FOR SELECT TO authenticated USING (user_id = fn_uid());
CREATE POLICY settings_own_update ON user_settings FOR UPDATE TO authenticated USING (user_id = fn_uid()) WITH CHECK (user_id = fn_uid());

GRANT SELECT ON user_roles TO authenticated;       -- escalation impossible: no write grant; use fn_grant_role
CREATE POLICY roles_own_read   ON user_roles FOR SELECT TO authenticated USING (user_id = fn_uid());
CREATE POLICY roles_admin_read ON user_roles FOR SELECT TO authenticated USING (fn_has_permission('role.grant'));

GRANT SELECT, INSERT, UPDATE, DELETE ON devices TO authenticated;
CREATE POLICY devices_own ON devices FOR ALL TO authenticated USING (user_id = fn_uid()) WITH CHECK (user_id = fn_uid());

GRANT SELECT, INSERT, UPDATE ON auth_sessions TO authenticated;
CREATE POLICY sessions_own_read   ON auth_sessions FOR SELECT TO authenticated USING (user_id = fn_uid());
CREATE POLICY sessions_own_insert ON auth_sessions FOR INSERT TO authenticated WITH CHECK (user_id = fn_uid());
CREATE POLICY sessions_own_update ON auth_sessions FOR UPDATE TO authenticated USING (user_id = fn_uid()) WITH CHECK (user_id = fn_uid());

-- ------------------------------------------------------------ M2 trusted circle
GRANT SELECT, INSERT, UPDATE, DELETE ON emergency_contacts TO authenticated;
CREATE POLICY contacts_own ON emergency_contacts FOR ALL TO authenticated USING (user_id = fn_uid()) WITH CHECK (user_id = fn_uid());

-- ------------------------------------------------------------ M3 emergency (writes only through definer functions)
GRANT SELECT ON sos_events, location_pings, location_share_links TO authenticated;
CREATE POLICY sos_own_read   ON sos_events           FOR SELECT TO authenticated USING (user_id = fn_uid());
CREATE POLICY pings_own_read ON location_pings       FOR SELECT TO authenticated USING (user_id = fn_uid());
CREATE POLICY links_own_read ON location_share_links FOR SELECT TO authenticated USING (user_id = fn_uid());

GRANT SELECT ON sos_notifications TO authenticated;
GRANT UPDATE (response_status, responded_at) ON sos_notifications TO authenticated;
CREATE POLICY sosn_owner_read ON sos_notifications FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM sos_events s WHERE s.sos_id = sos_notifications.sos_id AND s.user_id = fn_uid()));
CREATE POLICY sosn_responder_read ON sos_notifications FOR SELECT TO authenticated USING (responder_user_id = fn_uid());
CREATE POLICY sosn_responder_reply ON sos_notifications FOR UPDATE TO authenticated
  USING (responder_user_id = fn_uid()) WITH CHECK (responder_user_id = fn_uid());

-- ------------------------------------------------------------ M4 journeys (direct DML under RLS + state guard trigger)
GRANT SELECT, INSERT ON journeys TO authenticated;
GRANT UPDATE (status, started_at, expected_arrival_at, arrived_at, ended_at, route_pref) ON journeys TO authenticated;
CREATE POLICY journeys_own_read   ON journeys FOR SELECT TO authenticated USING (user_id = fn_uid());
CREATE POLICY journeys_own_insert ON journeys FOR INSERT TO authenticated WITH CHECK (user_id = fn_uid() AND status IN ('PLANNED','ACTIVE'));
CREATE POLICY journeys_own_update ON journeys FOR UPDATE TO authenticated USING (user_id = fn_uid()) WITH CHECK (user_id = fn_uid());

GRANT SELECT, INSERT ON journey_checkins TO authenticated;
CREATE POLICY checkins_own_read   ON journey_checkins FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM journeys j WHERE j.journey_id = journey_checkins.journey_id AND j.user_id = fn_uid()));
CREATE POLICY checkins_own_insert ON journey_checkins FOR INSERT TO authenticated
  WITH CHECK (checkin_type = 'USER_CONFIRMED' AND EXISTS (SELECT 1 FROM journeys j WHERE j.journey_id = journey_checkins.journey_id AND j.user_id = fn_uid()));

-- ------------------------------------------------------------ M5 routes (own)
GRANT SELECT, INSERT, DELETE ON route_options, route_option_segments TO authenticated;
CREATE POLICY routes_own ON route_options FOR ALL TO authenticated USING (user_id = fn_uid()) WITH CHECK (user_id = fn_uid());
CREATE POLICY routeseg_own ON route_option_segments FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM route_options r WHERE r.route_option_id = route_option_segments.route_option_id AND r.user_id = fn_uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM route_options r WHERE r.route_option_id = route_option_segments.route_option_id AND r.user_id = fn_uid()));

-- ------------------------------------------------------------ M6 places
GRANT SELECT, INSERT, UPDATE, DELETE ON places, place_opening_hours TO authenticated;
CREATE POLICY places_public_read ON places FOR SELECT TO authenticated USING (is_active AND verification_status = 'VERIFIED');
CREATE POLICY places_staff_all   ON places FOR ALL    TO authenticated USING (fn_has_permission('place.manage')) WITH CHECK (fn_has_permission('place.manage'));
CREATE POLICY hours_public_read  ON place_opening_hours FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM places p WHERE p.place_id = place_opening_hours.place_id AND p.is_active AND p.verification_status = 'VERIFIED'));
CREATE POLICY hours_staff_all    ON place_opening_hours FOR ALL TO authenticated USING (fn_has_permission('place.manage')) WITH CHECK (fn_has_permission('place.manage'));

GRANT SELECT, INSERT ON partner_businesses TO authenticated;
GRANT UPDATE (guidelines_ack_at, is_available) ON partner_businesses TO authenticated;
CREATE POLICY partners_owner_read   ON partner_businesses FOR SELECT TO authenticated USING (owner_user_id = fn_uid());
CREATE POLICY partners_staff_read   ON partner_businesses FOR SELECT TO authenticated USING (fn_has_permission('partner.approve'));
CREATE POLICY partners_owner_insert ON partner_businesses FOR INSERT TO authenticated WITH CHECK (owner_user_id = fn_uid() AND status = 'PENDING' AND verified_by IS NULL);
CREATE POLICY partners_owner_update ON partner_businesses FOR UPDATE TO authenticated USING (owner_user_id = fn_uid()) WITH CHECK (owner_user_id = fn_uid());

-- ------------------------------------------------------------ M7 reporting
GRANT SELECT, INSERT ON incident_reports TO authenticated;
GRANT UPDATE (description, severity, landmark) ON incident_reports TO authenticated;
CREATE POLICY reports_own_read   ON incident_reports FOR SELECT TO authenticated USING (reporter_id = fn_uid());
CREATE POLICY reports_own_insert ON incident_reports FOR INSERT TO authenticated
  WITH CHECK (reporter_id = fn_uid() AND status IN ('SUBMITTED','DUPLICATE') AND reviewed_by IS NULL);
CREATE POLICY reports_own_update ON incident_reports FOR UPDATE TO authenticated
  USING (reporter_id = fn_uid() AND status = 'SUBMITTED') WITH CHECK (reporter_id = fn_uid() AND status = 'SUBMITTED');

GRANT SELECT, INSERT ON report_media TO authenticated;
CREATE POLICY media_own_read   ON report_media FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM incident_reports r WHERE r.report_id = report_media.report_id AND r.reporter_id = fn_uid()));
CREATE POLICY media_own_insert ON report_media FOR INSERT TO authenticated WITH CHECK (EXISTS (SELECT 1 FROM incident_reports r WHERE r.report_id = report_media.report_id AND r.reporter_id = fn_uid() AND r.status = 'SUBMITTED'));

GRANT SELECT ON report_confirmations, reputation_events TO authenticated;
CREATE POLICY conf_own_read ON report_confirmations FOR SELECT TO authenticated USING (user_id = fn_uid());
CREATE POLICY rep_own_read  ON reputation_events    FOR SELECT TO authenticated USING (user_id = fn_uid());

GRANT SELECT ON abuse_flags TO authenticated;
CREATE POLICY flags_own_read   ON abuse_flags FOR SELECT TO authenticated USING (flagged_by = fn_uid());
CREATE POLICY flags_staff_read ON abuse_flags FOR SELECT TO authenticated USING (fn_has_permission('flag.handle'));

GRANT SELECT ON responder_profiles TO authenticated;
CREATE POLICY responder_own_read   ON responder_profiles FOR SELECT TO authenticated USING (user_id = fn_uid());
CREATE POLICY responder_staff_read ON responder_profiles FOR SELECT TO authenticated USING (fn_has_permission('responder.approve'));

-- ------------------------------------------------------------ M8 evidence vault: OWNER ONLY. No staff policy exists on purpose.
GRANT SELECT, INSERT, UPDATE, DELETE ON evidence_items, evidence_files TO authenticated;
CREATE POLICY evidence_owner ON evidence_items FOR ALL TO authenticated USING (user_id = fn_uid()) WITH CHECK (user_id = fn_uid());
CREATE POLICY evidence_files_owner ON evidence_files FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM evidence_items e WHERE e.evidence_id = evidence_files.evidence_id AND e.user_id = fn_uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM evidence_items e WHERE e.evidence_id = evidence_files.evidence_id AND e.user_id = fn_uid()));

-- ------------------------------------------------------------ M9
GRANT SELECT ON notifications TO authenticated;
GRANT UPDATE (is_read, read_at) ON notifications TO authenticated;
CREATE POLICY notif_own_read   ON notifications FOR SELECT TO authenticated USING (user_id = fn_uid() AND expires_at > now());
CREATE POLICY notif_own_update ON notifications FOR UPDATE TO authenticated USING (user_id = fn_uid()) WITH CHECK (user_id = fn_uid());

GRANT SELECT, INSERT, UPDATE, DELETE ON safety_resources TO authenticated;
CREATE POLICY resources_public_read ON safety_resources FOR SELECT TO authenticated USING (is_published);
CREATE POLICY resources_staff_all   ON safety_resources FOR ALL TO authenticated USING (fn_has_permission('resource.manage')) WITH CHECK (fn_has_permission('resource.manage'));

-- ------------------------------------------------------------ M10 audit (insert only via fn_audit)
GRANT SELECT ON audit_logs TO authenticated;
CREATE POLICY audit_staff_read ON audit_logs FOR SELECT TO authenticated USING (fn_has_permission('audit.view'));
REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM PUBLIC, anon, authenticated, service_role;

-- ------------------------------------------------------------ views
GRANT SELECT ON v_score_level, v_segment_current_score, v_public_reports, v_moderation_queue, v_admin_stats, v_active_sos TO authenticated;

-- ------------------------------------------------------------ functions callable by signed-in users
-- (each derives the caller from fn_uid(); none accepts a user id as proof of identity)
GRANT EXECUTE ON FUNCTION fn_uid(), fn_has_permission(TEXT), fn_has_role(TEXT), fn_make_point(DOUBLE PRECISION, DOUBLE PRECISION),
  fn_sos_json(UUID), fn_start_sos(UUID, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, REAL, SMALLINT, BOOLEAN, TIMESTAMPTZ),
  fn_activate_sos(UUID), fn_cancel_sos(UUID, TEXT), fn_resolve_sos(UUID, TEXT, BOOLEAN),
  fn_create_share_link(UUID, UUID, UUID, INT, TEXT, BOOLEAN), fn_revoke_share_link(UUID),
  fn_record_pings(UUID, UUID, JSONB), fn_revoke_journey_links(UUID), fn_nearby_places(DOUBLE PRECISION, DOUBLE PRECISION, INT, TEXT, INT),
  fn_review_report(UUID, TEXT, TEXT, UUID), fn_vote_report(UUID, TEXT), fn_flag_abuse(UUID, UUID, TEXT, TEXT, TEXT),
  fn_handle_flag(BIGINT, TEXT), fn_grant_role(TEXT, TEXT), fn_revoke_role(TEXT, TEXT),
  fn_apply_responder(BOOLEAN), fn_set_responder_duty(BOOLEAN, DOUBLE PRECISION, DOUBLE PRECISION, INT),
  fn_decide_responder(TEXT, TEXT), fn_decide_partner(UUID, TEXT), fn_anonymise_user(TEXT),
  fn_apply_partner(TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, TEXT, TEXT), fn_set_account_status(TEXT, TEXT, TEXT),
  fn_require_uid(), fn_max_contacts(), fn_report_json(UUID),
  fn_submit_report(UUID, TEXT, SMALLINT, TEXT, TEXT, TIMESTAMPTZ, DOUBLE PRECISION, DOUBLE PRECISION)
  TO authenticated;

-- service-only (backend privileged connection / scheduler). NOT executable by `authenticated`:
GRANT EXECUTE ON FUNCTION fn_register_user(TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN), fn_mark_phone_verified(TEXT, TEXT),
  fn_view_share_link(TEXT), fn_detect_overdue_journeys(), fn_compute_segment_scores(SMALLINT),
  fn_ensure_ping_partition(DATE), fn_audit(TEXT, TEXT, TEXT, TEXT, JSONB, INET), fn_notify(TEXT, TEXT, TEXT, TEXT),
  fn_match_reports_to_segments(), fn_purge_expired() TO service_role;

-- evidence_items.reference_no defaults to nextval(); the only user-writable table with a plain sequence default
GRANT USAGE ON SEQUENCE evidence_reference_seq TO authenticated;
