# How the app talks to the API

`screen → store action / useAuth → services/api.ts → services/http.ts → NestJS → PostgreSQL (RLS)`

- **http.ts** adds `Authorization: Bearer <ID token>` (fresh from Firebase), 15 s timeout, retries only GET and idempotent POSTs (SOS, reports) on network/5xx, refreshes the token **once** on 401 then signs the user out, and throws typed `ApiError` (`isNetwork`, `code`, `status`, `details`). No error is ever turned into sample data.
- **api.ts** is the typed surface (contacts, SOS, reports, places, journeys, settings, profile, notifications). **mappers.ts** converts between API and UI models (pure, tested).
- **store.tsx** loads everything after login (`sync.status`: loading → ready | error → full-screen retry), applies simple changes optimistically and **rolls back with a message** when the server refuses (settings, profile, contact removal), and refreshes lists after mutations.
- **SOS**: `startSos` takes GPS (≤ 2.5 s) + battery, calls `POST /sos` with a fresh `clientEventId`. On network failure the SOS is stored on the phone, shown as "Sending your alert…", and re-sent every 5 s with the same id (the server can never create it twice). While active the app sends a location ping every 10 s and polls delivery status.
- **Reports**: one `clientReportId` per draft; a retry after a failure reuses it. Location = phone GPS (the server snaps it to ~50 m).
- **Journeys**: `startJourney/extend/complete/end`; the server's overdue/escalation state is polled every 30 s.
- **Empty and error states** exist for contacts, reports, alerts, help zones (no location / error / none nearby).

Adding an endpoint: add the call to `api.ts`, a mapper if the shape differs, an action in `store.tsx` if it mutates shared state, and a test in `__tests__/`.
