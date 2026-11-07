# FLAME Platform — Features & Data Model

A React + Vite public/admin client (hosted on Vercel) backed by a Cloudflare
Worker API (Hono + D1 SQLite + R2 object storage). The platform serves a Coptic
educational-missions organisation: a public story of the service plus an admin
area for logging activity and managing data.

- **Client:** `https://flame-platform-ppu3.vercel.app`
- **API:** `https://flame-api.flamefunction.workers.dev`
- **Languages:** English and French (app-wide), switchable at any time.

---

## 1. Feature List (with steps)

Each feature below lists the steps a user follows. Matching screenshots live in
`screenshots/` and are embedded in `FLAME_Overview.pptx` and
`FLAME_Walkthrough.docx`.

### For Visitors (public, read-only)

1. **Home & Apply** — `a01_home.png`, `a02_apply_form.png`
   1. Open the site; the hero introduces the service.
   2. Click **Apply** to open the data-driven application form.
   3. Fill in the fields (email fields are checked for a valid format) and submit.
   4. A confirmation appears and the team receives it instantly.

2. **Missions Story (Dashboard)** — `a03_dashboard.png`
   1. Open **Dashboard**.
   2. Read the KPI strip: Tracked Areas, Active Schools, Complete, In progress, Not started.
   3. Every figure is read live from the logged forms (same source as Reports).
   4. Scroll to explore each activity area and school.

3. **Period ↔ Dates sync** — `a04_period_sync.png`
   1. Pick a **Period** (Today / Last 7 / Last 30 / All Time); From & To update to match.
   2. Or edit **From/To** directly; the Period switches to **Custom Range**.
   3. The whole dashboard refreshes for that window.

4. **Detailed Story** — `a05_detailed_story.png`
   1. Expand any school in the Detailed Story.
   2. See each activity area: sessions logged vs expected.
   3. Status (Complete / In progress / Not started) is **derived from the date** — never typed.

5. **World Map** — `a06_map.png` · **Birthdays** — `a07_birthdays.png` ·
   **Curriculum/Values/Formation** — `a08_curriculum.png` ·
   **Activities & News** — `a09_activities.png`, `a10_news.png`.

### For the Team (authenticated)

6. **Secure sign-in** — `a11_login.png` — email + password; seven roles, each scoped.
7. **Admin Home** — `a12_admin_home.png` — tabs: Log a Form, Database, Missions, Reports, Users, Application Form.
8. **Log a Form** — `a13_admin_logform.png` — the 8 structured activity forms; feeds Dashboard + Reports.
9. **Missions (admin-only)** — `a14_admin_missions.png` — create/track; shows in the Dashboard Missions summary.
10. **Database** — `a15_admin_database.png` — Schools, People, Residents (optionally linked to a Residence), Workers, and the curriculum/values/formation library. Every add/edit/delete confirms with a toast; deletes ask first.
11. **Workers & role scope** — `a16_admin_workers.png` — workers need a school + job description; role scope by country/school.
12. **Reports** — `a17_admin_reports.png` — 11 report types with date-range totals.
13. **Users & roles** — `a18_admin_users.png` — admin assigns roles; scope limits access.
14. **Apply-form builder** — `a19_admin_formbuilder.png` — define the public Apply fields with no code.

---

## 1a. Admin UX conventions (app-wide)

These apply consistently across every admin screen that creates, edits, or
deletes data:

- **Success & error toasts.** Every create/edit/delete shows a brief,
  auto-dismissing toast ("Resident added", "Changes saved", "Deleted",
  "News published", "Mission created", …). Failures surface the server's
  message instead of silently doing nothing. Toasts are responsive — they dock
  bottom-center on phones and bottom-right on larger screens, stack when several
  fire, and can be tapped to dismiss. Implemented once in
  `client/src/components/Notify.jsx` (`toast.success/error/info`) and mounted in
  `App.jsx`.
- **Styled delete confirmation.** Deleting anything opens an in-app confirmation
  modal ("Delete this item? This can't be undone." → Cancel / Delete) instead of
  the browser's native pop-up. Same module (`confirmDialog(...)`).
- **Email validation.** Every email field uses `type="email"` and is validated on
  submit; a malformed address blocks the save and shows a clear error toast.
  Empty is still allowed where email is optional. Helper:
  `client/src/lib/validate.js` (`emailError`). Covers Residents, Priests,
  Teachers, Servants, Workers, Medical Team, Schools, Users, the person picker,
  and the public Apply form.
- **Friendly date picker.** The shared `DateField` calendar (birthdays, session
  dates, mission dates) anchors directly to its field and re-measures on open so
  it never drifts away from the control. On phones it centers as a sheet with a
  dimmed backdrop.
