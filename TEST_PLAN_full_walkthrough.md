# FLAME — Full UI Walkthrough Test Plan

Each case has: **Steps**, **Expected result**, **Requirement ref** (FLAME Requirements v1),
and **Implementation validation** (does the current build support it — ✅ yes / ⚠️ partial / ❌ gap).

Live URLs: client `https://flame-platform-ppu3.vercel.app`, API `https://flame-api.flamefunction.workers.dev`.
Admin: `admin@flame.org` / `Flame@Admin2026`.

Legend for validation: **✅** implemented & matches requirement · **⚠️** works with a caveat ·
**❌** not implemented / contradicts requirement.

---

## A. Admin setup (structure & people) — done 3× for 3 schools

### A1. Login as admin
- **Steps:** Open site → land on Login → sign in as admin.
- **Expected:** Lands on Home (Dashboard) with full nav + admin sections.
- **Req:** §3 Admin scope "Everything"; §4 login with email.
- **Validation:** ✅ Login gate + admin seeded; dashboard is the landing page.

### A2. Create a Country
- **Steps:** Database → Countries → add (name + code GH/BI/GA, default language).
- **Expected:** Country saved and listed.
- **Req:** §2 Country (name, code, default language).
- **Validation:** ✅ Countries CRUD. ⚠️ *Default language field* exists in the schema/requirement; confirm the Countries form exposes "default language" (EN/FR) — if the form only has name+code, that's a minor gap vs §2.

### A3. Create a School in that Country (+ classes, address, map)
- **Steps:** Database → Schools → add school (country, address, map location) → add classes/levels.
- **Expected:** School saved with classes; map location set.
- **Req:** §2 School (country, classes, address, phone, map, exactly 1 principal).
- **Validation:** ✅ SchoolManager (schools + classes + map). ⚠️ "Exactly 1 principal" is **not hard-enforced** — principal is a Person position, nothing blocks a 2nd. Minor vs §2.

### A4. Create multiple Students in the school's classes
- **Steps:** Database → Students → add several (name, birthday, class, school, father/mother + contacts).
- **Expected:** Students saved under the right class/school.
- **Req:** §2 Student (added by residents/priests); §3 Add/edit students = Resident/Priest own-school + Admin.
- **Validation:** ✅ StudentsAdmin; admin can add anywhere.

### A5. Create multiple Teachers in the school
- **Steps:** Database → Teachers → add several (name, school, **form flags**).
- **Expected:** Teachers saved; flags (Morning Assembly / Values / Activities) settable at creation.
- **Req:** §2 Teacher (user fields + form flags); §4.7 flags set at creation, editable later.
- **Validation:** ✅ (just added) flag checkboxes in TeachersAdmin create + edit; `TeacherFlag` write wired.

### A6. Repeat A2–A5 three times (≥3 schools across countries)
- **Expected:** ≥3 schools, each with classes, multiple students, multiple teachers.
- **Validation:** ✅ no per-count limits.

### A7. Upload multiple curricula
- **Steps:** Curriculum → "+ New document" → upload PDFs (Curriculum / Values / Formation), assign to schools/classes.
- **Expected:** Documents uploaded, listed, expandable with details; editable/deletable.
- **Req:** §1 keep curriculum library; §3 "See curriculum library".
- **Validation:** ✅ Curriculum page upload + expandable detail + inline edit/delete (content roles).

### A8. Add a Priest and a Resident to each country
- **Steps:** Database → Priests / Residents → add (country-bound; phone required).
- **Expected:** Priest/Resident saved against the country.
- **Req:** §2 "one or more residents and priests"; phone required for priests/residents/team members.
- **Validation:** ✅ PriestsAdmin / ResidentsAdmin. ⚠️ *Phone-required* for priest/resident/team_member is **not enforced** in the person forms (phone is optional there). Vs §2 that's a gap (minor).

### A9. Use a Priest / Resident as a class teacher (and as principal)
- **Steps:** Assign a Priest/Resident of the school's country as a class's teacher / in the timetable; set a priest as "Also Principal".
- **Expected:** Allowed — eligible-teacher rule lets Priest/Resident of the country serve as a class teacher.
- **Req:** Owner clarification (not in base doc): priests/residents can act as teachers in their country.
- **Validation:** ✅ eligible-teachers endpoint + timetable teacher validation allow Priest/Resident-of-country.

### A10. Create a NORMAL principal (not a priest/resident) + a worker
- **Steps:** Create a Person with position Principal (plain), and a Worker; later make them users.
- **Expected:** Principal/Worker saved; principal user gets role `principal`.
- **Req:** §2 school has exactly 1 principal; §3 Principal scope "1 school".
- **Validation:** ✅ principal/worker persons supported; principal role exists. ⚠️ nothing enforces "exactly 1" (see A3).

