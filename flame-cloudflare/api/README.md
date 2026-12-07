# flame-api (Cloudflare Worker)

Source recovered from the deployed Worker on 2026-12-07 (it was not in this repo). The first commit of the
PR that added it is the unmodified original; the second commit holds the fixes listed below.

## Deploy (you run this; nothing is deployed automatically)
```
cd flame-cloudflare/api
npm install
# 1. Open wrangler.toml and copy the cron schedule + plain-text vars from the Cloudflare dashboard.
# 2. Deploy, keeping dashboard variables:
npx wrangler deploy --keep-vars
```
Secrets (`JWT_SECRET`, `BREVO_API_KEY`, `RESEND_API_KEY`, `GEMINI_API_KEY`, `HEALTH_PING_KEY`) stay on Cloudflare.
`JWT_SECRET` MUST be set: the `dev-secret` fallback was removed, and the API now answers 500 "Server misconfigured" without it
(it is set in production; checked 2026-12-07).

## Fixes in this version
1. **Malformed JSON** no longer returns a 500: global `onError` returns 400 `Invalid JSON body` (login included). Other errors return clean JSON 500 without stack traces.
2. **Column allow-list in `db.js`**: `insert`/`update` only use real column names of the table (blocks SQL injection through request-body key names, and mass-assignment of unknown fields). `update` can no longer change `id`.
3. **D1 100-parameter limit**: `IN (...)` lists are chunked (`chunk`, `allIn`, `mapByIn`, `groupByIn`, dashboard queries). Before, lists with more than about 100 schools/people/classes would fail.
4. **N+1 queries removed**: `/api/birthdays` (2 queries per student), `/api/map/locations` (3 per school), `/api/map/filters` (1 per school), `/api/missions` (about 5 per mission) now use grouped queries.
5. **Deactivated or deleted users lose access immediately** (one primary-key read per request) instead of when their 7-day token expires. Login also checks `active` before re-hashing.
6. **Login input validation**: non-string or oversized login/password rejected with 401.
7. **Dashboard**: `missions.schools` KPI counted 0 always; now counts distinct in-scope schools.
8. `JWT_SECRET || 'dev-secret'` fallback removed everywhere.

## Known, not changed
- Holidays are not used by the dashboard's expected-session count (behaviour change, needs your decision).
- `/api/keepalive` answers 204 without a key by design (no information leaked).
- Lists that return everything unless `?page`/`perPage` is sent (classes, birthdays, countries, curriculum-docs) stay opt-in.
