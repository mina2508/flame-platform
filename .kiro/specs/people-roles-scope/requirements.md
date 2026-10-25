# Requirements — Scope-Constrained People & Roles

## Introduction

This feature tightens how **people** are created and assigned to **roles at
schools** in the FLAME admin portal, so that assignments always respect the
country/school hierarchy. It introduces a new **Worker** person type (with a
free-text job description), makes **school mandatory** when creating Teachers and
Workers, keeps **Resident** and **Priest** tied to a **country** only, and makes
the school role picker **scope-aware** (only people in that school's country,
with people who already hold a role highlighted and labelled with that role).

A one-time backfill assigns a random school to any existing Teacher/Worker that
has no school, so the new mandatory rule holds across current data.

Terms:
- **Person**: a record in the People tab (Teacher, Worker, Resident, Priest,
  plus existing Students/Servants/Medical team which are out of scope here).
- **Role at a school**: the `position` a person holds at a specific school
  (Principal, Teacher, Worker, Resident, Priest, Other).
- **Country of a school**: `School.countryId`.
- **A person's country**: for Teacher/Worker = the country of their assigned
  school; for Resident/Priest = their directly-assigned country.

---

## Requirement 1 — Create a Teacher (school mandatory)

**User story:** As an admin, I want creating a Teacher to require a school, so
every teacher is always tied to a school and its country.

### Acceptance Criteria
1. WHEN the admin opens the Teacher create form THEN the system SHALL present a
   required **School** selector.
2. WHEN the admin submits a Teacher without a school THEN the system SHALL reject
   the submission with a validation message and SHALL NOT create the teacher.
3. WHEN a Teacher is created with a school THEN the system SHALL set the person's
   `position` to `Teacher` and `schoolId` to the chosen school.
4. WHEN a Teacher is created THEN the teacher's country SHALL be derived from the
   chosen school's country (no separate country input).
5. WHERE a class is optionally chosen at creation, WHEN the teacher is created
   THEN the system SHALL set that teacher as the class teacher.

---

## Requirement 2 — Create a Worker (school mandatory + job description)

**User story:** As an admin, I want to create a Worker with a free-text job
description, tied to a school, so I can record non-teaching staff and later give
them the Principal role.

### Acceptance Criteria
1. WHEN the admin opens the Worker section in the People tab THEN the system
   SHALL present a create form with **full name**, a required **School**
   selector, and a free-text **job description** field.
2. WHEN the admin submits a Worker without a school THEN the system SHALL reject
   the submission and SHALL NOT create the worker.
3. WHEN a Worker is created THEN the system SHALL set `position` to `Worker`,
   `schoolId` to the chosen school, and store the job description.
4. WHEN the admin edits a Worker in the Workers list THEN the system SHALL allow
   editing the job description (and other basic fields).
5. WHEN the Workers list is shown THEN each worker SHALL display its job
   description and current school.

---

## Requirement 3 — Create a Resident or Priest (country only)

**User story:** As an admin, I want Residents and Priests tied to a country (not
a specific school), so they can serve across schools within that country.

### Acceptance Criteria
1. WHEN the admin creates a **Resident** THEN the system SHALL require a
   **country** and SHALL NOT require a school.
2. WHEN the admin creates a **Priest** THEN the system SHALL require a
   **country** and SHALL NOT require a school.
3. WHEN a Resident or Priest is created THEN the system SHALL store their country
   assignment (`priestCountryId` / residence-country as applicable) and leave
   `schoolId` empty.
4. A Resident or Priest SHALL NOT be "owned" by a single school, but SHALL be
   eligible to be selected for a role at any school within their country
   (see Requirement 4).

---

## Requirement 4 — Assign a role at a school (scope-constrained picker)

**User story:** As an admin, in a school's "People & Roles" panel, I want to pick
a person and give them a role, limited to people in that school's country, with
people who already hold a role clearly marked.

### Acceptance Criteria
1. WHEN the admin opens a school's People & Roles picker THEN the person list
   SHALL contain only people belonging to that school's **country**:
   - Teachers/Workers whose assigned school is in that country, AND
   - Residents/Priests assigned to that country.
2. WHERE a person in the picker already holds a role (at this or another school),
   the system SHALL **highlight** that person and SHALL display their **current
   role** (and school if different).
3. WHEN the admin assigns a person to this school with a role THEN the system
   SHALL set that person's `position` to the chosen role and (for Teacher/Worker)
   SHALL set `schoolId` to this school.
4. IF the selected person's country does not match the school's country THEN the
   system SHALL reject the assignment with a message and SHALL NOT change the
   person.
5. The selectable roles SHALL be: Principal, Teacher, Worker, Resident, Priest,
   Other.
6. WHEN a Worker is assigned the **Principal** role at a school THEN the system
   SHALL set their `position` to `Principal` for that school.
7. A school MAY have more than one person with the **Principal** role.
8. WHEN a Priest or Resident is assigned a role at a school THEN the assignment
   SHALL be allowed only if that school is within the priest's/resident's
   country.

---

## Requirement 5 — One-time backfill of existing people

**User story:** As an admin, I want existing Teachers/Workers with no school to
get a school assigned, so the new mandatory rule is consistent across old data.

### Acceptance Criteria
1. WHEN the backfill runs THEN every existing person with `position` Teacher or
   Worker and no `schoolId` SHALL be assigned a **random existing school**.
2. WHEN assigning the random school THEN the system SHALL prefer a school that
   already has a country, so the derived country is valid.
3. The backfill SHALL be idempotent — running it again SHALL NOT change people
   who already have a school.
4. The backfill SHALL NOT modify Residents or Priests (country-only) or any
   non-Teacher/Worker people.

---

## Requirement 6 — Visibility & consistency

**User story:** As an admin, I want the pickers and lists to reflect these rules
everywhere, so I never see out-of-scope people or create invalid assignments.

### Acceptance Criteria
1. WHEN the admin changes the school in a role picker THEN the person list SHALL
   refresh to that school's country scope.
2. WHEN a person's role/school changes THEN the dependent lists (school people,
   teachers list, workers list) SHALL reflect the change on reload.
3. The server SHALL enforce the same country-match rule as the client, so an API
   call that violates scope SHALL be rejected regardless of the UI.
