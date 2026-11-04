# Student Attendance — Technical Design

Feature: period-level student attendance for FLAME schools, driven by the
timetable, with offline marking, holiday-aware expectations, scoped reporting,
and a move of class↔teacher from a single FK to a many-to-many via the timetable.

- **Client:** React + Vite (Vercel) · **API:** Cloudflare Worker (Hono + D1 + R2)
- **Related existing code:** `api/src/timetables.js`, `api/src/scope.js`,
  `api/src/permissions.js`, `client/.../admin/Timetables.jsx`,
  `client/.../admin/LogForms.jsx` (offline queue), `client/.../DateField.jsx`.

---

## 1. Scope & key decisions (confirmed with stakeholder)

1. **Granularity:** attendance is recorded **per student, per timetable period, per day**.
   (Per period, because different teachers teach different periods.)
2. **Class ↔ teacher is many-to-many** (a grade has many teachers; a teacher has
   many grades). We **drop `ClassLevel.teacherId` as the source of truth** and
   derive "the teacher of a period" from the **timetable row**.
3. **Who marks:** the teacher assigned to that timetable period records attendance
   for that class+period+day. Admin/resident/priest/principal in scope may also mark.
4. **Statuses:** `present`, `absent`, `late`, `excused`.
5. **Reason** (for non-present): `sick`, `unknown`, `other` (+ free text when `other`).
   Reason hidden when status = present.
6. **Marking UX:** a roster **checklist** (whole class on one screen). Freely
   check/uncheck while marking; once **submitted for that class+period+day it is
   LOCKED** (no later edits). Offline-capable (queue + sync, like Morning Assembly).
7. **Holidays:** managed **per country** (date or date-range + label). Holiday days
   are **excluded from expected attendance** for all schools in that country.
8. **Timetable:** keep **both** CSV import **and** a new **UI builder**; both run the
   **same validation**. New hard rule: **every teacher named/selected must already
   exist as a Person in that school** — otherwise block with an exact error naming
   the teacher (and row/period for CSV).
9. **Reporting:** detailed analysis with drill-down **all countries → country →
   school → class → student**. **Not public.** **No** weekly email digest.
10. **Report viewers (scope-limited):**
    - teacher → own school only
    - principal → own school only
    - country priest → own country only
    - country resident → own country only
    - admin → everything
    (Uses existing `resolveScope`.)

---

## 2. High-Level Design

```
            ┌──────────────────────────── Admin (team) ────────────────────────────┐
            │                                                                        │
  Timetable UI builder / CSV ──►  POST /api/timetables  ──► validate teachers exist │
            │                           in school (block w/ exact error)            │
            │                                                                        │
  Holidays UI (per country)   ──►  /api/holidays CRUD                               │
            │                                                                        │
  Attendance checklist (per    ──► GET /api/attendance/roster?class,period,date     │
  class/period/day, offline)   ──► POST /api/attendance/session (bulk, locks)       │
            │                       (offline queue → flush on reconnect)            │
            │                                                                        │
  Reports (drill-down)         ──► GET /api/attendance/report?level=...&id=...       │
            └────────────────────────────────────────────────────────────────────┘
                                   │
                                   ▼
                       D1 tables: Timetable, TimetableRow(+classId,+teacherId),
                       ClassTeacher (m2m), Holiday, AttendanceSession, AttendanceRecord
                                   │
                       Expected sessions = timetable periods on working, non-holiday days
```

### Components
- **DB migration** (`alters-attendance.sql`): new tables + backfill of
  class/teacher links from existing data; keep `ClassLevel.teacherId` column for
  back-compat but stop treating it as authoritative.
- **API modules:**
  - `attendance.js` (new): roster, submit (lock), report drill-down.
  - `holidays.js` (new): per-country holiday CRUD.
  - `timetables.js` (extend): resolve `classId`/`teacherId`, enforce
    teacher-exists-in-school in both preview and commit; add UI-builder save path.
  - `class-teachers.js` (new) or fold into existing classes route: m2m CRUD.
