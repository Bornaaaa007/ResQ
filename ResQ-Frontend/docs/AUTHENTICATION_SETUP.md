# Authentication setup & design

## Design
- **Firebase Authentication** owns credentials: email+password, phone OTP, Google, password reset, sessions. Nothing about passwords is stored in PostgreSQL.
- The **Firebase UID** is the permanent identity (`users.user_id TEXT`). It is never accepted from a request body or query.
- App → API: `Authorization: Bearer <Firebase ID token>`. The API verifies signature, expiry, **audience = your project id**, **issuer = securetoken.google.com/<project>**, and (default) revocation, using the Firebase Admin SDK. Failures return `401` with a code: `AUTH_MISSING_TOKEN`, `AUTH_INVALID_TOKEN`, `AUTH_TOKEN_EXPIRED`, `AUTH_TOKEN_REVOKED`, `AUTH_UNAVAILABLE`(503).
- The app uses **React Native Firebase** (native SDK) because real phone OTP and persistent sessions need it. **Expo Go cannot run it: use a development build** (EAS Build: `npm run eas:dev`; or locally `npx expo run:android`).

## Flows
| Flow | What happens |
|---|---|
| Register | `createUserWithEmailAndPassword` → `PUT /v1/users/me/profile` (creates `users`, `user_settings`, role `USER`; idempotent) → backend sets custom claim `role=authenticated` → app force-refreshes the token |
| Phone OTP | Firebase sends the SMS (`verifyPhoneNumber`) → user enters code → `linkWithCredential` (Firebase validates the code; arbitrary codes fail) → token refresh → `POST /v1/users/me/sync-verification`: the backend marks the phone verified **only if the verified token's `phone_number` claim equals the stored number** |
| Login | `signInWithEmailAndPassword`; wrong password/unknown email give the same message (no account enumeration) |
| Google | Google Sign-In → Firebase credential → same bootstrap (first sign-in creates the profile from the Google name/email) |
| Reset | `sendPasswordResetEmail` (real email from Firebase; message says "if an account exists" by design) |
| Restore | Firebase restores the session natively; the app shows a boot screen, then `GET /v1/users/me` decides: *signed out* / *onboarding* / *ready* |
| Logout | `DELETE /v1/auth/session` (marks sessions revoked + `revokeRefreshTokens`) then `signOut`. Works offline (local sign-out still happens) |
| Expired token | HTTP client forces one token refresh and retries once; a second 401 (or `AUTH_TOKEN_REVOKED`) signs the user out with "Your session has ended" |
| Delete account | `DELETE /v1/users/me` → `fn_anonymise_user` + Firebase `deleteUser` |

Navigator states: `signedOut` (Splash/Carousel/Welcome/Login/CreateAccount) · `onboarding` (Otp/ProfileSetup/SetupContacts/Permissions/MotionTest) · `ready` (app). Also `fatal` (Firebase could not start in this build) and `error` (server unreachable; session kept; Retry).

## Manual configuration you must do (cannot be done in code)
1. Firebase console → Authentication → enable Email/Password, Phone, Google.
2. Add Android + iOS apps (`app.resq.safety`); download `google-services.json` / `GoogleService-Info.plist` into the **frontend root** and commit them (client config, not secrets; EAS only uploads git-tracked files).
3. Android: add the **SHA-1 and SHA-256 of the key that signs your build** (Project settings → Your apps → Add fingerprint). With EAS Build that is the EAS-managed keystore: `eas credentials --platform android`. Download `google-services.json` again afterwards. Required for Phone OTP and Google.
4. Phone auth: check the SMS region policy allows Bangladesh and your quota/billing plan. For development add **test phone numbers** (Authentication → Phone → test numbers) to avoid SMS costs.
5. Google: copy the **Web client ID** to `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`; iOS: set `GOOGLE_IOS_URL_SCHEME`.
6. Service account key → backend `.env` (`FIREBASE_*`).
7. Build: `npm run eas:dev` (cloud, Android) or `npx expo prebuild && npx expo run:android` (local). iOS needs a Mac or an Apple developer account.

## Custom claim `role = authenticated` (Supabase Data API compatibility)
Supabase's Firebase integration maps a JWT claim `role` to a Postgres role. New users get `role: authenticated` automatically at registration
(the app then calls `getIdToken(true)` so the next token carries it). **Existing users**: run `npm run firebase:backfill-claims` once; they receive
the claim on their next token refresh (within an hour or at next login).
This backend does **not** need the claim (it switches role itself over a direct Postgres connection); it is set so that enabling
Supabase *Authentication → Sign In / Providers → Third-party → Firebase* later works without data migration.
RLS policies read `auth.jwt()->>'sub'` (Firebase UID, TEXT), never `auth.uid()` (which expects a UUID).

## Roles & permissions
RBAC is data (`roles`, `permissions`, `role_permissions`, `user_roles`) and checked by `fn_has_permission()`; revoking a role is effective immediately (no token claim to expire).
Bootstrap the first admin: `npm run admin:grant -- <firebase-uid> ADMIN`.

## Not verified here
Everything above that touches Google/Firebase servers (SMS delivery, Google sign-in, real token issuance, password-reset email) needs your Firebase project and a physical device/emulator. See `TEST_REPORT.md` for exactly what was and was not executed.
