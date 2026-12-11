# Frontend setup guide (EAS Build)

Short version; the full walkthrough with the backend and an acceptance checklist is `../RUN_GUIDE.md`.

Prerequisites: Node 20+, Git, an Expo account (free), the Firebase project, the backend deployed (https) and `npm run doctor` there green.

1. `npm install`
2. Firebase console: Authentication > Sign-in method > enable **Email/Password**, **Phone**, **Google**. Add the Android app `app.resq.safety`
   (and iOS if you ever build it). For OTP testing without SMS cost add *test phone numbers* (Authentication > Phone).
3. Create the signing key and read its fingerprints: `eas login`, `eas init`, then `eas credentials --platform android`
   (profile `development`, generate/set up a keystore, note **SHA-1** and **SHA-256**).
4. Firebase > Project settings > Your apps > Android > **Add fingerprint** (SHA-1 and SHA-256), then **download google-services.json again** and replace the file in this folder.
5. Set the backend address in two places: `.env` (`EXPO_PUBLIC_API_URL`, used by `npm start`) and `eas.json` profile `base` (used by cloud builds).
6. `npm run doctor`: must end without [FAIL].
7. `git init && git add -A && git commit -m "baseline"` (EAS uploads git-tracked files only; `.env` stays ignored).
8. `npm run eas:dev`, install the APK from the link on your phone, then `npm start` and open the app.
9. First run: Welcome > Create account > SMS code > profile setup > add a contact > Permissions > "Enter ResQ". Check Supabase > Table Editor > `users`, `emergency_contacts`.

Troubleshooting
| Symptom | Cause |
|---|---|
| "Sign-in is unavailable ... development build" | running in Expo Go, or google-services.json missing from the build |
| Build fails with `google-services.json was not found` | the file is git-ignored or not committed (see step 7) |
| "Can't reach ResQ" | wrong `EXPO_PUBLIC_API_URL`, server asleep (free hosting: open `/api/v1/health` in the phone browser first), no internet. Restart Metro with `--clear` after editing `.env` |
| OTP never arrives / `auth/missing-client-identifier`, `auth/app-not-authorized` | SHA-1/SHA-256 not added or google-services.json not re-downloaded and rebuilt, Phone provider off, SMS region (Bangladesh) blocked, emulator without Play services |
| Google button says "not set up" | `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` empty |
| Google sign-in: `DEVELOPER_ERROR` | SHA-1 of the installed build is not in Firebase |
| 401 "Your session has ended" right after login | backend `FIREBASE_PROJECT_ID` differs from the app's Firebase project |
| Phone cannot reach Metro | same Wi-Fi? allow Node through Windows Firewall, or `npx expo start --dev-client --tunnel`, or USB: `adb reverse tcp:8081 tcp:8081` |
