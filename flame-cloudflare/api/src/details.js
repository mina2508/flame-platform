// ─────────────────────────────────────────────────────────────────────────
// Detail endpoints for search results / list clicks. Each is scope + role
// aware (requirements §3). Contact details for people are only returned to
// roles allowed to see them; viewers never get people/contacts.
// ─────────────────────────────────────────────────────────────────────────
import { all, one, bools } from './db.js';
import { requireAuth } from './auth.js';
import { resolveScope, rolesOf, canSchool, canSeeContent } from './scope.js';

export function registerDetails(app) {
  // ── Person detail (scope + contact-visibility rules) ──
  app.get('/api/details/person/:id', requireAuth(), async (c) => {
    const user = c.get('user'); const roles = rolesOf(user);
    const p = await one(c.env.DB, 'SELECT * FROM Person WHERE id = ?', [c.req.param('id')]);
    if (!p) return c.json({ error: 'Not found' }, 404);
    // Person = staff (teachers/residents/priests/principals). Visibility per
    // requirements §3 + owner clarifications:
    //   viewer, teacher → No staff   (teachers only see STUDENTS; see /student)
    //   principal       → own school, view only, teachers only (no leadership)
    //   team_member/resident/priest/admin → yes (scope applies)
    const canPeople = roles.includes('admin') || roles.includes('team_member') || roles.includes('resident') || roles.includes('priest') || roles.includes('principal');
    if (!canPeople) return c.json({ error: 'Forbidden' }, 403);
    const scope = await resolveScope(c.env, user);
    // Scope check: a school-bound person must be in the viewer's school scope;
    // a country-bound person (priest/resident, no school) must be in the
    // viewer's country scope. Global roles (admin/viewer) pass. This mirrors the
    // search rule so anything a user can find, they can open.
    if (!scope.all) {
      if (p.schoolId) {
        if (!canSchool(scope, p.schoolId)) return c.json({ error: 'Forbidden' }, 403);
      } else if (p.priestCountryId) {
        if (!scope.countryIds?.has(p.priestCountryId)) return c.json({ error: 'Forbidden' }, 403);
      }
    }
    bools(p, ['isPriest', 'available']);
    // Principal (non-admin): teachers only, not leadership.
    const isPrincipalOnly = roles.includes('principal') && !roles.some((r) => ['admin', 'team_member', 'resident', 'priest'].includes(r));
    if (isPrincipalOnly) {
      const pos = String(p.position || '').toLowerCase();
      if (p.isPriest || /resident|priest|principal/.test(pos)) return c.json({ error: 'Forbidden' }, 403);
    }
    const school = p.schoolId ? await one(c.env.DB, 'SELECT id, name, countryId FROM School WHERE id = ?', [p.schoolId]) : null;
    const country = school?.countryId ? await one(c.env.DB, 'SELECT name FROM Country WHERE id = ?', [school.countryId]) : null;
    const priestCountry = p.priestCountryId ? await one(c.env.DB, 'SELECT name FROM Country WHERE id = ?', [p.priestCountryId]) : null;
    // Everything this person teaches (any position: a resident/priest can teach too).
    const [classesTaught, subjectsTaught, extraSchools, slots] = await Promise.all([
      all(c.env.DB,
        `SELECT cl.id, cl.name, sc.id AS schoolId, sc.name AS schoolName, sc.kind AS schoolKind FROM ClassLevel cl LEFT JOIN School sc ON sc.id = cl.schoolId
          WHERE cl.teacherId = ? OR cl.id IN (SELECT classId FROM ClassTeacher WHERE teacherId = ?) ORDER BY sc.name, cl.name`, [p.id, p.id]),
      all(c.env.DB,
        `SELECT cs.id, su.name AS subject, cl.id AS classId, cl.name AS className, sc.id AS schoolId, sc.name AS schoolName
           FROM ClassSubjectTeacher cst JOIN ClassSubject cs ON cs.id = cst.classSubjectId
           LEFT JOIN Subject su ON su.id = cs.subjectId LEFT JOIN ClassLevel cl ON cl.id = cs.classId LEFT JOIN School sc ON sc.id = cl.schoolId
          WHERE cst.teacherId = ? ORDER BY sc.name, cl.name, su.name`, [p.id]),
      all(c.env.DB, 'SELECT sc.id, sc.name FROM PersonSchool ps JOIN School sc ON sc.id = ps.schoolId WHERE ps.personId = ? ORDER BY sc.name', [p.id]),
      all(c.env.DB,
        `SELECT tr.day, tr.period, tr.startTime, tr.endTime, tr.subject, cl.id AS classId, cl.name AS className, sc.name AS schoolName
           FROM TimetableRow tr JOIN Timetable t ON t.id = tr.timetableId AND t.active = 1
           LEFT JOIN ClassLevel cl ON cl.id = tr.classId LEFT JOIN School sc ON sc.id = t.schoolId
          WHERE tr.teacherId = ? ORDER BY tr.day, tr.period`, [p.id]),
    ]);
    const isPrincipal = !!p.schoolId && (p.position === 'Principal' || p.assignedRole === 'Principal');
    const isTeacher = p.position === 'Teacher' || p.assignedRole === 'Teacher'
      || classesTaught.length > 0 || subjectsTaught.length > 0 || extraSchools.length > 0 || slots.length > 0;
    const teacherFlags = p.position === 'Teacher' ? (await all(c.env.DB, 'SELECT flag FROM TeacherFlag WHERE personId = ?', [p.id])).map((r) => r.flag) : [];
    // "See teachers/students incl. parent contacts" — admin & team/resident/priest
    // (own schools); principal sees own-school people but view-only (we still
    // show contact as the matrix allows for those roles). Keep contact for the
    // roles granted it; principals get it for their own school read-only too.
    const showContact = roles.includes('admin') || roles.includes('team_member') || roles.includes('resident') || roles.includes('priest');
    return c.json({
      id: p.id, fullName: p.fullName, position: p.position || null,
      isPriest: p.isPriest, available: p.available,
      birthdate: p.birthdate || p.dob || null,
      school: school ? { id: school.id, name: school.name } : null,
      country: country?.name || null,
      countryId: school?.countryId || p.priestCountryId || null,
      priestCountry: priestCountry?.name || null,
      priestCountryId: p.priestCountryId || null,
      assignedRole: p.assignedRole || null,
      isPrincipal,
      principalOf: isPrincipal && school ? { id: school.id, name: school.name } : null,
      isTeacher,
      classesTaught,
      subjectsTaught,
      extraSchools,
      timetable: slots,
      teacherFlags,
      contact: showContact ? (p.contact || null) : null,
      email: showContact ? (p.email || null) : null,
      contactHidden: !showContact,
    });
  });

  // ── Student detail (view-only). Teachers see students of their own school;
  //    principals/residents/priests/team/admin too (per scope). Viewers: No. ──
  app.get('/api/details/student/:id', requireAuth(), async (c) => {
    const user = c.get('user'); const roles = rolesOf(user);
    if (roles.includes('viewer') && !roles.some((r) => r !== 'viewer')) return c.json({ error: 'Forbidden' }, 403);
    const s = await one(c.env.DB, 'SELECT * FROM Student WHERE id = ?', [c.req.param('id')]);
    if (!s) return c.json({ error: 'Not found' }, 404);
    const cls = s.classId ? await one(c.env.DB, 'SELECT id, name, schoolId FROM ClassLevel WHERE id = ?', [s.classId]) : null;
    const schoolId = cls?.schoolId || null;
    const scope = await resolveScope(c.env, user);
    if (schoolId && !canSchool(scope, schoolId)) return c.json({ error: 'Forbidden' }, 403);
    const school = schoolId ? await one(c.env.DB, 'SELECT id, name, countryId FROM School WHERE id = ?', [schoolId]) : null;
    const country = school?.countryId ? await one(c.env.DB, 'SELECT id, name FROM Country WHERE id = ?', [school.countryId]) : null;
    // Parent contacts: team_member/resident/priest/admin see them; principal &
    // teacher view the student but not parent contact details.
    const showContact = roles.includes('admin') || roles.includes('team_member') || roles.includes('resident') || roles.includes('priest');
    return c.json({
      id: s.id, fullName: s.fullName,
      class: cls?.name || null, classId: cls?.id || null,
      school: school ? { id: school.id, name: school.name } : null,
      country: country ? { id: country.id, name: country.name } : null,
      birthday: s.birthday ? String(s.birthday).slice(0, 10) : null,
      fatherName: showContact ? (s.fatherName || null) : null,
      fatherContact: showContact ? (s.fatherContact || null) : null,
      motherName: showContact ? (s.motherName || null) : null,
      motherContact: showContact ? (s.motherContact || null) : null,
      contactHidden: !showContact,
    });
  });

  // ── School detail (scope aware) ──
  app.get('/api/details/school/:id', requireAuth(), async (c) => {
    const user = c.get('user');
    const s = await one(c.env.DB, 'SELECT * FROM School WHERE id = ?', [c.req.param('id')]);
    if (!s) return c.json({ error: 'Not found' }, 404);
    const scope = await resolveScope(c.env, user);
    if (!canSchool(scope, s.id)) return c.json({ error: 'Forbidden' }, 403);
    bools(s, ['active']);
    const roles = rolesOf(user);
    const canPeople = roles.includes('admin') || roles.includes('team_member') || roles.includes('resident') || roles.includes('priest') || roles.includes('principal');

    // ── Related entities (hub) — lists are light (id + name) for drill-down. ──
    // All the independent reads run in PARALLEL (was ~10 sequential round trips).
    const [country, classes, teachers, students, countryStaff, missionRows, ttRows, logRow] = await Promise.all([
      s.countryId ? one(c.env.DB, 'SELECT id, name FROM Country WHERE id = ?', [s.countryId]) : null,
      all(c.env.DB, 'SELECT id, name, stage, teacherId, curriculumId FROM ClassLevel WHERE schoolId = ? ORDER BY "order" ASC', [s.id]),
      canPeople ? all(c.env.DB,
        `SELECT id, fullName, position, NULL AS teachesAs FROM Person WHERE schoolId = ? AND position IN ('Teacher','Worker','Principal')
         UNION
         SELECT id, fullName, 'Teacher' AS position, position AS teachesAs FROM Person
          WHERE NOT (IFNULL(schoolId,'') = ? AND position IN ('Teacher','Worker','Principal')) AND (
                id IN (SELECT personId FROM PersonSchool WHERE schoolId = ?)
             OR id IN (SELECT cst.teacherId FROM ClassSubjectTeacher cst JOIN ClassSubject cs ON cs.id = cst.classSubjectId JOIN ClassLevel cl ON cl.id = cs.classId WHERE cl.schoolId = ?)
             OR id IN (SELECT ct.teacherId FROM ClassTeacher ct JOIN ClassLevel cl ON cl.id = ct.classId WHERE cl.schoolId = ?)
             OR id IN (SELECT teacherId FROM ClassLevel WHERE schoolId = ? AND teacherId IS NOT NULL))
         ORDER BY fullName ASC`, [s.id, s.id, s.id, s.id, s.id, s.id]) : [],
      // Only the count: the list is paged via GET /api/schools/:id/students.
      canPeople ? one(c.env.DB, 'SELECT COUNT(*) AS n FROM Student WHERE classId IN (SELECT id FROM ClassLevel WHERE schoolId = ?)', [s.id]) : { n: 0 },
      // Priests/residents of this school's country (country-bound staff).
      (canPeople && s.countryId)
        ? all(c.env.DB, "SELECT id, fullName, position FROM Person WHERE priestCountryId = ? AND position IN ('Priest','Resident') ORDER BY position ASC, fullName ASC", [s.countryId])
        : [],
      // Missions touching this school.
      all(c.env.DB, 'SELECT m.id, m.title, m.status FROM MissionSchool ms JOIN Mission m ON m.id = ms.missionId WHERE ms.schoolId = ? ORDER BY m.createdAt DESC', [s.id]),
      // Active timetables — one per class (per-class model); `timetable` kept for back-compat.
      all(c.env.DB,
        `SELECT t.id, t.version, t.classId, cl.name AS className,
                (SELECT COUNT(*) FROM TimetableRow WHERE timetableId = t.id) AS rowCount
         FROM Timetable t LEFT JOIN ClassLevel cl ON cl.id = t.classId
         WHERE t.schoolId = ? AND t.active = 1 ORDER BY cl.name ASC`, [s.id]),
      // Recent structured logs count (FormSubmission) for this school.
      one(c.env.DB, 'SELECT COUNT(*) AS n FROM FormSubmission WHERE schoolId = ?', [s.id]),
    ]);
    // Attach form flags (morning_assembly / values / activities) to each teacher
    // so the detail page can mark which forms they may fill. One query, grouped.
    if (teachers.length) {
      const flagRows = await all(c.env.DB,
        `SELECT personId, flag FROM TeacherFlag WHERE personId IN (${teachers.map(() => '?').join(',')})`,
        teachers.map((t) => t.id));
      const byPerson = {};
      for (const r of flagRows) (byPerson[r.personId] ||= []).push(r.flag);
      for (const t of teachers) t.teacherFlags = byPerson[t.id] || [];
    }
    const tt = ttRows[0] || null;
    const logCount = logRow?.n || 0;

    return c.json({
      id: s.id, name: s.name,
      kind: s.kind || 'school',
      gradeScaleMax: s.gradeScaleMax ?? null, gradePassMark: s.gradePassMark ?? null,
      country: country?.name || s.country || null, countryId: s.countryId || null,
      city: s.city || null, region: s.region || null, address: s.address || null,
      phone: s.phone || null, email: s.email || null, active: s.active,
      latitude: s.latitude, longitude: s.longitude,
      classes,
      counts: {
        students: students?.n || 0, teachers: teachers.length, classes: classes.length,
        countryStaff: countryStaff.length, missions: missionRows.length, logs: logCount,
      },
      principal: canPeople ? await one(c.env.DB, "SELECT id, fullName, position FROM Person WHERE schoolId = ? AND (position = 'Principal' OR assignedRole = 'Principal') LIMIT 1", [s.id]) : null,
      teachers, students: [], canListStudents: canPeople, countryStaff,
      missions: missionRows,
      timetable: tt ? { id: tt.id, version: tt.version } : null,
      timetables: ttRows.map((t) => ({ id: t.id, version: t.version, classId: t.classId, className: t.className || 'Unassigned', rowCount: t.rowCount })),
      canManage: roles.includes('admin') || roles.includes('resident') || roles.includes('priest'),
    });
  });

  // ── Country detail (hub): schools in it + its priests/residents. ──
  app.get('/api/details/country/:id', requireAuth(), async (c) => {
    const user = c.get('user'); const roles = rolesOf(user);
    const co = await one(c.env.DB, 'SELECT * FROM Country WHERE id = ?', [c.req.param('id')]);
    if (!co) return c.json({ error: 'Not found' }, 404);
    const scope = await resolveScope(c.env, user);
    // Visible if global, or the user's scope touches a school in this country.
    let institutions = await all(c.env.DB, 'SELECT id, name, city, region, kind FROM School WHERE countryId = ? ORDER BY name ASC', [co.id]);
    if (!scope.all) institutions = institutions.filter((s) => canSchool(scope, s.id));
    if (!scope.all && !institutions.length && !scope.countryIds?.has(co.id)) return c.json({ error: 'Forbidden' }, 403);
    // Split real schools from education centers so the hub can list + add each.
    const schools = institutions.filter((s) => s.kind !== 'education_center');
    const centers = institutions.filter((s) => s.kind === 'education_center');
    const canPeople = roles.includes('admin') || roles.includes('team_member') || roles.includes('resident') || roles.includes('priest');
    const staff = canPeople
      ? await all(c.env.DB, "SELECT id, fullName, position FROM Person WHERE priestCountryId = ? AND position IN ('Priest','Resident') ORDER BY position ASC, fullName ASC", [co.id])
      : [];
    return c.json({
      id: co.id, name: co.name, code: co.code || null,
      defaultLanguage: co.defaultLanguage || 'en', phoneCode: co.phoneCode || null,
      counts: { schools: schools.length, centers: centers.length, staff: staff.length },
      schools, centers, staff,
      canManage: roles.includes('admin'),
    });
  });

  // ── Class detail (hub): its school + students. ──
  app.get('/api/details/class/:id', requireAuth(), async (c) => {
    const user = c.get('user'); const roles = rolesOf(user);
    const cls = await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [c.req.param('id')]);
    if (!cls) return c.json({ error: 'Not found' }, 404);
    const scope = await resolveScope(c.env, user);
    if (!canSchool(scope, cls.schoolId)) return c.json({ error: 'Forbidden' }, 403);
    const school = await one(c.env.DB, 'SELECT id, name, countryId FROM School WHERE id = ?', [cls.schoolId]);
    const country = school?.countryId ? await one(c.env.DB, 'SELECT id, name FROM Country WHERE id = ?', [school.countryId]) : null;
    const teacher = cls.teacherId ? await one(c.env.DB, 'SELECT id, fullName FROM Person WHERE id = ?', [cls.teacherId]) : null;
    const canPeople = !(roles.includes('viewer') && !roles.some((r) => r !== 'viewer'));
    const studentCount = canPeople ? ((await one(c.env.DB, 'SELECT COUNT(*) AS n FROM Student WHERE classId = ?', [cls.id]))?.n || 0) : 0;
    const isCenter = school ? (await one(c.env.DB, 'SELECT kind FROM School WHERE id = ?', [school.id]))?.kind === 'education_center' : false;
    // Global level label (schools only).
    const level = cls.levelId ? await one(c.env.DB, 'SELECT id, ordinal, label FROM Level WHERE id = ?', [cls.levelId]) : null;

    // Subjects attached to this class (schools): name + effective per-class
    // config + linked curriculum. Centers have no subjects.
    const subjects = [];
    if (!isCenter) {
      const csRows = await all(c.env.DB, 'SELECT * FROM ClassSubject WHERE classId = ?', [cls.id]);
      for (const cs of csRows) {
        const subj = await one(c.env.DB, 'SELECT * FROM Subject WHERE id = ?', [cs.subjectId]);
        if (!subj) continue;
        const scaleType = cs.scaleType || subj.scaleType || 'percent';
        const curriculum = cs.curriculumId ? await one(c.env.DB, 'SELECT id, title, fileUrl FROM Curriculum WHERE id = ?', [cs.curriculumId]) : null;
        subjects.push({
          id: cs.id, subjectName: subj.name, scaleType,
          maxScore: cs.maxScore ?? subj.maxScore ?? 100,
          passThreshold: cs.passThreshold ?? subj.passThreshold ?? 50,
          weight: cs.weight ?? subj.weight ?? 1,
          affectsPromotion: cs.affectsPromotion === null || cs.affectsPromotion === undefined ? !!subj.affectsPromotion : !!cs.affectsPromotion,
          curriculum: curriculum ? { id: curriculum.id, title: curriculum.title, fileUrl: curriculum.fileUrl } : null,
        });
      }
      subjects.sort((a, b2) => a.subjectName.localeCompare(b2.subjectName));
    }

    // Timetable slots for this class (active timetable), with curriculum per slot.
    let timetable = [];
    {  // schools AND center courses have a per-class timetable
      const tt = await one(c.env.DB, 'SELECT id FROM Timetable WHERE classId = ? AND active = 1 ORDER BY version DESC LIMIT 1', [cls.id]);
      if (tt) {
        const DAY = { 1: 'Monday', 2: 'Tuesday', 3: 'Wednesday', 4: 'Thursday', 5: 'Friday', 6: 'Saturday', 7: 'Sunday' };
        const trs = await all(c.env.DB, 'SELECT * FROM TimetableRow WHERE timetableId = ? ORDER BY day ASC, period ASC', [tt.id]);
        // Map subject name → curriculum for this class (one pass).
        const curMap = {};
        for (const s of subjects) if (s.curriculum) curMap[s.subjectName.toLowerCase()] = s.curriculum;
        timetable = trs.map((r) => ({
          id: r.id, day: r.day, dayName: DAY[r.day] || r.day, period: r.period,
          subject: r.subject, teacherName: r.teacherName || null, teacherId: r.teacherId || null,
          curriculum: r.subject ? (curMap[String(r.subject).toLowerCase()] || null) : null,
        }));
      }
    }

    // Grades summary (schools): latest marks per student/subject (cached %).
    let grades = [];
    if (!isCenter && canPeople) {
      const marks = await all(c.env.DB,
        `SELECT m.studentId, m.classSubjectId, m.pct, m.letter, m.passed, st.fullName AS studentName, sub.name AS subjectName
           FROM Mark m
           JOIN Student st ON st.id = m.studentId
           JOIN ClassSubject cs ON cs.id = m.classSubjectId
           JOIN Subject sub ON sub.id = cs.subjectId
          WHERE m.classId = ?
          ORDER BY st.fullName ASC, sub.name ASC`, [cls.id]).catch(() => []);
      grades = marks;
    }

    return c.json({
      id: cls.id, name: cls.name, stage: cls.stage || null,
      level: level ? { id: level.id, ordinal: level.ordinal, label: level.label } : null,
      isCenter,
      school: school ? { id: school.id, name: school.name } : null,
      country: country ? { id: country.id, name: country.name } : null,
      teacher: teacher ? { id: teacher.id, fullName: teacher.fullName } : null,
      // Center course extras: its one linked curriculum + its grade scale.
      curriculum: cls.curriculumId ? await one(c.env.DB, 'SELECT id, title, fileUrl FROM Curriculum WHERE id = ?', [cls.curriculumId]) : null,
      // All teachers / curricula of a center course (several allowed).
      teachers: await all(c.env.DB,
        `SELECT p.id, p.fullName FROM Person p WHERE p.id = ? OR p.id IN (SELECT teacherId FROM ClassTeacher WHERE classId = ?) ORDER BY p.fullName ASC`,
        [cls.teacherId || '__none__', cls.id]),
      curricula: await all(c.env.DB,
        `SELECT cu.id, cu.title, cu.fileUrl FROM Curriculum cu WHERE cu.id = ? OR cu.id IN (SELECT curriculumId FROM CurriculumClass WHERE classId = ?) ORDER BY cu.title ASC`,
        [cls.curriculumId || '__none__', cls.id]),
      gradeScaleMax: cls.gradeScaleMax ?? null, gradePassMark: cls.gradePassMark ?? null,
      counts: { students: studentCount, subjects: subjects.length, timetable: timetable.length, grades: grades.length },
      students: [], canListStudents: canPeople, subjects, timetable, grades,
      canManage: roles.includes('admin'),
    });
  });

  // ── News detail (auth required + scope-filtered) ──
  app.get('/api/details/news/:id', requireAuth(), async (c) => {
    const n = await one(c.env.DB, 'SELECT * FROM NewsPost WHERE id = ?', [c.req.param('id')]);
    if (!n) return c.json({ error: 'Not found' }, 404);
    const user = c.get('user'); const roles = rolesOf(user);
    const scope = await resolveScope(c.env, user);
    const schoolCountryId = n.schoolId ? (await one(c.env.DB, 'SELECT countryId FROM School WHERE id = ?', [n.schoolId]))?.countryId : null;
    const item = { isPublic: n.isPublic === 1 || n.isPublic === undefined || n.isPublic === null, countryId: n.countryId || null, schoolId: n.schoolId || null, schoolCountryId };
    // Draft posts are never shown here (they live in the review queue).
    if (n.status && n.status !== 'published') return c.json({ error: 'Not found' }, 404);
    if (!canSeeContent(scope, roles, item, null)) return c.json({ error: 'Not found' }, 404);
    const imgRows = await all(c.env.DB, 'SELECT fileUrl FROM NewsImage WHERE newsId = ? ORDER BY "order" ASC', [n.id]);
    const images = imgRows.length ? imgRows.map((r) => r.fileUrl) : [n.localPath || n.imageUrl].filter(Boolean);
    return c.json({
      id: n.id, title: n.title, body: n.body || '', postDate: n.postDate || null,
      images,
      country: n.country || null, language: n.language || null,
    });
  });

  // ── Activity detail (content type — auth required + scope-filtered) ──
  app.get('/api/details/activity/content/:id', requireAuth(), async (c) => {
    const a = await one(c.env.DB, 'SELECT * FROM Activity WHERE id = ?', [c.req.param('id')]);
    if (!a) return c.json({ error: 'Not found' }, 404);
    const user = c.get('user'); const roles = rolesOf(user);
    const scope = await resolveScope(c.env, user);
    const school = a.schoolId ? await one(c.env.DB, 'SELECT id, name, countryId FROM School WHERE id = ?', [a.schoolId]) : null;
    const item = { isPublic: a.public === 1 || a.public === null || a.public === undefined, countryId: a.countryId || null, schoolId: a.schoolId || null, schoolCountryId: school?.countryId || null };
    if (!canSeeContent(scope, roles, item, null)) return c.json({ error: 'Not found' }, 404);
    const country = school?.countryId ? await one(c.env.DB, 'SELECT name FROM Country WHERE id = ?', [school.countryId]) : null;
    const imgRows = await all(c.env.DB, 'SELECT fileUrl FROM ActivityImage WHERE activityId = ? ORDER BY "order" ASC', [a.id]);
    const images = imgRows.length ? imgRows.map((r) => r.fileUrl) : [a.localPath || a.imageUrl].filter(Boolean);
    return c.json({
      kind: 'content', id: a.id, title: a.title || a.caption || 'Activity',
      description: a.summary || a.caption || '', date: a.activityDate || null,
      school: school ? { id: school.id, name: school.name } : null,
      // Only link to the school page when this user may actually open it (same rule as /details/school/:id).
      canViewSchool: !!(school && canSchool(scope, school.id)),
      country: country?.name || null,
      scope: a.scope || null,
      images,
    });
  });

  // ── Activity detail (log form — Slice 2, multiple photos) ──
  app.get('/api/details/activity/log/:id', requireAuth(), async (c) => {
    const user = c.get('user');
    const a = await one(c.env.DB, "SELECT * FROM FormSubmission WHERE id = ? AND formType='activity'", [c.req.param('id')]);
    if (!a) return c.json({ error: 'Not found' }, 404);
    const scope = await resolveScope(c.env, user);
    if (!canSchool(scope, a.schoolId)) return c.json({ error: 'Forbidden' }, 403);
    const school = await one(c.env.DB, 'SELECT id, name FROM School WHERE id = ?', [a.schoolId]);
    const photos = await all(c.env.DB, 'SELECT fileUrl FROM FormPhoto WHERE submissionId = ?', [a.id]);
    const roles = rolesOf(user);
    const canSeeWho = roles.includes('admin') || roles.includes('team_member') || roles.includes('resident') || roles.includes('priest') || roles.includes('principal');
    let loggedBy = null;
    if (canSeeWho && a.loggedById) { const u = await one(c.env.DB, 'SELECT name FROM User WHERE id = ?', [a.loggedById]); loggedBy = u?.name || null; }
    return c.json({
      kind: 'log', id: a.id, title: a.title || 'Activity', description: a.description || '',
      date: a.sessionDate || null, school: school ? { id: school.id, name: school.name } : null,
      canViewSchool: !!school, // canSchool() already passed above
      images: photos.map((p) => p.fileUrl), loggedBy,
    });
  });
}
