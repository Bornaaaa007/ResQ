# Implementation summary

## What was built
**Phase 01 — Firebase Authentication (frontend)**: real email/password registration and login, password reset, Google sign-in, SMS phone OTP (Firebase-validated, linked to the account), persistent session restore, `AuthProvider` with a Firebase listener, three-state protected navigation (signed out / onboarding / ready), logout with server-side revocation, expiry handling, Firebase-failure and server-unreachable screens, ID token attached to every API call.
**Phase 02 — Backend, database, integration**: NestJS API (81 operations, Swagger, health/readiness, scheduler), Firebase Admin token verification, direct Supabase PostgreSQL access with per-request RLS identity, 44-table schema with PostGIS, 17 ordered migrations, seeds, views/functions/triggers, RLS, and the existing app rewired to the real API (no mock fallback).

## Existing frontend features → how they are wired now
| Feature | Before | Now |
|---|---|---|
| Sign-up/login/OTP/reset | simulated; any 6-digit OTP accepted | Firebase; code validated by Firebase |
| Profile & settings | in-memory | `users`/`user_settings` via API; optimistic with rollback |
| Trusted contacts | in-memory, fake phone book | `emergency_contacts` CRUD; native contact picker; limit 5; invite status shown |
| SOS | timer + fake responders | atomic SOS, GPS+battery, pings every 10 s, delivery status from server, **offline queue** retried with same id, resolve; no fake responders |
| Reports | in-memory | `incident_reports` (fuzzed location, idempotent), history, moderation status; community alerts from verified reports |
| Help zones | sample list | `fn_nearby_places` (verified only), distance/walk/drive times computed, "Sample data" chip for synthetic rows, Navigate opens the maps app |
| Journey | local timer | `journeys` + check-ins; extend/arrive/end; server detects overdue and escalates |
| Notifications bell | sample alerts | verified nearby reports; empty state |
| Saved zones | in-memory | persisted per user on the device |

## Files
**Frontend changed (31)**: `.gitignore, App.tsx, app.json, package.json, tsconfig.json`, `src/components/{ContactRow,Headers}.tsx`, `src/data/sample.ts` (removed seed user/contacts/phone book/reports/responders/alerts/zones/landmarks; kept UI copy constants), `src/navigation/RootNavigator.tsx`, `src/screens/auth/{CreateAccount,Login,Otp}Screen.tsx`, `contacts/ContactFormScreen`, `emergency/{ActiveSOS,EmergencyResolved,SOSCountdown}Screen`, `onboarding/WelcomeScreen`, `report/{ReportLocation,ReportReview}Screen`, `setup/{MotionTest,Permissions,SetupContacts}Screen`, `tabs/{Home,Profile,Respond,Travel,Zones}Screen`, `zones/ZoneDetailScreen`, `src/services/api.ts` (mock `localApi` → real client), `src/state/store.tsx`, `src/types/index.ts`.
**Frontend new**: `app.config.js`, `.env.example`, `__tests__/` (3 suites), `docs/`, `src/config/env.ts`, `src/services/{authErrors,device,firebase,http,mappers,sosQueue}.ts`, `src/state/auth.tsx`, `src/screens/system/{BootScreen,ConnectionErrorScreen}.tsx`.
**Backend (all new)**: see `README.md` layout; 17 migrations, 4 seeds, 17 source modules, scripts, tests, docs.

## Preserved
Design system, components, navigation structure and copy are unchanged apart from the wiring points above. Everything else in the table above kept its screen.

## Known limitations and what remains (be honest in your presentation)
1. **No cloud validation yet**: Firebase and Supabase were not available; see `TEST_REPORT.md` §B–D. Expect a short debugging session on first real run (SHA-1, bundle ids, SMS region).
2. **Expo Go no longer works.** Native Firebase needs a development build. Build it in the cloud with EAS Build (`npm run eas:dev`) or locally (`npx expo prebuild` + `npx expo run:android`). See `RUN_GUIDE.md`.
3. **Contacts are not messaged.** No SMS/push provider is connected (open decision in the blueprint). SOS creates `QUEUED` notification rows and a live-link the user can send by any app; the UI says "Alert queued", never "delivered". Contact consent invitations are not implemented (`consent_status` stays `PENDING`; set `REQUIRE_CONTACT_CONSENT_FOR_LINKS=true` once they are).
4. **Push notifications** to the user's own phone are not wired (device registration endpoint exists; no `expo-notifications` integration).
5. **No file storage**: report photos and evidence files are metadata only (no object storage/encryption pipeline). The app has no vault or photo-upload screens (none existed).
6. **No real routing/safety map**: the map is the app's schematic canvas, route cards on the Travel tab are labelled illustrative, and "choose on map" pins are not geographic (reports use the phone GPS). The M5 tables, scoring job and APIs exist and are tested with synthetic data; importing OpenStreetMap + a routing algorithm is the next project.
7. **Shake-to-SOS**: the setting persists, but (as in the original app) no accelerometer listener exists; the setup "motion test" is still the original simulation.
8. **Login is email-based** (Firebase email/password). Phone number login was not part of Firebase's model.
9. **Phone verification can be skipped** ("Verify later"): the number then stays unverified and is clearly shown as such.
10. **SOS staff investigation access** (blueprint OD5) is intentionally absent: nobody but the owner can read SOS locations.
11. Blueprint **database roles** (`resq_api` etc.) and **pgRouting**, **mobile SQLite offline store** (only the SOS queue is implemented, in AsyncStorage), **responder app screens**, **partner portal**, **moderator UI** are not built; the backend endpoints for responders/partners/moderation exist.
12. Development data: `seed-dev` adds five **synthetic** places near Dhanmondi (labelled). They are not real facilities.

## Next steps (suggested order)
1. Follow `RUN_GUIDE.md` and tick the Day 1 acceptance checklist on a real device. 2. Choose an SMS provider and implement delivery + consent. 3. Add Supabase Storage for evidence/photos. 4. OSM import + routing. 5. Moderator/admin web UI.
