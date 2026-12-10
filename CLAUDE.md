# FLAME platform — project notes (read first in a new session)

**If you are a new Claude session: read this whole file, then `ARCHITECTURE.md` and `FEATURES_AND_DATA_MODEL.md` in the repo root, and you will have the full picture. Then ask Mina what she wants next.**

**Standing rule from Mina: before a session ends (or when she says she is closing it), update this file — add what changed to "History", refresh "State" and "Open items", and fix any facts that are now wrong — then open a PR for it. Do this every session.**

Owner: Mina (GitHub `mina2508`, Cairo time). Prefers short, direct replies and working results.

## Stack
- Client: React + Vite in `client/`, deployed by Vercel from `main` (each PR gets a preview build).
- API: Cloudflare Worker `flame-api` in `flame-cloudflare/api/` (Hono), D1 database `flame-db`, R2 bucket `flame-uploads`.
- Repo: `mina2508/flame-platform`.

## Practical notes
- Backend deploy: GitHub Action `deploy-api.yml` (workflow_dispatch). Cron expressions must use SUN–SAT, not 0.
- Vercel Hobby = 100 deployments per rolling 24 h; each PR costs 2 (preview + production). Bundle changes into fewer PRs. When rate-limited the status says "Deployment rate limited — retry in 24 hours"; the API (Cloudflare) still deploys.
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

## Where things are
- `ARCHITECTURE.md`, `FEATURES_AND_DATA_MODEL.md`, `SPEC_education_and_academics.md`, `TEST_PLAN_full_walkthrough.md`: product docs already in the repo.
- API source: `flame-cloudflare/api/src/` — `index.js` (core routes: schools, people, classes, countries, news, activities), `details.js` (detail pages), `logs.js` (missions + logs), `permissions.js` (role lists: CAN_EDIT_CONTENT etc.), `scope.js` (which schools/countries a user may see), `phone.js`, `attendance.js`, `grades.js`, `timetables.js`, `forms.js`/`followup.js`, `reports.js`, `dashboard.js`, `accounts.js`/`auth.js`.
- Client: `client/src/pages/` (public pages, `DetailPage.jsx`, admin hub), `client/src/components/admin/` (one component per admin tab), `client/src/App.jsx` (routes), `client/src/components/Navbar.jsx`.
- Permissions matrix (users × entities) was produced as a spreadsheet in an earlier session: https://claude.ai/artifact/2rbyYiHGyKSGsnEv1GG5KS

## Useful how-tos
- Query/modify the live DB: Cloudflare D1 MCP (`flame-db`, id 867973f2-b892-4dcb-8454-bd96fcab4cf7). Writes to production may be blocked by the sandbox approval — ask Mina to approve or to do it in the app UI. Always confirm destructive changes.
- Open a PR with `gh api repos/mina2508/flame-platform/pulls -f title=… -f head=… -f base=main`; Vercel status is on `commits/<sha>/status`.
- Table list (D1): Activity, Application, AttendanceRecord/Session, ClassLevel, ClassSubject, Country, Enrollment, Form*, Holiday, Level, LogType, Mark*, MedicalTeamMember, Mission*, MorningAssembly, NewsPost, Person, School, SchoolYear, Semester, Student, Subject, Subscription, Timetable*, User, UserCountry, UserSchool, Values*, etc.

