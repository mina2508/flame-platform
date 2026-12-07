# FLAME — Full UI Walkthrough Test Plan (refreshed)

Covers **every role** and its features. Each case: **Steps**, **Expected**, **Req/Owner ref**,
**Validation** (✅ implemented / ⚠️ caveat / ❌ gap).

- Client: `https://flame-platform-ppu3.vercel.app` · API: `https://flame-api.flamefunction.workers.dev`
- Admin: credentials held by the project owner (not stored here); export `FLAME_ADMIN_EMAIL` / `FLAME_ADMIN_PASS` for the test scripts
- 7 roles: **admin, viewer, team_member (Servant), resident, priest, principal, teacher**

> Execution: a Playwright UI run drives the real screens, saves a **per-step screenshot** and
> records a **video** of the whole run. (No human-narrated video — the browser recording + the
> step log are the deliverable.)

---

## A. ADMIN — structure, people, content (run the core 3× for 3 schools)

### A1. Login as admin
Steps: open site → Login → admin creds. Expected: lands on Dashboard (Home) with full flat nav + all admin tabs. Req §3/§4. ✅

### A2. Admin tab URL sync
Steps: click People / Countries / Schools / Users / Timetables tabs. Expected: `?tab=<id>` updates in the address bar; back/forward works. ✅ (new)

### A3. Create a Country
Steps: Countries → **+ Add Country** (toggle) → name, code (GH/BI/GA), **default language** (EN/FR), phone code (+233). Expected: saved, listed; Details → opens `/country/:id` hub. Req §2/§5. ✅

### A4. Create a School in that Country
Steps: Schools → **+ Add School** (toggle) → name, country, city/address, map location → save. Expected: school saved; Details → `/school/:id` hub with counts. Req §2. ✅ (1-principal enforced)

### A5. Add Classes to the school
Steps: open the school in Schools → add class grades (KG1, KG2, …). Expected: classes listed under the school. Req §2. ✅

### A6. Create multiple Students (inline modal from school hub)
Steps: open `/school/:id` → Students card → **+ Add student** → modal with **school pre-filled**, pick class, name, birthday, parents → save. Expected: student created in that school/class; list + counts refresh. Req §2/§3. ✅ (new inline modal)

### A7. Create multiple Teachers (inline modal + flags)
Steps: `/school/:id` → Teachers card → **+ Add teacher** → school pre-filled, name, **form flags** (Morning Assembly/Values/Activities) → save. Expected: teacher created with flags. Req §2/§4.7. ✅ (flag write fixed)

### A8. Upload multiple curricula
Steps: Curriculum → **+ New document** → upload PDFs (Curriculum/Values/Formation), assign schools/classes. Expected: listed, expandable, editable/deletable. Req §1/§3. ✅

### A9. Add a Priest and a Resident to each country
Steps: Priests / Residents → **+ Add** → country-bound, **phone required (+country format)**. Expected: saved; phone validated/normalized. Req §2. ✅ (fixed)

### A10. Use a Priest/Resident as a class teacher and as principal
Steps: in the timetable, assign a Priest/Resident of the school's country as a slot teacher; set a priest "Also Principal". Expected: allowed (eligible-teacher rule). Owner clarification. ✅

### A11. Create a NORMAL principal (plain worker) + a worker
Steps: create a Person position Principal (not priest/resident) and a Worker. Expected: saved; 2nd principal for same school **rejected (409)**. Req §2. ✅ (fixed)

### A12. Add Servants (team members) and Medical Team
Steps: FLAME Servants (position Servant) + Medical Team → add several. Expected: saved, available for missions. Req §2. ✅

### A13. Repeat A3–A12 ×3
Expected: ≥3 schools across countries, each with classes/students/teachers. ✅ (no limits)

---

## B. ADMIN — Timetables (per-class model + conflicts + history)

### B1. Build a timetable (UI builder)
Steps: Timetables → Build (UI) → pick school → rows: class, day, period, subject, teacher → Save. Expected: saved into **each class's** timetable; "Saved: N new, M updated"; Saved list shows **🏫 School · Class · N slots**. ✅ (new per-class)

