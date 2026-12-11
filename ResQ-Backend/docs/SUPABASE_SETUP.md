# Supabase setup

1. Create a project (choose a region near Dhaka, e.g. Singapore). Save the DB password.
2. **Extensions**: nothing to click. `001_extensions.sql` runs `CREATE EXTENSION postgis / pgcrypto WITH SCHEMA extensions`.
3. **Connection string**: Project Settings → Database → *Connection string*. Use the **Session pooler** (port 5432) or Direct connection for migrations and the API.
   (Transaction pooler, port 6543, also works for the API: the code uses plain transactions, no prepared statements.)
4. `.env` → `DATABASE_URL=postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres`, `DATABASE_SSL=true`.
5. Apply schema: `npm run db:setup` (see `MIGRATION_GUIDE.md`), then `npm run doctor`.
   Passwords with special characters must be URL-encoded inside `DATABASE_URL` (`@` is `%40`, `#` is `%23`); remove the `[ ]` Supabase shows around `[YOUR-PASSWORD]`.
   The *Direct connection* host (`db.<ref>.supabase.co`) is IPv6-only on many home networks; if it does not connect use the Session pooler string.
6. **Hardening (recommended)**
   - Settings → API → *Exposed schemas*: remove `public` (or disable the Data API). All privileges for `anon` are revoked and RLS is on everywhere, but the API does not need the Data API at all.
   - Never put the `service_role` key in the app. This backend does not use it.
7. **Optional: Supabase Data API with Firebase tokens**. Authentication → Sign In / Providers → Third-party → add *Firebase* with your project id. Tokens must carry `role: authenticated`
   (set at registration; backfill with `npm run firebase:backfill-claims`). RLS policies already use `auth.jwt()->>'sub'`.
8. **Backups**: Database → Backups (daily on paid plans). Blueprint targets: RPO 24 h, RTO 2 h; test a restore into a clean project before the demo.

## How the API uses the database
`DatabaseService.withUser(uid, fn)` opens a transaction, runs `set_config('request.jwt.claims', '{"sub":"<uid>","role":"authenticated"}', true)` and `SET LOCAL ROLE authenticated`.
`search_path` is set to `public, extensions` inside the same transaction (not as a connection startup option, which poolers may reject). The Supabase `postgres` role is allowed to switch roles; `npm run doctor` verifies it. From then on RLS applies exactly as for the Data API. `withService` (no role switch) is used only for registration with a token-verified uid, scheduled jobs and the public share-link viewer.

## Storage
Report photos and evidence files are **not implemented** (only metadata tables/endpoints exist). When you add them, create **private** Supabase Storage buckets, upload from the backend with the service-role key (backend only), and store `storage_key` + `sha256` in `report_media` / `evidence_files`. Evidence must be encrypted on the device first.
