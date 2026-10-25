# Tasks — Scope-Constrained People & Roles

- [ ] 1. Add `jobDescription` column to `Person` (schema)
  - Create `flame-cloudflare/alters-people.sql` with a guarded
    `ALTER TABLE Person ADD COLUMN jobDescription TEXT;`
  - Apply it on the remote D1 (`wrangler d1 execute flame-db --remote`).
  - _Requirements: 2_

- [ ] 2. Server: creation validation for people (`POST /api/people`)
  - In `index.js`, extend the people POST to require `schoolId` when
    `position` is Teacher/Worker, and require `priestCountryId` when
    Resident/Priest; persist `jobDescription`.
  - Return `400` with a clear message on violation.
  - _Requirements: 1.2, 2.2, 3.1, 3.2, 3.3_

- [ ] 3. Server: country-match enforcement on role assignment (`PATCH /api/people/:id`)
  - Add `assertSameCountry(env, person, schoolId)` helper.
  - When a patch sets a school and/or school-role `position`, resolve the
    school's country vs the person's country; reject with `409` on mismatch.
  - For Teacher/Worker/Principal, set `schoolId`; for Resident/Priest keep
    `priestCountryId`.
  - _Requirements: 4.3, 4.4, 4.6, 4.8, 6.3_

- [ ] 4. Server: include `jobDescription` in people reads
  - Add `jobDescription` to the `light=1` select and the full select mapping.
  - _Requirements: 2.5_

- [ ] 5. Server: one-time backfill route
  - Add `POST /api/admin/backfill-people-schools` (admin only): assign a random
    school to every Teacher/Worker with no `schoolId`; idempotent; return count.
  - _Requirements: 5.1, 5.2, 5.3, 5.4_

- [ ] 6. Deploy API + run backfill
  - Robocopy → `wrangler deploy`; then call the backfill once and verify.
  - _Requirements: 5_

- [ ] 7. Client: TeachersAdmin — school required
  - Mark the school select required; block submit with a message when empty.
  - _Requirements: 1.1, 1.2_

- [ ] 8. Client: WorkersAdmin component + Database "Workers" section
  - New `components/admin/WorkersAdmin.jsx`: create (name, required school,
    free-text job description, optional contact/email), list with job
    description + school, edit (incl. job description), delete.
  - Add a "🧑‍🔧 Workers" `Collapsible` to `DatabaseAdmin.jsx` People group.
  - _Requirements: 2.1, 2.3, 2.4, 2.5_

- [ ] 9. Client: SchoolManager People & Roles picker — country-scoped + highlight
  - Fetch `GET /people?light=1&countryId=<school.countryId>` for the picker.
  - Label each option with the person's current role (+ school if elsewhere);
    highlight role-holders in the assigned-people list.
  - Surface the API `409` country-mismatch error inline on assign.
  - Keep roles = Principal/Teacher/Worker/Resident/Priest/Other.
  - _Requirements: 4.1, 4.2, 4.5, 4.7, 6.1, 6.2_

- [ ] 10. Build, verify, deploy client
  - `npm run build`; smoke-test the flows; commit + push (Vercel auto-deploys).
  - Live checks: Teacher/Worker without school blocked; cross-country assign
    blocked; priest selectable for a role in a same-country school; workers list
    shows/edits job description.
  - _Requirements: 1, 2, 3, 4, 6_
