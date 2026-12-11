# Frontend environment variables (public values only)
| Variable | Required | Meaning |
|---|---|---|
| EXPO_PUBLIC_API_URL | yes | backend URL, no trailing slash. Inlined at build time: restart Metro after changes |
| EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID | for Google sign-in | Firebase → Authentication → Google → Web client ID |
| GOOGLE_IOS_URL_SCHEME | iOS Google sign-in | `REVERSED_CLIENT_ID` in GoogleService-Info.plist (read by `app.config.js` during prebuild) |

`.env` is git-ignored and used by `npm start`. For preview/production builds the same public values live in `eas.json` (profile `base`).
`google-services.json` / `GoogleService-Info.plist` are committed on purpose (client config, not secrets; EAS Build only uploads git-tracked files).
**Never** put a Firebase service-account key, a Supabase service-role key, or a database URL in the app: everything in `EXPO_PUBLIC_*` ships inside the APK. Backend variables: `../backend/docs/ENVIRONMENT_VARIABLES.md`.
