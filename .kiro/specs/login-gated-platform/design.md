# Login-Gated FLAME — Technical Design

Turn FLAME from "public site + admin area" into a **login-first, fully gated**
app: Login is the landing page, everything requires auth (UI + API), the former
public pages become peers of the admin sections under one unified navigation, a
role-aware Home launcher embeds the Dashboard, News/Activities gain optional
country/school linking with scoped visibility, and new Users can be linked to an
existing or newly-created Person (no duplicate data) with account-activation
status shown in the Database.

- **Client:** React + Vite (Vercel) · **API:** Cloudflare Worker (Hono + D1 + R2)
- **Related code:** `App.jsx`, `ProtectedRoute.jsx`, `lib/auth.jsx`, `Navbar.jsx`,
  `pages/public/*`, `pages/admin/AdminHome.jsx`, `pages/admin/Login.jsx`,
  `components/admin/UsersAdmin.jsx`, `components/admin/ContentEditor.jsx`,
  `api/src/index.js`, `api/src/details.js`, `api/src/scope.js`,
  `api/src/permissions.js`, `lib/permissions.js`.

---

## 1. Scope & decisions (confirmed)

1. **Everything gated (UI + API).** Logged-out → Login. Only the **Apply** form
   (+ its form-fields/submit endpoints) and the **password-reset** flow stay public.
2. **Login = landing page**, enhanced (branding, show/hide password, remember me,
   forgot-password, EN/FR, friendly errors, mobile).
3. **Home** = keep current Home + embed Dashboard + role-aware quick-link cards.
4. **Unified navigation**: one permission-filtered nav; former public pages
   (Dashboard, News, Activities, Curriculum, Birthdays, Map, Missions) and admin
   sections (Database, Users, Attendance, Reports, Timetables, Log a Form,
   Subscriptions, Applications, Application Form, Post News & Activities) are peers.
5. **News/Activities linking**: optional Link-to-Country + Link-to-School.
   - Posting roles unchanged: **admin, team_member, resident, priest** (teacher,
     worker, principal, viewer CANNOT post).
   - Defaults: admin/team_member choose freely; resident/priest → country
     defaulted (school optional within that country).
   - "Publish to public" ON → all logged-in users; show a highlighted description.
   - OFF → scoped: linked-school → that school's teacher/worker/principal +
     residents/priests of that country + team_member in scope + admin; linked
     country-only → residents/priests/teachers/workers/principals in that country
     + team_member in scope + admin. **Viewer sees only public.**
   - Enforced on list + detail endpoints.
6. **User ↔ Person linking** (NEW users only): creating a user with role
   team_member/resident/priest/principal/teacher offers "select existing Person"
   or "create new Person" (popup) → one linked identity (`User.personId`).
   Mapping: team_member↔Servant, resident↔Resident, priest↔Priest,
   principal↔Principal, teacher↔Teacher.
7. **Account activation status** in Database: show whether a Person has an account,
   and whether it's **activated** (temp password changed). No online/presence.
8. Existing users/persons are **not** auto-linked.

---

## 2. High-Level Design

```
 (logged out) ───► /login (landing, enhanced)
     │ Apply (public), /admin/reset (public)
     ▼ authenticate → token
 AppShell (auth required for ALL routes)
   ├─ Unified Nav (permission-filtered): Home · Dashboard · News · Activities ·
   │   Curriculum · Birthdays · Map · Missions · Log a Form · Attendance ·
   │   Reports · Timetables · Database · Users · Applications · App Form · Subs
   └─ Home (role-aware launcher): welcome + embedded Dashboard + quick-link cards

 API (Hono): global requireAuth on all /api/* EXCEPT:
   - POST /api/auth/login, /api/auth/change-password, /api/auth/reset, /api/auth/forgot
   - GET  /api/form-fields  +  POST /api/applications  (public Apply)
   News/Activities list+detail now auth-required + scope-filtered by public flag,
   countryId, schoolId vs. the viewer's role/scope.

 D1 changes:
   NewsPost  + countryId, schoolId            (optional links)
   Activity  + countryId  (schoolId exists)
   User      + personId                        (link to Person; servant/teacher/etc.)
```

---

## 3. Low-Level Design

### 3.1 Data model (D1) — `alters-login-gated.sql`
```sql
ALTER TABLE NewsPost ADD COLUMN countryId TEXT;   -- optional link
ALTER TABLE NewsPost ADD COLUMN schoolId  TEXT;   -- optional link
ALTER TABLE Activity ADD COLUMN countryId TEXT;   -- Activity.schoolId already exists
ALTER TABLE User     ADD COLUMN personId  TEXT;   -- link user ↔ Person (new users)
CREATE INDEX IF NOT EXISTS idx_user_person ON User(personId);
```
- `NewsPost.status` keeps driving the AI-draft queue (draft vs published) — the
  **public/scoped** behaviour is driven by a separate notion: `status='published'`
  + (`isPublic`) stays "public to all"; when NOT public we rely on `countryId`/
  `schoolId` to scope. Introduce an explicit `isPublic INTEGER` on NewsPost to
  decouple "public" from the draft lifecycle (Activity already has `public`).
