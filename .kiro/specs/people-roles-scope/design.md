# Design — Scope-Constrained People & Roles

## Overview

This change adds a **Worker** person type, makes **school mandatory** for
Teacher/Worker creation, keeps **Resident/Priest** country-only, and makes the
school "People & Roles" picker **country-scoped** with current-role highlighting.
Rules are enforced on both the **client** (UX) and the **Cloudflare Worker API**
(authoritative). A one-time **backfill** assigns random schools to existing
Teachers/Workers missing one.

No new tables are needed; the existing `Person` table is reused. The only schema
change is adding a `jobDescription` column to `Person`.

---

## Data model

### `Person` (existing) — add one column
```
Person(
  id, fullName, birthdate, nationality,
  position,              -- role string: Teacher | Worker | Resident | Priest |
                         --   Principal | Servant | Student | Other | …
  contact, email, isPriest, available, dob,
  schoolId,              -- Teacher/Worker/Principal: the school they're at
  residenceId,
  priestCountryId,       -- Resident/Priest: their country (reused for both)
  jobDescription TEXT,   -- NEW: free text, used by Worker
  createdAt
)
```

Country derivation (no new column):
- **Teacher / Worker / Principal (at a school)** → country = `School.countryId`
  of their `schoolId`.
- **Resident / Priest** → country = `priestCountryId`.

`jobDescription` is added via a guarded `ALTER TABLE` run once on D1.

### Migration SQL (`alters-people.sql`)
```sql
-- Add a free-text job description used by Workers (ignored for other types).
ALTER TABLE Person ADD COLUMN jobDescription TEXT;
```
(SQLite: ADD COLUMN is safe/additive. If already applied, the runner skips it.)

---

## API changes (Cloudflare Worker)

### 1. Create person — `POST /api/people` (extend `coercePerson` + validation)
Add server-side scope validation keyed off `position`:

- `position === 'Teacher' || 'Worker'`:
  - `schoolId` **required** → else `400 "A school is required for teachers and workers"`.
  - Country is implied by the school; no `priestCountryId` needed.
- `position === 'Resident' || 'Priest'`:
  - `priestCountryId` **required** → else `400 "A country is required for residents and priests"`.
  - `schoolId` left null.
- `jobDescription` persisted when provided (used for Worker).

### 2. Assign a role at a school — `PATCH /api/people/:id`
When the patch sets a `schoolId` and/or a school-role `position`
(Principal/Teacher/Worker/Resident/Priest/Other):

- Resolve the **target school's country** (`School.countryId`).
- Resolve the **person's country**:
  - Teacher/Worker/Principal → their (current or incoming) `schoolId`'s country.
  - Resident/Priest → `priestCountryId`.
- IF the person's country ≠ the target school's country → `409 "Person is not in
  this school's country"` and no change.
- For Teacher/Worker/Principal assignments, set `schoolId` to the target school.
- For Resident/Priest assignments at a school, keep `priestCountryId`; the
  assignment is allowed because the school is in their country (do **not** null
  their country).

A small helper `assertSameCountry(env, person, schoolId)` centralises this and is
called from the PATCH path when a school/role change is requested.

### 3. People listing — `GET /api/people` (already supports `?countryId`)
No change needed. `?countryId=` already returns people whose school is in that
country **or** whose `priestCountryId` matches. The picker uses this.

Response fields already include `position`, `schoolId`, `school.name`,
`priestCountryId`, `isPriest`; add `jobDescription` to the selected columns in
the `light=1` branch so the Workers list can show it.

### 4. Backfill — `POST /api/admin/backfill-people-schools` (admin only)
- Select all schools (with a country) once.
- For every `Person` where `position IN ('Teacher','Worker')` AND
  `schoolId IS NULL`, set `schoolId` to a **random** school from that list.
- Idempotent: people who already have a `schoolId` are skipped.
- Returns `{ updated: n }`.

---

## Client changes

### A. TeachersAdmin — school becomes required
- Mark the School `<select>` `required`; block submit if empty with a message.
- (Country is already shown via the school; no separate field.)

### B. New WorkersAdmin component + Database-tab section
- New `components/admin/WorkersAdmin.jsx` modeled on TeachersAdmin:
  - Create form: full name, **required** school, free-text **job description**,
    optional contact/email/birthdate.
  - List workers (`GET /api/people?type=Worker`), show job description + school,
    allow edit (incl. job description) and delete.
- Add a **"🧑‍🔧 Workers"** `Collapsible` to `DatabaseAdmin.jsx` People group,
  with `countEndpoint="/people?type=Worker"`.

### C. SchoolManager "People & Roles" picker — country-scoped + highlight
In `SchoolDetail`:
- Replace the `allPeople = GET /people?light=1` fetch with a **country-scoped**
  fetch: `GET /people?light=1&countryId=<school.countryId>`.
  - The school object already carries `countryId`; if missing, fall back to the
    unfiltered list.
- Render each option showing current role when present, e.g.
  `"Ama Darko — Teacher @ St Peter"`, and visually **highlight** people who
  already hold a role (bold / badge). Because `<option>` can't be richly styled,
  the highlight is applied in the list below the picker (already role-labelled)
  and the option text includes the role; selected assignment still works via the
  dropdown.
- Keep roles list = `['Principal','Teacher','Worker','Resident','Priest','Other']`.
- On assign, call `PATCH /people/:id` with `{ schoolId: school.id, position }`;
  surface the server's `409` country-mismatch error inline.

### D. Client permissions / labels
- Add "Worker" to any role label maps where relevant (display only).

---

## Validation & error handling

| Case | Where | Result |
|------|-------|--------|
| Teacher/Worker create without school | client + API | blocked, message |
| Resident/Priest create without country | client + API | blocked, message |
| Assign person to school in a different country | client + API | blocked, `409` |
| Worker assigned Principal role | allowed | `position='Principal'`, keeps school |
| Multiple principals at one school | allowed | no uniqueness constraint |

The client prevents the obvious cases for good UX; the **API is authoritative**
and re-checks every rule so a direct/stale call can't bypass scope.

---

## Backfill strategy (existing data)

1. Deploy the API with the backfill route.
2. Call `POST /api/admin/backfill-people-schools` once (admin token).
3. Verify counts; the operation is idempotent so re-running is safe.

Residents/Priests and all non-Teacher/Worker people are untouched.

---

## Testing

- **API:** create Teacher without school → 400; with school → 201. Create
  Resident without country → 400; with country → 201. PATCH assign a Ghana
  teacher to a non-Ghana school → 409. Assign a Ghana priest a Principal role at
  a Ghana school → 200. Backfill assigns schools only to school-less
  Teacher/Worker and is idempotent on a second run.
- **Client:** Teacher/Worker forms block empty school; Workers list shows/edits
  job description; school picker lists only that country's people and labels
  their current roles; assigning cross-country shows the API error.

---

## Deployment

1. Run `alters-people.sql` on D1 (adds `jobDescription`).
2. Deploy the Worker (validation + backfill route + `jobDescription` in reads).
3. Run the backfill once.
4. Build + push the client (TeachersAdmin, WorkersAdmin, DatabaseAdmin,
   SchoolManager). Vercel auto-deploys.