### B2. CSV upload = same model
Steps: Upload CSV → **fixed header field** (`class,day,period,subject,teacher`, read-only, highlighted) + data rows → Validate → Save. Expected: merges into same per-class timetables; same class+day+period **updates**; no "Save anyway". ✅ (new)

### B3. Timetable detail page (view + edit rows)
Steps: open `/timetable/:id` (from school hub or Saved list View) → shows School · Class, slots, **Added date (weekday)** per row; **+ Add row / Edit / Delete** inline. Expected: rows editable in place; newly added row **highlighted**. ✅ (new)

### B4. Conflict — same teacher, two classes, same day+period
Steps: add/build a slot putting the same teacher in a different class at the same day+period. Expected: **confirm dialog** ("… already teaching … at this day & period"); Proceed keeps the old entry as **history**. Tested in all 3 paths (inline, builder, CSV). ✅ (new)

### B5. Conflict — replace a class's existing slot
Steps: save a different teacher/subject for a class slot that's already filled. Expected: confirm to **replace**; previous value archived to **history**. ✅ (new)

### B6. History panel
Steps: timetable detail → **Show history**. Expected: lists overwritten/replaced/deleted rows with reason + archived date. ✅ (new)

### B7. Deleted-teacher highlight
Steps: delete a teacher who is on a timetable row → reopen the timetable. Expected: the row keeps the **snapshot name** shown in red with a **"deleted"** badge (no dead link). ✅ (new)

### B8. Holidays block attendance
Steps: Timetables → Holidays → add a country holiday range. Expected: attendance can't be submitted on those dates. Req §13. ✅

---

## C. ADMIN — Missions & Content

### C1. Create 3 missions — completed / pending / expected
Steps: Missions → create 3 (one per status) with schools + participants (**priests/servants + medical team only**, not residents) + medical team. Expected: saved with correct status. Req §6 + owner. ✅

### C2. Mission visibility by role
Expected: admin + team_member → all; resident/priest → their country; teacher/principal/viewer → none. Create/edit = admin only. ✅

### C3. Post News — public
Steps: News → **+ New** → publish public. Expected: visible to all logged-in users. Req §7. ✅

### C4. Post News/Activity scoped to country / school
Steps: **+ New** → link country and/or school, public OFF. Expected: only users in that scope (+ admin/team) see it. Owner scoping. ✅

### C5. Edit News/Activity from detail page
Steps: open item → Edit → modal → save. Expected: change persists. ✅

---

## D. USERS — creation, scope auto-derive, first login, reset

### D1. Create users for teacher & priest (link to person)
Steps: Users → **+ Add User** (toggle) → role teacher/priest → **link existing person or create new**. Expected: for person-linked roles the **scope is auto-derived** from the person's school/country (no manual country/school pickers); temp password shown or emailed. Req §4 + owner. ✅ (new auto-scope)

### D2. NewPerson modal shows both school + country
Steps: create-new person for a priest/resident. Expected: both School and Country selectors present (required one marked *), school auto-fills its country. ✅ (new)

### D3. First login → must change password
Steps: log in as new user with temp password. Expected: forced password change. Req §4.4. ✅

### D4. Forgot password (email users)
Steps: forgot-password with an email account. Expected: reset link if email configured. Req §4.5. ✅

### D5. Create users for the servants in the missions
Steps: Users → role team_member → link the servant persons used in C1 missions. Expected: created + scoped. ✅

---

## E. PER-ROLE — log in as each and exercise features

