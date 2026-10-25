# FLAME Platform — Architecture

## 1. High-level

```
┌─────────────────────────┐     HTTPS/JSON      ┌──────────────────────────┐
│  React (Vite) frontend  │  ◄───────────────►  │  Cloudflare Worker (Hono)│
│  - Public site          │                     │  - REST endpoints        │
│  - Admin panel (auth)    │                     │  - JWT auth + 7 roles    │
│  (Vercel)               │                     │  - Business logic        │
└─────────────────────────┘                     └──────┬────────────┬──────┘
                                                        │            │
                                             D1 (SQLite)│            │ R2 (object storage)
                                                        ▼            ▼
                                          ┌──────────────────┐  ┌──────────────────┐
                                          │  flame-db (D1)   │  │ flame-uploads(R2)│
                                          └──────────────────┘  └──────────────────┘
            File uploads (images / PDFs) ──► Cloudflare R2 (served via the Worker)
```

- **Frontend**: React + Vite, React Router, Axios, Tailwind, Leaflet (map),
  jsPDF/html2canvas (report export). Deployed on **Vercel** (auto-deploy on push
  to `main`). Installable PWA with offline form queueing for Morning Assembly
  and Classroom Visitation.
- **Backend**: a single **Cloudflare Worker** using **Hono**, JWT auth, and a
  7-role permission model. Scheduled (cron) handler runs weekly/monthly email
  digests.
- **Database**: **Cloudflare D1** (SQLite) — `flame-db`.
- **Storage**: **Cloudflare R2** — `flame-uploads` (images/PDFs served through
  the Worker).
- **Email**: Brevo free tier (transactional + digests), with a Resend fallback.
- **Auth**: username/email + password → JWT access token; role- and
  scope-gated admin routes.

## 2. Backend API (REST)

The Worker (`flame-cloudflare/api/src/`) exposes the REST API under `/api/*`.
Routes are organised into modules registered from `index.js`:

```
index.js         schools, people, students, reference CRUD (countries,
                 residences, classes, medical-team, misc), activities, news
                 (+ drafts/publish), birthdays, map, form-fields, applications,
                 documents (curriculum/values/formation), morning-assembly
accounts.js      /api/auth/login, change/forgot/reset password, scoped user CRUD
logs.js          mission logs + dashboard summary
forms.js         the 8 structured log forms + admin-editable question/value lists
reports.js       the 11 report types (date-range aggregation, colour key)
search.js        global scope-aware search (schools/people/students/news/activities)
details.js       detail endpoints (person/student/school/news/activity)
subscriptions.js email subscriptions (news/school/country/birthdays) + unsubscribe
mailer.js        weekly/monthly digest builder (invoked by the cron handler)
attention.js     "needs attention" panel (role-specific, scope-limited)
timetables.js    CSV timetable upload + ministry-rule validation + visitation prefill
uploads.js       R2 uploads + file serving
scope.js         scope resolution (which schools/countries a user may see)
permissions.js   the 7-role capability map
db.js            D1 query helpers
```

Pagination is opt-in on list endpoints: sending `?page`/`?perPage` returns
`{ items, total, page, perPage }`; otherwise a plain array (back-compat).

## 3. Auth, roles & scope

- JWT in `Authorization: Bearer <token>` (secret in the `JWT_SECRET` Worker
  secret).
- 7 roles: **admin, viewer, team_member, resident, priest, principal, teacher**.
- `requireAuth` verifies the token; `requireRole(...)` gates write endpoints.
- **Scope** (`scope.js`): global roles (admin/viewer) see everything; scoped
  roles are limited to their assigned schools + every school in their assigned
  countries (country assignment includes future schools automatically).
- Public GET endpoints (dashboard, activities, news, curriculum, birthdays,
  map) need no auth.

## 4. Dashboard computation (the heart of the app)

Given `from`, `to`, optional filters:
1. Load mission logs (+ task records) in range.
2. **Group into missions**: unique (responsiblePerson, school, date, logType).
3. A mission is **completed** if all its task records are performed; else pending/partial.
4. **Expected** per school = Σ over log types of
   `expected_per_working_day × (# working days of that school in range)`.
5. Build:
   - KPI cards: total missions, active schools (schools with movement), completion %.
   - Schools × missions table: actual/expected per category + overall %.
   - By-category breakdown and by-school progress signals
     (Strong ≥ ~85%, Growing otherwise).

## 5. Folder structure

```
flame-platform/                  Frontend repo (Vercel) + docs
  client/
    src/
      main.jsx, App.jsx
      api/ (axios client)
      lib/ (auth context, permissions, i18n, autoTranslate, offlineQueue)
      pages/
        public/ (Home, Dashboard, Activities, News, Curriculum,
                 Birthdays, WorldMap, Missions)
        admin/  (Login, AdminHome — role-aware portal)
      components/ (KpiCard, Navbar, GlobalSearch, SyncBadge, ProtectedRoute, …)
      components/admin/ (UsersAdmin, DatabaseAdmin, LogForms, LogsReports,
                         Reports, Subscriptions, Timetables, Pagination, …)
    public/ (manifest.webmanifest, sw.js, icons)   # PWA assets
    index.html, vite.config.js, package.json
  README.md, ARCHITECTURE.md, FEATURES_AND_DATA_MODEL.md

flame-cloudflare/                Backend (Cloudflare Worker)
  api/
    src/ (index.js + the modules listed in §2)
    wrangler.toml                # D1 + R2 bindings, cron triggers, secrets
  *.sql                          # schema + migrations
```

## 6. Data & migrations

- The D1 schema lives in `flame-cloudflare/*.sql` (base schema + additive
  migrations such as `migrate-v1v2.sql`). Apply with
  `wrangler d1 execute flame-db --remote --file=<file>.sql`.
- Historical data was imported into D1; external image URLs were migrated into
  R2 so all media is served from Cloudflare storage.