## History of what was done (newest last)
- Deployed the fixed Worker (cron fix) and set up GitHub-Action deploys with Cloudflare secrets.
- Built the permissions spreadsheet.
- Fixed the Missions crash (`R.map is not a function`, paged `/schools`).
- Applied the Schools list design to every admin entity list (PR #8).
- School details: Workers section, Add worker / Add class, clickable count tiles, no country-level staff; Activity details link to the school only if the user may open it.
- New Mission details page (`/mission/:id`) linked from every mission.
- Navbar: language toggle moved next to the logo, compact nav.
- French: ~750 more strings (`frAudit.js`) and `{}` pattern support.
- Phone: per-country validation, prefix shown inside the field, built-in fallback dial codes.
- Add modals close after saving.
- Wiped the live database on Mina's request (kept admin, countries, levels, log types, follow-up questions).
- Fixes from the resource review: grouped attention queries, parallel detail reads, 20 s dashboard cache, upload content sniffing (`uploads.js`), viewer-only content check.
- Location picker: Google keyless embed iframe + paste a Maps link/coords (`LocationPicker.jsx`); no autocomplete.
- Assign principal popup (portal, card list); school phone prefix + validation; residents/priests use `CountryPhoneInput` (Flame servants accept any code).
- Education centers: no Academics tab and no school years; Center → Courses (`CenterCourses.jsx`). A course has many teachers (ClassTeacher) and many curricula (CurriculumClass), its own grade scale (ClassLevel.gradeScaleMax/gradePassMark, pass ≤ max); amber highlight when a course lacks a teacher/curriculum.
- Timetables: center parallel sessions (same course/period, different teachers); course-teacher-only picker; saved timetables list; `Timetable.kind` column.
- Learners in centers pick a course teacher (`Student.courseTeacherId`, `CourseTeacherPicker`). Attendance follows the timetable (`/api/classes/:id/schedule`, `/api/attendance/my-sessions`; a teacher-only user sees only their own sessions). Unique index `uq_att_center_session_t` includes teacherId.
- Grades: max guard, read-only after save with Edit; Center grades report. Removed learners/people are kept by name in `RemovedEntity` and shown as "removed" in attendance and grade reports.
- Global Levels moved to Administration (`LevelsAdmin.jsx`).
- Holidays block attendance: the roster returns `{holiday}` and both attendance screens show `HolidayBanner`; the per-session submit also rejects holidays (PR #64).
- Silent reload after a new deploy (`vite:preloadError`, ErrorBoundary "Loading the latest version…"); missing `/assets/*` return 404; service worker never caches HTML as JS (cache v4) (PR #66).
- Teachers at several schools: `PersonSchool(personId, schoolId)` = extra schools (main school stays `Person.schoolId`); `POST/DELETE /api/schools/:id/extra-teachers`; school Teachers list also includes anyone teaching a class/subject there (e.g. a resident) (PR #67).
- Person screen: "Also a teacher"/"Also the principal" badges, Teaching section (schools, classes, subjects, weekly timetable); school details show the Principal (incl. priest/resident) (PRs #69–#71). Vercel bot PR comments silenced (`github.silent`, PR #72).
- Long lists: `BrowseList` (client-side search/filter/paging) for staff lists; People & Roles compact list (PR #73).
- Students are server-paged: `GET /api/schools/:id/students?classId&q&limit&offset` (light rows + per-class counts). `GET /api/schools/:id` now returns `cls.studentCount` (no student rows) and checks school scope; school/class detail payloads send counts only (`canListStudents`). UI: `components/ui/StudentBrowser.jsx` (`StudentsCard`) (PR #75).
- Grade components: add form hidden once percent weights reach 100% (PR #77).
- Teachers/workers are server-paged: `GET /api/schools/:id/staff?kind=teacher|worker|all&q&limit&offset` (predicates in `api/src/staff.js`; contact only for admin/team/resident/priest). `GET /api/schools/:id` `people` = leadership only (principal, priests/residents) + `staffCounts`; school details send staff counts (`canListStaff`). UI: `components/ui/StaffBrowser.jsx` (`StaffCard`, `usePagedStaff`). Manage Schools classes show real student counts (PR #78).
- Schools: ONE teacher per subject per class (`POST /api/class-subject-teachers` replaces; Academics shows "✓ Assigned to X" + Change) (PRs #80–#81). Subject Weight explained in Academics (help panel, "% of avg") (PR #82).
- School timetables: teacher = the subject's assigned teacher (auto-filled + locked in the builder); `subjectTeacherErrors` in `timetables.js` rejects other teachers in the builder and CSV preview/commit; centers unchanged (PR #83).
- School → Manage → 🗂️ Class Overview (`ClassOverview.jsx`, country + school filters, expandable classes) using shared `pages/detail/ClassAcademics.jsx` (`SubjectCards`, weekly `TimetableGrid`), also on the class page. Class detail payload includes subject teacher, weightMode, grade components and slot times (PRs #85–#86).
- Searchable pill pickers (`FilterPill` / `CountrySelect` in `EntityList.jsx`) for country/school/center/semester filters across the app (PRs #88–#90).
- Grade entry: component weight + "out of N" + full-grade line + subject score so far; scores > max rejected; entry label → optional comment (`MarkItem.label`); attendance brief in the breakdown (`GET /api/attendance/student-brief`) (PRs #91–#93).
- SCHOOL semesters (centers unaffected): `api/src/semesters.js`. Semesters need start/end dates (inside the year, no overlap); Finalize locks attendance + grades (admin can Reopen). Attendance sessions get `semesterId` (dates outside any semester or in a finalized one are rejected; roster returns `semester`/`semesterBlock`). Timetables are per (class, semester) (`Timetable.semesterId`, picker in builder/upload; readers use `TT_FOR_DATE` / `timetableForClassOn`). Reports: attendance `semesterId` filter + column; grades header shows the semester. Student page: Semester history (`GET /api/details/student/:id/history`). Enforcement only starts once a school has dated semesters (PR #94).
- School years: no duplicate name / overlapping dates per school (PR #96). Finalize checks missing grades (`GET /api/semesters/:id/missing-grades`; 409 unless admin `force`); School → Reports → ⚠️ Missing Grades (`MissingGrades.jsx`, deep link `?school&semester`) (PR #97).
- SCHOOL promotion v2 (`api/src/promotion.js`): next level = next global Level ordinal at the same school (legacy `ClassLevel.level` was empty, so the old engine never moved anyone). Overview `GET /api/promotion/overview`, admin `POST /api/promotion/run-school` and `POST /api/promotion/decide-v2` (promote anyway / repeat / conditional = promote + carried subjects / summer make-up). Make-up exams in table `Remediation` (per student × failed subject; own dates, max, pass mark, teacher; `GET/PATCH /api/remediations`, `?mine=1` for teachers); passing all summer make-ups promotes automatically. A required subject with no grade counts as not passed. Daily cron `30 0 * * *` → `dailyAcademicJob` (auto-finalize ended semesters with no missing grades, run promotion when a year has ended and all its semesters are finalized → `SchoolYear.promotedAt`, fail expired summer make-ups). Attention: ended-but-unfinalized semesters (admin, residents/priests, principal, teacher for own subjects), held students and failed summer make-ups (admin). UI: rebuilt `Promotion.jsx`, `components/MakeupList.jsx`, `MyMakeups.jsx` on My Subjects / My Students, make-ups on the student page (PRs #99–#100).
- Write scope (PR #102): `denyWrite(c, {schoolId|countryId})` + `schoolOf(env, kind, id)` in `scope.js` guard every school-bound write (academics, semesters/years, schools, people, students, classes, teacher links, logs, news, activities); levels are admin-only. Teacher "own subjects" checks now resolve `User.personId` (they compared the User id before, so teachers were refused on their own subjects). New school-bound write routes must call `denyWrite`.
- Subjects per SEMESTER (PR #104): `ClassSubject.semesterId` (NULL = legacy, applies to all semesters; predicate `CS_IN_SEM`, `defaultSemesterForSchool` in `semesters.js`). Subject teacher + grade components hang off the ClassSubject, so they are per semester too. `POST /api/class-subjects/copy` copies a class's setup between semesters. Year average / promotion / grades report merge a subject across the year's semesters (grouped by subjectId). Academics has a Semester picker + "Copy subjects".
- Whole-year subjects (PR #106): `ClassSubject.schoolYearId`; whole-year = `semesterId NULL` + `schoolYearId` (one setup shared by every semester of that year; grades still per semester). `CS_IN_SEM` (one placeholder = semester id) matches the semester's own subjects + whole-year subjects of its year. Endpoints: `POST /api/class-subjects` `wholeYear`, `POST /api/class-subjects/:id/scope`, `POST /api/class-subjects/share-year`; a subject can't be both whole-year and per-semester in one year.
- Copy timetable from the previous semester (`GET /api/timetables/copy-check`, `POST /api/timetables/copy-semester`), only when the class has the same subjects in both semesters (PR #108).
- Fix "Copy subjects" 500: the live `ClassSubject` table still had the original `UNIQUE(classId, subjectId)`, which blocked the same subject in a second semester. Rebuilt the table in D1 (same columns/rows, no FKs point to it) with `UNIQUE INDEX uq_classsubject_scope (classId, subjectId, IFNULL(semesterId,''), IFNULL(schoolYearId,''))` + `idx_classsubject_sem`. The table's schema lives only in D1 (no .sql file in the repo).
- Academics → Class subjects: collapsible "Copy subjects or Whole year — what's the difference?" panel (`ScopeHelp` in `AcademicsAdmin.jsx`) (PR #110).
- School year form: duplicate name / overlap / bad dates shown inline (red borders, Add disabled) instead of toasts; `Notify.jsx` toasts replace an identical showing message instead of stacking, max 3 (PR #112).
- Copy subjects: source semester shown as text when there is only one choice, dropdown otherwise (lists earlier years too) (PR #114).
- Semester pickers refresh when years/semesters change: `YearsSection.load()` fires window event `flame:semesters-changed` ({schoolId}); `useSchoolSemesters` refetches and keeps the selection (PR #115).
- Nightly job never auto-finalizes/promotes BACKDATED years (created after their end date) (PR #117).
- Joining dates + past years (PR #118): `Student.enrolledDate` = joining date (default today; all add forms; editable on the student page via `JoinedDate`); `Person.joinDate` (teacher, info: teacher form, person page, assign-teacher picker). `api/src/roster.js`: `classRoster(env, class, {semesterId|date|schoolYearId})` — students count from their joining date; a "history" year (backdated or already promoted, `isHistoryYear`) uses `Enrollment.classId` or defaults to N levels below the current class (`yearOffset`); `studentClassInYear`. Used by attendance roster, grade entry, component roster, grades report, missing grades, promotion. Past-year promotion records results only (no class moves; decide = promote/repeat only). `POST /api/history/student-class` sets a student's class for a past year (Enrollment status `in_progress`). Student history: class per year (editable), Before joining / ⚠️ Missing history badges. Academics shows "📜 Past year".
- Add-student forms warn when the joining date is before the current school year (`components/ui/PastJoinNotice.jsx`; `/api/school-years` also accepts `?classId`) (PR #119).
- Student semester history hides years/semesters before the joining date (one-line note only) (PR #120).
- Student page → 🎒 Before joining (optional, `pages/detail/BeforeJoining.jsx`): previous school/level/year, ONE total grade (`totalGradeType` percent|level|points + `totalGrade` + `totalGradeMax`; old `previousGrades` column unused), documents (`/api/uploads/file`), first impression. Table `StudentBackground` (one row per student, JSON lists); `GET/PUT /api/students/:id/background` (`api/src/background.js`; edit = admin/resident/priest/principal) (PR #121).
- Before joining: per-subject grades replaced by one total grade (PR #122).
- `FilterPill` dropdown renders in a portal (fixed position, flips up near the bottom) so cards below can't cover it. Missing Grades: a running/upcoming semester shows neutral "🕒 not entered yet / to enter" (missing only after the end date); defaults to the latest ended-unfinalized semester (PR #123).
- Missing Grades explains an empty result: `missingGrades` returns `subjectCount`/`studentCount` → "No subjects set up" / "No students were at the school" vs "✓ All grades entered" (PR #124).
- Missing Grades scope (PR #125): teacher-only users get only the subjects they teach (`mineOnly`, allowed in any school they teach in); everyone else by school scope. School pickers with `?scoped=1` now also include schools a teacher teaches in (Person.schoolId, PersonSchool, ClassSubjectTeacher, ClassTeacher). Missing Grades school picker uses `scoped=1`.
- Grade components: new `entryMode` 'single' = ONE value per student (default for new components; saving replaces; score = that value); 'average'/'best'/'latest' = several entries. Mode can be changed per component in Academics (select next to each component). Grade pop-up shows one value with ✎ Edit / ✕ for single components (`SingleValue` in `GradeEntry.jsx`) (PR #127).
- Changing a component's mode/weight/max now recomputes the cached subject Marks of every student with entries (PR #128).
- Grade grid for component subjects shows "earned/full so far" + "N of M parts · names" (complete → final %), tooltip per part; `/api/marks/roster` returns `parts` per student mark. Breakdown header: Earned so far X of full, what's still to grade, and the graded-parts % (PR #129).
- Component subjects: `Mark.passed` stays NULL until every component is graded (PR #130).
- Grade window (PR #131): `gradeWindow` in academics.js — upcoming semester → no grades (423); ended (not finalized) → only MISSING grades can be added, entered ones locked for non-admins (bulk `/api/marks` skips/locks changed values and returns `locked`; component POST blocked when the student already has an entry; PATCH/DELETE blocked); admin may still correct. Grade Entry shows banners, disables locked cells, hides Edit/✕. `semesterGate` rejects future dates for school attendance. Teacher attention for ended semesters says "please enter your N missing grade(s)".
- Role UX pass (PR #132):
  - Home (`Dashboard.jsx`) shows `NeedsAttention` for every role + `components/MyDay.jsx` "Today" for teacher/principal/resident/priest (today's periods from `/my/timetable`, per-school shortcuts into My School tabs).
  - Teacher/principal (no panel role) alert links are rewritten from `/admin?tab=…&school=S` to `/my-school/S?tab=…` (`personalLink` in NeedsAttention).
  - My School tabs: teacher + ⚠️ Missing Grades + 🗂️ Subjects & Teachers (read-only `ClassOverview`, replaces the editable Academics tab); principal + Missing Grades, Subjects, 📈 Reports (GradesReport + AttendanceReport), ⬆️ Promotion (read-only); resident/priest + Missing Grades, Reports, Promotion ("Curriculum" tab renamed 📚 Academics). School-only tabs hidden for centers.
  - `ClassOverview`, `MissingGrades`, `Promotion`, `GradesReport` accept a fixed `schoolId` prop (no pickers).
  - Every admin school picker passes `scoped: '1'`.
  - Server `CAN_VIEW_ATTENDANCE` now includes viewer + team_member (reports read-only; scope still applies).
  - Principal without a teaching role: Grade Entry read-only with a note.
  - Promotion section visible (read-only) to residents/priests in the admin hub.
  - Navbar: My Classes removed, "My Schools" → "My School", personal-only users don't get Map, and "Curriculum" is hidden when "My Curriculum" is shown.
  - Attendance future-date check allows up to UTC+14h ("today" in any timezone).
- Resident/priest/principal Home "Today" = per-school overview (`GET /api/my/overview?date=` in my.js: students, classes with attendance taken today vs classes with students, holiday, current semester + days left, grades missing from ended semesters; schools needing attention first). `SchoolsOverview` in `MyDay.jsx` with Attendance / Grades / Reports shortcuts (PR #133).
- Role test fixes (PR #134, from a full click-through as 7 test accounts):
  - `resolveScope`: teacher/principal without a country-level role now get only their schools (main, PersonSchool, schools they teach in), not the whole country.
  - DetailPage no longer shows the previous page's data while an in-app link loads a new detail (crash React #31 / wrong-id 404s).
  - Navbar collapses to the menu below 1280px when it has many items (Logout was off-screen at 1024px).
  - Users: a reset temp password shows under that user's card; usernames shown as "username: x".
  - Grade Entry: fixed school in My School (no picker); non-taught subjects are read-only for teachers (`/api/marks/roster` subjects have `canEdit`); Missing Grades ignores stale responses.
  - Partly graded component subjects (`Mark.passed` NULL) are "so far" in the grades report (status "in progress") and count as not passed for promotion ("X (not all parts graded)"); they no longer show as passed.
  - My School attendance report starts at the school; `/api/my/schools` returns `teachCount`, so a teacher with no subjects gets only Take attendance on Today.
- Mina's answers from role testing (PR #135):
  - A teacher-only user may take attendance only for classes they teach (subject, course or timetable slot): `taughtClassIds` in attendance.js guards the roster + submit; `GET /api/attendance/my-classes` filters the class picker. Today shows no actions for a teacher with no subjects.
  - Principal "not visited today" alerts are grouped: one per school listing the classes.
  - Classes with no subjects are promoted normally (unchanged, by design).
  - Team members get the Today per-school overview (`/api/my/overview` allows team_member; links go to the school page and the admin report tabs).
- Remaining role-test bugs (PR #136):
  - First login with a temporary password now really forces a new password: `auth.jsx` keeps the user in `pending` (not signed in) while `mustChangePassword`, also after a reload (`/auth/me` returns `mustChangePassword`); Login shows the set-password form (asks for the temporary password if it was lost by a reload) + Back. Before, `setUser` switched App to the signed-in routes and skipped the form, so accounts stayed "Pending first login".
  - Users: 📋 Copy buttons for the username and the temporary password.
  - School page: the student number is shown to everyone who can open the school (list still needs permission; tile not clickable); teacher/worker counts show "—" without staff permission.
  - Person page: a subject set per semester is listed once per class; Classes include the classes they teach subjects in.
  - Finalize "grades missing" pop-up renders in a portal (it was pinned to the animated card, far below the button).
- Role add/remove flow (PR #137, `api/src/roles.js`, `client/src/components/admin/RoleDialogs.jsx`):
  - Users card role chips open a dialog instead of toggling. ADD asks what the role needs: teacher → person record (link existing / create from the account) + school (extra school if they already have a main one) + optional start date + form flags; principal → school (one principal per school); resident/priest → country; team member → countries; viewer/admin → confirmation. `POST /api/users/:id/roles/add`, `GET /api/users/:id/role-info`.
  - REMOVE shows the impact first (`GET /api/users/:id/roles/remove-preview?role=`) then `POST /api/users/:id/roles/remove`. Teacher removed → `Person.teacherLeftAt` set ("⛔ No longer teaching" in People, person page, staff lists; excluded from teacher pickers and refused by `POST /api/class-subject-teachers`), subject/course/homeroom assignments deleted and active timetable periods cleared. Principal removed → `Person.principalLeftAt`, position/assignedRole cleared. Country roles drop their countries when no country role is left. Last role removed → account deactivated.
  - Every add/remove is logged in table `RoleChange` (D1 only). `roleChangeAlerts` in roles.js feeds NeedsAttention: "X is no longer a teacher — N subject(s) need a new teacher" (admin, the school's principal, country residents/priests; until every subject has a teacher again), "School has no principal", and 7-day info for other removals.
  - New-user person pop-up: required school/country follow every selected role; it and the role dialogs render in a portal (opened far down the page before).
  - D1 changes: `Person.teacherLeftAt`, `Person.principalLeftAt`, table `RoleChange`.
- Role dialogs: searchable Country + School pills (country narrows schools and the existing-person list; picking a school sets its country); the new-person pop-up shows Country first and filters its schools (PR #138).
- Flame servants can serve several countries (PR #139): table `PersonCountry(personId, countryId)` (D1 only); `POST/PATCH /api/people` accept `countryIds` (`setPersonCountries` in index.js keeps `Person.priestCountryId` = first and replaces a linked team-member account's `UserCountry`); people list returns `countryIds` and the country filter matches them; Servants admin has multi-country chips + a 🌍 Countries dialog per servant; person page lists the countries; adding the Team member role also fills PersonCountry.
- Country before school everywhere (PR #140): shared `SchoolPick` in `EntityList.jsx` (🌍 Country pill shown when the school list spans >1 country, narrows the 🏫 School pill; picking a school selects its country). Used by Log forms, Logs, Grade Entry, Attendance, Academics, Center attendance/manager/grades, Subscriptions school report, Morning assembly, Workers, Teachers. Priests form filters schools by its country; Home dashboard has a Country filter (`/api/dashboard?countryId`). Screens that already had Country + School pills kept them. Save log no longer silently disabled: "Pick a school first." Logs and Reports filter rows wrap (pills overlapped the date fields).
- Workers, Teachers and Morning assembly school lists now use `scoped=1` like every other picker (PR #141).
- Mobile layout (PR #142): the page no longer gets wider than the phone (`html, body { overflow-x: clip }`, `:where(.grid) > * { min-width: 0 }` so wide tables scroll inside their `.overflow-x-auto` box instead of stretching the column — the Home "Schools × Areas" table with `min-w-[700px]` pushed every card off the right edge). Below 1024px the navbar (`.app-header`) is a solid full-width strip with safe-area padding instead of floating pills (text slid under them), `.app-main` top padding follows it, phone side margins tightened, mobile drawer width fits the screen. Center grade tables got scroll wrappers; detail key/value values wrap.
- Attendance on phones (PR #143): roster rows = name line + four equal status buttons (were mixed inline/wrapped by name length); Date and Class Grade fields same height (44px) so labels line up.
- Birthdays (PR #144): `/api/birthdays` is now scoped — admin/viewer/team member/Flame servant see everyone (medical team only for them); resident/priest their countries (school country, priestCountryId, PersonCountry); principal and teacher everyone at their school(s) (staff + students; a teacher's schools = main, PersonSchool, schools they teach in) plus the priests/residents of those countries (PR #145); roles add up. Each row returns `phone` in international form (`toIntl` in phone.js with the country's dial code) and `forParent`/`parentName` when the number is a parent's. Page: WhatsApp / SMS (editable warm wish in EN/FR, opens wa.me or sms:, the user sends it there) / Call (tel:) / Copy.
- Edit forms on detail pages (PR #146): student edit now has Birthdate, Joined school (date pickers; birthdate not in the future, joining date may be) and Student phone; person edit has date pickers for Birthdate and Joined our school. Student detail payload returns `phone` (same contact rule as parents).
- Phone pickers (PR #147): below 640px every input/select/textarea is 16px (iPhone zoomed the whole page into the 14px picker search box, which looked like cut-off cards); `FilterPill` opens as a panel pinned to the top of the screen over a dim backdrop (title + ✕, no auto keyboard) instead of a floating list that the keyboard pushed off-screen.
- Attendance report (PR #148): the Country / School / Class Grade / Student buttons now ask which one first (chooser: country pill, or 🌍→🏫 SchoolPick, then class, then student) and build the breadcrumb path to it; nothing loads while choosing. Before, they silently added up every country/school/class in scope (breakdown mixed classes of all schools). "All" still loads at once.
- Fix (PR #149): picking a school in the attendance report chooser went back to "All" — `finish()` read the not-yet-updated `pk.schoolId`; the picked id is now passed in.
- `SchoolPick`: admins / viewers / team members always get the 🌍 Country pill first (all countries; an empty one says "No schools in this country"); others only when their schools span several countries (PR #150).
- PRs #22–#150 merged in the 2026-12-07/10 session.

## State as of 2026-12-10
- Live data after the wipe was re-entered by Mina: countries Egypt (+20), Ghana (+233), ElFayoum (+333 — looks wrong), Egyptian Culture Center (English and French courses), teachers Mina and bebo, priest FR.Father1, Resident1 (Cairo), learners Learner1/Learner2, Egypt holiday 2026-12-08 "Eid 1".
- Test data: 🧪 TEST School (Egypt) + accounts test.teacher.a/b, test.principal, test.resident, test.priest, test.viewer, test.team exist for role testing — delete them once Mina confirms.
- Open items: morning-assembly upload has no school scope check yet; principals can't manage subjects/teachers/components (ask Mina); holidays in dashboard counts; admin password rotation (old one is in git history); editing a learner's course teacher after creation; ElFayoum phone code; leftover "fake grade" level; the Algeria school's 2026/2027 semesters have no dates yet (set them in Academics to switch semester enforcement on); main JS bundle ~500 KB (could be split for slow connections); existing students all have joining date 2026-12-08 (createdAt) — set real dates on the student page to pull them into 2025/2026 history.
