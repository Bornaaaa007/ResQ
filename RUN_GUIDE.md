# ResQ: how to run it (Day 1 + Day 2)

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


---

# Day 2: the finishing work (all free)

Everything below uses free services only. Nothing needs Firebase Blaze, Twilio or a credit card.

## Part 7: What Day 2 adds

| Area | What it does | Free service used |
|---|---|---|
| SOS countdown | Hold 3 s, then a 10 s "Cancel / Send now" screen. Shake to SOS starts the same countdown; if the phone is in a pocket and nobody cancels, the **server** activates it after 15 s (fail-safe). | none |
| Alerting the circle | (1) Contacts who also use ResQ with the same verified phone number get a **push alert** with their own live link. (2) The app then opens **your phone's SMS app** with one live link for the whole circle already filled in; you tap Send. | Expo push + FCM (free), your own SIM |
| Live page for contacts | Map with your trail (Leaflet + OpenStreetMap), "I'm on my way" button, call 999, "alert ended" state. You see "On the way" next to their name. | OpenStreetMap tiles |
| After the SOS | "I'm safe" / "I need help" check-in saved on the SOS, trail map, one-tap "I'm safe" text. | none |
| Real maps | Help zones, report pin, SOS map, journey map. | OpenStreetMap |
| Safer route | Search a place, get **Fastest** and **Safer** walking routes scored from street lighting, help zones nearby and verified reports. Falls back to a labelled straight-line estimate where roads are not imported. | OpenStreetMap data, Nominatim search |
| Journeys | Share a private live link per guardian by SMS. A missed check-in first pushes "Are you safe?" to you, then raises an SOS that pushes your circle members who use ResQ. | Expo push |
| Reports | Categories come from the server; up to 4 photos (camera or gallery). | Supabase Storage free tier |
| Admin console | `<backend URL>/admin-console`: moderate reports (with photos), add/edit help zones on a map, change safety-score weights, feature flags, stats, audit log. | Firebase Auth (Spark) |

## Part 8: One-time setup

### 8.1 Database
Two new migrations (`107_alert_delivery.sql`, `108_admin_tools.sql`). Run `npm run db:setup` in `ResQ-Backend` (it only applies what is new).

