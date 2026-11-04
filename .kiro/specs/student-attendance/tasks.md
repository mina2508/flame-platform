# Student Attendance — Tasks

Derived from design.md. Build order respects data deps (DB → API → UI).

- [ ] 1. DB migration + backfill (`alters-attendance.sql`), applied to remote D1
  - ClassTeacher, Holiday, AttendanceSession, AttendanceRecord tables
  - backfill ClassTeacher from ClassLevel.teacherId
- [ ] 2. API — class↔teacher m2m routes (`/api/classes/:id/teachers`)
- [ ] 3. API — timetable teacher-exists-in-school validation + classId/teacherId
      resolution + UI-builder structured save (extend `timetables.js`)
- [ ] 4. API — holidays CRUD (`holidays.js`)
- [ ] 5. API — attendance roster + submit(lock) + report drill-down (`attendance.js`)
- [ ] 6. Permissions: CAN_MARK/VIEW_ATTENDANCE, CAN_MANAGE_HOLIDAYS
- [ ] 7. Register new routes in `index.js`; deploy worker; verify endpoints live
- [ ] 8. Client — Timetable UI builder + holidays panel (keep CSV) 
- [ ] 9. Client — Attendance checklist (+ offline queue)
- [ ] 10. Client — Attendance reports (drill-down)
- [ ] 11. Add "Attendance" admin tab + nav wiring
- [ ] 12. Build client, push (Vercel), verify live bundle
- [ ] 13. Update docs (FEATURES_AND_DATA_MODEL.md + walkthrough/deck)
