# ResQ: how to run it (Day 1)

Goal of Day 1: **sign up, add a contact and trigger an SOS on your own Android phone, against a real Firebase project and a real Supabase database, and see the rows appear.**

Folders in this zip: `ResQ-Backend/` (NestJS API) and `ResQ-Frontend/` (Expo app). Commands below work in Windows PowerShell and in macOS/Linux terminals unless noted.

Time estimate: 2 to 3 hours the first time, most of it waiting for builds and for Firebase/Supabase consoles.

---

## Part 0: Install once

| Tool | Check | Notes |
|---|---|---|
| Node.js 20 or 22 | `node -v` | https://nodejs.org (LTS) |
| Git | `git --version` | needed by EAS Build and for pushing the backend to GitHub |
| EAS CLI | `eas --version` | `npm i -g eas-cli` |
| Accounts | – | Expo (expo.dev), GitHub, Render (render.com), Firebase + Supabase (you already have both projects) |
| An Android phone | – | to install the APK; allow "install unknown apps" when asked |

You do **not** need Android Studio for this route (EAS builds in the cloud).

---

## Part 1: Rotate the secrets (do this first)

The zips you uploaded contained a live Firebase service-account private key and the Supabase database password (`.env` files). They are not in this new zip, but because they were shared, treat them as exposed:

1. **Firebase key:** Firebase console > Project settings > Service accounts > **Generate new private key**. Then Google Cloud console > IAM & Admin > Service accounts > `firebase-adminsdk-...` > Keys > **delete the old key**.
2. **Supabase password:** Project Settings > Database > **Reset database password**.
3. Keep the new values only in `ResQ-Backend/.env` (git-ignored) and in Render's dashboard. Never paste them into chats or commit them.

(`google-services.json` and `GoogleService-Info.plist` are client configuration, not secrets. They stay in the app folder.)

---

## Part 2: Backend

### 2.1 Install and configure
```bash
cd ResQ-Backend
npm ci
cp .env.example .env        # Windows: copy .env.example .env
```
Edit `.env`:

| Variable | Where it comes from |
|---|---|
| `FIREBASE_PROJECT_ID` | `resq-2168b` (your Firebase project id) |
| `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | the **new** service-account JSON from Part 1. Put the whole `private_key` on one line in quotes, keeping the `\n` sequences |
| `DATABASE_URL` | Supabase > **Connect** > **Session pooler** string (host `aws-0-<region>.pooler.supabase.com`, port **5432**, user `postgres.<project-ref>`). Replace `[YOUR-PASSWORD]` **and remove the brackets**. If the password has `@ # / ?` or spaces, URL-encode them (`@` = `%40`, `#` = `%23`), or reset it to letters and digits |
| `PUBLIC_BASE_URL` | `http://localhost:3000` for now; the deployed https address later |
| `DATABASE_SSL` | leave `true` |

### 2.2 Create the database and check everything
```bash
npm run db:setup            # applies the 17 migrations and the reference seeds
npm run db:seed:dev         # OPTIONAL: 5 labelled synthetic help places near Dhanmondi
npm run doctor              # preflight
```
`npm run doctor` must end with `0 failure(s)`. It checks your variables, that the Firebase key is valid and accepted by Google, that Supabase is reachable, PostGIS, migrations, seeds, that PostgreSQL really sees the signed-in user id (the role switch row-level security depends on), and that an unknown user sees 0 contacts.
If a line says `[FAIL]` it prints what to do next. Fix top to bottom and run it again.

Optional safety net (needs no database): `npm run typecheck && npm test`.

### 2.3 Run it locally
```bash
npm run build && npm start        # or: npm run start:dev
```
Open http://localhost:3000/api/v1/health/ready. Expected: `ready` with `database: up`, `firebase: up`. Swagger: http://localhost:3000/api/docs.

### 2.4 Deploy it (so the phone can reach it)
1. Make a **private** GitHub repository from the `ResQ-Backend` folder: `git init`, `git add -A`, `git commit -m "backend"`, push. Check `git status` first: `.env` must not appear.
2. Render > **New** > **Blueprint** > pick the repository (it reads `render.yaml`). Render asks for four secrets: `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `DATABASE_URL`. Use the same values as your `.env`. Paste the private key either with `\n` sequences or with real line breaks; surrounding quotes are tolerated.
3. Wait for the deploy. Your address looks like `https://resq-api-xxxx.onrender.com`. `PUBLIC_BASE_URL` is picked up automatically from Render.
4. Check it from your computer:
```bash
npm run doctor -- --skip-db --skip-firebase --url https://resq-api-xxxx.onrender.com
```
Expected: health ok, ready ok, and `401 AUTH_MISSING_TOKEN` for an anonymous request.

