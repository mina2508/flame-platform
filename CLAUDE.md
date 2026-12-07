# FLAME platform — project notes (read first in a new session)

Owner: Mina (GitHub `mina2508`, Cairo time). Prefers short, direct replies and working results.

## Stack
- Client: React + Vite in `client/`, deployed by Vercel from `main` (each PR gets a preview build).
- API: Cloudflare Worker `flame-api` in `flame-cloudflare/api/` (Hono), D1 database `flame-db`, R2 bucket `flame-uploads`.
- Repo: `mina2508/flame-platform`.

## Practical notes
- Backend deploy: GitHub Action `deploy-api.yml` (workflow_dispatch). Cron expressions must use SUN–SAT, not 0.
- The cloud sandbox cannot run `npm install`; the Vercel preview build is the real compile check.
- `gh` GraphQL is blocked; use the REST API. The "unpushed commits" stop-hook message is often stale — verify with `git ls-remote`.
- Never use an API token pasted in chat; tell Mina to rotate it.
- Ask Mina before destructive or irreversible actions.

## Conventions
- Roles: admin, viewer, team_member, resident, priest, principal, teacher (+ legacy). Content editing = admin/resident/priest.
- `GET /api/schools` returns a paged envelope; pass `paged: 0` or normalise with `asList`.
- Admin lists share `client/src/components/admin/EntityList.jsx` (Schools-style cards, search, count chip, amber notice, toggled Add form).
- School detail: `client/src/pages/DetailPage.jsx` (Teachers vs Workers, clickable count tiles, add modals; country-level priests are not school staff). Mission detail: `/mission/:id`.
- French: `client/src/lib/autoTranslate.js`, `frAuto.js`, `frAudit.js` (dictionary, `{}` patterns for dynamic text). New UI strings need a French entry. Language toggle sits next to the logo.
- Phone: server validates per country dial code; client uses `validatePhone` / `dialCodeOf` (fallback codes in `lib/validate.js`). Countries should have `phoneCode` saved.

## State as of 2026-12-07
- The live database was wiped at Mina's request: only the default admin user, 18 countries, levels, log types and follow-up questions remain. Uploaded files in R2 were not deleted.
- Open items: server-side scope check for resident/priest writes; holidays in dashboard counts; QA countries in the list; admin password rotation (old one is in git history); phone codes for Ghana/Egypt/Burundi/Gabon not saved in the DB.