### A11. Add Servants (team members) and Medical Team
- **Steps:** Database → FLAME Servants (position Servant) and Medical Team → add several.
- **Expected:** Saved; available for missions.
- **Req:** §2 Medical team; team member role.
- **Validation:** ✅ ServantsAdmin + MedicalTeamAdmin.

---

## B. Missions

### B1. Create missions — completed / pending / expected
- **Steps:** Missions → create 3 missions, one each status, with schools + participants (priests/servants) + medical team.
- **Expected:** Each saved with correct status; participants = priests/servants; medical team on medical missions.
- **Req:** §6 Missions keep current form (type, dates, schools, people, medical, counts, summary).
- **Validation:** ✅ MissionsAdmin (admin create). Participants limited to priests/servants; residents NOT selectable (per owner clarification).

### B2. Mission visibility by role
- **Steps:** View missions as admin, team member, resident, priest.
- **Expected:** admin + team_member see all; resident/priest see missions in their country; others none.
- **Req:** Owner clarification (base doc: missions improvements later).
- **Validation:** ✅ CAN_VIEW_MISSIONS + scope filter; create/edit admin-only.

---

## C. News & Activities (content)

### C1. Post News as admin — public
- **Steps:** News → "+ New" → fill, "Publish to public" ON → save.
- **Expected:** Visible to every logged-in user.
- **Req:** §7 News posted by admin/priest/resident/team member; fields title, body, country, language, photos, date.
- **Validation:** ✅ ContentEditor modal; isPublic flag. ⚠️ *"language" tag per post* (§5/§7) — confirm the editor sets a language tag; if not surfaced, minor gap.

### C2. Post News/Activity scoped to a country or a school
- **Steps:** "+ New" → link Country and/or School, "Publish to public" OFF → save.
- **Expected:** Only users in that country/school scope (+ admin/team) see it; viewer sees only public.
- **Req:** Owner clarification (login-gated scoping) on top of §7.
- **Validation:** ✅ country/school link + canSeeContent scoping.

### C3. Edit News/Activity from its detail page
- **Steps:** Open a news/activity → Edit → modal opens pre-loaded → save.
- **Expected:** Change persists.
- **Validation:** ✅ detail-page Edit → `?edit=` modal.

### C4. Public (logged-out) page
- **Steps:** Log out → view landing.
- **Expected:** Intro video + latest 3 news **titles only** + "log in to read more"; **no** lists/map/people.
- **Req:** §7 Public page.
- **Validation:** ⚠️ **Login is the landing page** (owner chose "everything gated; login first"). The requirement's public page (3 news titles on a public page) was **intentionally replaced** by the login-gated model. Flag as an agreed deviation, not a bug.

---

## D. Users, first login, password reset

### D1. Create users for teachers & priests (link to person)
- **Steps:** Users → create user, role teacher/priest → link existing person or create new; email optional for teacher.
- **Expected:** Temp password shown (or emailed); user linked to person; email uniqueness enforced across User+Person.
- **Req:** §4.1–4.3 (username/email, temp password, email required except teacher/principal/viewer).
- **Validation:** ✅ user↔person linking; temp password notice with "not emailed" reason; email optional for teacher.

### D2. First login → must change password
- **Steps:** Log in as the new teacher/priest with temp password.
- **Expected:** Forced to set a new password before using the app.
- **Req:** §4.4 first login sets own password.
- **Validation:** ✅ mustChangePassword flow.

### D3. Forgot password (email users)
- **Steps:** Use forgot-password with an email account.
- **Expected:** Reset link sent (if email configured); users without email ask admin.
- **Req:** §4.5.
- **Validation:** ✅ forgot/reset endpoints (email delivery depends on email config).

---

## E. Per-role actions (login as each, do what permissions allow)

### E1. Teacher (flagged) — post logs
- **Steps:** Log in as a teacher with Morning Assembly/Values/Activities flags → Log a Form → submit each flagged form.
- **Expected:** Can submit **only** the flagged forms; blocked on others.
- **Req:** §3/§6 "Fill Morning Assembly, Values, Activities — If flagged"; teacher can't fill Formation/FollowUp/Medical/Visitation.
- **Validation:** ✅ now that flags are settable; FORM_SUBMITTERS + flag check enforce it.

### E2. Teacher — insert timetable?
- **Steps:** As teacher, open Timetables.
- **Expected:** **Cannot** upload/build a timetable (view only at most).
- **Req:** §4 "Upload timetable — Teacher: No".
- **Validation:** ✅ teacher lacks `uploadTimetable`; backend `/timetables/build` rejects non-upload roles.
- **⚠️ NOTE:** your instruction said "let teachers … insert timetable". Per requirements a **teacher cannot** upload a timetable (residents/priests/admins do). So this test step should be: teacher sees timetable read-only; **resident/priest/admin** inserts it. Confirm you're OK testing it that way (matches the spec).

