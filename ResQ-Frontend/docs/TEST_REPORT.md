# Test report (what actually ran)

Date of run: 2026-12-01. Environment: Ubuntu 24, Node 22, **PostgreSQL 16.13 + PostGIS 3.4 (local)**, no Firebase project, no Supabase project, no phone/emulator.
Nothing below was fabricated. Section C/D lists what **could not** be run here and must be run by you.

## A. Executed and passed locally

### Backend — `npm run test:all` → **140 passed / 0 failed** (6 suites)
| Suite | Tests | What it proves |
|---|---|---|
| `test/unit` | 35 | env schema (each required variable reported), auth guard (public/missing/bearer/expired/revoked, uid taken only from the token), DB error → HTTP mapping, exception filter shape & no leakage on 500, envelope, relation mapping, share-token pattern/hash, DTO validation (SOS, report, profile E.164) |
| `test/db/schema` | 23 | fresh migration from an empty DB (all 17 files, order, **exactly 44 tables**), re-run is a no-op, seeds idempotent (row counts unchanged on re-run), weights total 100 with one active config, **every FK column indexed**, GiST indexes present, one-open-SOS partial unique index, partitioning + on-demand partition, RLS enabled on every table, CHECK/UNIQUE rejections (bad status, severity 6, battery 120, weights ≠ 100 at commit, second open SOS, SOS state machine, contact limit, duplicate phone, self-confirmation, flag target, coordinates, E.164/email), `RESTRICT`/`CASCADE`/`SET NULL` behaviour |
| `test/db/rls` | 14 | owner reads own data; another user sees **0 rows** in 11 private tables and cannot update/delete/insert for them; cannot act on someone's SOS through functions; cannot grant themselves ADMIN or edit status; cannot call service-only functions; `anon` has no table access; no identity ⇒ nothing; **ADMIN and MODERATOR cannot read evidence/contacts/pings/SOS/links**; audit log readable only with `audit.view` and impossible to UPDATE/DELETE/TRUNCATE even as owner; role grants are permission-checked and audited; partitions not directly readable |
| `test/db/sos` | 12 | SOS + notifications + inbox in one transaction; replay of the same `client_event_id` creates nothing; **6 concurrent triggers → exactly one winner**; foreign `client_event_id` refused; SHAKE countdown → activate/cancel; resolve idempotent and revokes links; full rollback on failure; works without GPS; pings only while ACTIVE, late pings land in the right partition; share link stores only the hash, returns only the latest ping, expires and revokes; foreign contact refused |
| `test/db/domain` | 23 | report fuzzing (~50 m), idempotency, location rules, duplicate → `DUPLICATE`, rate limit; moderation queue hides reporter; verification publishes via `v_public_reports` (exact column list asserted); reputation ledger; votes; flags; admin stats suppress small buckets; journeys (state machine, one live journey, overdue → prompt → grace → ESCALATED → `JOURNEY_TIMEOUT` SOS); nearby places (Q1: verified only, nearest first, radius, activity places hidden); GiST index used on 20 000 rows (`EXPLAIN`); scoring job (score 0–100, **confidence < 1**, 8 factor rows, reports lower the score); account anonymisation; notifications read-only content |
| `test/e2e` | 33 | The real Nest app + real Postgres through HTTP (supertest): missing/malformed/expired/revoked tokens; body `uid` rejected; registration idempotent; phone verified only from the token claim; profile/settings; **contacts CRUD persisted in PostgreSQL**; full SOS lifecycle incl. share link + public viewer; second SOS 409; second user cannot read/modify any of it; reports submit/replay/validation/moderation/publication/votes; RBAC 403s and immediate role revocation; journeys; places; notifications; evidence owner-only; logout revocation; account deletion |

**Important limit:** in `test/e2e` Firebase Admin is replaced by `test/helpers/fake-firebase.ts` (a test double). Everything after authentication is real.

### Backend — other executed checks
- `tsc --noEmit` clean; `nest build` succeeds (Swagger plugin generates 34 DTO schemas, 81 operations → `docs/openapi.json`).
- Startup of the compiled server: missing config → lists all 5 missing variables; malformed Firebase private key → "Firebase Admin could not be initialised…"; wrong DB password → "Database is not usable… run npm run db:migrate"; valid config → boots, `/health/ready` = ready, `/api/docs` 200.
- **Real Firebase Admin guard** (server with a generated RSA key, no Firebase network): no token → `AUTH_MISSING_TOKEN`; garbage JWT → `AUTH_INVALID_TOKEN`; **unsigned forged JWT claiming `uid: victim` with the right aud/iss → `AUTH_INVALID_TOKEN`**.

