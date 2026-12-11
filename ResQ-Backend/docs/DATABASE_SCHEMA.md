# Database schema

Authoritative design: the *ResQ Database Design & Development Roadmap*. Implemented in full: **44 tables in 10 modules**, 17 migration files (`001`–`011`, `101`–`106`), views, functions, triggers, RLS.
- Complete column list, constraints and indexes: **`DATA_DICTIONARY.md`** (generated from the live schema).
- ER diagrams per module: **`ER_DIAGRAMS.md`** (Mermaid, generated from the foreign keys; `ON DELETE` rule on every edge).
- Deviations from the blueprint (D1–D16): **`MIGRATION_GUIDE.md`**.

| Module | Tables |
|---|---|
| M1 Access & Identity | users, roles, permissions, role_permissions, user_roles, user_settings, devices, auth_sessions |
| M2 Trusted Circle | relationship_types, emergency_contacts |
| M3 Emergency & Live Location | sos_trigger_types, sos_events, sos_notifications, location_pings (monthly partitions), location_share_links |
| M4 Journey Guardian | journeys, journey_checkins |
| M5 Road Network & Safety Engine | road_types, road_nodes, road_segments, time_bands, safety_factors, safety_weight_configs, safety_weight_config_items, segment_safety_scores, segment_score_factors, route_options, route_option_segments |
| M6 Places & Partners | place_categories, places, place_opening_hours, partner_businesses |
| M7 Community & Reporting | incident_categories, incident_reports, report_media, report_confirmations, abuse_flags, reputation_events, responder_profiles |
| M8 Evidence Vault | evidence_items, evidence_files |
| M9 Content & Alerts | notifications, safety_resources |
| M10 Administration & Audit | audit_logs |

## Ethical rule kept in the data model
No table stores "safe/unsafe". A segment score carries `data_confidence` and per-factor `segment_score_factors`; `v_score_level` returns `limited_data / higher_confidence / moderate / lower_confidence`; the API always returns the disclaimer *"Safety score is an estimation based on available information and does not guarantee personal safety."* Missing data is scored neutral (0.5) **and** lowers confidence. Synthetic road/place data is labelled (`is_synthetic`, names end with "(synthetic)"); no real scores or roads are shipped.

## Integrity rules implemented (and tested)
One open SOS per user (partial unique index) · idempotent SOS/report creation (`client_event_id`, `client_report_id`) · SOS and journey state machines (triggers) · SOS creation atomic (`fn_start_sos`: SOS row + one notification per contact + inbox row in one transaction) · coordinates validated by `fn_make_point` · safety weights must total 100 at commit (deferred constraint trigger) · one active weight config · contact limit 5 (trigger) · unique phone per user · no self-confirmation (trigger) · exactly one target per abuse flag · append-only `audit_logs` (trigger + revoked privileges + no TRUNCATE) · report location snapped to a 0.0005° grid (~50 m) in a trigger so the exact point is never stored · duplicate reports from the same reporter/category/cell within 24 h are stored as `DUPLICATE` (status factor 0) · 10 reports/hour limit.

## Views, functions, jobs
Views: `v_user_reputation`, `v_score_level`, `v_segment_current_score`, `v_public_reports` (verified, fuzzed, no reporter), `v_moderation_queue` (needs `report.review`, no reporter), `v_admin_stats` (aggregates, buckets < 5 hidden), `v_active_sos`.
Functions callable by signed-in users (identity from `fn_uid()`): `fn_start_sos`, `fn_activate_sos`, `fn_cancel_sos`, `fn_resolve_sos`, `fn_record_pings`, `fn_create_share_link`, `fn_revoke_share_link`, `fn_revoke_journey_links`, `fn_nearby_places`, `fn_submit_report`, `fn_review_report`, `fn_vote_report`, `fn_flag_abuse`, `fn_handle_flag`, `fn_grant_role`, `fn_revoke_role`, `fn_apply_responder`, `fn_set_responder_duty`, `fn_decide_responder`, `fn_apply_partner`, `fn_decide_partner`, `fn_set_account_status`, `fn_anonymise_user`.
Service-only (not executable by `authenticated`): `fn_register_user`, `fn_mark_phone_verified`, `fn_view_share_link`, `fn_detect_overdue_journeys`, `fn_compute_segment_scores`, `fn_purge_expired`, `fn_ensure_ping_partition`, `fn_audit`, `fn_notify`.
Jobs (`src/jobs`): overdue journeys every minute (ACTIVE→OVERDUE+prompt; unanswered after another grace → ESCALATED + `JOURNEY_TIMEOUT` SOS), purge daily 03:15 Asia/Dhaka, scoring daily 03:30.

## Row Level Security (migration 106)
Default-deny: privileges revoked from PUBLIC/anon/authenticated, then granted per table (column-level for `users`, `incident_reports`, `notifications`, `journeys`). Identity = `auth.jwt()->>'sub'` through `fn_uid()`.
| Data | Who can read | Who can write |
|---|---|---|
| users | self; `user.suspend` holders | self, only name/language/avatar/identity/onboarding columns |
| user_settings, devices, auth_sessions, emergency_contacts | owner | owner |
| sos_events, location_pings, location_share_links | owner **only** (no staff policy exists) | only via definer functions |
| sos_notifications | owner of the SOS; the responder it targets | responder: reply columns only |
| journeys, journey_checkins | owner | owner (state-machine trigger); check-ins limited to `USER_CONFIRMED` |
| incident_reports, report_media | reporter | reporter, only while `SUBMITTED`, only text/severity |
| public reports | everyone signed in, via `v_public_reports` | moderators via `fn_review_report` (audited) |
| evidence_items/files | owner **only** | owner |
| notifications | owner (unexpired) | owner: mark read only |
| audit_logs | `audit.view` | `fn_audit` only; update/delete/truncate impossible |
| user_roles | self; `role.grant` | `fn_grant_role/revoke_role` only |
| places | verified+active for everyone | `place.manage` |
| reference data (roles, lookups, roads, scores) | signed in | – (seeds / `config.manage`) |
Proven by `test/db/rls.db-spec.ts` (allowed *and* denied cases, run as `authenticated` with real JWT claims).