Free-tier warning: a free Render instance sleeps after about 15 minutes. The first request then takes up to a minute (the app may show "Can't reach ResQ": open `/api/v1/health` in the phone's browser to wake it, then retry), and the background scheduler (journey escalation) does not run while it sleeps. Fine for Day 1; use an always-on plan before a real demo.

Other hosts work the same way: the `Dockerfile` listens on `$PORT`.

**Option B, no deploy yet:** run the backend on your computer, set the app's `.env` to `http://<your-computer-Wi-Fi-IP>:3000` (not `localhost`), allow Node/port 3000 in Windows Firewall, and keep phone and computer on the same Wi-Fi. This only works with the development build (debug builds allow plain http).

---

## Part 3: The app (EAS development build)

Why a development build: the app uses native Firebase (phone OTP, Google sign-in, sessions), which **Expo Go cannot run**. A development build is your own app with the Expo dev tools inside; you still edit code and reload instantly.

### 3.1 Install
```bash
cd ResQ-Frontend
npm install
cp .env.example .env        # Windows: copy .env.example .env
```
Edit `.env`: `EXPO_PUBLIC_API_URL=https://resq-api-xxxx.onrender.com` (no trailing slash). Leave `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` as in `eas.json` (already filled with your web client id).
Also set the same URL in `eas.json`, profile `base` (used by cloud builds of `preview`/`production`).

### 3.2 Firebase console (once)
- Authentication > Sign-in method: enable **Email/Password**, **Phone**, **Google**.
- Authentication > Settings > SMS region policy: allow **Bangladesh**.
- Authentication > Phone > **Phone numbers for testing**: add your number with a fixed code, so you can test OTP without SMS cost or delays.

### 3.3 Create the signing key and register its fingerprints (this is the step that usually breaks Phone OTP and Google sign-in)
```bash
eas login
eas init                                  # creates the Expo project; it writes the project id into app.json
eas credentials --platform android
```
In the menu choose the build profile **development**, then the keystore option, and let EAS **generate a new keystore** if it has none. Open it again to see the fingerprints and note **SHA-1** and **SHA-256**. (Menu wording changes between EAS CLI versions; you are looking for the keystore and its fingerprints.)

If `eas init` says it cannot write the project id automatically, add it by hand to `app.json` inside `"expo"`: `"extra": { "eas": { "projectId": "<the id it printed>" } }`.

Then in Firebase: Project settings > Your apps > Android (`app.resq.safety`) > **Add fingerprint**: add SHA-1, then SHA-256. Click **google-services.json** to download the new file and **replace** `ResQ-Frontend/google-services.json`.

The shipped `google-services.json` has no SHA-1 at all, which is why `npm run doctor` reports it as a failure until you do this.

### 3.4 Check, commit, build
```bash
npm run doctor              # no [FAIL] allowed. (Warnings about preview/production URLs are fine for now)
git init                    # skip if already a repository
git add -A
git commit -m "ResQ app baseline"
npm run eas:dev             # = eas build --profile development --platform android
```
`git status` must not list `.env`. EAS only uploads files that git tracks; that is why `google-services.json` is committed.
The build runs in the cloud (queue plus roughly 10 to 20 minutes). When it finishes, open the link or scan the QR code **on your phone**, download the APK and install it.

### 3.5 Start the app
```bash
npm start                   # expo start --dev-client
```
Open the installed **ResQ** app on the phone; it finds your computer over Wi-Fi (or scan the QR in the terminal). If it cannot connect:
- both devices on the same Wi-Fi; allow Node through Windows Firewall, or
- `npx expo start --dev-client --tunnel`, or
- USB cable with USB debugging: `adb reverse tcp:8081 tcp:8081`.
After editing `.env` always restart with `npx expo start --dev-client --clear`.

### 3.5b For demos without a computer: standalone build
Put the https URL in `eas.json`, then `npm run eas:preview`. That APK carries its own JavaScript and needs no Metro.

---

## Part 4: Day 1 acceptance checklist

Tick these on the phone. "Check" says where to see proof.

| # | Do | Check |
|---|---|---|
| 1 | Open `<backend>/api/v1/health/ready` in the phone browser | `ready`, database up, firebase up |
| 2 | Open the app | Splash, carousel, welcome. No "Sign-in is unavailable" |
| 3 | Create an account (email + password) | Firebase > Authentication > Users shows it |
| 4 | Finish registration | Supabase > Table Editor > `users`, `user_settings`: one row each; `user_roles`: role USER |
| 5 | Verify the phone number with OTP (your Firebase test number is fine) | `users.phone_verified` becomes true |
| 6 | Profile setup, then add a trusted contact (type a number or pick one) | row in `emergency_contacts`. A 6th contact is refused |
| 7 | Allow location permission | Permissions screen shows it granted |
| 8 | Close the app completely, reopen | you are still signed in and land on Home |
| 9 | On Home, press and hold the SOS button for 3 seconds (a quick tap only opens the "hold for three seconds" screen) | `sos_events`: one ACTIVE row; `sos_notifications`: one QUEUED row per contact; `location_pings` grows about every 10 s |
| 10 | On the active SOS screen tap **Share live tracking link**, send it to yourself, and open it on a computer (`https://<backend>/s/<token>`) | the share page shows the latest position |
| 11 | Resolve the SOS | `sos_events.status` = RESOLVED and the link stops working |
| 12 | Airplane mode, trigger SOS, then reconnect | exactly one SOS row for that attempt (no duplicate) |
| 13 | Submit an incident report | `incident_reports` row, location fuzzed, waiting for moderation |
| 14 | Zones tab (only if you ran `db:seed:dev` and are within 2.5 km of Dhanmondi) | the labelled synthetic places appear |
| 15 | Log out and log in again | works; Firebase session revoked on logout |

What is **expected not to work yet** (these are Day 2+ items): contacts do not actually receive an SMS or push (the app says "Alert queued"), shake-to-SOS is only a simulation, the 10-second cancel countdown does not exist yet, the map is schematic. Do not treat those as Day 1 bugs.

Safety: `config.enableDeviceDialer` in `src/theme/index.ts` is `false`, so no button dials a real number (including 999) while you test. Leave it that way.

---

## Part 5: Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| `npm run doctor` (backend): `ENOTFOUND` / `ENETUNREACH` | wrong host, or your network cannot use the IPv6-only direct host. Use the **Session pooler** string |
| `Tenant or user not found` | username must be `postgres.<project-ref>` on the pooler; region in the host must match your project |
| `password authentication failed` | password wrong or not URL-encoded; reset it and update `DATABASE_URL` |
| Backend refuses to start: `Database is not usable ... migrations` | run `npm run db:setup` |
| `Firebase rejected the credentials` | old (revoked) key, or key from another project. Generate a new key (Part 1) |
| Render deploy is live but `/health/ready` is 503 | one of the four secrets is wrong; Render > Logs shows which check failed |
| App: "Can't reach ResQ" | server asleep (wake it with `/api/v1/health`), wrong `EXPO_PUBLIC_API_URL`, forgot `--clear` after editing `.env` |
| EAS: build fails with `google-services.json was not found` | the file is git-ignored or not committed: `git add google-services.json && git commit` |
| EAS asks to commit / complains about a dirty tree | `git add -A && git commit -m wip` |
| OTP never arrives, `auth/app-not-authorized`, `missing-client-identifier` | SHA-1/SHA-256 not added, or you did not re-download `google-services.json` and rebuild; Phone provider off; Bangladesh blocked in SMS region policy. Use a Firebase test number to separate "SMS delivery" from "config" |
| Google sign-in `DEVELOPER_ERROR` | SHA-1 of the installed build is not in Firebase (Part 3.3) |
| 401 "Your session has ended" right after login | backend `FIREBASE_PROJECT_ID` differs from the app's Firebase project |
| Phone cannot reach Metro | see Part 3.5 |

---

## Part 6: What was changed in this version of the zip

**Removed** (should never have been in the zip): both `.env` files with real secrets; `dist/` (build output); the generated `android/` folder with Gradle caches and a `local.properties` holding your Windows SDK path (EAS regenerates it); the `.expo` cache; `package-backup.json` (an old Expo 54 dependency list that contradicted `package.json`).

**Fixed:**
1. **EAS could not have built the app.** `google-services.json` was git-ignored, and EAS only uploads tracked files. It is now tracked; `app.config.js` also accepts EAS file variables and fails early with a clear message instead of an obscure native error.
2. **No EAS configuration existed.** Added `eas.json` (development / preview / production profiles).
3. **`google-services.json` had no SHA-1**, so phone OTP and Google sign-in would have failed on any device. The process to fix it is Part 3.3 and `npm run doctor` flags it.
4. **Database connection robustness:** the API set `search_path` through a connection startup option, which Supabase poolers may reject. It is now set inside each transaction (works with every pooler mode). I could not test this against Supabase from here; `npm run doctor` tests the real behaviour on your project.
5. **Migration runner TLS** was inconsistent with the API (it relied on the URL alone). Aligned.
6. **Hosting:** private-key values pasted with wrapping quotes are tolerated; `PUBLIC_BASE_URL` falls back to Render's URL.
7. Docs: duplicate heading, `Expo Go` / `prebuild` instructions updated for EAS, the nonexistent "17-step scenario" replaced by the checklist in Part 4, and an honest addendum in `TEST_REPORT.md` about what has and has not been re-run.

**Added:** `scripts/doctor.js` in both projects, `Dockerfile`, `.dockerignore`, `render.yaml`, `eas.json`, `npm run db:setup / doctor / eas:dev / eas:preview`, this guide.

**Not verified (no internet, npm registry, Postgres, Docker or device in the environment that prepared this zip):** `npm ci`, the TypeScript build and the 140 + 52 existing tests after my edits, the Docker image, any EAS build, and everything that talks to the real Firebase and Supabase. Run `npm ci && npm run typecheck && npm test` in `ResQ-Backend` and `npm run typecheck && npm test` in `ResQ-Frontend` first; they take about a minute and tell you at once whether my edits compile.
