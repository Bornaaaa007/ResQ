# ResQ – Mobile app (Expo / React Native / TypeScript)

Personal and community safety app. The UI is the original ResQ design; data and identity are now **real**:
Firebase Authentication for sign-in, and the ResQ NestJS API (PostgreSQL on Supabase) for all data. There is no mock data layer and no silent fallback:
if the server cannot be reached the app says so.

> **Expo Go is no longer supported.** Phone OTP and persistent Firebase sessions need the native Firebase SDK, so run a *development build*.

## Run it (development build through EAS Build, no Android Studio needed)
```bash
npm install
cp .env.example .env            # Windows: copy .env.example .env   -> set EXPO_PUBLIC_API_URL (deployed backend, https)
npm run doctor                  # preflight: Firebase files, SHA-1, eas.json, .env, git
npm i -g eas-cli && eas login && eas init
eas credentials --platform android   # create/view the keystore -> add SHA-1 + SHA-256 in Firebase, re-download google-services.json
npm run eas:dev                 # cloud build of the development client (APK) -> install it on your phone
npm start                       # Metro with --dev-client; open the installed ResQ app
```
The complete walkthrough, with the backend deploy and an acceptance checklist, is in `../RUN_GUIDE.md`. Local alternative: `npx expo prebuild && npx expo run:android` (needs Android Studio/JDK).

## Checks
```bash
npm run typecheck     # strict TypeScript
npm test              # 52 unit tests (mappers, auth errors, HTTP client)
npm run lint:copy     # the project's UI-copy linter
```

## Structure
```
App.tsx                     providers: Toast > Auth > App > Navigation
app.config.js               native Firebase / Google / location / contacts configuration (reads app.json)
src/config/env.ts           EXPO_PUBLIC_* values
src/services/firebase.ts    the ONLY file that talks to Firebase (React Native Firebase, modular API)
src/services/http.ts        API client: ID token, one refresh on 401, retries, timeouts, typed errors
src/services/api.ts         typed calls to the ResQ API (replaced the old localApi)
src/services/mappers.ts     API <-> UI model conversion (pure, unit tested)
src/services/device.ts      location + battery (best effort; an SOS never waits for GPS)
src/services/sosQueue.ts    offline SOS queue (same clientEventId => never duplicated) + saved zones
src/state/auth.tsx          AuthProvider: signedOut | onboarding | ready | error | fatal
src/state/store.tsx         app state; optimistic changes with rollback; SOS/journey loops
src/navigation/RootNavigator.tsx   three navigators chosen by auth state
src/screens/system/         boot + connection-error screens
src/data/sample.ts          UI copy constants only (incident types, route previews)
docs/                       setup, environment, authentication, integration, tests, summary
```

## Honest status
Type-checked, unit-tested and Metro-bundled, **but not yet run on a device or against a real Firebase/Supabase project** (none was available when this was built). See `docs/TEST_REPORT.md` and `docs/IMPLEMENTATION_SUMMARY.md` for exactly what remains.

## Safety switches

`config.enableDeviceDialer` in `src/theme/index.ts` is `false`. While it is off, call buttons show an in-app call screen and
never dial a real number, including 999. Turn it on only when you are ready to test real calls.