### 8.2 Help zones and roads from OpenStreetMap (needed for the Safer route)
Run from your computer (the Overpass API is free; please don't run it in a loop):
```
cd ResQ-Backend
npm run osm:places                  # police, hospitals, fire stations, pharmacies... (default area: central Dhaka)
npm run osm:roads                   # walkable streets, split at junctions
npm run osm:score                   # safety score per street and time band
# another area: add  -- --bbox south,west,north,east   e.g.  -- --bbox 23.70,90.35,23.80,90.45
# test without writing:  -- --dry-run
```
Police, hospitals and fire stations are imported as VERIFIED; pharmacies and clinics as UNVERIFIED (check them in the admin console). Re-running updates places instead of duplicating them. Keep the area to a few km; the free Overpass server limits large queries.

### 8.3 Push notifications (free)
1. `cd ResQ-Frontend && npx eas init` (creates the free EAS project id and writes it into `app.json`).
2. Firebase console > Project settings > Service accounts > Generate new private key (**a different file from the backend key is fine; keep it private, do not commit it**).
3. `npx eas credentials` > Android > your build profile > Google Service Account > *Manage your FCM V1 key* > upload that JSON.
4. Build a new development build (`npm run eas:dev`). Push needs a real phone, not an emulator.
5. Backend: nothing to set. `PUSH_ENABLED=true` is the default.

### 8.4 Report photos (free)
Supabase > Storage > New bucket `report-media`, **Private**. Then set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` on the backend (Render > Environment). Without them, reports still work and the app says the photo could not be uploaded.

### 8.5 Admin console
1. Firebase console > Project settings > General > copy the **Web API key** into `FIREBASE_WEB_API_KEY` on the backend. (If the project has no web app yet: Add app > Web, no hosting needed.)
2. Firebase > Authentication > Settings > Authorized domains > add your backend domain (e.g. `resq-api.onrender.com`).
3. Give yourself the role: `npm run admin:grant -- <your-firebase-uid> ADMIN` (uid: Firebase > Authentication > Users).
4. Open `https://<backend>/admin-console` and sign in with Google or email.

### 8.6 Phone OTP without paying
Firebase Spark allows only a small number of real SMS codes per day. For demos and testing, add **test phone numbers** (Firebase > Authentication > Sign-in method > Phone > Phone numbers for testing), e.g. `+8801700000001` with code `123456`. They never send an SMS and cost nothing.

## Part 9: Day 2 checklist (on a phone)
1. Hold SOS 3 s: the 10 s countdown appears. Cancel: nothing is sent. Hold again and let it run out: the alert starts and the SMS app opens with your contacts and a link. Send it.
2. Open the link on another phone: map with your position, tap "I'm on my way" and pick a name. Your SOS screen shows "Help is on the way" within ~10 s.
3. Turn Shake to SOS on in Profile, keep ResQ open, shake firmly 3 times: countdown starts.
4. End the SOS: check-in screen, trail map, "Text I'm safe".
5. Travel tab: search a place in the imported area, two route cards and lines on the map. Start, then tap "Text link" next to a guardian.
6. Report an incident with a dropped pin and a photo; approve it in the admin console; it appears in community alerts.
7. With a second ResQ account whose verified phone matches a trusted contact's number: that phone gets a push alert for the SOS.

## Part 10: What is NOT done, and why

| Not done | Why | Free workaround in place |
|---|---|---|
| Automatic SMS from the server to contacts who don't have ResQ | Needs a paid SMS gateway (Twilio etc.) or Firebase Blaze. | Your phone's SMS app opens pre-filled; you tap Send. Contacts with ResQ get push automatically. |
| SMS invitation / consent for new contacts | Same reason (paid SMS). | Contacts are added directly; links work without invitations (`REQUIRE_CONTACT_CONSENT_FOR_LINKS=false`). |
| Unlimited real phone OTP | Spark daily SMS limit; more needs Blaze. | Firebase test phone numbers, Google sign-in. |
| Shake to SOS while the app is closed or the screen is off | Needs a custom Android foreground service (native code), and iOS doesn't allow it at all. | Works while ResQ is open on screen; the server fail-safe still activates an unattended shake countdown. |
| Live location while the app is in the background | Same: needs background location (native service + store review). | Location is sent while the SOS screen is open; the last position stays on the live page. |
| Missed check-in reaching contacts without ResQ | The SOS raised by a missed check-in happens on the server while your phone may be idle, so no SMS app can open; server SMS is paid. | Contacts with ResQ get push; you get "Are you safe?" first. |
| Calling emergency services automatically | Not possible from an app; would also need a paid voice API. | One-tap "Call 999" on the SOS screen and the live page. |
| Turn-by-turn navigation | Would need a paid routing/navigation SDK. | Route shown on the map; "Navigate" opens the phone's maps app. |
| Safety scores everywhere | Only where roads are imported (Part 8.2), and scores depend on imported lighting data and verified reports. | Routes are labelled "Limited safety data" or fall back to a labelled estimate. |
| Production hosting, store release, iOS build | Paid Apple developer account; Render free tier sleeps after 15 min idle (first request takes ~30 s). | Android EAS builds are free; keep Render free. |

---

# Day 3: free replacements for the paid parts

Everything in Day 3 is free. It needs **one new development build** (`npm run eas:dev`), because it adds native code (two small local modules in `ResQ-Frontend/modules/` and `expo-task-manager`).

## Part 11: What Day 3 adds

| Feature | How it works | Where |
|---|---|---|
| **Automatic SOS texts** (Android) | When an SOS goes out, ResQ texts every trusted contact the live-location link **from the phone's own SIM**, without opening the messaging app. Android reports per number whether each text was sent. The circle screen says "Text sent automatically from your phone" or "Text failed · call them". If automatic sending is off or not allowed, ResQ opens the messaging app as before. Normal SMS rates of the user's plan apply; nothing for the project. | `modules/resq-direct-sms`, `src/services/sms.ts`, `src/services/sosTexts.ts` |
| **Texts go out once** | One stored record per SOS: the SOS screen and the background task can never both send the automatic text. "Text my circle again" still works by hand. Failed automatic tries are retried at most 3 times. | `src/services/sosTexts.ts`, `src/services/protectionLogic.ts` |
| **Protection mode** (Android) | A foreground service ("ResQ is protecting you") keeps location and **shake-to-SOS working with the phone in a pocket and the screen off**. It runs automatically during an SOS and during a journey, and all the time if the user turns on *Profile > On this phone > Protection mode*. During an SOS it keeps sending location pings even when the app is in the background. | `modules/resq-shake`, `src/services/protection.ts` |
| **Shake in the pocket** | 3 firm shakes start the SOS countdown on the server and show a "SOS in 10 s. Tap to cancel" notification. If nobody cancels, the server's fail-safe makes it active and the phone texts the circle automatically. | `src/services/protection.ts` |
| **Missed journey check-in** | When the server escalates an overdue journey (it raises a JOURNEY_TIMEOUT SOS), the phone notices within about 30 s and texts the circle once, automatically, also from the background. The app opens the SOS screen. | `src/state/store.tsx`, `src/services/protection.ts` |
| **Free contact verification by invite text** | After adding a contact, ResQ offers "Invite <name> to ResQ": it texts them a link **from your own phone** (normal SMS, nothing for the project). When they open it and tap *Accept* in ResQ, their number counts as verified (it received the text) and your SOS alerts also reach their ResQ app by push. The circle shows *Not invited*, *Invite sent*, *Invite expired* or *On ResQ ✓*, with an Invite / Resend button. You get a "<Name> joined your circle" notification. | `database/migrations/109_contact_invites.sql`, `src/contacts/*`, app `src/state/useInvite.ts`, `src/screens/contacts/AcceptInviteScreen.tsx` |
| **Sign in without paid SMS** | Email + password sign-up, sign-in and password reset (Firebase Spark, free) and Google sign-in. Phone verification is optional: "Verify later" on the code screen, and *Profile > Phone not verified > Verify* any time. SOS, contacts, journeys and reports all work without a verified phone. | `src/screens/auth/OtpScreen.tsx`, `ProfileScreen.tsx` |

Settings that only exist on the phone (*Send SOS texts automatically*, *Protection mode*) are stored on the phone, not on the server.

**Battery:** some phones (Xiaomi, Oppo, Vivo, Samsung with strict battery saving) may still stop background apps. *Profile > Battery optimisation > Open* lets the user set ResQ to "Don't optimise". This is best effort and the app says so.

## Part 12: Day 3 setup

### 12.1 Build once
```
cd ResQ-Frontend
npm install
npm run eas:dev
```
Install the new build on the phone, then `npm start` as before.

### 12.2 Permissions the new build asks for
- **SMS** (Android): on the Permissions setup screen ("Allow automatic texts") or in *Profile > Send SOS texts automatically*.
- **Location**: as before. Protection mode does **not** need "Allow all the time": the service is always started while the app is open, which Android allows with normal location access. `ACCESS_BACKGROUND_LOCATION` is explicitly removed from the app.
- **Notifications**: needed to see the "ResQ is protecting you" and "SOS in 10 s" notifications.

### 12.3 Push notifications to family members' ResQ apps (free)
A contact receives a push notification only if they have ResQ installed, are signed in, and **verified the same phone number** you saved for them. Everyone else still gets the automatic text.

**Verification is now free through invites** (no Firebase SMS codes needed): add the contact, tap *Invite*, and ResQ texts them a link from your phone. They open it, sign in or create an account, and tap *Accept invite*. That marks their number as verified (Profile shows "verified (via invite)") and from then on your SOS reaches their app too.
- The link in the text is `<PUBLIC_BASE_URL>/i/<code>`. It opens a small page with an **Open in ResQ** button and the code. If the link cannot be opened (for example the backend only runs on your PC), they can copy the whole text and paste it in *Profile > I have an invite code*: the app finds the code in it.
- `PUBLIC_BASE_URL` in `ResQ-Backend/.env` must be an address the other phone can reach. On your own Wi-Fi use the same address as in the app's `EXPO_PUBLIC_API_URL`, without `/api/v1` (e.g. `http://192.168.x.x:3000`). On Render it is set automatically.
- Each invite works **once** and for **72 hours**; *Resend* makes a new one and cancels the old one; at most 5 invites per contact per day. Changing a contact's number cancels the invite and the verification.
- **Limitation:** whoever opens the link and accepts first becomes that contact (single use). If the text is forwarded to someone else and they accept, they get the alerts instead; you will see "<their first name> joined your circle" and the contact shows *On ResQ ✓*, so check it is the right person. If not, delete the contact and add it again. Someone whose number is already verified on their account cannot accept an invite sent to a different number.

The FCM key that EAS needs is ready at `F:\ResQ\private\fcm-service-account.json` (made from the backend's Firebase service account; it is outside the project folder and must never be committed). Upload it once:
```
cd ResQ-Frontend
npx eas credentials
```
Choose: **Android** > **development** > **Google Service Account** > **Manage your Google Service Account Key for Push Notifications (FCM V1)** > **Set up a Google Service Account Key for Push Notifications (FCM V1)** > **Upload a new service account key** > give the path `F:\ResQ\private\fcm-service-account.json`. Repeat for the **preview** profile if you build that too.
If EAS rejects the file, download a fresh key instead (free): Firebase console > Project settings > Service accounts > Generate new private key, and upload that file.

### 12.4 Report photos
The private bucket `report-media` already exists in Supabase. Add these two lines to `ResQ-Backend/.env` (and to Render), then restart the backend:
```
SUPABASE_URL=https://<your-project>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service_role key>
```
Both are in Supabase > Project Settings > API. The service role key is a secret: never put it in the app.

### 12.5 Phone verification codes for demos (free)
Real SMS codes need Firebase's paid Blaze plan. For demos add **test phone numbers**: Firebase console > Authentication > Sign-in method > Phone > *Phone numbers for testing*, e.g. `+8801700000001` with code `123456`. Use those numbers when creating demo accounts; they never send an SMS. Real users can tap "Verify later".

### 12.6 Put the backend online (Render free tier)
At the moment the app reaches the backend on your computer's Wi-Fi address, so it only works on the same Wi-Fi while your PC runs the backend. To make it work anywhere:
1. Push the project to GitHub (private repository is fine).
2. https://dashboard.render.com > **New +** > **Blueprint** > pick the repository. Render reads `ResQ-Backend/render.yaml` (set the Blueprint path to `ResQ-Backend/render.yaml` if asked).
3. Paste the values Render asks for, copied from `ResQ-Backend/.env`: `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `DATABASE_URL`, and optionally `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `FIREBASE_WEB_API_KEY`.
4. When it is live, copy its address (e.g. `https://resq-api.onrender.com`) into `ResQ-Frontend/.env` as `EXPO_PUBLIC_API_URL=https://resq-api.onrender.com/api/v1` and restart `npm start` (no rebuild needed).

Free Render services sleep after 15 minutes without traffic and take about a minute to wake. While a journey or SOS is running, the phone pings the server every 10-30 s, which keeps it awake. The missed check-in check runs on the server, so it only runs while the server is awake.

## Part 13: Day 3 checklist (Android phone)
| # | Do | Expect |
|---|---|---|
| 1 | Profile > turn on *Send SOS texts automatically*, allow SMS | Toggle stays on |
| 2 | Start an SOS (hold the button), let the countdown finish | Contacts get a text without the messaging app opening; circle shows "Text sent automatically from your phone" |
| 3 | Turn on *Protection mode*, lock the phone, put it in a pocket, shake firmly 3 times | "SOS in 10 s. Tap to cancel" notification; after about 15 s the SOS is active and contacts get the text |
| 4 | Tap the notification during the countdown, then Cancel | Nobody is alerted |
| 5 | Start the shortest journey and don’t check in (backend running with ENABLE_SCHEDULER=true) | About 10 minutes after the expected arrival (two 5-minute grace periods), the SOS screen opens and contacts are texted once |
| 6 | Create an account, tap "Verify later" on the code screen | You reach the app; Profile shows "Phone not verified" |
| 7 | Phone A: add phone B's number as a contact, tap *Invite* | B receives a text with a link; A's circle shows "Invite sent" |
| 8 | Phone B (signed in to ResQ): open the link > *Open in ResQ* (or paste the text in *Profile > I have an invite code*) > *Accept invite* | B's Profile shows "verified (via invite)"; A gets "<B> joined your circle"; A's circle shows "On ResQ ✓" |
| 9 | Phone A: start an SOS | B gets a push notification as well as the text |
| 10 | Open the same link again | "This invite can't be used" (single use) |

## Part 14: What still cannot be done for free
| Not done | Why | Free alternative in place |
|---|---|---|
| Real SMS sign-in codes for every user | Firebase phone auth beyond test numbers needs the Blaze plan | Email/password, Google sign-in, Firebase test numbers, "Verify later"; numbers of contacts are verified free by accepting an invite text, so push to family works without the paid plan |
| Automatic texts on iPhone | Apple does not let apps send SMS by themselves | The messaging app opens with the text ready |
| iPhone builds at all | Apple Developer account, $99/year | Android only |
| Server texts that don't depend on the phone (e.g. if the phone is off) | SMS gateways charge per text | Texts from the user's own SIM; push to contacts who use ResQ |
| Guaranteed background running on every phone | Some manufacturers' battery savers kill background apps | Battery optimisation hint; the server's fail-safe still activates a shake SOS |
| Always-on server | Render's free tier sleeps when idle | Pings during journeys/SOS keep it awake |

**Google Play note:** apps on Google Play may only use the SMS permission if they are the default SMS app or get a policy exception (emergency/safety apps can apply, but approval is not guaranteed). EAS builds and APKs installed directly (sideloaded) are not affected. If ResQ is ever published on Play, either apply for the exception or build a Play version with automatic texts turned off (the app then falls back to the messaging app).