### E1. TEACHER (flagged)
- Post logs: Log a Form → can submit **only** flagged forms (Morning Assembly/Values/Activities); blocked on Formation/FollowUp/Medical/Visitation. Req §3/§6. ✅
- Timetable: **read-only** — teacher **cannot** build/upload (spec §4). ✅ *(your original "teacher inserts timetable" → per spec they can't; confirmed read-only.)*
- **My Timetable**: navbar link → own calendar (Period · Class · Subject · School) grouped by day. ✅ (new)
- Attendance: Attendance → class/period/date (working, non-holiday) → mark → submit → **locked**. ✅
- Search: sees **students** of own school, **no** staff. ✅

### E2. PRINCIPAL (normal)
- Classroom Visitation: can fill it + attendance. Req §6. ✅
- Cannot: post news, fill assembly/values/activity/formation/medical/followup (Follow-Up hidden). ✅
- My Timetable: visible (principal teaches). ✅
- Search: own-school staff + students. ✅

### E3. RESIDENT
- Full own-scope: manage teachers/students, **upload/build timetable**, post news/activities, fill all forms except Visitation, reports. Req §3/§4. ✅
- Missions: sees missions in their country; can add an **optional** mission log if in-territory (not mandatory, no missed-log alert). ✅
- Search: staff (incl. priests/residents) across their country. ✅

### E4. PRIEST
- Same matrix as resident (own country scope); participant mission logs. ✅

### E5. TEAM MEMBER (Servant) — mission participant
- My Missions → after mission **completed** → add own log + attachment (PDF/Word/image); editable 24h; can't see others' logs; **missed-log alert** if not submitted. Owner feature. ✅

### E6. VIEWER
- Read-only browse of public content; **no** people/students/staff; search returns none. Req §3. ✅

### E7. Responsible-person logs each of the 8 forms
Steps: for each form, log in as a role allowed to submit it and submit once. Expected: appears in Logs & Reports; feeds dashboard (scope-limited). Req §6 matrix. ✅

---

## G. FRENCH / LANGUAGE (i18n)

### G1. Manual language toggle (EN ⇄ FR)
Steps: on the Login screen and inside the app, click the **FR/EN** toggle. Expected: UI strings switch language (login card, nav, buttons); the choice persists (`flame_lang_manual`). Req §5. ✅

### G2. Login screen in French
Steps: set toggle to FR on the Login page. Expected: "Bienvenue", "Nom d'utilisateur ou e-mail", "Mot de passe", "Se connecter", "Mot de passe oublié ?", "Postuler à FLAME", hero text in French. Req §5. ✅

### G3. Country default language drives UI on login
Steps: set a Country's **default language = French (FR)**; create a user scoped to that country (priest/resident/teacher) who has NOT manually chosen a language → log in. Expected: app defaults to **French** automatically (unless the user previously picked a language manually). Req §2/§5. ✅ (applyDefaultLanguage on login/auth-me)

### G4. Manual choice overrides country default
Steps: that French-country user manually switches to EN. Expected: EN persists on next login (manual choice respected over country default). ✅

### G5. Admin defaults to English
Steps: log in as admin. Expected: UI defaults to English (admins → 'en'). ✅

### G6. French in a scenario end-to-end
Steps: create "QA France" country (default FR) + a school + a priest user in it → log in as that priest → confirm nav/buttons/section-guide render in French → post a news item → log a form. Expected: all flows work with the French UI. ✅

---

## F. CROSS-CUTTING

### F1. Dashboard/logs/reports scoping
admin/team_member = all; resident/priest = country; teacher/principal = own school; follow-up hidden from principals; teacher sees only own submissions. Req §3/§8/§9. ✅

### F2. Global search respects role (see per-role rows). ✅

### F3. Per-tab role manual (SectionGuide card per tab/role). ✅

### F4. Stale-list refresh — delete on a detail page → list updates on return (no manual refresh). ✅ (new)

---

## AGREED DEVIATIONS (not bugs)
1. **Login is the landing page** — everything gated (owner). The spec's logged-out public page (3 news titles) is intentionally replaced.
2. **Teacher login not flag-gated** — flagless teachers can still log in; flags gate **form submission** only (owner).
3. **Teacher cannot upload timetable** — spec §4; teacher views read-only and takes attendance.
4. **Attendance** implemented though spec lists it "later" — role/scope/holiday gated.
5. **Timetable start/end times removed** — period is the slot key; attendance reads the per-class timetable.

Everything else is implemented and matches the requirements.
