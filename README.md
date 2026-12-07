# FLAME Platform

The FLAME Function platform — a web app for a Coptic educational-missions
organisation to log school life (morning assembly, values, formation, medical,
visitations, follow-ups, activities), publish news, follow each school's
progress through reports, and manage people, schools and missions.

It replaces day-to-day logging in AppSheet and extends the existing FLAME
website. Built to the requirements in `Flame requirements reports/`.

---

## Architecture (current)

The backend was migrated from Vercel/Express/Prisma + Neon PostgreSQL to
**Cloudflare** (Workers + D1 + R2). The public website stays on Vercel.

```
┌─────────────────────────────┐        ┌──────────────────────────────────┐
│  Client (React + Vite)      │  HTTPS │  API (Cloudflare Worker, Hono)    │
│  hosted on Vercel           │ ─────► │  flame-api.flamefunction.workers  │
│  flame-platform-ppu3.vercel │        │     .dev                          │
└─────────────────────────────┘        │                                   │
                                        │  ├─ D1 (SQLite)  — database       │
                                        │  ├─ R2           — file storage   │
                                        │  └─ Brevo        — transactional  │
                                        │                     email         │
                                        └──────────────────────────────────┘
```

- **Client**: React 18 + Vite + Tailwind, React Router. Deployed on Vercel.
  Talks to the API via `VITE_API_BASE_URL`.
- **API**: a single Cloudflare Worker using [Hono](https://hono.dev), bound to:
  - **D1** (`flame-db`) — the SQLite database (all app data).
  - **R2** (`flame-uploads`) — uploaded photos/PDFs, served via `/uploads/:key`.
- **Auth**: JWT (HS256) signed with Web Crypto in the Worker; bcrypt password
  hashing.
- **Email**: Brevo (free tier) via `email.js`; falls back to on-screen temp
  password when email is unavailable. (Legacy Resend path kept as a fallback.)

### Why Cloudflare

D1/Workers don't cold-start like a sleeping serverless DB, R2 gives 10 GB of
free object storage, and everything runs on free tiers.

---

## Repository layout

```
flame-platform/
  client/                       React + Vite app (deployed to Vercel)
    src/
      api/client.js             axios instance, auth header, GET cache, paging
      lib/
        auth.jsx                auth context (login, change password, me)
        permissions.js          7-role → capability map (mirrors requirements §3)
      pages/
        public/                 Home, Dashboard, Activities, News, Curriculum,
                                Birthdays, WorldMap, Missions
        admin/                  Login, AdminHome (role-aware portal)
      components/admin/         UsersAdmin, LogForms, LogsReports, Reports,
                                DatabaseAdmin, FormBuilder, … and CRUD helpers

flame-cloudflare/               The Cloudflare backend
  api/
    src/
      index.js                  Worker entry: schools, people, students,
                                reference CRUD, activities, news, birthdays,
                                map, form-fields, applications, morning-assembly
      accounts.js               login, change/forgot/reset password, user mgmt
      forms.js                  the 8 structured log forms + admin lists
      reports.js                the 11 report types (§8) with date-range aggregation
      logs.js                   legacy logs, dashboard summary, missions
      uploads.js                R2 upload + file serving
      email.js                  Brevo/Resend transactional email + templates
      permissions.js            7-role model + capability groups
      scope.js                  scope resolution (which schools a user may see)
      db.js                     thin D1 query helpers
    wrangler.toml               Worker config (D1 + R2 bindings)
  schema.sql                    base schema
  migrate-v1v2.sql, alters.sql  v1+v2 schema additions
```

---

## The 7 roles (requirements §3)

Everything is limited to the user's **scope** (assigned schools, or a country =
all its schools incl. future ones).

| Role | Scope | Can do (summary) |
|------|-------|------------------|
| **admin** | Everything | Everything; the only role that manages users, countries, schools, lists. |
| **viewer** | All countries/schools | Read-only: news, activities, logs, birthdays, curriculum, reports. |
| **team_member** | 1+ schools or a country | Fill assembly/values/activities/formation; post news; scoped reads. |
| **resident** | 1+ schools | All forms in own schools; manage teachers/students; post news. |
| **priest** | 1+ schools | Same as resident (only the user type differs). |
| **principal** | 1 school | Classroom visitation; own-school read-only; no Follow Up. |
| **teacher** | 1 school | Only flagged forms; sees own submissions only. |

The capability matrix is enforced on the **server** (`permissions.js` + `scope.js`)
and mirrored on the **client** (`lib/permissions.js`) so users never see
forbidden controls.

---

## Features

### Accounts & login (v1 §4) — done
Username-or-email login, temporary password at creation, forced first-login
password change, forgot/reset, deactivate, no-duplicate checks, optional
welcome email (opt-in checkbox; on-screen fallback).

### The 8 log forms (v1 §6) — done
Morning Assembly, Values, Formation, Medical Awareness, Medical Checkup,
Activity, Classroom Visitation, Follow Up. One submission per form; admin-editable
question/value lists; photo upload to R2; morning-assembly "one per school per
day, first wins"; teacher-flag + role + scope enforcement.

### Logs & Reports (v1 §8) — done
- **Logs**: scoped, filterable, paginated submissions browser.
- **Reports**: the 11 report types (School, Teacher, Country overview, Morning
  assembly, Values, Activities, Formation, Medical, Classroom visitations,
  Follow up, Birthdays) with a required date range, colour key
  (green ≥90% / amber 75-89% / red <75%), in-app view, one-click **PDF download**
  and Print.

### In progress / planned
- **Slice 4 (v1 §8)**: global + navigation search, in-list search, pagination
  across all lists.
- **Slice 5 (v2 §10-13)**: English/French i18n, installable PWA + offline forms,
  AI news drafts, email subscriptions, "Needs attention" panel, timetables.

---

## Running locally

### Client
```
cd client
npm install
npm run dev            # http://localhost:5173
```
Set `VITE_API_BASE_URL` to the Worker URL (or leave blank to use the Vite proxy
in `vite.config.js`).

### Cloudflare API
Requires [Wrangler](https://developers.cloudflare.com/workers/wrangler/).
```
cd flame-cloudflare/api
npm install
npx wrangler dev       # local Worker + D1
npx wrangler deploy    # deploy to flame-api.flamefunction.workers.dev
```

Worker **secrets** (set with `wrangler secret put <NAME>`):

| Secret | Purpose |
|--------|---------|
| `JWT_SECRET` | signs auth tokens |
| `BREVO_API_KEY` | transactional email (Brevo) |
| `EMAIL_FROM` | verified sender, e.g. `Flame Function <flamefunction@gmail.com>` |
| `HEALTH_PING_KEY` | gate for the `/api/keepalive` endpoint |

Bindings (in `wrangler.toml`): `DB` → D1 `flame-db`, `BUCKET` → R2 `flame-uploads`.

---

## Deployment

- **Client → Vercel**: pushing to `main` on GitHub auto-deploys the Vercel
  project. Build dir `client/`, output `dist/`.
- **API → Cloudflare**: `wrangler deploy` from `flame-cloudflare/api`.

Admin login for the deployed app: ask the project owner. Credentials are intentionally not stored in this repository; scripts under `screenshots/` read `FLAME_ADMIN_EMAIL` and `FLAME_ADMIN_PASS` from the environment.

---

## Notes

- The backend is the Cloudflare Worker in `flame-cloudflare/` (D1 + R2). The old
  Express `server/` and the Render deploy config have been removed.
- Email: free Brevo tier sending from a Gmail sender works to any inbox, though
  first messages may land in spam until a custom domain is verified (optional).
