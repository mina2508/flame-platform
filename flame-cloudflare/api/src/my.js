// ─────────────────────────────────────────────────────────────────────────
// Personal "My …" views for non-admin staff (teacher / principal / priest /
// resident). Additive, READ-ONLY, and server scope-guarded: these endpoints
// never grant access the user didn't already have — they just collect the
// schools / classes / students / subjects that fall inside the caller's scope
// so the UI can surface personal nav tabs that deep-link into the existing
// (already scope-guarded) detail pages.
//
//   GET /api/my/schools   teacher|principal → their 1 school
//                         priest|resident   → all schools + education centers
//                                             in their country(ies)
//   GET /api/my/classes   teacher   → classes they teach (homeroom ∪ subject
//                                     assignment ∪ timetable slots)
//                         principal → all classes in their school
//                         priest|resident → all classes in their country(ies)
//   GET /api/my/students  teacher   → students in their classes
//                         principal → students in their school
//                         priest|resident → students (incl. center learners)
//                                           across their country(ies)
//   GET /api/my/subjects  teacher ONLY → their assigned class-subjects
// ─────────────────────────────────────────────────────────────────────────
import { all, one } from './db.js';
import { requireAuth } from './auth.js';
import { resolveScope, rolesOf } from './scope.js';
import { schoolSemesters } from './semesters.js';
import { missingGrades } from './academics.js';

const hasAny = (roles, list) => roles.some((r) => list.includes(r));

// Resolve the caller's linked Person (schoolId + priestCountryId) once.
async function myPerson(env, user) {
  const u = await one(env.DB, 'SELECT personId FROM User WHERE id = ?', [user.id]);
  if (!u?.personId) return null;
  return one(env.DB, 'SELECT id, fullName, schoolId, priestCountryId FROM Person WHERE id = ?', [u.personId]);
}

// The set of schoolIds the caller may see, honouring role:
//   teacher/principal → just their person's own school (tight — they don't get
//                       their whole country even if scope would allow it).
//   priest/resident   → every school in their resolved scope (country-wide).
//   (admin/viewer resolve to scope.all and are handled by the caller.)
async function myScopeSchoolIds(env, user, person, roles) {
  const scope = await resolveScope(env, user);
  if (scope.all) {
    const rows = await all(env.DB, 'SELECT id FROM School');
    return new Set(rows.map((r) => r.id));
  }
  if (hasAny(roles, ['priest', 'resident'])) {
    return new Set([...(scope.schoolIds || [])]);
  }
  // teacher / principal: their own school only.
  return new Set(person?.schoolId ? [person.schoolId] : []);
}

// The classIds a TEACHER teaches: homeroom (ClassTeacher) ∪ subject assignment
// (ClassSubjectTeacher → ClassSubject.classId) ∪ timetable slots they appear on
// (TimetableRow.teacherId == personId). All keyed on their Person id.
async function teacherClassIds(env, personId) {
  const ids = new Set();
  const ct = await all(env.DB, 'SELECT classId FROM ClassTeacher WHERE teacherId = ?', [personId]);
  for (const r of ct) if (r.classId) ids.add(r.classId);
  const cst = await all(env.DB,
    `SELECT cs.classId FROM ClassSubjectTeacher cst
       JOIN ClassSubject cs ON cs.id = cst.classSubjectId
      WHERE cst.teacherId = ?`, [personId]);
  for (const r of cst) if (r.classId) ids.add(r.classId);
  const tt = await all(env.DB,
    `SELECT DISTINCT tr.classId FROM TimetableRow tr
       JOIN Timetable t ON t.id = tr.timetableId AND t.active = 1
      WHERE tr.teacherId = ? AND tr.classId IS NOT NULL`, [personId]);
  for (const r of tt) if (r.classId) ids.add(r.classId);
  return ids;
}

const inClause = (ids) => (ids.length ? ids.map(() => '?').join(',') : "'__none__'");

