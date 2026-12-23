# ResQ Backend (NestJS + Supabase PostgreSQL + Firebase Auth)

REST API for the ResQ women's-safety app. Identity comes from **Firebase Authentication** (the backend verifies every
ID token with the Firebase Admin SDK). Data lives in **Supabase-hosted PostgreSQL + PostGIS**, built exactly from the
database blueprint (44 tables, 10 modules) with Row Level Security.

```
Expo app ──(Firebase ID token)──▶ NestJS API ──(user-scoped transaction: JWT sub + ROLE authenticated)──▶ PostgreSQL (RLS)
   │                                   │
   └── Firebase Auth (login/OTP/Google)└── Firebase Admin: verify token, revoke sessions, delete user
```

| Path | What |
|---|---|
| `src/` | NestJS modules: auth, users, contacts, emergency (SOS + share links), journeys, places, reports, notifications, safety, resources, responders, partners, evidence, admin, audit, jobs, health |
| `database/migrations/` | 17 ordered SQL files `001`–`011`, `101`–`106` (blueprint order) |
| `database/seeds/` | idempotent lookup/RBAC/weights seeds + `004_dev_sample_data.sql` (synthetic, dev only) |
| `database/scripts/local_supabase_shim.sql` | local/CI only: emulates Supabase roles + `auth.jwt()` |
| `scripts/` | `migrate.js` (runner), `doctor.js` (preflight), `grant-role.ts` (first admin), `backfill-claims.ts`, doc generators |
| `Dockerfile`, `../render.yaml` | container image and Render blueprint for deploying the API (see `../RUN_GUIDE.md`) |
| `test/` | unit (35), database (72), API end-to-end (33) |
| `docs/` | all documentation (start with `SETUP_GUIDE.md`) |

## Quick start
```bash
cp .env.example .env            # fill Firebase + Supabase values (docs/ENVIRONMENT_VARIABLES.md)
npm ci
npm run db:setup                # = db:migrate (001..106) + db:seed (roles, permissions, lookups, safety weights)
npm run db:seed:dev             # OPTIONAL, development only: synthetic help zones (labelled "(synthetic)")
npm run doctor                  # preflight: env, Firebase key, database, RLS, PostGIS (add -- --url https://... for a deployed server)
npm run build && npm start      # or: npm run start:dev
# http://localhost:3000/api/v1/health/ready      http://localhost:3000/api/docs (Swagger)
```
The server **refuses to start** (with a clear message) if configuration is missing, the Firebase key is invalid,
the database is unreachable, or migrations are not applied. It never falls back to mock data.

## Security model in one paragraph
Every route requires a verified Firebase ID token (global guard; only health and the public share-link viewer are
public). The UID comes **only** from the verified token. Ordinary requests run inside a transaction that sets
`request.jwt.claims = {sub: <uid>}` and `SET LOCAL ROLE authenticated`, so PostgreSQL RLS (`auth.jwt()->>'sub'`) is the
final authority: even a bug in a controller cannot return another user's contacts, SOS, locations or evidence. Operations
that must bypass RLS (registration with a token-verified uid, jobs, the public link viewer) are few, explicit and use
the privileged connection. No staff role — including ADMIN — can read private evidence, contacts, pings or SOS records.

See `docs/IMPLEMENTATION_SUMMARY.md` for what is and is not implemented, and `docs/TEST_REPORT.md` for honest test results.