### E3. Teacher — take attendance
- **Steps:** As teacher, Attendance → pick class/period/date (working day, non-holiday) → mark students → submit.
- **Expected:** Session saved and locked; one per class/period/date.
- **Req:** §2 "Attendance tracking later" (implemented ahead of spec); role allowed = teacher.
- **Validation:** ✅ CAN_MARK_ATTENDANCE includes teacher; scope-checked; holiday/working-day guarded. ⚠️ not limited to the period's own teacher (any in-school teacher can mark) — looser than the code comment, acceptable.

### E4. Resident / Priest — full own-scope actions
- **Steps:** Log in as resident/priest → manage teachers/students, upload timetable, post news/activities, fill forms (assembly/values/formation/medical/followup/activity), fill reports.
- **Expected:** All allowed within their schools/country; Follow-Up allowed.
- **Req:** §3/§4 resident/priest matrix.
- **Validation:** ✅ matches (CAN_EDIT_CONTENT, CAN_MANAGE_TEACHERS/STUDENTS, uploadTimetable, all forms except visitation).

### E5. Principal — classroom visitation + attendance only
- **Steps:** Log in as the normal principal → fill Classroom Visitation; view own-school read; no Follow-Up; no general logs.
- **Expected:** Can fill Visitation + attendance; **cannot** post news, fill assembly/values/activity/formation/medical/followup; Follow-Up hidden.
- **Req:** §3/§6 Principal: Visitation only; Follow-Up hidden; view own school.
- **Validation:** ✅ FORM_SUBMITTERS (visitation=principal), follow_up hidden from principals (logs/reports), principal can mark attendance.

### E6. Servant (team member) in a mission — enter mission log
- **Steps:** Create user for a servant who is a mission participant → log in → after mission completed → My Missions → add log + attachment (PDF/Word/image).
- **Expected:** Can submit own log once mission is completed; editable 24h; can't see others'.
- **Req:** Owner clarification (participant logs feature).
- **Validation:** ✅ verified end-to-end last session.

### E7. Resident in-territory — optional mission log (not all residents)
- **Steps:** Log in as a resident whose country covers a completed mission → add a log (optional). Another resident does NOT.
- **Expected:** Resident can add a log if mission is in their territory; no "missed log" alert for residents.
- **Req:** Owner clarification.
- **Validation:** ✅ resident-in-scope can log; reminders only for selected priest/servant participants.

### E8. Whoever is responsible logs each form
- **Steps:** For each of the 8 forms, log in as a role allowed to submit it and submit once.
- **Expected:** Submissions appear in Logs & Reports and feed the dashboard (scope-limited per role).
- **Req:** §6 "Filled by" matrix.
- **Validation:** ✅ FORM_SUBMITTERS matches the doc's "Filled by" column exactly.

---

## F. Cross-cutting checks

### F1. Dashboard/logs/reports scoping by role
- **Expected:** admin/team_member = all; resident/priest = country; teacher/principal = own school; follow-up hidden from principals; teacher sees only own submissions.
- **Req:** §3/§8/§9.
- **Validation:** ✅ dashboard + logs + reports all scope-filtered; follow_up principal-hidden; teacher own-submissions.

### F2. Global search respects role
- **Expected:** teacher → students of own school, no staff; principal → own-school staff + students; resident/priest → staff (incl. each other) across their country; viewer → none; admin → all.
- **Req:** §9 search "limited to what the user may see".
- **Validation:** ✅ (after country-scope fix) search People matches schoolId-in-scope OR priestCountryId-in-country.

### F3. Per-tab role manual
- **Expected:** each tab shows a "what you can do here" card tailored to the role.
- **Validation:** ✅ SectionGuide driven by the capability map.

---

## STATUS OF DEVIATIONS / GAPS (after fixes)

1. **Public page replaced by login-gate** (C4) — **agreed deviation** (owner: everything gated, login is the landing page). The spec's logged-out public page (3 news titles) is intentionally not present.
2. **Teacher "login only if a flag is on"** (§3) — **intentionally left open** (owner): flagless teachers can still log in; flags gate form submission only.
3. **Phone required + country format for priest/resident/servant** (§2) — ✅ **FIXED**: backend enforces required + validates/normalizes against the country's phone code (e.g. +233); person forms mark Phone required.
4. **"Exactly 1 principal" per school** (§2) — ✅ **FIXED**: creating/assigning a 2nd principal to a school is rejected (409).
5. **Country default language** (§2/§5) — ✅ **FIXED**: Country has a Default language (EN/FR) + phone code; on login the user's country language becomes their UI default (unless they picked one manually). *Per-post language tag (§7) remains minor/optional — news still saves without an explicit tag.*
6. **Teacher "insert timetable"** — per spec a teacher CANNOT upload a timetable (resident/priest/admin do; teacher views). Teacher **can take attendance** (timetable-driven). Test steps reflect this.
7. **Attendance** is implemented though the spec lists it as "later"; it works and is role/scope gated.

Everything else in the plan is implemented and matches the requirements.