- **Document uploads.** Curriculum / Values / Formation PDFs upload through the
  multipart endpoint (`/api/<lib>/upload`) and are stored in R2; the upload form
  reports success or the exact error rather than failing quietly.

---

## 2. Roles (7-role model)

`admin`, `viewer`, `team_member`, `resident`, `priest`, `principal`, `teacher`.
A user may hold more than one role (stored comma-separated). Access is enforced
server-side via `requireRole(...)`, and data is scoped by country/school.

- **Missions** are admin-only to both create and view.
- **Follow-Up** forms/reports are hidden from principals.
- Teachers see only their own submissions.

---

## 3. The 8 structured activity forms (Log a Form)

`morning_assembly`, `classroom_visitation`, `values`, `activity`, `formation`,
`medical_awareness`, `medical_checkup`, `follow_up`.

Each submission is one `FormSubmission` row with per-question answers
(`FormAnswer`) and optional photos (`FormPhoto`). Checklist questions live in the
admin-editable `FormQuestion` table.

### Derived status (Dashboard & Reports)
Status is computed from logged vs **expected** sessions in the date range — never
entered by hand:

- `expected` ("not started") — nothing logged yet.
- `pending` ("in progress") — some but not all expected sessions logged.
- `completed` ("finished") — all expected sessions logged.

Expected frequencies: morning assembly = each school day · classroom visitation =
each class each school day · values = once per class per week · activity = once
per school per week · formation / medical / follow-up = count-only (done if any
logged).

---

## 4. Data Model (Cloudflare D1 — SQLite)

The live schema is in `flame-cloudflare/*.sql` (`schema.sql` + `migrate-v1v2.sql`).
Key tables:

```
User(id, name, email UNIQUE, passwordHash, role CSV, createdAt)
Country(id, name UNIQUE, code, active, createdAt)
Residence(id, name, city, address, countryId→Country, createdAt)
School(id, name, city, address, phone, email, countryId→Country,
       region, workingDays '1,2,3,4,5', latitude, longitude, active)
Person(id, fullName REQUIRED, birthdate, nationality, position,
       jobDescription, contact, email, isPriest, available, dob,
       schoolId→School, residenceId→Residence, priestCountryId→Country)
ClassLevel(id, name, stage, order, schoolId→School, teacherId→Person, active)
Student(id, fullName REQUIRED, birthday, phone, father/mother..., classId→ClassLevel)

-- Structured forms (the 8 activities)
FormSubmission(id, formType, schoolId→School, classId, teacherId, presenter,
               valueId, topic, title, description, numAttended, sessionDate,
               loggedById, createdAt)
FormAnswer(id, submissionId→FormSubmission, questionLabel, answer)
FormPhoto(id, submissionId→FormSubmission, fileUrl, createdAt)
FormQuestion(id, formType, label, kind, options, order, active, optional)

-- Missions (admin-managed)
Mission(id, title, type, status, startDate, endDate, summary, numPeople,
        durationDays, anonymousCount, createdAt)
MissionCountry / MissionSchool / MissionPerson / MissionMedical  (join tables)

-- Library + content
Curriculum / ValuesClass / Formation (+ their *School / *Class join tables, each
  with a per-school status: expected|pending|completed)
Activity(id, caption/title, activityDate, scope, summary, schoolId, imageUrl)
NewsPost(id, title, body, status draft|published, postDate, imageUrl)

-- Apply form
FormField(id, label, key UNIQUE, type text|number|dropdown|toggle|rating,
          options, required, order, active)
Application(id, values JSON, submittedAt)

-- Legacy mission logs (view-only; superseded by FormSubmission for new logging)
LogType, MissionLog, TaskRecord
```

### Derived / computed (not tables)
- **Dashboard summary** (`/api/dashboard/summary`) aggregates `FormSubmission`
  by school × form type within a date range, derives status from expected
  frequencies, and folds in admin `Mission` rows as their own category.
- **Reports** (`/api/reports/*`) read the same `FormSubmission` data, so the
  Dashboard and Reports are always consistent.
- **Birthdays** merge `Person.birthdate` / `dob` and `Student.birthday`, mapped
  to the current year on the server.

---

## 5. Storage & hosting

- **Client:** static build on **Vercel** (auto-deploys from GitHub `main`).
- **API:** **Cloudflare Worker** (`wrangler deploy`), bound to **D1** (`flame-db`)
  and **R2** (`flame-uploads`) for PDF/photo uploads served at `/uploads/...`.
- Free tiers throughout; weekly/monthly email digests run on Worker cron.
