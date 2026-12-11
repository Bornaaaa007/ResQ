# API documentation

Base URL: `{PUBLIC_BASE_URL}/api/v1` · Swagger UI `/api/docs` (when enabled) · machine-readable `docs/openapi.json` · every operation listed in **`API_ENDPOINTS.md`** (81, generated from the code).

## Conventions
- Auth: `Authorization: Bearer <Firebase ID token>` on every route except `GET /health`, `GET /health/ready`, `GET /share/:token`, `GET /s/:token` (HTML page).
- Success: `{ "data": … }`. Error: `{ statusCode, code, message, details?, requestId, path, timestamp }` (`x-request-id` header is echoed).
- Validation: whitelist + forbid unknown fields (an unexpected `uid`/`userId` in a body is a 400). Phones are E.164.
- Idempotency: `POST /sos` (`clientEventId`) and `POST /reports` (`clientReportId`) return **201** when created and **200** when replayed.
- Paging: `?limit=&offset=` (max 100).

## Error codes
| HTTP | code | meaning |
|---|---|---|
| 401 | AUTH_MISSING_TOKEN / AUTH_INVALID_TOKEN / AUTH_TOKEN_EXPIRED / AUTH_TOKEN_REVOKED | token problems (app refreshes once, then signs out) |
| 503 | AUTH_UNAVAILABLE, NOT_READY | Firebase/DB unavailable |
| 403 | FORBIDDEN, SELF_CONFIRMATION, CONSENT_REQUIRED | RBAC/RLS refusal |
| 404 | NOT_FOUND, LINK_INVALID | also returned for other people's records (no existence leak) |
| 409 | SOS_ALREADY_ACTIVE (body includes `active`), CLIENT_EVENT_CONFLICT, SOS_INVALID_TRANSITION, JOURNEY_INVALID_TRANSITION, REPORT_FINAL, REPORT_LOCKED, SHARING_NOT_ACTIVE, CONTACT_LIMIT, PHONE_TAKEN, CONFLICT, PROFILE_REQUIRED | state conflicts |
| 422 | INVALID_INPUT, INVALID_COORDINATES, LOCATION_REQUIRED | rule violations |
| 429 | RATE_LIMIT, RATE_LIMITED | 10 reports/hour; IP throttling |

## Core workflows
**Registration** `PUT /users/me/profile {fullName, phone?}` → `GET /users/me` → (after OTP) `POST /users/me/sync-verification` → `PATCH /users/me {identityMode, onboardingCompleted:true}`.
**Contacts** `GET|POST /contacts`, `PATCH|DELETE /contacts/:id`, `PATCH /contacts/:id/priority`. Relation free text maps to a lookup (Mother→PARENT). New contacts are `consentStatus: PENDING` (`verified:false`).
**SOS** `POST /sos {clientEventId, trigger: BUTTON|SHAKE, location?, batteryPct?, wasOffline?, triggeredAt?}` → `{created, sos}`. BUTTON starts `ACTIVE` immediately (hold-to-send is the confirmation); SHAKE starts `COUNTDOWN` and needs `POST /sos/:id/activate` or `/cancel`. Then `GET /sos/active`, `POST /sos/:id/locations {pings[]}` (only while ACTIVE), `POST /sos/:id/share-links {contactId, minutes}` → `{url}`, `POST /sos/:id/resolve {note?, falseAlarm?}`, `GET /sos` history.
`sos.notifications[]` shows `deliveryStatus` (`QUEUED` until an SMS/push provider is connected: nothing is claimed as delivered).
**Live link** `GET {PUBLIC_BASE_URL}/s/<token>` (HTML) → `GET /share/<token>` returns only `{context, expiresAt, location}`. Token = 256-bit random; only its SHA-256 is stored; revoked on resolve/cancel/journey end; same 404 for unknown/expired/revoked.
**Journeys** `POST /journeys {destination, expectedMinutes, routePref?, origin?}`, `GET /journeys/active`, `POST /journeys/:id/extend {minutes}`, `/complete`, `/cancel`, `/locations`, `/share-links`.
**Reports** `GET /reports/categories`, `POST /reports`, `GET /reports`, `GET|PATCH /reports/:id`, `POST /reports/:id/media` (metadata), `GET /reports/public/nearby?lat&lng&radius`, `POST /reports/:id/vote|flag`.
**Help zones** `GET /places/nearby?lat&lng&radius` (verified only, nearest first), `GET /places/:id`.
**Others** notifications, safety (`/safety/config`, `/safety/segments/:id/score`), resources, responders, partners, evidence, devices, auth session, admin (moderation queue, review, flags, stats, audit, roles, suspend, approvals, score recompute).

## Examples
```bash
TOKEN=...   # Firebase ID token
curl -H "Authorization: Bearer $TOKEN" $API/contacts
curl -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' $API/sos \
  -d '{"clientEventId":"8c4f2a4c-1b1d-4b6c-9d55-4f3e2a1b0c9d","trigger":"BUTTON","location":{"lat":23.7461,"lng":90.3742,"accuracyM":12}}'
```
