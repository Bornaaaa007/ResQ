# Setup guide (follow in this order)

You need: Node 20+, a Firebase project, a Supabase project. Time: ~30 minutes.

## 1. Firebase (identity)  → details in `AUTHENTICATION_SETUP.md`
1. console.firebase.google.com → create project (note the **Project ID**).
2. Authentication → Sign-in method → enable **Email/Password**, **Phone**, **Google**.
3. Add an **Android app** (package `app.resq.safety`) and an **iOS app** (bundle `app.resq.safety`); download
   `google-services.json` and `GoogleService-Info.plist` (they go in the *frontend* project root, never committed).
4. Android: add your debug **SHA-1** and SHA-256 (needed for Phone OTP and Google sign-in).
5. Project settings → Service accounts → **Generate new private key**. Copy `project_id`, `client_email`, `private_key`
   into the backend `.env` (`FIREBASE_*`). Do not commit the JSON.

## 2. Supabase (database)  → details in `SUPABASE_SETUP.md`
1. supabase.com → New project. Save the database password.
2. Project Settings → Database → **Connection string** → copy the *Session pooler* URI into `DATABASE_URL`
   (replace `[YOUR-PASSWORD]`). `DATABASE_SSL=true`.
3. Apply the schema (from your machine): `npm run db:setup` → see `MIGRATION_GUIDE.md`. If the password contains `@ # / ?` or spaces, URL-encode it in `DATABASE_URL`
   (Supabase shows it as `[YOUR-PASSWORD]`: remove the brackets too).

## 3. Backend
```bash
cp .env.example .env     # edit; PUBLIC_BASE_URL = where contacts can reach this server
npm ci && npm run build
npm run start:dev        # or npm start
curl http://localhost:3000/api/v1/health/ready   # {"data":{"status":"ready",...}}
```
Create the first administrator (there is deliberately no API for this): sign in once from the app, copy your UID
from Firebase console → Authentication → Users, then `npm run admin:grant -- <uid> ADMIN`.

## 4. Frontend → see the frontend project's `docs/SETUP_GUIDE.md`
Set `EXPO_PUBLIC_API_URL` to the URL of this backend (LAN IP when testing on a phone).

## 5. Verify
- `npm run doctor` → no [FAIL] (add `-- --url https://<deployed-api>` after deploying)
- `GET /api/v1/health/ready` → `ready`
- App: register → SMS code arrives → profile setup → add contact → check the row in Supabase Table Editor (`emergency_contacts`).
- Swagger: `/api/docs` (disable in production with `SWAGGER_ENABLED=false`).

## Production notes
`NODE_ENV=production`, `SWAGGER_ENABLED=false`, set `CORS_ORIGINS` only if a web client exists, put the API behind HTTPS
(a link sent to a contact must be https), keep `FIREBASE_CHECK_REVOKED=true`, set `DATABASE_SSL_CA` for full certificate
verification, run **one** scheduler-enabled instance or several (jobs are safe under concurrency), and rotate the service-account key periodically.

## Deploying (Render, Docker)
`Dockerfile` is in this folder and `render.yaml` is at the top of the repository. In Render: New > Blueprint > pick the repository.
Fill the four secret variables Render asks for (`FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `DATABASE_URL`).
`PUBLIC_BASE_URL` is taken from Render's `RENDER_EXTERNAL_URL` when you do not set it. Run the migrations from your own computer
(`npm run db:setup`), never from the container. Free instances sleep when idle: the first request can take about a minute and the
scheduler (journey escalation) does not run while asleep, so use an always-on plan for a real demo.