### Frontend — `npm test` → **52 passed / 0 failed** (3 suites)
`mappers` (phone E.164 normalisation, report/incident/urgency/time mapping, honest delivery labels, settings/profile/SOS/journey/place mapping, map projection, open-hours labels), `authErrors` (every Firebase code → message/field; no account enumeration), `http` (token attached; **one** forced refresh then retry; session ends on second 401 / revoked; signed-out requests never hit the network; network failure is a typed error — never mock data; GET and idempotent POST retries; plain POST not retried; 409 carries the active SOS; 5xx retry; timeout).
- `tsc --noEmit` clean (strict). `npm run lint:copy` passes (project's own copy/emoji linter).
- `npx expo export --platform android` bundles the whole app with Metro (3.2 MB Hermes bytecode): all imports (React Native Firebase, Google Sign-In, location, contacts…) resolve.

## B. Passed against a real configured cloud project
**None.** No Firebase or Supabase project was available. Not claimed.

## C. Requires your credentials / dashboard setup (not executed)
Real ID-token verification against Google's keys · SMS OTP delivery and code validation · Google sign-in · password-reset email · custom-claim write (`setCustomUserClaims`) and Supabase third-party-auth acceptance · migration on a real Supabase project (PostGIS in the `extensions` schema, `postgres` → `SET ROLE authenticated`) · pooler (6543) behaviour · the Day 1 acceptance checklist in `RUN_GUIDE.md` (real Firebase + Supabase + device).
Checklist to run it: `docs/SETUP_GUIDE.md` §5, then repeat the scenario in `test/e2e/app.e2e-spec.ts` by hand or by pointing that suite at a test project with real tokens.

## D. Requires a physical device / emulator (not executed)
Rendering and navigation of every screen, session restore after app restart, Phone-OTP auto-retrieval, Google picker, location permission prompts and GPS fixes, contact picker, battery level, offline SOS queue + automatic retry, Share sheet, keyboard/safe-area behaviour. The logic behind them is unit-tested; the screens were type-checked and bundled but **not run**.

## E. Defects found by this testing and fixed
1. New monthly partitions created at run time had no RLS/grant lock-down → `fn_ensure_ping_partition` now secures each partition.
2. `evidence_items` insert failed for users (sequence privilege) → `GRANT USAGE` added.
3. Journey escalation happened in the same run as the overdue prompt → now waits one grace period after the prompt.
4. A user with SUSPENDED status could not start an SOS → emergencies are never blocked (only deleted accounts).
5. Frontend HTTP client retried with the stale token after a forced refresh → fixed (`fresh` token reused).
6. 409 "SOS already active" lost the active SOS in the error envelope → `active` now passed through.
7. Public share page was mounted under `/api/v1/s` → neutral version, `/s/:token`.
8. React Native Firebase does not provide `linkWithPhoneNumber`; implemented `verifyPhoneNumber` + `PhoneAuthProvider.credential` + `linkWithCredential` instead.

## F. Day 1 changes made after the results above (not covered by the 140 + 52 tests)
Changed: `src/database/database.service.ts` (search_path set per transaction instead of a connection startup option), `src/config/configuration.ts`
(strip quotes around the private key; `RENDER_EXTERNAL_URL` fallback), `scripts/migrate.js` (TLS like the API), `app.config.js` (Firebase files from file or EAS file variable).
New: `scripts/doctor.js` (backend and app), `Dockerfile`, `render.yaml`, `eas.json`.
How checked **in the sandbox that prepared this zip** (no npm registry, no Postgres, no Firebase): JavaScript syntax of every changed/new file; both doctor scripts run
against fake `pg`/`firebase-admin` modules and mock HTTP servers (14 backend scenarios, 3 app scenarios, all behaved as intended); the key-unquoting expression and `app.config.js` exercised directly.
**Not re-run:** `npm test`, `npm run test:all`, `npm run typecheck`, the Docker build, an EAS build. Run `npm ci && npm run typecheck && npm test` first, and `npm run test:all` if you have a local PostgreSQL.