- **Client:**
  - `AttendanceAdmin.jsx` (new): class/period/day picker → roster checklist →
    submit; shows LOCKED state when already submitted; offline-aware.
  - `TimetableBuilder.jsx` (new) + extend `Timetables.jsx`: UI builder with
    teacher dropdown (school's teachers only) + holidays sub-panel; keep CSV.
  - `AttendanceReport.jsx` (new): drill-down analysis with totals + per-row detail.
  - offline queue: extend `lib/offlineQueue.js` `OFFLINE_FORMS` + a submit shape.

---

## 3. Low-Level Design

### 3.1 Data model (D1 / SQLite) — `alters-attendance.sql`

```sql
-- Class ↔ Teacher many-to-many (replaces reliance on ClassLevel.teacherId).
CREATE TABLE IF NOT EXISTS ClassTeacher (
  id        TEXT PRIMARY KEY,
  classId   TEXT NOT NULL,   -- → ClassLevel.id
  teacherId TEXT NOT NULL,   -- → Person.id (must be in the class's school)
  createdAt TEXT,
  UNIQUE(classId, teacherId)
);
CREATE INDEX IF NOT EXISTS idx_classteacher_class   ON ClassTeacher(classId);
CREATE INDEX IF NOT EXISTS idx_classteacher_teacher ON ClassTeacher(teacherId);

-- TimetableRow already has classId/teacherId columns (currently null).
-- We start populating them. (No ALTER needed if columns exist; else:)
-- ALTER TABLE TimetableRow ADD COLUMN classId TEXT;
-- ALTER TABLE TimetableRow ADD COLUMN teacherId TEXT;

-- Per-country holidays (exclude from expected attendance).
CREATE TABLE IF NOT EXISTS Holiday (
  id        TEXT PRIMARY KEY,
  countryId TEXT NOT NULL,       -- → Country.id
  startDate TEXT NOT NULL,       -- 'YYYY-MM-DD'
  endDate   TEXT NOT NULL,       -- inclusive; = startDate for a single day
  label     TEXT,
  createdAt TEXT
);
CREATE INDEX IF NOT EXISTS idx_holiday_country ON Holiday(countryId);

-- One attendance session = a class+period+day, once submitted it is LOCKED.
CREATE TABLE IF NOT EXISTS AttendanceSession (
  id            TEXT PRIMARY KEY,
  schoolId      TEXT NOT NULL,     -- → School.id (denormalised for scope/report)
  classId       TEXT NOT NULL,     -- → ClassLevel.id
  timetableRowId TEXT,             -- → TimetableRow.id (the period)
  period        INTEGER,           -- denormalised period no.
  subject       TEXT,              -- denormalised
  teacherId     TEXT,              -- → Person.id (teacher of record for the period)
  sessionDate   TEXT NOT NULL,     -- 'YYYY-MM-DD'
  submittedById TEXT,              -- → User.id
  submittedAt   TEXT,              -- set on lock
  locked        INTEGER DEFAULT 1, -- 1 once submitted (always, per decision #6)
  createdAt     TEXT,
  UNIQUE(classId, period, sessionDate)   -- one session per class+period+day
);
CREATE INDEX IF NOT EXISTS idx_attsession_school ON AttendanceSession(schoolId, sessionDate);
CREATE INDEX IF NOT EXISTS idx_attsession_class  ON AttendanceSession(classId, sessionDate);

-- One row per student in a session.
CREATE TABLE IF NOT EXISTS AttendanceRecord (
  id         TEXT PRIMARY KEY,
  sessionId  TEXT NOT NULL,        -- → AttendanceSession.id
  studentId  TEXT NOT NULL,        -- → Student.id
  status     TEXT NOT NULL,        -- present|absent|late|excused
  reason     TEXT,                 -- sick|unknown|other (null when present)
  reasonText TEXT,                 -- free text when reason=other
  UNIQUE(sessionId, studentId)
);
CREATE INDEX IF NOT EXISTS idx_attrec_session ON AttendanceRecord(sessionId);
CREATE INDEX IF NOT EXISTS idx_attrec_student ON AttendanceRecord(studentId);
```

Backfill (best-effort, idempotent): for each `ClassLevel` with a `teacherId`,
insert a `ClassTeacher(classId, teacherId)` row.

### 3.2 API endpoints

**Holidays** (`holidays.js`) — scope: manage within country scope; read within scope.
```
GET    /api/holidays?countryId=            → list (scope-filtered)
POST   /api/holidays        {countryId,startDate,endDate,label}
DELETE /api/holidays/:id
```

**Class ↔ Teacher m2m** (extend classes route)
```
GET    /api/classes/:id/teachers           → [{teacherId, fullName}]
POST   /api/classes/:id/teachers {teacherId}   (validates teacher in class's school)
DELETE /api/classes/:id/teachers/:teacherId
```

**Timetable (extend `timetables.js`)**
- `normaliseRow` + a new resolve step: map `className`→`classId` (by school) and
  `teacherName`→`teacherId` (Person in that school). If a teacher name has no
  matching Person **in that school**, push a hard error:
  `Row N: teacher "X" is not a registered teacher at <school>` and block
  (preview + commit, even with force → teacher errors are non-forceable).
- New UI-builder save accepts structured rows `[{classId, day, period, start,
  end, subject, teacherId}]` → same validation → same `Timetable`/`TimetableRow`
  insert (now with real `classId`/`teacherId`).

**Attendance** (`attendance.js`)
```
GET  /api/attendance/roster?classId=&period=&date=
     → { locked:boolean, session?:{...}, students:[{studentId,fullName,
          status?,reason?,reasonText?}], timetableRow:{teacherId,subject,...} }
     (if a session already exists → return it + locked:true, read-only)

POST /api/attendance/session
     { schoolId, classId, timetableRowId, period, subject, teacherId,
       sessionDate, records:[{studentId,status,reason?,reasonText?}] }
     → creates AttendanceSession (locked=1) + AttendanceRecord rows.
     → 409 if (classId,period,sessionDate) already exists (already submitted).
     → validates sessionDate is a working day & not a Holiday for the country.

GET  /api/attendance/report?level=all|country|school|class|student&id=&from=&to=
     → scope-checked aggregation:
        counts by status, attendance rate %, per child/period drilldown,
        expected vs recorded (expected = timetable periods on working,
        non-holiday days in range).
```

Scope enforcement reuses `resolveScope`, `canSchool`. For country-level report
access by priest/resident, check `scope.countryIds`.

### 3.3 Expected-sessions calculation (report + rates)
For a class in `[from,to]`:
- working days = `School.workingDays` (e.g. `1,2,3,4,5`)
- minus `Holiday` ranges for the school's country
- for each working, non-holiday date: expected periods = timetable rows for that
  class on that weekday.
- expected student-attendances = Σ periods × enrolled students.
- recorded = AttendanceRecord rows. rate = present(+late?) / expected.

### 3.4 Client UI
- **AttendanceAdmin.jsx:** school (scoped) → class → date (DateField) → period
  (from active timetable for that class/day) → roster checklist. Each student row:
  status toggle (P/A/L/E) + reason select (shown when not P) + free text when
  "other". Submit → POST (locks). If session exists → render read-only "Locked —
  submitted by X at T". Offline: enqueue + optimistic "saved offline".
- **TimetableBuilder.jsx:** grid editor; class dropdown (ClassLevel of school),
  teacher dropdown (**Persons in that school only** → satisfies the exist rule by
  construction), day/period/time/subject. "Add row", validate, save. Keep the CSV
  panel (`Timetables.jsx`) as an alternate input; both POST the same way.
- **Holidays panel:** inside the Timetable tab — country select (scoped) + date
  range + label; list + delete.
- **AttendanceReport.jsx:** level selector (All/Country/School/Class/Student,
  limited by scope) + date range → summary cards (rate %, totals by status) +
  drill-down table reaching individual records.

### 3.5 Offline (reuse existing pattern)
- Extend `lib/offlineQueue.js`: add an `attendance` queue entry type; store the
  POST body; flush to `/api/attendance/session` on reconnect; handle 409
  (already submitted) by discarding the queued item with a toast.

### 3.6 Permissions additions (`permissions.js`)
```
CAN_MARK_ATTENDANCE   = ['admin','resident','priest','principal','teacher'] // + scope; teacher = own school
CAN_VIEW_ATTENDANCE   = ['admin','resident','priest','principal','teacher'] // scope-limited as in §1.10
CAN_MANAGE_HOLIDAYS   = ['admin','resident','priest','team_member']         // within country scope
```

---

## 4. Impact on existing features (must not break)
- **Classroom Visitation prefill** (`/api/timetables/prefill/lookup`) keeps working;
  now returns real `teacherId`/`classId` too.
- **TeachersAdmin / SchoolManager:** stop writing `ClassLevel.teacherId` as the
  single teacher; instead manage `ClassTeacher`. Existing single-teacher display
  falls back to the m2m list.
- **DateField** reused as-is for date pickers.

---

## 5. Rollout order (becomes tasks.md)
1. DB migration + backfill (remote D1).
2. API: class↔teacher m2m + timetable teacher-exists validation + UI-builder save.
3. API: holidays CRUD.
4. API: attendance roster + submit(lock) + report.
5. Client: Timetable UI builder + holidays panel (keep CSV).
6. Client: Attendance checklist (+ offline).
7. Client: Attendance reports (drill-down).
8. Wire permissions/scope; build; deploy worker; push client; verify live.
9. Update docs (FEATURES_AND_DATA_MODEL.md + walkthrough/deck).
```

---

## Data Model & ERD

```mermaid
erDiagram
    Country ||--o{ School : has
    Country ||--o{ Holiday : declares
    School ||--o{ ClassLevel : has
    School ||--o{ Person : employs
    ClassLevel ||--o{ Student : enrolls
    ClassLevel ||--o{ ClassTeacher : "taught by (M:N)"
    Person ||--o{ ClassTeacher : teaches
    School ||--o{ Timetable : owns
    Timetable ||--o{ TimetableRow : contains
    TimetableRow }o--|| ClassLevel : "for class"
    TimetableRow }o--|| Person : "period teacher"
    ClassLevel ||--o{ AttendanceSession : "per period/day"
    TimetableRow ||--o{ AttendanceSession : "generated from"
    Person ||--o{ AttendanceSession : "recorded by"
    AttendanceSession ||--o{ Attendance : "per student"
    Student ||--o{ Attendance : "marked"

    ClassTeacher {
        TEXT id PK
        TEXT classId FK
        TEXT teacherId FK
        TEXT subject
    }
    Holiday {
        TEXT id PK
        TEXT countryId FK
        TEXT label
        TEXT startDate
        TEXT endDate
    }
    AttendanceSession {
        TEXT id PK
        TEXT schoolId
        TEXT classId FK
        TEXT timetableRowId FK
        TEXT sessionDate
        INTEGER day
        INTEGER period
        TEXT teacherId FK
        TEXT status
        TEXT submittedById
        TEXT submittedAt
    }
    Attendance {
        TEXT id PK
        TEXT sessionId FK
        TEXT studentId FK
        TEXT status
        TEXT reason
        TEXT reasonText
    }
```

### Class ↔ teacher decoupling (migration approach)

**Problem:** `ClassLevel.teacherId` models a single teacher per class. The feature requires many-to-many and a timetable-driven per-period teacher.

**Approach (backward compatible, non-destructive):**

1. Introduce `ClassTeacher(classId, teacherId, subject?)` as the many-to-many association. This is the "which teachers are associated with this grade" relationship used for dropdown defaults and non-period contexts.
2. Make the **timetable** the authoritative source for *who teaches a class in a given period* via `TimetableRow.teacherId` (already present; now populated and validated).
3. **Keep** `ClassLevel.teacherId` as a nullable legacy column. Do not drop it (existing code such as `/api/schools/:id` and `Person.classesTaught` reads it). It becomes a non-authoritative hint only.
4. **One-time backfill** (admin-triggered, idempotent, mirroring the existing `/api/admin/backfill-people-schools` pattern): for every `ClassLevel` with a non-null `teacherId`, insert a `ClassTeacher(classId, teacherId)` if absent. Also seed `ClassTeacher` from existing `TimetableRow.teacherId` values where resolvable.
5. New reads for "teachers of a class" use `ClassTeacher` ∪ distinct `TimetableRow.teacherId`. Legacy reads continue to work unchanged.

**Why keep the column:** dropping it in D1 requires a table rebuild and risks breaking `index.js` hydration and client expectations. Retaining it as deprecated is the lower-risk path for v1; a later cleanup spec can remove it once no reader depends on it.

### Expected-attendance basis

A class is **expected** to have attendance on a given calendar date when ALL hold:

- The active timetable for the class's school has at least one `TimetableRow` for that class on that date's weekday (1..7), AND
- That weekday is a **school working day** (derived from the set of weekdays the active timetable covers for the school — i.e., a day with no periods for any class is a non-working day), AND
- The date is **not** inside any `Holiday` range for the school's country.

Each qualifying `(class, timetableRow)` on that date yields one expected `AttendanceSession` (one per period).

---

## Low-Level Design

### D1 Schema DDL (new tables + column additions)

New migration file: `flame-cloudflare/migrate-attendance.sql`. All statements use `IF NOT EXISTS` and follow existing conventions (text PK, integer booleans, `datetime('now')` defaults).

```sql
-- ── CLASS ↔ TEACHER (many-to-many) ──
-- Decouples the single ClassLevel.teacherId. Authoritative per-period teacher
-- still comes from TimetableRow; this table records grade↔teacher association
-- for dropdown defaults and non-period contexts.
CREATE TABLE IF NOT EXISTS ClassTeacher (
  id        TEXT PRIMARY KEY,
  classId   TEXT NOT NULL,          -- ClassLevel.id
  teacherId TEXT NOT NULL,          -- Person.id (position='Teacher')
  subject   TEXT,                   -- optional subject this teacher covers for the class
  createdAt TEXT DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_classteacher ON ClassTeacher(classId, teacherId);
CREATE INDEX IF NOT EXISTS idx_classteacher_teacher ON ClassTeacher(teacherId);

-- ── COUNTRY HOLIDAYS ──
-- A holiday applies to all schools in the country. Date range inclusive.
CREATE TABLE IF NOT EXISTS Holiday (
  id        TEXT PRIMARY KEY,
  countryId TEXT NOT NULL,          -- Country.id
  label     TEXT NOT NULL,
  startDate TEXT NOT NULL,          -- 'YYYY-MM-DD'
  endDate   TEXT NOT NULL,          -- 'YYYY-MM-DD' (== startDate for single day)
  createdAt TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_holiday_country ON Holiday(countryId);

-- ── ATTENDANCE SESSION (one per class + period + day) ──
-- Created on submit. 'open' is never persisted; a row exists only once locked.
CREATE TABLE IF NOT EXISTS AttendanceSession (
  id             TEXT PRIMARY KEY,
  schoolId       TEXT NOT NULL,
  classId        TEXT NOT NULL,     -- ClassLevel.id
  timetableId    TEXT,              -- Timetable.id the period came from (snapshot)
  timetableRowId TEXT,              -- TimetableRow.id (period) the session derives from
  sessionDate    TEXT NOT NULL,     -- 'YYYY-MM-DD'
  day            INTEGER NOT NULL,  -- 1..7 (weekday of sessionDate)
  period         INTEGER NOT NULL,  -- period number within the day
  subject        TEXT,              -- snapshot from the timetable row
  teacherId      TEXT NOT NULL,     -- Person.id of the period's assigned teacher
  status         TEXT NOT NULL DEFAULT 'submitted', -- 'submitted' (locked) [future: 'open']
  submittedById  TEXT,              -- User.id who submitted
  submittedAt    TEXT,
  createdAt      TEXT DEFAULT (datetime('now'))
);
-- Enforces one locked set per class+period+day (duplicate submit → 409).
CREATE UNIQUE INDEX IF NOT EXISTS uq_att_session ON AttendanceSession(classId, sessionDate, period);
CREATE INDEX IF NOT EXISTS idx_att_session_school ON AttendanceSession(schoolId);
CREATE INDEX IF NOT EXISTS idx_att_session_date ON AttendanceSession(sessionDate);
CREATE INDEX IF NOT EXISTS idx_att_session_teacher ON AttendanceSession(teacherId);

-- ── ATTENDANCE (one row per student per session) ──
CREATE TABLE IF NOT EXISTS Attendance (
  id         TEXT PRIMARY KEY,
  sessionId  TEXT NOT NULL,         -- AttendanceSession.id
  studentId  TEXT NOT NULL,         -- Student.id
  status     TEXT NOT NULL,         -- 'present' | 'absent' | 'late' | 'excused'
  reason     TEXT,                  -- 'sick' | 'unknown' | 'other' (null for present)
  reasonText TEXT,                  -- free text when reason='other'
  createdAt  TEXT DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance ON Attendance(sessionId, studentId);
CREATE INDEX IF NOT EXISTS idx_attendance_student ON Attendance(studentId);

-- ── TIMETABLE ROW: ensure columns for UI builder linkage ──
-- classId / teacherId already exist in TimetableRow; add source provenance so
-- CSV vs UI edits are distinguishable. (Executed as ALTERs; ignore if present.)
ALTER TABLE TimetableRow ADD COLUMN source TEXT;           -- 'csv' | 'ui'
```

**Status / reason enumerations (application-enforced):**

- `status ∈ {present, absent, late, excused}`
- `reason ∈ {sick, unknown, other}` — **required** for `absent` and `excused`; **required** for `late` (sensible default decision below); **omitted/ignored** for `present`.
- `reasonText` is required only when `reason = other`.

> **Reason-for-Late decision:** Reason is **required for Late** as well, defaulting the selector to `unknown` so a teacher can submit quickly without extra typing while still capturing a value. Rationale: lateness is analytically meaningful (chronic lateness flags) and defaulting to `unknown` keeps the checklist fast. This is called out explicitly so it can be overridden in review.

### Submit / lock semantics

- A session is **locked** the instant it is persisted (`status='submitted'`). There is no editable persisted "open" state — while marking, state lives only in the client.
- **One locked set per `(classId, sessionDate, period)`** enforced by `uq_att_session`.
- **Duplicate submit** (same class+period+day already locked): the API returns **409 `already_submitted`** with the existing `submittedBy`/`submittedAt`, mirroring the morning-assembly "already_logged" pattern. The offline flush treats 409 as terminal and drops the queued item (same as existing `offlineQueue.flush()` handling).
- No edit/delete endpoints are exposed for locked attendance in v1 (an unchecked box is ambiguous, so re-opening is intentionally disallowed). Admin correction is out of scope for v1.

### API endpoints

All routes use `requireAuth()`; scope is resolved with `resolveScope` and checked with `canSchool`. Registered via `registerAttendance(app)` and `registerHolidays(app)` in `api/src/index.js`.

#### Attendance

```text
GET /api/attendance/roster
  query: classId (req), date=YYYY-MM-DD (req), period (req)
  auth:  period's teacher, or admin/resident/priest/principal/team_member in scope
  200:   { class, date, day, period, subject, teacherId, teacherName,
           expected: true|false, holiday: {label}|null, locked: bool,
           lockedBy?: {id,name}, lockedAt?,
           students: [ { studentId, fullName,
                         current?: {status, reason, reasonText} } ] }
  403:   school/period outside scope, or caller is not the period teacher (for marking intent)

POST /api/attendance/sessions         (submit = lock)
  body:  { classId, schoolId, date, period,
           timetableRowId?, 
           entries: [ { studentId, status, reason?, reasonText? } ] }
  auth:  must be the period's assigned teacher (admin may submit for any in scope)
  201:   { sessionId, locked: true, counts: {present,absent,late,excused} }
  409:   { error:'already_submitted', submittedBy:{id,name}, submittedAt }
  422:   { error:'validation', issues:[ 'Reason required for Absent: <student>' , ... ] }
  403:   not the period teacher / outside scope

GET /api/attendance/sessions
  query: schoolId?|classId?|from?|to?|period?   (list locked sessions in scope)
  200:   [ { id, classId, className, date, period, teacherId, teacherName,
             status:'submitted', counts:{...} } ]

GET /api/attendance/sessions/:id
  200:   { ...session, entries:[ {studentId, fullName, status, reason, reasonText} ] }
  403:   outside scope
```

#### Timetable (additions to existing `timetables.js`)

```text
POST /api/timetables/validate        (shared validate for UI + CSV; no save)
  body:  { schoolId, source:'ui'|'csv', rows:[TimetableRow], csv? }
  200:   { rows, parseErrors, errors, warnings, summary }
         errors includes teacher-not-in-school with exact naming:
         "Teacher \"Ama Darko\" is not a teacher at St Peter (row 4, Grade 12, period 2)"

POST /api/timetables                 (commit; now accepts source:'ui' with rows[])
  body:  { schoolId, schoolYearId?, source:'ui'|'csv', rows?|csv? }
  201:   { id, version, saved, errors, warnings }
  422:   { error:'Validation failed', errors, warnings, parseErrors }
```

> The existing CSV path is preserved. The UI path supplies `rows[]` already shaped like normalised rows; both funnel into the same `validate()` + `teacherExistsInSchool()` checks before save.

#### Holidays

```text
GET    /api/holidays?countryId=...        → [ {id,countryId,label,startDate,endDate} ]
POST   /api/holidays   body {countryId,label,startDate,endDate}
         auth: admin, resident/priest scoped to country
PATCH  /api/holidays/:id
DELETE /api/holidays/:id
```

#### Reports (additions to existing `reports.js`)

```text
GET /api/reports/attendance
  query: level = 'countries'|'country'|'school'|'class'|'student' (default 'countries')
         countryId? schoolId? classId? studentId? from? to?
  auth:  admin(all) | resident/priest(own country) | principal(own school)
         | teacher(own school) ; scope enforced server-side
  200:   { level, from, to, rows: [ aggregate rows for the level ],
           totals: { expected, recorded, present, absent, late, excused, rate } }
  for level='student': rows are per-session detail entries
```

**Analytics set returned per aggregate row:**

- `expectedSessions`, `recordedSessions`
- per-status counts: `present`, `absent`, `late`, `excused`
- `attendanceRate` = present / (present+absent+late+excused) as a percentage
- `coverageRate` = recordedSessions / expectedSessions (how much expected attendance was actually taken)
- `trend`: recorded rate bucketed by week over `[from,to]`
- `chronicAbsenceFlag` (student level): true when student's absent-or-late share ≥ 10% of recorded sessions in range (threshold proposed; tunable)

### Algorithmic pseudocode

#### Timetable teacher-exists-in-school validation (shared UI + CSV)

```pascal
ALGORITHM validateTimetable(env, schoolId, rows)
INPUT:  schoolId, rows (normalised TimetableRow[] with className/day/period/teacherName or teacherId)
OUTPUT: { errors[], warnings[], resolvedRows[] }

BEGIN
  school   <- SELECT countryId FROM School WHERE id = schoolId
  teachers <- SELECT id, fullName FROM Person
              WHERE schoolId = schoolId AND position = 'Teacher'
  byName   <- map lower(trim(fullName)) -> id      // for CSV name matching
  byId     <- set of teacher ids

  errors   <- []
  FOR i, r IN rows DO
    // Keep existing Ministry-rule + period-length + clash checks first.
    runExistingMinistryAndClashChecks(r)  // appends to errors/warnings as today

    teacherRef <- r.teacherId OR r.teacherName
    IF teacherRef IS NOT NULL AND teacherRef != '' THEN
      resolvedId <- NULL
      IF r.teacherId AND r.teacherId IN byId THEN resolvedId <- r.teacherId
      ELSE IF r.teacherName AND byName.has(lower(trim(r.teacherName))) THEN
        resolvedId <- byName[lower(trim(r.teacherName))]
      END IF

      IF resolvedId = NULL THEN
        errors.append(
          'Teacher "' + displayName(teacherRef) + '" is not a teacher at ' +
          school.name + ' (row ' + (i+2) + ', ' + r.className +
          ', period ' + r.period + ')')
      ELSE
        r.teacherId <- resolvedId            // normalise to id for save
      END IF
    END IF
  END FOR

  ASSERT errors describes every offending teacher by name + row/class/period
  RETURN { errors, warnings, resolvedRows: rows }
END
```

**Preconditions:** `schoolId` is in caller scope; `rows` parsed/normalised (CSV via existing `parseCsv`/`normaliseRow`, UI rows already structured).
**Postconditions:** Returns at least one `errors` entry for every row whose teacher cannot be resolved to a `Person` with `position='Teacher'` in `schoolId`; on success every row has a resolved `teacherId`. No save occurs here.

#### Expected-session derivation for a date

```pascal
ALGORITHM expectedSessionsForClassOnDate(env, classId, date)
INPUT:  classId, date ('YYYY-MM-DD')
OUTPUT: list of expected period descriptors (possibly empty)

BEGIN
  cls     <- SELECT schoolId FROM ClassLevel WHERE id = classId
  school  <- SELECT countryId FROM School WHERE id = cls.schoolId
  weekday <- isoWeekday(date)                       // 1..7

  // Holiday exclusion (country-wide).
  IF EXISTS Holiday WHERE countryId = school.countryId
                    AND date BETWEEN startDate AND endDate THEN
    RETURN []                                        // not expected on a holiday
  END IF

  tt <- SELECT id FROM Timetable
        WHERE schoolId = cls.schoolId AND active = 1
        ORDER BY version DESC LIMIT 1
  IF tt = NULL THEN RETURN [] END IF

  // Working-day check: the school is "working" on weekdays its active
  // timetable has any period for; a bare weekday with no periods is off.
  workingDays <- SELECT DISTINCT day FROM TimetableRow WHERE timetableId = tt.id
  IF weekday NOT IN workingDays THEN RETURN [] END IF

  periods <- SELECT * FROM TimetableRow
             WHERE timetableId = tt.id AND classId = classId AND day = weekday
             ORDER BY period
  RETURN periods            // each is one expected AttendanceSession
END
```

#### Submit + lock (duplicate-safe)

```pascal
ALGORITHM submitAttendance(env, user, body)
INPUT:  body { classId, schoolId, date, period, timetableRowId?, entries[] }
OUTPUT: 201 {sessionId,...} | 409 already_submitted | 422 validation | 403

BEGIN
  scope <- resolveScope(env, user)
  IF NOT canSchool(scope, body.schoolId) THEN RETURN 403 END IF

  period <- resolvePeriodTeacher(env, body.classId, body.date, body.period)
  IF period = NULL THEN RETURN 422 'No timetable period for this class/day/period' END IF
  IF NOT (isAdmin(user) OR user.personId = period.teacherId) THEN
    RETURN 403 'Only the period teacher may record this attendance'
  END IF

  // Per-entry reason rules.
  issues <- []
  FOR e IN body.entries DO
    IF e.status IN {absent, excused, late} AND (e.reason IS NULL) THEN
      issues.append('Reason required for ' + e.status + ': ' + nameOf(e.studentId))
    END IF
    IF e.reason = 'other' AND empty(e.reasonText) THEN
      issues.append('Reason detail required: ' + nameOf(e.studentId))
    END IF
  END FOR
  IF issues NOT EMPTY THEN RETURN 422 { issues } END IF

  // Lock via unique index; duplicate = terminal 409.
  TRY INSERT AttendanceSession(id, ..., status='submitted',
                               submittedById=user.id, submittedAt=now)
  CATCH uniqueViolation(uq_att_session)
    existing <- SELECT * FROM AttendanceSession
                WHERE classId=body.classId AND sessionDate=body.date AND period=body.period
    RETURN 409 { error:'already_submitted', submittedBy, submittedAt }
  END TRY

  FOR e IN body.entries DO
    INSERT Attendance(id, sessionId, studentId=e.studentId, status=e.status,
                      reason = (e.status='present' ? NULL : e.reason),
                      reasonText = (e.reason='other' ? e.reasonText : NULL))
  END FOR
  RETURN 201 { sessionId, locked:true, counts: tally(entries) }
END
```

### Offline-queue integration

Extend the existing IndexedDB queue (`client/src/lib/offlineQueue.js`) rather than build a parallel one.

- Add `'attendance'` to an allow-list (alongside `OFFLINE_FORMS`). Attendance is checklist-only with no photo upload, so it queues cleanly like morning assembly / classroom visitation.
- `flush()` currently POSTs every item to `/api/forms`. Generalise it to route by item `form`/`endpoint`: attendance items POST to `/api/attendance/sessions`; existing form items keep POSTing to `/api/forms`. The simplest change is to store a `url` on each queued item (default `/api/forms` for back-compat) and have `flush()` use `item.url`.
- 409 handling already drops terminal items — `already_submitted` reuses this exactly (an attendance set locked by this device earlier, or by another teacher, should not retry forever).
- The `SyncBadge` component already reflects queue count via `onChange`; attendance items increment it automatically.

### UI component breakdown

**`AttendanceChecklist.jsx`** (marking surface)
- Inputs: `classId`, `date`, `period` (resolved from the teacher's timetable for "today").
- Loads roster via `GET /api/attendance/roster`. If `locked`, renders read-only with lock banner (`lockedBy`/`lockedAt`). If `holiday`/not expected, shows an info state and disables submit.
- Renders one row per student: a status segmented control (Present/Absent/Late/Excused). Selecting Absent/Excused/Late reveals a reason selector (Sick/Unknown/Other) + free-text when Other. Present hides reason.
- Free check/uncheck until **Submit**; Submit calls `Notify` confirm, then POSTs (or enqueues offline). On 201 → locked view; on 409 → toast "already submitted by X" and switch to read-only.

**`admin/TimetableBuilder.jsx`** (new, hosted inside existing `Timetables.jsx`)
- Two tabs within the timetable editor: **Builder** (new) and **CSV import** (existing flow retained).
- Builder: school picker (scoped), then a grid of period rows. Each row: class/grade dropdown (school's `ClassLevel`), day dropdown, period number, start/end time, subject, **teacher dropdown populated only from the school's `Person` where `position='Teacher'`**.
- "Validate" button calls `POST /api/timetables/validate` and shows errors/warnings inline, including the exact teacher-not-in-school message. "Save" calls `POST /api/timetables` with `source:'ui'`.

**`admin/HolidayManager.jsx`** (new, surfaced in the Timetable tab)
- Country picker (scoped), date-range picker (reusing `DateField.jsx`) + label, list of existing holidays with delete. Uses `GET/POST/DELETE /api/holidays`.

**`admin/reports/AttendanceReport.jsx`** (new, inside the existing Reports tab)
- Breadcrumb drill-down: All countries → country → school → class → student → session detail. Each level fetches `GET /api/reports/attendance?level=...`.
- Shows KPI cards (reuse `KpiCard.jsx`): attendance rate %, coverage %, per-status counts; a weekly trend sparkline; chronic-absence flags at student level. Date-range filter. Not public; nav entry gated by `permissions.js`.

### Access / visibility (client gating mirrors server)

Add capabilities to `client/src/lib/permissions.js` `CAPS`:

```js
seeAttendanceReport: { admin:'all', viewer:false, team_member:false,
  resident:'own', priest:'own', principal:'own', teacher:'own' },
markAttendance:      { admin:true,  viewer:false, team_member:false,
  resident:false, priest:false, principal:false, teacher:'period' },
manageHolidays:      { admin:true,  viewer:false, team_member:false,
  resident:'own', priest:'own', principal:false, teacher:false },
buildTimetable:      { admin:true,  viewer:false, team_member:false,
  resident:'own', priest:'own', principal:false, teacher:false },
```

Server is the real gate: attendance-report scope filters by country (resident/priest), school (principal/teacher), or all (admin); marking requires the caller to be the period's assigned teacher (admin override allowed).

---

## Error Handling

| Scenario | Condition | Response | Recovery |
| --- | --- | --- | --- |
| Duplicate submit | `(classId,date,period)` already locked | 409 `already_submitted` with submitter info | Client shows read-only locked view; offline queue drops item |
| Missing reason | Absent/Excused/Late without reason | 422 with per-student issue list | Client highlights offending rows |
| Teacher not in school | Timetable row teacher not a `Person` teacher in school | 422/`errors` naming teacher + row/class/period | Save blocked; user fixes teacher or adds them first |
| Not period teacher | Caller is not the assigned teacher (non-admin) | 403 | UI hides marking entry for non-teachers |
| Out of scope | School/country outside caller scope | 403 | UI never surfaces the entry |
| No active timetable / holiday / non-working day | Class not expected on date | roster `expected:false` + info state | Submit disabled |
| Offline submit | No connectivity at submit | Enqueued in IndexedDB | Auto-flush on reconnect; 409 terminal |

## Testing Strategy

### Unit testing
Specific examples and edge cases: reason-required matrix per status, Other-requires-text, holiday boundary dates (startDate/endDate inclusive), non-working weekday, CSV teacher-name matching (case/whitespace), rate math with zero recorded sessions.

### Property-based testing
Library: **fast-check** (JS/TS, matches the client/worker stack). Minimum 100 iterations per property. Pure logic (validation, status/reason rules, expected-session derivation, rate aggregation, duplicate-lock idempotence via mocked DB) is the PBT target. External D1/R2 wiring and UI rendering use example/integration tests instead.

### Integration testing
1-3 representative examples for: full submit→lock→duplicate-409 flow against a test D1, offline enqueue→flush routing to `/api/attendance/sessions`, and report scope filtering per role.

## Performance Considerations
- Roster and report queries are indexed on `(classId, sessionDate, period)`, `schoolId`, `sessionDate`, and `studentId`.
- Report aggregation is computed in SQL (counts/group-by) rather than row-by-row hydration to avoid the N+1 pattern seen in some existing list endpoints.
- Expected-session derivation reads the active timetable once per class/date and caches working-days per timetable within a request.

## Security Considerations
- Every endpoint enforces scope server-side via `resolveScope`/`canSchool`; client `permissions.js` gating is cosmetic only.
- Marking is restricted to the period's assigned teacher (admin override) to prevent cross-teacher tampering.
- Locked attendance is immutable in v1 (no edit/delete routes) — removes the ambiguous-edit attack/accident surface.
- Attendance analytics are never exposed on public (unauthenticated) endpoints and carry no weekly email digest.

## Dependencies
- Existing: Hono, D1, `api/src/db.js` helpers, `auth.js`, `scope.js`, `permissions.js`, `timetables.js`; client axios `api/client.js`, `offlineQueue.js`, `permissions.js`, `Notify.jsx`, `DateField.jsx`, `KpiCard.jsx`.
- New (dev/test only): `fast-check` for property-based tests.
- Docs: update `flame-platform/FEATURES_AND_DATA_MODEL.md` and regenerate overview/walkthrough via existing `make_overview_deck.py` / `make_walkthrough_doc.py` (documentation task, outside code scope).

---

## Correctness Properties

_A property is a characteristic or behavior that should hold true across all valid executions of the system. This section will be finalized with explicit requirement references after requirements.md is derived from this design._

### Property 1: Submit locks and is duplicate-safe
*For any* class, date, and period, submitting attendance once creates exactly one locked session, and any subsequent submit for the same `(class, date, period)` is rejected as already submitted without altering the stored set.

### Property 2: Reason rules hold per status
*For any* set of student entries, a submission is accepted only if every Absent, Excused, and Late entry has a reason, every `other` reason has non-empty text, and Present entries store no reason.

### Property 3: Timetable teacher must exist in school
*For any* timetable (UI or CSV) and school, validation produces an error naming the offending teacher (with row/class/period) for every referenced teacher who is not a `Person` teacher in that school, and succeeds only when all referenced teachers resolve within the school.

### Property 4: Holidays and non-working days are not expected
*For any* class and date, if the date falls within a country holiday range or on a weekday with no timetable periods, the class has zero expected sessions for that date.

### Property 5: Expected sessions equal timetable periods on working days
*For any* class and non-holiday working date, the number of expected attendance sessions equals the number of active-timetable periods for that class on that weekday.

### Property 6: Attendance rate is bounded and consistent
*For any* aggregation range and scope, attendance rate lies in [0, 100] and equals present / (present + absent + late + excused), returning a defined value when there are zero recorded sessions.

### Property 7: Report scope confinement
*For any* viewer and scope, every row returned by the attendance report belongs to a school/country within that viewer's scope (teacher/principal → own school, priest/resident → own country, admin → all).