```sql
ALTER TABLE NewsPost ADD COLUMN isPublic INTEGER NOT NULL DEFAULT 1;
```
- `User.mustChangePassword` (exists) = NOT activated when 1; activated when 0.

### 3.2 API — global auth gate (`index.js`)
- Add a middleware that requires a valid JWT for every `/api/*` **except** an
  allowlist: `POST /api/auth/login`, `/api/auth/forgot`, `/api/auth/reset`,
  `POST /api/auth/change-password` (token-optional per current flow),
  `GET /api/form-fields`, `POST /api/applications`, and `GET /uploads/:key`
  (R2 file serving — images already referenced by authed pages; keep servable).
  Implement as `app.use('/api/*', gate)` that checks the allowlist then calls the
  existing `requireAuth` logic; remove per-route publicity from details/news/acts.

### 3.3 API — News/Activities scoping
- Replace `optionalUser` publicity in `details.js` for news/activity with
  `requireAuth` + a shared `canSeeContent(viewer, item)` helper:
  ```
  canSeeContent(user, { isPublic, countryId, schoolId }):
    if isPublic: true
    roles = rolesOf(user); scope = resolveScope(user)
    if admin: true
    if viewer-only: false            // viewer sees only public
    if schoolId:  return canSchool(scope, schoolId)
                       || (priest/resident AND personCountry == school.countryId)
    if countryId: return scope covers countryId
                  (team_member/resident/priest/teacher/worker/principal in that country)
    else (no link, not public): staff-with-scope only
  ```
- `/api/news` and `/api/activities` list endpoints: filter rows through the same
  helper (SQL prefilter by isPublic/country/school for the viewer's scope, then
  final check). Posting endpoints validate role ∈ {admin,team_member,resident,
  priest} and apply role-based defaults for countryId/schoolId.

### 3.4 API — User ↔ Person (`accounts.js` / users routes)
- `POST /api/users` accepts either `personId` (link existing) or `person` (inline
  object to create). If `person` provided → insert Person with the role-matched
  `position`, then set `User.personId`. Enforce role↔position mapping.
- `GET /api/people` (and the Teachers/Priests/Servants/etc. lists) include
  `hasAccount` (a User row links to this personId) and `activated`
  (`User.mustChangePassword = 0`). Add a cheap join/subquery.
- New endpoint `GET /api/people/:id/account` → `{ hasAccount, activated, email }`.

### 3.5 Client — routing/auth (`App.jsx`, `ProtectedRoute.jsx`)
- Wrap **all** routes in auth (an `<AuthGate>` layout) except `/login`,
  `/admin/reset`, and the public Apply entry. Redirect `/` → Home when authed,
  → `/login` when not. Preserve intended path for post-login redirect.

### 3.6 Client — enhanced Login (`pages/admin/Login.jsx`)
- Hero/branding, email-or-username + password, show/hide toggle, remember-me
  (persist token vs session), forgot-password link (calls `/api/auth/forgot`),
  spinner, mapped error messages, `LangToggle`, responsive.

### 3.7 Client — unified nav + Home
- New `AppShell` with a single nav (sidebar on desktop, drawer on mobile) built
  from a permission-filtered entries list (merge current navbar links + AdminHome
  TABS). Each entry gated by `can(roles, cap)`.
- `Home`: welcome header + `<Dashboard embedded />` + grid of quick-link cards
  (one per accessible section, role-aware), reusing the permission map.

### 3.8 Client — ContentEditor (News/Activities)
- Add Country + School selects (optional). Role-based defaults: resident/priest →
  preselect their country, school optional (schools limited to that country);
  admin/team_member → free choice. "Publish to public" checkbox shows a
  highlighted description box when checked. Hide the whole editor for roles that
  can't post.

### 3.9 Client — UsersAdmin + Database account status
- Users create flow: after choosing a role in {team_member,resident,priest,
  principal,teacher}, show "Link to person" → [Select existing ▾] or
  [+ Create new] (opens a popup with that type's create fields). Submit sends
  `personId` or inline `person`.
- Database person lists (Teachers/Priests/Servants/Workers/Principals/Residents):
  show a badge per row — "Account: none / pending activation / active".

---

## 4. Impact / conflicts (resolved)
- Detail endpoints flip public→auth (news/activity). 
- News public decoupled from draft via `isPublic` column (draft queue unaffected).
- Activity `public` semantics narrowed to scoped-when-off.
- Posting permissions unchanged (admin/team/resident/priest).
- Existing users not retro-linked.

---

## 5. Rollout order (→ tasks)
1. D1 migration (NewsPost.countryId/schoolId/isPublic, Activity.countryId, User.personId).
2. API global auth gate + allowlist; drop per-route publicity.
3. API `canSeeContent` + news/activities list/detail scoping + posting defaults.
4. API user↔person create/link + people account-status fields.
5. Client AuthGate routing (gate everything; login landing; post-login redirect).
6. Client enhanced Login.
7. Client unified nav + Home launcher (embed Dashboard + quick-link cards).
8. Client ContentEditor country/school + public highlight + hide for non-posters.
9. Client UsersAdmin link-to-person flow + Database account-status badges.
10. Build, deploy worker, push client, verify live (incl. seeded dummy data).
11. Update docs/deck.
```