export function registerMy(app) {
  // ── My School(s) ──
  // Home → "Today" overview for people who look after schools (resident,
  // priest, principal): per school — students, today's attendance progress,
  // holiday, current semester and grades missing from ended semesters.
  // ?date=YYYY-MM-DD = the viewer's local today.
  app.get('/api/my/overview', requireAuth(), async (c) => {
    const user = c.get('user');
    const roles = rolesOf(user);
    if (!hasAny(roles, ['resident', 'priest', 'principal', 'team_member'])) return c.json({ schools: [] });
    const qd = String(c.req.query('date') || '');
    const today = /^\d{4}-\d{2}-\d{2}$/.test(qd) ? qd : new Date().toISOString().slice(0, 10);
    const [person, scope] = await Promise.all([myPerson(c.env, user), resolveScope(c.env, user)]);
    let ids;
    if (hasAny(roles, ['priest', 'resident', 'team_member'])) ids = [...(scope.schoolIds || [])];
    else ids = person?.schoolId ? [person.schoolId] : [];
    if (!ids.length) return c.json({ today, schools: [] });
    const rows = await all(c.env.DB,
      `SELECT s.id, s.name, s.kind, s.countryId,
              (SELECT COUNT(*) FROM ClassLevel cl WHERE cl.schoolId = s.id AND cl.active = 1
                 AND EXISTS (SELECT 1 FROM Student st WHERE st.classId = cl.id)) AS classesWithStudents,
              (SELECT COUNT(*) FROM Student st JOIN ClassLevel cl ON cl.id = st.classId WHERE cl.schoolId = s.id) AS studentCount,
              (SELECT COUNT(DISTINCT a.classId) FROM AttendanceSession a WHERE a.schoolId = s.id AND a.sessionDate = ?) AS classesTaken,
              (SELECT h.label FROM Holiday h WHERE h.countryId = s.countryId AND h.startDate <= ? AND h.endDate >= ? LIMIT 1) AS holiday
         FROM School s WHERE s.id IN (${inClause(ids)})
        ORDER BY s.name ASC`, [today, today, today, ...ids]);
    // Schools are independent: build them in parallel (was one after another).
    const out = await Promise.all(rows.map(async (r) => {
      const isCenter = r.kind === 'education_center';
      let semester = null; let missing = 0; let missingSemesterId = null;
      if (!isCenter) {
        const sems = await schoolSemesters(c.env, r.id, today);
        const cur = sems.find((s) => s.status === 'current');
        if (cur) {
          const daysLeft = Math.round((new Date(`${cur.endDate}T00:00:00Z`) - new Date(`${today}T00:00:00Z`)) / 86400000);
          semester = { id: cur.id, name: `${cur.yearName} · ${cur.name}`, endDate: cur.endDate, daysLeft };
        }
        // Grades really missing = semesters that ENDED but aren't finalized.
        const ended = sems.filter((x) => x.status === 'ended');
        const ms = await Promise.all(ended.map((s) => missingGrades(c.env, s.id)));
        ended.forEach((s, i) => { const m = ms[i]; if (m?.total) { missing += m.total; missingSemesterId = missingSemesterId || s.id; } });
      }
      return {
        id: r.id, name: r.name, kind: r.kind || 'school', isCenter,
        studentCount: r.studentCount || 0,
        attendance: { taken: r.classesTaken || 0, total: r.classesWithStudents || 0 },
        holiday: r.holiday || null,
        semester, missingGrades: missing, missingSemesterId,
      };
    }));
    // Schools that need something first: missing grades, then attendance not complete.
    const need = (s) => (s.missingGrades ? 2 : 0) + (!s.holiday && s.attendance.total && s.attendance.taken < s.attendance.total ? 1 : 0);
    out.sort((a, b) => need(b) - need(a) || a.name.localeCompare(b.name));
    return c.json({ today, schools: out });
  });

  app.get('/api/my/schools', requireAuth(), async (c) => {
    const user = c.get('user');
    const roles = rolesOf(user);
    const person = await myPerson(c.env, user);
    const scope = await resolveScope(c.env, user);
    let schoolIds;
    if (scope.all) {
      const rows = await all(c.env.DB, 'SELECT id FROM School');
      schoolIds = new Set(rows.map((r) => r.id));
    } else if (hasAny(roles, ['priest', 'resident'])) {
      schoolIds = new Set([...(scope.schoolIds || [])]);
    } else {
      schoolIds = new Set(person?.schoolId ? [person.schoolId] : []);
    }
    const ids = [...schoolIds];
    if (!ids.length) return c.json({ schools: [], person: person ? { id: person.id, fullName: person.fullName } : null });
    const rows = await all(c.env.DB,
      `SELECT s.id, s.name, s.kind, s.region, s.country, s.countryId,
              (SELECT COUNT(*) FROM ClassLevel WHERE schoolId = s.id AND active = 1) AS classCount,
              (SELECT COUNT(*) FROM Student st JOIN ClassLevel cl ON cl.id = st.classId WHERE cl.schoolId = s.id) AS studentCount,
              ((SELECT COUNT(*) FROM ClassSubjectTeacher cst JOIN ClassSubject cs ON cs.id = cst.classSubjectId JOIN ClassLevel cl ON cl.id = cs.classId WHERE cl.schoolId = s.id AND cst.teacherId = ?)
               + (SELECT COUNT(*) FROM ClassTeacher ct JOIN ClassLevel cl ON cl.id = ct.classId WHERE cl.schoolId = s.id AND ct.teacherId = ?)) AS teachCount
         FROM School s
        WHERE s.id IN (${inClause(ids)})
        ORDER BY s.kind ASC, s.name ASC`, [person?.id || '', person?.id || '', ...ids]);
    return c.json({
      person: person ? { id: person.id, fullName: person.fullName } : null,
      schools: rows.map((r) => ({
        id: r.id, name: r.name, kind: r.kind || 'school',
        isCenter: r.kind === 'education_center',
        region: r.region || null, country: r.country || null,
        classCount: r.classCount || 0, studentCount: r.studentCount || 0,
        teachCount: r.teachCount || 0,
      })),
    });
  });

  // ── My Classes ──
  app.get('/api/my/classes', requireAuth(), async (c) => {
    const user = c.get('user');
    const roles = rolesOf(user);
    const person = await myPerson(c.env, user);
    const scope = await resolveScope(c.env, user);

    let classIds = null; // null => resolve from school set below
    if (!scope.all && hasAny(roles, ['teacher']) && !hasAny(roles, ['principal', 'priest', 'resident'])) {
      // Pure teacher: only the classes they actually teach.
      classIds = person ? [...(await teacherClassIds(c.env, person.id))] : [];
      if (!classIds.length) return c.json({ classes: [], person: person ? { id: person.id, fullName: person.fullName } : null });
    }

    let rows;
    if (classIds) {
      rows = await all(c.env.DB,
        `SELECT cl.id, cl.name, cl.stage, cl.schoolId, s.name AS schoolName, s.kind AS schoolKind,
                s.country AS country, lv.label AS levelLabel,
                (SELECT COUNT(*) FROM Student WHERE classId = cl.id) AS studentCount
           FROM ClassLevel cl
           LEFT JOIN School s ON s.id = cl.schoolId
           LEFT JOIN Level lv ON lv.id = cl.levelId
          WHERE cl.id IN (${inClause(classIds)}) AND cl.active = 1
          ORDER BY s.name ASC, cl."order" ASC, cl.name ASC`, classIds);
    } else {
      // principal (own school) / priest|resident (country) / admin (all).
      const schoolIds = [...(await myScopeSchoolIds(c.env, user, person, roles))];
      if (!schoolIds.length) return c.json({ classes: [], person: person ? { id: person.id, fullName: person.fullName } : null });
      rows = await all(c.env.DB,
        `SELECT cl.id, cl.name, cl.stage, cl.schoolId, s.name AS schoolName, s.kind AS schoolKind,
                s.country AS country, lv.label AS levelLabel,
                (SELECT COUNT(*) FROM Student WHERE classId = cl.id) AS studentCount
           FROM ClassLevel cl
           LEFT JOIN School s ON s.id = cl.schoolId
           LEFT JOIN Level lv ON lv.id = cl.levelId
          WHERE cl.schoolId IN (${inClause(schoolIds)}) AND cl.active = 1
          ORDER BY s.name ASC, cl."order" ASC, cl.name ASC`, schoolIds);
    }
    return c.json({
      person: person ? { id: person.id, fullName: person.fullName } : null,
      classes: rows.map((r) => ({
        id: r.id, name: r.name, stage: r.stage || null, levelLabel: r.levelLabel || null,
        schoolId: r.schoolId, schoolName: r.schoolName || null,
        isCenter: r.schoolKind === 'education_center', country: r.country || null,
        studentCount: r.studentCount || 0,
      })),
    });
  });

  // ── My Students ──
  app.get('/api/my/students', requireAuth(), async (c) => {
    const user = c.get('user');
    const roles = rolesOf(user);
    const person = await myPerson(c.env, user);
    const scope = await resolveScope(c.env, user);

    let classIds = null;
    if (!scope.all && hasAny(roles, ['teacher']) && !hasAny(roles, ['principal', 'priest', 'resident'])) {
      classIds = person ? [...(await teacherClassIds(c.env, person.id))] : [];
      if (!classIds.length) return c.json({ students: [], person: person ? { id: person.id, fullName: person.fullName } : null });
    }

    let rows;
    if (classIds) {
      rows = await all(c.env.DB,
        `SELECT st.id, st.fullName, st.classId, cl.name AS className, cl.schoolId,
                s.name AS schoolName, s.kind AS schoolKind
           FROM Student st
           JOIN ClassLevel cl ON cl.id = st.classId
           LEFT JOIN School s ON s.id = cl.schoolId
          WHERE st.classId IN (${inClause(classIds)})
          ORDER BY s.name ASC, cl.name ASC, st.fullName ASC`, classIds);
    } else {
      const schoolIds = [...(await myScopeSchoolIds(c.env, user, person, roles))];
      if (!schoolIds.length) return c.json({ students: [], person: person ? { id: person.id, fullName: person.fullName } : null });
      rows = await all(c.env.DB,
        `SELECT st.id, st.fullName, st.classId, cl.name AS className, cl.schoolId,
                s.name AS schoolName, s.kind AS schoolKind
           FROM Student st
           JOIN ClassLevel cl ON cl.id = st.classId
           LEFT JOIN School s ON s.id = cl.schoolId
          WHERE cl.schoolId IN (${inClause(schoolIds)})
          ORDER BY s.name ASC, cl.name ASC, st.fullName ASC`, schoolIds);
    }
    return c.json({
      person: person ? { id: person.id, fullName: person.fullName } : null,
      students: rows.map((r) => ({
        id: r.id, fullName: r.fullName, classId: r.classId, className: r.className || null,
        schoolId: r.schoolId, schoolName: r.schoolName || null,
        isCenter: r.schoolKind === 'education_center',
      })),
    });
  });

  // ── My Subjects (teacher only) ──
  app.get('/api/my/subjects', requireAuth(), async (c) => {
    const user = c.get('user');
    const roles = rolesOf(user);
    const person = await myPerson(c.env, user);
    if (!hasAny(roles, ['teacher']) || !person) {
      return c.json({ subjects: [], person: person ? { id: person.id, fullName: person.fullName } : null });
    }
    const rows = await all(c.env.DB,
      `SELECT cs.id AS classSubjectId, cs.classId, sub.name AS subjectName,
              cl.name AS className, cl.schoolId, s.name AS schoolName,
              cu.id AS curriculumId, cu.title AS curriculumTitle, cu.fileUrl AS curriculumUrl,
              sm.name AS semesterName, sm.startDate AS semesterStart, sm.endDate AS semesterEnd, sm.finalizedAt AS semesterFinalizedAt
         FROM ClassSubjectTeacher cst
         JOIN ClassSubject cs ON cs.id = cst.classSubjectId
         LEFT JOIN Semester sm ON sm.id = cs.semesterId
         JOIN Subject sub ON sub.id = cs.subjectId
         LEFT JOIN ClassLevel cl ON cl.id = cs.classId
         LEFT JOIN School s ON s.id = cl.schoolId
         LEFT JOIN Curriculum cu ON cu.id = cs.curriculumId
        WHERE cst.teacherId = ?
        ORDER BY s.name ASC, cl.name ASC, IFNULL(sm.startDate, '') DESC, sub.name ASC`, [person.id]);
    return c.json({
      person: { id: person.id, fullName: person.fullName },
      subjects: rows.map((r) => ({
        classSubjectId: r.classSubjectId, classId: r.classId, subjectName: r.subjectName,
        className: r.className || null, schoolId: r.schoolId, schoolName: r.schoolName || null,
        curriculum: r.curriculumId ? { id: r.curriculumId, title: r.curriculumTitle, fileUrl: r.curriculumUrl || null } : null,
        semester: r.semesterName ? { name: r.semesterName, startDate: r.semesterStart, endDate: r.semesterEnd, finalized: !!r.semesterFinalizedAt } : null,
      })),
    });
  });
}
