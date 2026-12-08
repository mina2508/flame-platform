# FLAME — Education Centers + Academic Progression (Spec / single source of truth)

Status legend:  ⬜ not started · 🟦 in progress · ✅ done

---
## A. Education Center (separate TAB, shared `School` table via `kind`)

Decision: NOT a separate table. One `School` table with `kind` column
(`'school'` | `'education_center'`). Presented in the UI as its own tab +
its own "+ Add Education Center" + its own detail labels, but reuses all the
shared machinery (country scope, people/roles, students, missions, map,
detail page, reports).

An Education Center = a School with these differences:
- ✅ NO morning assembly (excluded from dashboard metrics + needs-attention; centers excluded from all school pickers that drive log forms since `/schools` defaults to school-only)
- ✅ NO timetable per class/level (timetable builder school picker calls `/schools` → centers excluded server-side; timetable hint hidden in center detail)
- ✅ NO values / activity classes (Assigned Content + "Log a Form" hint hidden in center detail; centers excluded from forms pickers)
- ✅ Sub-units called **Courses / Levels** (reuse ClassLevel, relabel in UI)
- ⬜ Students (Learners) do NOT auto-promote by year (promotion engine skips kind=center) — N/A until Stage B promotion engine exists
- ✅ Learners may have phones (phone field surfaced; required-styled in center learner form)

**Stage 0 status: ✅ DONE** — `kind` column migrated to D1; `/api/schools`
kind filter; `centers` tab + SchoolManager kind prop + relabels; dashboard +
attention exclude centers; learner phone surfaced; FR strings added.

Data: `ALTER TABLE School ADD COLUMN kind TEXT DEFAULT 'school';`
(all existing rows become 'school' — backward compatible)

Tab id: `centers`. Detail labels: "Courses/Levels", "Learners".

---
## B. Academic Progression (schools only; centers excluded)

### Confirmed rules
1. **Grade promotion = year-end only.** Semesters only accumulate marks within
   the same grade. Grade change happens at year close / new-year start; a
   passing student becomes "passed, ready for next level" and starts the next
   grade on the NEW level's start date.
2. **Default pass rule:** per subject, the AVERAGE of that subject's semester
   marks ≥ the subject's `passThreshold`. A student passes the grade if **every
   subject with `affectsPromotion = true` passes**. Non-core subjects are graded
   but never block promotion. Threshold/rule configurable by the school/class creator.
3. **Scale** is optional/configurable per subject: `percent` | `points` | `letter`.
   Set by whoever creates the subjects. Teachers enter marks on that scale.
4. **`affectsPromotion`** flag lives on **ClassSubject** (per class), defaulting
   from the Subject's own default. true = can block promotion, false = graded only.
5. **Semesters per school-year**, each with start/end dates; the school-year has
   an overall start/end date. Semester progression is automatic by date.
6. **Subjects/specialty** set by whoever adds teachers & classes to the school
   (admin / FLAME servant). Replaces the free-text "specialty" in timetables.

