# Migration guide

## Files and order (blueprint 13.3)
`001_extensions` → `002_lookup_tables` → `003_identity_access` → `004_trusted_circle` → `005_emergency_location` → `006_road_network_safety` → `007_places` → `008_reporting` → `009_audit` → `010_views_functions_triggers` → `011_indexes` → `101_journeys` → `102_responders_partners` → `103_community_integrity` → `104_evidence_vault` → `105_safety_resources` → `106_row_level_security`.
Sorted by the leading number (so `011` runs before `101`). One transaction per file. There is one history only: table `public.schema_migrations (name, checksum, applied_at)`.

## Commands
```bash
npm run db:status        # [applied]/[pending] per file
npm run db:migrate       # apply pending files; refuses if an applied file was edited (checksum)
npm run db:seed          # idempotent production seeds (roles, permissions, lookups, safety weights)
npm run db:seed:dev      # synthetic development data; refuses when NODE_ENV=production
npm run db:setup         # db:migrate + db:seed in one go (first run)
```
Fresh Supabase project: `db:migrate` → `db:seed` → (dev only) `db:seed:dev`. Alternatively paste each file, in order, into the Supabase SQL editor (then insert the file names into `schema_migrations` or the API will refuse to start).

## Local development / CI
Plain PostgreSQL 16 + PostGIS 3: first run `psql -f database/scripts/local_supabase_shim.sql` (creates `anon/authenticated/service_role` and `auth.jwt()`), then the commands above with `DATABASE_SSL=false`. **Never run the shim on Supabase.**

## Changing the schema later
Add `database/migrations/107_<name>.sql` (never edit an applied file). The runner applies it and records its checksum.

## Deviations from the blueprint (all intentional, all documented)
| # | Deviation | Why |
|---|---|---|
| D1 | `user_id` is **TEXT** (Firebase UID) in every table, not UUID | Firebase owns identity |
| D2 | `users.password_hash` removed | no second password system |
| D3 | `users.phone` optional; unique only while verified | Google users; stops someone blocking another person's number |
| D4 | `user_settings.discreet_mode`, `share_location_on_journey` added | exist in the app UI |
| D5 | `auth_sessions`: no `refresh_token_hash`; metadata + `user_agent` | Firebase owns refresh tokens |
| D6 | `emergency_contacts.relation_label`, `circle_role` added; `relationship_types` gained ROOMMATE, OTHER | UI has free-text relation and 3 roles |
| D7 | `places.details JSONB` | UI shows services/safeguards/highlights |
| D8 | `places.is_synthetic` | dev data is always labelled; never true in production |
| D9 | `incident_reports.landmark`; categories UNSAFE_AREA, ACCIDENT, THEFT, ROAD_HAZARD added | UI requires them |
| D10 | `journeys.destination` nullable, `route_pref`, `journeys` allow OVERDUE→ACTIVE | no geocoder/routing engine yet; user can confirm they are still travelling |
| D11 | `users.identity_mode`, `anonymous_label`, `onboarding_completed_at` | UI identity choice and onboarding gate |
| D12 | `sos_events.reference_no`, `incident_reports.reference_no`, `safety_resources` permission `resource.manage` | UI shows references; resources need a permission |
| D13 | `sos_notifications`: **at most** one recipient (blueprint says exactly one) | the blueprint also requires `ON DELETE SET NULL` on `contact_id`; both cannot hold |
| D14 | Phase-2 triggers/views live in their phase files (103 etc.), not in 010 | they reference tables that do not exist until then |
| D15 | Blueprint DB roles `resq_api/_jobs/_analytics/_backup` not created | Supabase: least privilege is `authenticated` + RLS + SECURITY DEFINER functions; the migrator is `postgres` |
| D16 | Extra functions: `fn_submit_report`, `fn_start_sos`, `fn_review_report`, `fn_purge_expired`, … | atomic/idempotent operations belong in the database |

## Partitions (`location_pings`)
Monthly range partitions. `fn_ensure_ping_partition(date)` creates a partition (RLS on, no direct grants). It is called automatically
by `fn_record_pings` for the month of each point and by the daily purge job (creates the next two months), so a missing partition can never reject an emergency point.
Retention (blueprint 10.4) is `fn_purge_expired()`: journey pings 24 h after the journey ends, SOS pings 90 days after resolution, links 7 days after expiry, notifications at 90 days, sessions 30 days after expiry. Dropping an old partition is the cheap bulk alternative.
