# Environment variables

Validated at startup by a Joi schema (`src/config/configuration.ts`). Missing/invalid values stop the process with a message listing every problem. **Secret** = never commit, never log.

## Backend (`.env`)
| Variable | Required | Secret | Default | Where it comes from / meaning |
|---|---|---|---|---|
| NODE_ENV | no | no | development | `development` \| `test` \| `production` |
| PORT | no | no | 3000 | listen port |
| API_PREFIX | no | no | api | URL prefix → `/api/v1/...` |
| CORS_ORIGINS | no | no | empty | comma list of browser origins. Native apps send no Origin; empty = browsers blocked |
| PUBLIC_BASE_URL | **yes** (on Render optional) | no | – | public https URL of this API; used to build `…/s/<token>` live-location links. If unset, `RENDER_EXTERNAL_URL` (set by Render) is used |
| SWAGGER_ENABLED | no | no | true | serve `/api/docs`. Set `false` in production |
| ENABLE_SCHEDULER | no | no | true | overdue-journey job (every minute), purge (daily), scoring (daily) |
| THROTTLE_LIMIT | no | no | 120 | requests/min/IP (public share endpoints are stricter: 30) |
| REQUIRE_CONTACT_CONSENT_FOR_LINKS | no | no | false | `true` = only contacts with `consent_status=ACCEPTED` may receive links. Keep `false` until an invitation flow (SMS provider) exists |
| FIREBASE_PROJECT_ID | **yes** | no | – | Firebase console → Project settings → General |
| FIREBASE_CLIENT_EMAIL | **yes** | no | – | service-account JSON `client_email` |
| FIREBASE_PRIVATE_KEY | **yes** | **YES** | – | service-account JSON `private_key` (keep the quotes; `\n` escapes OK) |
| FIREBASE_CHECK_REVOKED | no | no | true | verify against revocation on every request (logout/disable effective immediately) |
| DATABASE_URL | **yes** | **YES** | – | Supabase → Project Settings → Database → Connection string (Session pooler URI) |
| DATABASE_SSL | no | no | true | `true` for Supabase, `false` for local Postgres |
| DATABASE_SSL_CA | no | no | empty | PEM of the Supabase CA to enable full certificate verification |
| DB_POOL_MAX | no | no | 10 | pool size (stay below your Supabase pooler limit) |

Not used on purpose: `SUPABASE_URL`, `SUPABASE_ANON/PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`. The backend talks to Postgres directly
(`DATABASE_URL`), so no service-role key exists anywhere and nothing privileged can leak to the app. If you later add the Supabase
Data API or Storage, add the keys to the **backend** only.

## Mobile app (`.env`, public values only)
| Variable | Meaning |
|---|---|
| EXPO_PUBLIC_API_URL | backend URL, no trailing slash (LAN IP on a physical phone) |
| EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID | Google "Web client" id (Firebase → Authentication → Google). Empty = Google button reports "not set up" |
| GOOGLE_IOS_URL_SCHEME | iOS only; `REVERSED_CLIENT_ID` from GoogleService-Info.plist (read by `app.config.js` at prebuild) |

Never put Firebase Admin credentials or any database key in `EXPO_PUBLIC_*` variables.

## Dev vs production
| | Development | Production |
|---|---|---|
| NODE_ENV | development | production |
| Database | local Postgres or a Supabase dev project | separate Supabase project |
| Seeds | `db:seed` + `db:seed:dev` (synthetic places) | `db:seed` only (`seed-dev` refuses when NODE_ENV=production) |
| SWAGGER_ENABLED | true | false |
| PUBLIC_BASE_URL | http://LAN-IP:3000 | https://api.yourdomain |