### Data model (new tables)
- `SchoolYear { id, schoolId, name, startDate, endDate, active }`
- `Semester { id, schoolYearId, name, order, startDate, endDate }`
- `Subject { id, schoolId, name, scaleType, maxScore, passThreshold, affectsPromotionDefault }`
- `ClassLevel` += `level INTEGER` (sequential; next grade = level+1)
- `ClassSubject { id, classId, subjectId, affectsPromotion }`
- `ClassSubjectTeacher { id, classSubjectId, teacherId }` — schools: exactly ONE teacher per subject per class (assigning replaces); centers use ClassTeacher (several per course)
- `Mark { id, studentId, classId, subjectId, semesterId, teacherId, score, passed, enteredAt }`
  (one per student/subject/semester; editable only by that subject's teacher; admin/servant override)
- `Enrollment { id, studentId, schoolYearId, classId, status, promotedToClassId, decidedBy, decidedAt }`
  status: in_progress | passed | failed | promoted | repeating | graduated

### Promotion engine (year-end)
- For each student in a grade: compute per-subject average across the year's
  semesters; subject passes if avg ≥ threshold; grade passes if all
  `affectsPromotion` subjects pass.
- Pass → status=passed, auto-create next-year Enrollment at class with level+1
  (status=promoted), starting on that level's/year's start date. Highest level → graduated.
- Fail → status=failed → appears in the **manual decision tab** (admin/servant:
  repeat grade / conditional pass / override).
- All transitions recorded in Enrollment history.

### Permissions
- Subjects/semesters/years/class-subjects/teacher-assignment: admin + team_member (servant) + resident/priest within own scope.
- Mark entry: the teacher assigned to that (class, subject) only; admin/servant override.
- Promotion run + manual decisions: admin + team_member.

---
## Build order (each stage shippable + verifiable)
- ✅ Stage 0 — Education Center (tab, create, conditional feature hiding, labels, i18n)
- ✅ Stage C — Education Center academics (ACTUAL client model — see below)
- ✅ Stage 1 — (SCHOOLS) Subjects catalog (percent/points/letter, pass, weight, stopper) + class `level` + ClassSubject (per-class overrides) + ClassSubjectTeacher
- ✅ Stage 2 — (SCHOOLS) SchoolYear + Semesters
- ✅ Stage 3 — (SCHOOLS) Mark entry (teacher gated to own subjects, per subject/semester) + normalization + pass + weighted accumulative %
- ✅ Stage 4 — (SCHOOLS) Year-end promotion engine (stopper logic) + manual decision tab + Enrollment history (highlighted on student detail)
- ✅ Stage 5 — Grades report + analysis + PDF; timetable subject = dropdown of class subjects + server validation
  (EN/FR i18n of the new strings still relies on the DOM auto-translator net; dedicated t() keys TBD)

ALL CORE STAGES DONE & browser-validated. Backend API-tested 22/22 + 7/7;
UI render-checked (subjects/years, mark entry, promotion, grades report,
student history) with RESULT=OK. Centers excluded from all school academics.

---
## C. Education Center academics — ACTUAL model (from client spreadsheets)

The real center data (Cambodia "Beacon of Light" sheets) is SIMPLER than the
school academic plan. A center has NO subjects, NO semesters, NO promotion.

### Class (= "Course / Level", reuses ClassLevel)
A center class is a standing recurring session, not a timetable grid:
- `teacherId` — one teacher runs the class (= the "specialty")
- `timeSlot` — free text, e.g. "9:00-10:00am"
- `schedule` — 'weekday' (Mon–Fri) | 'weekend' (Sat–Sun) | comma day-list
A learner belongs to exactly one class. NO timetable builder.

### Attendance — DAILY, per class (NOT per period)
- One `AttendanceSession` per (class, date) with `period = NULL`.
- Expected days come from the class `schedule` minus country Holidays
  (`H` in the sheet). Present/absent per learner, once per day.
- Reuses AttendanceSession/AttendanceRecord. Report drills
  learner → class → teacher → month → center %.

### Grades — ONE monthly score per learner (NO subjects)
- `MonthlyGrade { id, schoolId, classId, studentId, period 'YYYY-MM', score, passed, enteredBy, enteredAt }`
- Scale configurable per school/center: `School.gradeScaleMax` (default 20),
  `School.gradePassMark` (default 10). score ≥ passMark = "gold" (pass), below = "red".
- Grouped by class with class/teacher/center averages (mirrors the sheet).

### Learner fields (added to Student)
- `gender`, `active`, `enrolledDate`, `withdrawnDate`, `withdrawnReason`.

### NOT for centers
- No subjects, no semesters, no promotion, no morning assembly / values /
  activities, no timetable. Centers ARE excluded from FLAME dashboard
  assembly/activity metrics + needs-attention (Stage 0).

**Stage C status: ✅ DONE** — migration applied; grades.js module; attendance
schedule-based working days; client: class schedule fields, learner
gender/enrolled, Attendance tab center-aware (daily, no period), Center Grades
tab, configurable scale on center create, FR strings.
