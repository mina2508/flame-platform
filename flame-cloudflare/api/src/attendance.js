// ─────────────────────────────────────────────────────────────────────────
// Student Attendance (spec: student-attendance).
// Per-student, per-timetable-period, per-day. Roster checklist → one locked
// AttendanceSession per (class, period, date) with one AttendanceRecord per
// student. Expected sessions derive from the active timetable on working,
// non-holiday days. Reports drill down all → country → school → class → student.
//
// Scope: teacher/principal → own school; priest/resident → own country; admin all.
// ─────────────────────────────────────────────────────────────────────────
import { all, one, run, insert, update, uuid, nowIso } from './db.js';
import { requireAuth } from './auth.js';
import { resolveScope, canSchool, rolesOf } from './scope.js';
import { semesterGate } from './semesters.js';
import { classRoster, JOINED_SQL } from './roster.js';
import {
  CAN_MARK_ATTENDANCE, CAN_VIEW_ATTENDANCE,
  canRecordTeamAttendance,
} from './permissions.js';

const hasAny = (roles, list) => roles.some((r) => list.includes(r));
const STATUSES = ['present', 'absent', 'late', 'excused'];
const REASONS = ['sick', 'unknown', 'other'];

// role-based-views Req 9: read the Coordinator flag for the authenticated user
// from the User row (authoritative over a possibly-stale JWT). Returns a boolean.
// Admins don't need the flag, so we skip the lookup for them.
async function teamCoordinatorFlag(db, user) {
  if (!user?.id) return false;
  try {
    const row = await one(db, 'SELECT coordinator FROM User WHERE id = ?', [user.id]);
    return !!(row && row.coordinator);
  } catch {
    // If the column/row is missing (pre-migration), treat as not a coordinator.
    return false;
  }
}

// Team-member attendance uses a narrower status set than student attendance
// (present | absent | excused) — see TeamMemberAttendance.status default in
// alters-platform-v2.sql (platform-enhancements-v2, Req 20).
const TEAM_STATUSES = ['present', 'absent', 'excused'];

// Validate 'YYYY-MM-DD'. Team-member attendance is recorded at a daily cadence
// (Req 20.2), so a submission carries exactly a calendar date.
function isValidDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

// Admin-only gate for the audited unlock/correction path. Only the `admin`
// role may write to a locked session's records (via unlock → correct); every
// other role (teacher/principal/resident/priest/viewer) is treated as a
// non-admin for the purposes of locked-session immutability.
export function isAdmin(user) {
  return rolesOf(user).includes('admin');
}

// Locked-session immutability guard (req 8.1 / 8.2). A session is considered
// locked while `locked = 1` and it has not been unlocked by an admin
// (`unlocked = 1`). While a session is locked, any attempt to write its
// AttendanceRecord rows by a non-admin is rejected; the only path to change a
// locked session's records is for an admin to unlock it first (tasks 5.2/5.3).
// Returns `null` when the write is allowed, or `{ error, status }` to reject.
export function recordWriteBlock(session, user) {
  if (!session) return null;                 // no session yet → nothing to lock
  const locked = Number(session.locked) === 1 && Number(session.unlocked) !== 1;
  if (!locked) return null;                  // open (or admin-unlocked) → writable
  if (isAdmin(user)) return null;            // admin may change via the audited path
  return { error: 'Locked. Ask an admin to unlock.', status: 403 };
}

// D1/SQLite surfaces a duplicate against a UNIQUE (partial) index as an error
// whose message contains "UNIQUE constraint failed". Used to turn a duplicate
// attendance-session insert into a 409 rather than a 500.
function isUniqueViolation(err) {
  const msg = String(err?.message || err || '');
  return /UNIQUE constraint failed|SQLITE_CONSTRAINT/i.test(msg);
}

// weekday 1..7 (Mon..Sun) for a 'YYYY-MM-DD' date (UTC-safe).
function weekday(dateStr) {
  const d = new Date(dateStr + 'T00:00:00Z');
  const js = d.getUTCDay(); // 0=Sun..6=Sat
  return js === 0 ? 7 : js;
}
function dateInRange(d, start, end) { return d >= start && d <= end; }

// Weekdays (1=Mon..7=Sun) a class meets, from its own `schedule` (education
// centers) or the school's workingDays fallback. 'weekday'→Mon-Fri,
// 'weekend'→Sat-Sun, or an explicit comma day-list like '1,3,5'.
function scheduleDays(cls, school) {
  const raw = (cls?.schedule || '').trim().toLowerCase();
  if (raw === 'weekday' || raw === 'weekdays') return [1, 2, 3, 4, 5];
  if (raw === 'weekend' || raw === 'weekends') return [6, 7];
  if (/^\d(\s*,\s*\d)*$/.test(raw)) return raw.split(',').map((n) => Number(n.trim()));
  return String(school?.workingDays || '1,2,3,4,5').split(',').map((n) => Number(n.trim()));
}

// ─── Attendance model (inverted): schools record once per day per class;
// education centers record per period. `resolveMode` picks the operating mode
// from the institution `kind`; `coercePeriod` normalizes the stored period so
// schools always carry NULL and centers always carry a numeric period.

// Returns 'day' for schools (kind !== 'education_center') and 'period' for
// education centers. Defaults to 'day' when the school/kind is unknown.
export function resolveMode(cls, school) {
  return school?.kind === 'education_center' ? 'period' : 'day';
}

// Coerce the submitted/queried period to the shape required by the mode:
//   schools → NULL (per-day); centers → a numeric period (per-period).
// Returns NaN for centers when the period is missing/non-numeric so callers
// can reject with a 422 ("centers record attendance per period").
export function coercePeriod(mode, period) {
  if (mode === 'day') return null;
  if (period == null || period === '') return NaN;
  return Number(period);
}

// ─── Per-session center attendance (platform-enhancements-v2, Req 5) ───────
// Centers record attendance against a specific Session of a Class_Group. A
// session is identified by an ordinal `sessionNo` within (classId, sessionDate)
// and persisted on AttendanceSession.sessionNo. Uniqueness of one submission
// per (classId, sessionDate, sessionNo) is enforced by the partial unique index
// uq_att_center_session (WHERE sessionNo IS NOT NULL).

// Parse a session identifier (the `session`/`sessionNo` input) into a positive
// integer ordinal, or return null when it is missing / not a positive integer.
// A center attendance operation REQUIRES a session (Req 5.2); callers reject
// with a 422 when this returns null in session mode.
export function coerceSessionNo(session) {
  if (session == null || session === '') return null;
  const n = Number(session);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

// Validate a per-session center attendance submission's required keys (Req 5.2:
// a Class_Group AND a Session are both required before records are accepted).
// Returns `null` when valid, else `{ error, status }` describing the rejection.
// `sessionNo` must already be the coerced ordinal (see coerceSessionNo).
export function validateSessionSubmission({ classId, sessionDate, sessionNo, records }) {
  if (!classId) return { error: 'A class group is required.', status: 422 };
  if (sessionNo == null) return { error: 'A session is required.', status: 422 };
  if (!sessionDate) return { error: 'sessionDate is required.', status: 400 };
  if (!Array.isArray(records)) return { error: 'records[] is required.', status: 400 };
  return null;
}

// Is a given 'YYYY-MM-DD' a holiday for the country? (inclusive ranges)
async function isHoliday(env, countryId, dateStr) {
  if (!countryId) return false;
  const h = await one(env.DB,
    'SELECT id FROM Holiday WHERE countryId = ? AND startDate <= ? AND endDate >= ? LIMIT 1',
    [countryId, dateStr, dateStr]);
  return !!h;
}

// The holiday covering a date for a country, or null: { label, startDate, endDate }.
async function holidayOn(env, countryId, dateStr) {
  if (!countryId || !dateStr) return null;
  return one(env.DB,
    'SELECT label, startDate, endDate FROM Holiday WHERE countryId = ? AND startDate <= ? AND endDate >= ? LIMIT 1',
    [countryId, dateStr, dateStr]);
}


// Active-timetable slots of a class/course: [{ day (1=Mon..7=Sun), period, startTime, endTime, subject }].
async function courseSlots(env, classId) {
  const tt = await one(env.DB, 'SELECT id FROM Timetable WHERE classId = ? AND active = 1 ORDER BY version DESC LIMIT 1', [classId]);
  if (!tt) return [];
  return all(env.DB, 'SELECT day, period, startTime, endTime, subject, teacherId, teacherName FROM TimetableRow WHERE timetableId = ? ORDER BY day ASC, period ASC, teacherName ASC', [tt.id]);
}
// A user who is ONLY a teacher takes attendance for their own sessions: returns
// their Person id (else null = may pick any teacher/session).
async function teacherOnlyPersonId(env, user) {
  const roles = rolesOf(user);
  if (!roles.includes('teacher')) return null;
  if (roles.some((r) => ['admin', 'team_member', 'resident', 'priest', 'principal'].includes(r))) return null;
  const u = await one(env.DB, 'SELECT personId FROM User WHERE id = ?', [user.id]);
  return u?.personId || '__no_person__';
}
// Classes a teacher-only user teaches: a subject (ClassSubjectTeacher), a course
// (ClassTeacher) or a timetable slot. Others are not limited (returns null).
async function taughtClassIds(env, user) {
  const pid = await teacherOnlyPersonId(env, user);
  if (!pid) return null;
  const rows = await all(env.DB,
    `SELECT cs.classId AS id FROM ClassSubjectTeacher cst JOIN ClassSubject cs ON cs.id = cst.classSubjectId WHERE cst.teacherId = ?1
     UNION SELECT ct.classId FROM ClassTeacher ct WHERE ct.teacherId = ?1
     UNION SELECT COALESCE(r.classId, t.classId) FROM TimetableRow r JOIN Timetable t ON t.id = r.timetableId WHERE r.teacherId = ?1 AND t.active = 1`, [pid]);
  return new Set(rows.map((r) => r.id));
}
const NOT_YOUR_CLASS = "You don't teach this class, so you can't take its attendance.";
// ISO weekday (1=Mon..7=Sun) of a YYYY-MM-DD date.
function isoWeekday(d) {
  const [y, m, dd] = String(d).slice(0, 10).split('-').map(Number);
  const js = new Date(Date.UTC(y, m - 1, dd)).getUTCDay();
  return js === 0 ? 7 : js;
}

export function registerAttendance(app) {
  // ── Roster for a class+date (schools) or class+period+date (centers). ──
  // Inverted model: schools record once per day (period omitted → keyed by
  // (classId, sessionDate)); education centers record per period (period
  // REQUIRED → keyed by (classId, period, sessionDate) and prefilled from the
  // matching center TimetableRow for (day, period)). If a session already
  // exists it is returned locked / read-only.
  app.get('/api/attendance/roster', requireAuth(), async (c) => {
    const user = c.get('user');
    if (!hasAny(rolesOf(user), CAN_MARK_ATTENDANCE)) return c.json({ error: 'Not allowed' }, 403);
    const scope = await resolveScope(c.env, user);
    const classId = c.req.query('classId');
    const date = c.req.query('date');
    if (!classId || !date) return c.json({ error: 'classId and date are required' }, 400);

    const cls = await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [classId]);
    if (!cls) return c.json({ error: 'Class not found' }, 404);
    if (!canSchool(scope, cls.schoolId)) return c.json({ error: 'Outside your scope' }, 403);

    { const mine = await taughtClassIds(c.env, user); if (mine && !mine.has(classId)) return c.json({ error: NOT_YOUR_CLASS }, 403); }

    const school = await one(c.env.DB, 'SELECT * FROM School WHERE id = ?', [cls.schoolId]);

    // A holiday for the institution's country: no attendance can be taken.
    const hol = await holidayOn(c.env, school?.countryId, date);
    if (hol) {
      return c.json({ holiday: { label: hol.label || 'Holiday', startDate: hol.startDate, endDate: hol.endDate }, locked: false, students: [] });
    }

    // Schools: attendance belongs to the semester covering the date.
    const gate = await semesterGate(c.env, school, date);
    const semInfo = gate.semester ? { id: gate.semester.id, name: gate.semester.name, yearName: gate.semester.yearName, startDate: gate.semester.startDate, endDate: gate.semester.endDate, finalized: !!gate.semester.finalizedAt } : null;
    if (gate.error && gate.reason === 'outside') {
      return c.json({ semesterBlock: { reason: 'outside', message: gate.error }, locked: false, students: [] });
    }

    // ── Per-session center roster (platform-enhancements-v2, Req 5). ──
    // When a `session` ordinal is supplied, serve the per-session center roster
    // keyed on (classId, sessionDate, sessionNo). This is additive and does not
    // touch the school per-day / center per-period paths below (which key on
    // period and leave sessionNo NULL). A missing/invalid session ordinal is
    // rejected with 422 (Req 5.2: a Session is required).
    const sessionRaw = c.req.query('session');
    if (sessionRaw != null && sessionRaw !== '') {
      const sessionNo = coerceSessionNo(sessionRaw);
      if (sessionNo == null) {
        return c.json({ error: 'A valid session is required.' }, 422);
      }
      // Parallel sessions: the same course/period can run with several teachers;
      // each teacher's session lists that teacher's learners (plus learners
      // with no teacher chosen yet).
      const me = await teacherOnlyPersonId(c.env, user);
      const teacherId = me || c.req.query('teacherId') || null;
      const sess = await one(c.env.DB,
        "SELECT * FROM AttendanceSession WHERE classId = ? AND sessionDate = ? AND sessionNo = ? AND COALESCE(teacherId, '') = ? LIMIT 1",
        [classId, date, sessionNo, teacherId || '']);
      const learners = teacherId
        ? await all(c.env.DB,
          `SELECT id AS studentId, fullName, courseTeacherId FROM Student WHERE classId = ? AND (courseTeacherId = ? OR courseTeacherId IS NULL) AND ${JOINED_SQL('Student')} <= ? ORDER BY fullName ASC`, [classId, teacherId, date])
        : await all(c.env.DB,
          `SELECT id AS studentId, fullName, courseTeacherId FROM Student WHERE classId = ? AND ${JOINED_SQL('Student')} <= ? ORDER BY fullName ASC`, [classId, date]);
      if (sess) {
        const recs = await all(c.env.DB,
          'SELECT studentId, status, reason, reasonText FROM AttendanceRecord WHERE sessionId = ?', [sess.id]);
        const byStudent = Object.fromEntries(recs.map((r) => [r.studentId, r]));
        return c.json({
          locked: true,
          session: { ...sess, locked: true },
          sessionNo,
          students: learners.map((s) => ({ ...s, ...(byStudent[s.studentId] || {}) })),
        });
      }
      return c.json({ locked: false, session: null, sessionNo, students: learners });
    }

    // Pick the operating mode from the institution kind, then normalize the
    // period to the shape that mode requires (schools → NULL; centers → number).
    const mode = resolveMode(cls, school);
    const period = coercePeriod(mode, c.req.query('period'));
    if (mode === 'period' && Number.isNaN(period)) {
      return c.json({ error: 'Centers record attendance per period — pick a period.' }, 422);
    }

    // Centers prefill from the matching center timetable row for (day, period).
    // Timetables are PER (school, class): prefer this class's own active
    // timetable, falling back to a legacy school-wide one so older data still
    // prefills. Schools (per-day) carry no period, so no row is looked up.
    const day = weekday(date);
    let row = null;
    if (mode === 'period') {
      const tt = await one(c.env.DB,
        'SELECT * FROM Timetable WHERE schoolId = ? AND active = 1 AND classId = ? ORDER BY version DESC LIMIT 1',
        [cls.schoolId, classId])
        || await one(c.env.DB,
        'SELECT * FROM Timetable WHERE schoolId = ? AND active = 1 ORDER BY version DESC LIMIT 1',
        [cls.schoolId]);
      if (tt) {
        row = await one(c.env.DB,
          'SELECT * FROM TimetableRow WHERE timetableId = ? AND classId = ? AND day = ? AND period = ? LIMIT 1',
          [tt.id, classId, day, period]);
      }
    }

    // Already-submitted session for this key? (schools: period IS NULL)
    const session = await one(c.env.DB,
      'SELECT * FROM AttendanceSession WHERE classId = ? AND period IS ? AND sessionDate = ? LIMIT 1',
      [classId, period, date]);

    // Who was in this class on that date (joining date; past years → that year's class).
    const students = (await classRoster(c.env, cls, { date })).map((s) => ({ studentId: s.studentId, fullName: s.fullName, joinedDate: s.joinedDate }));

    if (session) {
      const recs = await all(c.env.DB, 'SELECT studentId, status, reason, reasonText FROM AttendanceRecord WHERE sessionId = ?', [session.id]);
      const byStudent = Object.fromEntries(recs.map((r) => [r.studentId, r]));
      return c.json({
        locked: true,
        session: { ...session, locked: true },
        timetableRow: row,
        semester: semInfo,
        students: students.map((s) => ({ ...s, ...(byStudent[s.studentId] || {}) })),
      });
    }

    if (gate.error && gate.reason === 'finalized') {
      return c.json({ semesterBlock: { reason: 'finalized', message: gate.error }, semester: semInfo, locked: false, students: [] });
    }
    return c.json({ locked: false, session: null, timetableRow: row, semester: semInfo, students });
  });

  // ── Submit a session (bulk) — creates + LOCKS it. ──
  // Inverted model (per-mode guards):
  //   Schools → once per day per class. A non-null period is rejected with 422
  //             ("once per day"); the session is stored with period=NULL and
  //             locked=1. Any teacher assigned to the school with mark-attendance
  //             permission may submit when no session yet exists.
  //   Centers → once per (day, period). A missing period is rejected with 422
  //             ("per period"); the session is stored with that numeric period
  //             and locked=1.
  // Duplicate (class, day[, period]) → 409 via the partial unique indexes
  // uq_att_school_day / uq_att_center_period. Outside-scope submitter → 403.
  // The course's weekly sessions from its active timetable (used by center attendance).
  app.get('/api/classes/:id/schedule', requireAuth(), async (c) => {
    const scope = await resolveScope(c.env, c.get('user'));
    const cls = await one(c.env.DB, 'SELECT schoolId FROM ClassLevel WHERE id = ?', [c.req.param('id')]);
    if (!cls) return c.json({ error: 'Class not found' }, 404);
    if (!canSchool(scope, cls.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    return c.json(await courseSlots(c.env, c.req.param('id')));
  });

  // Courses + sessions the signed-in TEACHER teaches (center attendance
  // defaults to these; teachers can't pick other teachers' sessions).
  // Which classes this user may take attendance for: { all: true } or { classIds }.
  app.get('/api/attendance/my-classes', requireAuth(), async (c) => {
    const mine = await taughtClassIds(c.env, c.get('user'));
    return c.json(mine ? { all: false, classIds: [...mine] } : { all: true });
  });
  app.get('/api/attendance/my-sessions', requireAuth(), async (c) => {
    const me = await teacherOnlyPersonId(c.env, c.get('user'));
    if (!me) return c.json({ teacherOnly: false, personId: null, courses: [] });
    const rows = await all(c.env.DB,
      `SELECT tr.classId, cl.name AS className, cl.schoolId, tr.day, tr.period, tr.startTime, tr.endTime, tr.subject, tr.teacherId, tr.teacherName
         FROM TimetableRow tr JOIN Timetable t ON t.id = tr.timetableId AND t.active = 1
         JOIN ClassLevel cl ON cl.id = tr.classId
        WHERE tr.teacherId = ? ORDER BY cl.name ASC, tr.day ASC, tr.period ASC`, [me]);
    const by = {};
    for (const r of rows) (by[r.classId] ||= { classId: r.classId, className: r.className, schoolId: r.schoolId, slots: [] }).slots.push(r);
    return c.json({ teacherOnly: true, personId: me, courses: Object.values(by) });
  });

  app.post('/api/attendance/session', requireAuth(), async (c) => {
    const user = c.get('user');
    if (!hasAny(rolesOf(user), CAN_MARK_ATTENDANCE)) return c.json({ error: 'Not allowed' }, 403);
    const scope = await resolveScope(c.env, user);
    const body = await c.req.json();
    const { classId, timetableRowId, period, subject, teacherId, sessionDate, records } = body;

    // ── Per-session center submission (platform-enhancements-v2, Req 5). ──
    // When a `session`/`sessionNo` ordinal is present in the body, this is a
    // center per-session submission (Req 5.1): a Class_Group AND a Session are
    // both REQUIRED (Req 5.2), the submission creates + LOCKS the session
    // (Req 5.4), and a duplicate (classId, sessionDate, sessionNo) is rejected
    // with 409 (Req 5.3 / 5.5) via the partial unique index uq_att_center_session.
    // This path is additive and keyed on sessionNo (period stays NULL), so it
    // does not touch the school per-day / center per-period paths below.
    const sessionRaw = body?.session ?? body?.sessionNo;
    if (sessionRaw != null && sessionRaw !== '') {
      const sessionNo = coerceSessionNo(sessionRaw);
      const invalid = validateSessionSubmission({ classId, sessionDate, sessionNo, records });
      if (invalid) return c.json({ error: invalid.error }, invalid.status);

      const cls = await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [classId]);
      if (!cls) return c.json({ error: 'Class not found' }, 404);
      if (!canSchool(scope, cls.schoolId)) return c.json({ error: 'Outside your scope' }, 403);

      const sSchool = await one(c.env.DB, 'SELECT countryId FROM School WHERE id = ?', [cls.schoolId]);
      if (await isHoliday(c.env, sSchool?.countryId, sessionDate)) {
        return c.json({ error: 'That date is a holiday for this country.' }, 422);
      }

      // The session must be a real slot of the course's timetable: the date's
      // weekday + period must exist in its active timetable.
      const slots = await courseSlots(c.env, classId);
      if (!slots.length) return c.json({ error: 'This course has no timetable yet. Build its timetable first.' }, 400);
      const wd = isoWeekday(sessionDate);
      const daySlots = slots.filter((r) => Number(r.day) === wd && Number(r.period) === Number(sessionNo));
      if (!daySlots.length) {
        return c.json({ error: 'This course has no session at that day and period in its timetable.' }, 400);
      }
      // Which teacher's session this is. A teacher-only user can only submit
      // their own; others pick one (required when several teachers share it).
      const me = await teacherOnlyPersonId(c.env, user);
      let sessTeacher = me || body.teacherId || null;
      if (!sessTeacher && daySlots.length === 1) sessTeacher = daySlots[0].teacherId || null;
      if (daySlots.some((r) => r.teacherId) && !daySlots.some((r) => (r.teacherId || null) === sessTeacher)) {
        return c.json({ error: me ? 'This is not one of your sessions.' : 'Pick which teacher\'s session this is.' }, me ? 403 : 400);
      }

      // Validate record shape (same rules as the per-day/period path).
      for (const r of records) {
        if (!r.studentId || !STATUSES.includes(r.status)) return c.json({ error: `Invalid record for student ${r.studentId}` }, 400);
        if (r.status !== 'present' && r.reason && !REASONS.includes(r.reason)) return c.json({ error: `Invalid reason "${r.reason}"` }, 400);
      }

      // Already-submitted session for this (classId, sessionDate, sessionNo)?
      // A locked session is immutable for non-admins (Req 5.4); reject before
      // touching any record row. A race that slips past this check still
      // surfaces as a 409 via the unique index on insert below.
      const existing = await one(c.env.DB,
        "SELECT * FROM AttendanceSession WHERE classId = ? AND sessionDate = ? AND sessionNo = ? AND COALESCE(teacherId, '') = ? LIMIT 1",
        [classId, sessionDate, sessionNo, sessTeacher || '']);
      if (existing) {
        return c.json({ error: 'Attendance already submitted for this group and session.' }, 409);
      }

      // Create + LOCK the session (Req 5.4). Uniqueness of one submission per
      // (classId, sessionDate, sessionNo) is enforced by uq_att_center_session.
      const sid = uuid();
      try {
        await insert(c.env.DB, 'AttendanceSession', {
          id: sid, schoolId: cls.schoolId, classId, timetableRowId: timetableRowId || null,
          period: null, sessionNo, subject: subject || daySlots.find((r) => (r.teacherId || null) === sessTeacher)?.subject || null, teacherId: sessTeacher,
          sessionDate, submittedById: user.id, submittedAt: nowIso(), locked: 1, createdAt: nowIso(),
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          return c.json({ error: 'Attendance already submitted for this group and session.' }, 409);
        }
        throw err;
      }
      for (const r of records) {
        await insert(c.env.DB, 'AttendanceRecord', {
          id: uuid(), sessionId: sid, studentId: r.studentId, status: r.status,
          reason: r.status === 'present' ? null : (r.reason || null),
          reasonText: r.reason === 'other' ? (r.reasonText || null) : null,
        });
      }
      return c.json({ id: sid, locked: true, sessionNo, saved: records.length }, 201);
    }

    if (!classId || !sessionDate || !Array.isArray(records)) {
      return c.json({ error: 'classId, sessionDate and records[] are required' }, 400);
    }
    const cls = await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [classId]);
    if (!cls) return c.json({ error: 'Class not found' }, 404);
    // Scope guard: only submitters whose scope covers this school may submit.
    // Any such teacher with mark-attendance permission may submit (req 7.1);
    // an outside-scope submitter is rejected (req 7.2).
    if (!canSchool(scope, cls.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    { const mine = await taughtClassIds(c.env, user); if (mine && !mine.has(classId)) return c.json({ error: NOT_YOUR_CLASS }, 403); }

    const school = await one(c.env.DB, 'SELECT * FROM School WHERE id = ?', [cls.schoolId]);

    // Per-mode period guard. Schools carry no period; centers require one.
    const mode = resolveMode(cls, school);
    if (mode === 'day' && period != null && period !== '') {
      return c.json({ error: 'Schools record attendance once per day — remove the period.' }, 422);
    }
    const storedPeriod = coercePeriod(mode, period);
    if (mode === 'period' && Number.isNaN(storedPeriod)) {
      return c.json({ error: 'Centers record attendance per period — pick a period.' }, 422);
    }

    // Centers only: the submitted period must be a scheduled slot. Accept only
    // if a TimetableRow exists for this class on the active timetable with a
    // matching weekday(sessionDate) and period (req 6.1). Reuse the roster
    // lookup pattern: prefer the class's own active timetable, fall back to a
    // legacy school-wide one so older data still validates. No matching row →
    // 422 directing the user to build the center timetable first (req 6.2).
    if (mode === 'period') {
      const day = weekday(sessionDate);
      const tt = await one(c.env.DB,
        'SELECT * FROM Timetable WHERE schoolId = ? AND active = 1 AND classId = ? ORDER BY version DESC LIMIT 1',
        [cls.schoolId, classId])
        || await one(c.env.DB,
        'SELECT * FROM Timetable WHERE schoolId = ? AND active = 1 ORDER BY version DESC LIMIT 1',
        [cls.schoolId]);
      const slot = tt
        ? await one(c.env.DB,
          'SELECT id FROM TimetableRow WHERE timetableId = ? AND classId = ? AND day = ? AND period = ? LIMIT 1',
          [tt.id, classId, day, storedPeriod])
        : null;
      if (!slot) {
        return c.json({ error: 'No scheduled period for this course on that day. Build the center timetable first.' }, 422);
      }
    }

    // Reject attendance on a holiday or non-working day.
    if (await isHoliday(c.env, school?.countryId, sessionDate)) {
      return c.json({ error: 'That date is a holiday for this country.' }, 422);
    }
    // Schools: the date must fall inside an open (not finalized) semester.
    const gate = await semesterGate(c.env, school, sessionDate);
    if (gate.error) return c.json({ error: gate.error }, gate.status);
    // Working days: education-center classes carry their own `schedule`;
    // schools fall back to the school-wide workingDays.
    const workingDays = scheduleDays(cls, school);
    if (!workingDays.includes(weekday(sessionDate))) {
      return c.json({ error: 'That date is not a scheduled class day.' }, 422);
    }

    // Validate record shape.
    for (const r of records) {
      if (!r.studentId || !STATUSES.includes(r.status)) return c.json({ error: `Invalid record for student ${r.studentId}` }, 400);
      if (r.status !== 'present' && r.reason && !REASONS.includes(r.reason)) return c.json({ error: `Invalid reason "${r.reason}"` }, 400);
    }

    // Locked-session immutability (req 8.1 / 8.2): if a session already exists
    // for this key and is still locked, a non-admin may not rewrite its records
    // — they must ask an admin to unlock it first (the admin unlock/correct path
    // lives on /session/:id/unlock and PUT /session/:id). We reject here with a
    // 403 before touching any AttendanceRecord row. A duplicate insert on an
    // open/admin-unlocked session still surfaces as a 409 via the unique index.
    const existing = await one(c.env.DB,
      'SELECT * FROM AttendanceSession WHERE classId = ? AND period IS ? AND sessionDate = ? LIMIT 1',
      [classId, storedPeriod, sessionDate]);
    const block = recordWriteBlock(existing, user);
    if (block) return c.json({ error: block.error }, block.status);

    // Create + LOCK. Uniqueness is enforced by the partial unique indexes
    // (uq_att_school_day for period IS NULL, uq_att_center_period otherwise);
    // a duplicate insert violates the index and surfaces here as a 409.
    const id = uuid();
    try {
      await insert(c.env.DB, 'AttendanceSession', {
        id, schoolId: cls.schoolId, classId, timetableRowId: timetableRowId || null,
        period: storedPeriod, subject: subject || null, teacherId: teacherId || null,
        sessionDate, submittedById: user.id, submittedAt: nowIso(), locked: 1, createdAt: nowIso(),
        semesterId: gate.semester?.id || null,
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        return c.json({ error: 'Attendance already submitted for this class and date.' }, 409);
      }
      throw err;
    }
    for (const r of records) {
      await insert(c.env.DB, 'AttendanceRecord', {
        id: uuid(), sessionId: id, studentId: r.studentId, status: r.status,
        reason: r.status === 'present' ? null : (r.reason || null),
        reasonText: r.reason === 'other' ? (r.reasonText || null) : null,
      });
    }
    return c.json({ id, locked: true, saved: records.length }, 201);
  });

  // ── Admin unlock (admin only, audited). ──
  // Opens a locked session so an admin can correct it (req 9.1 / 9.2). Only the
  // `admin` role may unlock; any non-admin is rejected with 403 "Admin only"
  // (the audited unlock/correction path is admin-only per req 9.2). On success
  // the session is set unlocked=1 / locked=0 and an AttendanceUnlock audit row
  // (action 'unlock', sessionId, reason, byUserId) is written so the correction
  // is controlled and traceable.
  app.post('/api/attendance/session/:id/unlock', requireAuth(), async (c) => {
    const user = c.get('user');
    if (!isAdmin(user)) return c.json({ error: 'Admin only' }, 403);

    const sessionId = c.req.param('id');
    const session = await one(c.env.DB, 'SELECT * FROM AttendanceSession WHERE id = ?', [sessionId]);
    if (!session) return c.json({ error: 'Session not found' }, 404);

    const body = await c.req.json().catch(() => ({}));
    const reason = body?.reason ?? null;

    // Unlock the session: locked=0 / unlocked=1 so the admin correction path
    // (PUT /session/:id) may rewrite its AttendanceRecord rows.
    await update(c.env.DB, 'AttendanceSession', sessionId, { unlocked: 1, locked: 0 });

    // Audit the unlock (who, when, why).
    await insert(c.env.DB, 'AttendanceUnlock', {
      id: uuid(), sessionId, action: 'unlock', reason,
      changeJson: null, byUserId: user.id, createdAt: nowIso(),
    });

    return c.json({ id: sessionId, unlocked: true, locked: false });
  });

  // ── Admin correction (admin only, audited, re-locks). ──
  // Applies corrected AttendanceRecord rows to a previously admin-unlocked
  // session (req 9.3 / 9.4). Only the `admin` role may correct; any non-admin
  // is rejected with 403 "Admin only" (the audited correction path is
  // admin-only per req 9.2). The session MUST have been unlocked first: while
  // it is still locked (locked=1 and not admin-unlocked) a correction is
  // rejected with 409 directing the admin to unlock it first (req 9.4).
  //
  // On success the corrected records are upserted (update when a row already
  // exists for the student, insert otherwise), a JSON diff of what changed is
  // captured, the session is re-locked (locked=1 / unlocked=0) with
  // correctedById / correctedAt stamped, and an AttendanceUnlock audit row
  // (action 'correct', changeJson, byUserId) is written so the correction is
  // traceable (req 9.3).
  app.put('/api/attendance/session/:id', requireAuth(), async (c) => {
    const user = c.get('user');
    if (!isAdmin(user)) return c.json({ error: 'Admin only' }, 403);

    const sessionId = c.req.param('id');
    const session = await one(c.env.DB, 'SELECT * FROM AttendanceSession WHERE id = ?', [sessionId]);
    if (!session) return c.json({ error: 'Session not found' }, 404);

    // The session must have been unlocked by an admin first. A session is still
    // locked when locked=1 and it has not been unlocked (unlocked != 1); a
    // correction against it is rejected with 409 (req 9.4).
    const stillLocked = Number(session.locked) === 1 && Number(session.unlocked) !== 1;
    if (stillLocked) return c.json({ error: 'Unlock the session first.' }, 409);

    const body = await c.req.json().catch(() => ({}));
    const records = Array.isArray(body?.records) ? body.records : null;
    if (!records) return c.json({ error: 'records[] is required' }, 400);

    // Validate the corrected record shape (same rules as submit).
    for (const r of records) {
      if (!r.studentId || !STATUSES.includes(r.status)) return c.json({ error: `Invalid record for student ${r.studentId}` }, 400);
      if (r.status !== 'present' && r.reason && !REASONS.includes(r.reason)) return c.json({ error: `Invalid reason "${r.reason}"` }, 400);
    }

    // Load the existing records so we can upsert and build a change diff.
    const existingRecs = await all(c.env.DB,
      'SELECT id, studentId, status, reason, reasonText FROM AttendanceRecord WHERE sessionId = ?',
      [sessionId]);
    const byStudent = Object.fromEntries(existingRecs.map((r) => [r.studentId, r]));

    // Upsert each corrected record; collect a diff of the fields that changed.
    const changes = [];
    for (const r of records) {
      const next = {
        status: r.status,
        reason: r.status === 'present' ? null : (r.reason || null),
        reasonText: r.reason === 'other' ? (r.reasonText || null) : null,
      };
      const prev = byStudent[r.studentId];
      if (prev) {
        const changed = prev.status !== next.status
          || (prev.reason ?? null) !== next.reason
          || (prev.reasonText ?? null) !== next.reasonText;
        if (changed) {
          await update(c.env.DB, 'AttendanceRecord', prev.id, next);
          changes.push({
            studentId: r.studentId,
            from: { status: prev.status, reason: prev.reason ?? null, reasonText: prev.reasonText ?? null },
            to: next,
          });
        }
      } else {
        await insert(c.env.DB, 'AttendanceRecord', {
          id: uuid(), sessionId, studentId: r.studentId, ...next,
        });
        changes.push({ studentId: r.studentId, from: null, to: next });
      }
    }

    // Re-lock the session and stamp the correcting admin.
    const correctedAt = nowIso();
    await update(c.env.DB, 'AttendanceSession', sessionId, {
      locked: 1, unlocked: 0, correctedById: user.id, correctedAt,
    });

    // Audit the correction with a JSON diff of what changed.
    await insert(c.env.DB, 'AttendanceUnlock', {
      id: uuid(), sessionId, action: 'correct', reason: body?.reason ?? null,
      changeJson: JSON.stringify(changes), byUserId: user.id, createdAt: correctedAt,
    });

    return c.json({ id: sessionId, locked: true, corrected: changes.length }, 200);
  });

  // ── Audit history for a session (unlock/correction trail). ──
  // Returns every AttendanceUnlock row for the session — the controlled
  // unlock/correct trail written by the admin path above (req 9.5). Viewing
  // is gated by the mark/view-attendance permission (admins included) and the
  // caller's scope must cover the session's school, mirroring the report
  // endpoint's scope guard. History is ordered by createdAt ascending so the
  // trail reads oldest → newest (unlock then the corrections that followed).
  // Each row's `changeJson` (the correction diff) is parsed back into the
  // `change` field for convenience; it is null for unlock rows.
  app.get('/api/attendance/session/:id/audit', requireAuth(), async (c) => {
    const user = c.get('user');
    if (!hasAny(rolesOf(user), CAN_VIEW_ATTENDANCE)) return c.json({ error: 'Not allowed' }, 403);
    const scope = await resolveScope(c.env, user);

    const sessionId = c.req.param('id');
    const session = await one(c.env.DB, 'SELECT * FROM AttendanceSession WHERE id = ?', [sessionId]);
    if (!session) return c.json({ error: 'Session not found' }, 404);
    if (!canSchool(scope, session.schoolId)) return c.json({ error: 'Outside your scope' }, 403);

    const rows = await all(c.env.DB,
      'SELECT id, sessionId, action, reason, changeJson, byUserId, createdAt FROM AttendanceUnlock WHERE sessionId = ? ORDER BY createdAt ASC',
      [sessionId]);

    const history = rows.map((r) => {
      let change = null;
      if (r.changeJson) { try { change = JSON.parse(r.changeJson); } catch { change = null; } }
      return { ...r, change };
    });

    return c.json({ sessionId, history });
  });

  // ── Report drill-down: all | country | school | class | student ──
  // Short attendance brief for one student (used in the grade breakdown so the
  // teacher sees attendance while grading). Optional semester bounds the dates;
  // optional subject adds a per-subject line (per-period attendance).
  app.get('/api/attendance/student-brief', requireAuth(), async (c) => {
    const studentId = c.req.query('studentId');
    if (!studentId) return c.json({ error: 'studentId required' }, 400);
    const st = await one(c.env.DB, 'SELECT s.id, s.classId, cl.schoolId FROM Student s JOIN ClassLevel cl ON cl.id = s.classId WHERE s.id = ?', [studentId]);
    if (!st) return c.json({ error: 'Not found' }, 404);
    const scope = await resolveScope(c.env, c.get('user'));
    if (!canSchool(scope, st.schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    let from = null; let to = null; let semesterName = null;
    const semesterId = c.req.query('semesterId');
    if (semesterId) {
      const sem = await one(c.env.DB, 'SELECT name, startDate, endDate FROM Semester WHERE id = ?', [semesterId]);
      if (sem) { from = sem.startDate || null; to = sem.endDate || null; semesterName = sem.name; }
    }
    const where = ['ar.studentId = ?']; const params = [studentId];
    if (from) { where.push('ss.sessionDate >= ?'); params.push(from); }
    if (to) { where.push('ss.sessionDate <= ?'); params.push(to); }
    const W = where.join(' AND ');
    const count = (extra = '', p = []) => one(c.env.DB,
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN ar.status = 'present' THEN 1 ELSE 0 END) AS present,
              SUM(CASE WHEN ar.status = 'absent' THEN 1 ELSE 0 END) AS absent,
              SUM(CASE WHEN ar.status = 'late' THEN 1 ELSE 0 END) AS late,
              SUM(CASE WHEN ar.status = 'excused' THEN 1 ELSE 0 END) AS excused
         FROM AttendanceRecord ar JOIN AttendanceSession ss ON ss.id = ar.sessionId
        WHERE ${W}${extra}`, [...params, ...p]);
    const subject = String(c.req.query('subject') || '').trim();
    const [overall, bySubject, recent] = await Promise.all([
      count(),
      subject ? count(' AND LOWER(TRIM(ss.subject)) = LOWER(?)', [subject]) : Promise.resolve(null),
      all(c.env.DB,
        `SELECT ss.sessionDate AS date, ss.period, ss.subject, ar.status, ar.reason, ar.reasonText
           FROM AttendanceRecord ar JOIN AttendanceSession ss ON ss.id = ar.sessionId
          WHERE ${W} AND ar.status <> 'present' ORDER BY ss.sessionDate DESC, ss.period DESC LIMIT 5`, params),
    ]);
    const norm = (x) => (x && x.total ? {
      total: x.total, present: x.present || 0, absent: x.absent || 0, late: x.late || 0, excused: x.excused || 0,
      rate: Math.round((((x.present || 0) + (x.late || 0)) / x.total) * 100),
    } : null);
    return c.json({ semesterName, from, to, overall: norm(overall), subject: subject ? { name: subject, ...(norm(bySubject) || {}) } : null, recent });
  });

  app.get('/api/attendance/report', requireAuth(), async (c) => {
    const user = c.get('user');
    if (!hasAny(rolesOf(user), CAN_VIEW_ATTENDANCE)) return c.json({ error: 'Not allowed' }, 403);
    const scope = await resolveScope(c.env, user);
    const level = c.req.query('level') || 'all';
    const id = c.req.query('id') || null;
    const from = c.req.query('from') || '0000-01-01';
    const to = c.req.query('to') || '9999-12-31';

    // Scope-limited schoolId filter is applied via bound params below.
    const params = [from, to];
    let where = 'a.sessionDate >= ? AND a.sessionDate <= ?';
    if (!scope.all) {
      const ids = [...scope.schoolIds];
      where += ids.length ? ` AND a.schoolId IN (${ids.map(() => '?').join(',')})` : " AND a.schoolId IN ('__none__')";
      params.push(...ids);
    }
    if (level === 'country' && id) { where += ' AND s.countryId = ?'; params.push(id); }
    if (level === 'school' && id) { where += ' AND a.schoolId = ?'; params.push(id); }
    if (level === 'class' && id) { where += ' AND a.classId = ?'; params.push(id); }
    // Schools: limit to one semester (its sessions are tagged with semesterId).
    const semesterId = c.req.query('semesterId') || null;
    let semester = null;
    if (semesterId) {
      where += ' AND a.semesterId = ?'; params.push(semesterId);
      semester = await one(c.env.DB, 'SELECT sm.id, sm.name, sm.startDate, sm.endDate, sm.finalizedAt, y.name AS yearName FROM Semester sm JOIN SchoolYear y ON y.id = sm.schoolYearId WHERE sm.id = ?', [semesterId]);
    }

    let studentClause = '';
    if (level === 'student' && id) { studentClause = ' AND r.studentId = ?'; }

    // Aggregate counts by status.
    const rows = await all(c.env.DB,
      `SELECT r.status AS status, COUNT(*) AS n
       FROM AttendanceRecord r
       JOIN AttendanceSession a ON a.id = r.sessionId
       JOIN School s ON s.id = a.schoolId
       WHERE ${where}${studentClause}
       GROUP BY r.status`,
      level === 'student' && id ? [...params, id] : params);

    const counts = { present: 0, absent: 0, late: 0, excused: 0 };
    for (const r of rows) counts[r.status] = r.n;
    const attended = counts.present + counts.late;
    const denom = counts.present + counts.late + counts.absent; // excused excluded
    const rate = denom > 0 ? Math.round((attended / denom) * 1000) / 10 : null;

    // Drill-down breakdown one level deeper than the current level.
    const breakdown = await drilldown(c.env, level, id, where, params, studentClause);

    return c.json({ level, id, from, to, semester, counts, attendanceRate: rate, breakdown });
  });

  // ── Team Member attendance (platform-enhancements-v2, Req 20) ────────────
  // Daily team-member attendance recorded by an authorized user (Req 20.1).
  // Recorded at a daily cadence keyed on (personId, attDate) (Req 20.2) with at
  // most one submission per member per date (Req 20.3), enforced by the partial
  // unique index uq_team_att_member_day. A duplicate is rejected with 409 and
  // leaves the existing row unchanged (Req 20.6). An existing record is
  // immutable except through the distinct PUT correction workflow (Req 20.7).
  // Unauthorized roles may not hit the write endpoints (→ 403, Req 20.5).

  // Record team-member attendance for a date. Body: { date, records:[{personId, status, note?}] }.
  // Each record is inserted independently so a duplicate for one member does not
  // block the others; duplicates are reported back without altering existing rows.
  app.post('/api/team-attendance', requireAuth(), async (c) => {
    const user = c.get('user');
    // role-based-views Req 9: admin, or a team member with the Coordinator flag.
    // The flag is read fresh from the User row (authoritative over the JWT).
    const coordinator = await teamCoordinatorFlag(c.env.DB, user);
    if (!canRecordTeamAttendance(rolesOf(user), { ...user, coordinator })) return c.json({ error: 'Not allowed' }, 403);

    const body = await c.req.json().catch(() => ({}));
    const date = body?.date;
    const records = Array.isArray(body?.records) ? body.records : null;
    if (!isValidDate(date)) return c.json({ error: 'A valid date (YYYY-MM-DD) is required.' }, 400);
    if (!records || records.length === 0) return c.json({ error: 'records[] is required.' }, 400);

    // Validate record shape up front so we reject the whole submission on a
    // malformed record rather than persisting a partial, inconsistent batch.
    for (const r of records) {
      if (!r?.personId) return c.json({ error: 'Each record requires a personId.' }, 400);
      if (!TEAM_STATUSES.includes(r.status)) return c.json({ error: `Invalid status for ${r.personId}.` }, 400);
    }

    const saved = [];
    const conflicts = [];
    for (const r of records) {
      // Pre-check keeps the existing row unchanged on a duplicate (Req 20.6);
      // a race that slips past still surfaces as a UNIQUE violation below.
      const existing = await one(c.env.DB,
        'SELECT id FROM TeamMemberAttendance WHERE personId = ? AND attDate = ? LIMIT 1',
        [r.personId, date]);
      if (existing) { conflicts.push({ personId: r.personId, id: existing.id }); continue; }

      const id = uuid();
      try {
        await insert(c.env.DB, 'TeamMemberAttendance', {
          id, personId: r.personId, attDate: date, status: r.status,
          note: r.note || null, recordedById: user.id, recordedAt: nowIso(),
        });
        saved.push({ id, personId: r.personId });
      } catch (err) {
        if (isUniqueViolation(err)) { conflicts.push({ personId: r.personId }); continue; }
        throw err;
      }
    }

    // A submission that targets only already-recorded members is a pure
    // conflict (Req 20.6): nothing saved → 409, existing rows untouched.
    if (saved.length === 0 && conflicts.length > 0) {
      return c.json({ error: 'Attendance already recorded for this date.', conflicts }, 409);
    }
    return c.json({ date, saved, conflicts }, 201);
  });

  // List team-member attendance across a date range for the Reports area.
  // role-based-views (updated): viewing the team-member attendance report is
  // restricted to Admin and a Team Member with the Coordinator flag — no one
  // else. Same gate as recording.
  app.get('/api/team-attendance', requireAuth(), async (c) => {
    const user = c.get('user');
    const coordinator = await teamCoordinatorFlag(c.env.DB, user);
    if (!canRecordTeamAttendance(rolesOf(user), { ...user, coordinator })) return c.json({ error: 'Not allowed' }, 403);
    const from = c.req.query('from') || '0000-01-01';
    const to = c.req.query('to') || '9999-12-31';
    const rows = await all(c.env.DB,
      `SELECT t.id, t.personId, p.fullName AS personName, t.attDate, t.status, t.note,
              t.recordedById, t.recordedAt, t.correctedById, t.correctedAt
       FROM TeamMemberAttendance t
       LEFT JOIN Person p ON p.id = t.personId
       WHERE t.attDate >= ? AND t.attDate <= ?
       ORDER BY t.attDate DESC, p.fullName ASC`,
      [from, to]);
    return c.json({ from, to, records: rows });
  });

  // Distinct correction workflow (Req 20.7): the only path to change an existing
  // team-member attendance record. Stamps correctedById/correctedAt so the
  // correction is traceable. Gated by CAN_MARK_TEAM_ATTENDANCE (→ 403 otherwise).
  app.put('/api/team-attendance/:id', requireAuth(), async (c) => {
    const user = c.get('user');
    // role-based-views Req 9: admin, or a team member with the Coordinator flag.
    const coordinator = await teamCoordinatorFlag(c.env.DB, user);
    if (!canRecordTeamAttendance(rolesOf(user), { ...user, coordinator })) return c.json({ error: 'Not allowed' }, 403);

    const id = c.req.param('id');
    const existing = await one(c.env.DB, 'SELECT * FROM TeamMemberAttendance WHERE id = ?', [id]);
    if (!existing) return c.json({ error: 'Record not found' }, 404);

    const body = await c.req.json().catch(() => ({}));
    const next = {};
    if (body.status != null) {
      if (!TEAM_STATUSES.includes(body.status)) return c.json({ error: 'Invalid status.' }, 400);
      next.status = body.status;
    }
    if (body.note !== undefined) next.note = body.note || null;
    if (Object.keys(next).length === 0) return c.json({ error: 'Nothing to correct.' }, 400);

    next.correctedById = user.id;
    next.correctedAt = nowIso();
    await update(c.env.DB, 'TeamMemberAttendance', id, next);

    const updated = await one(c.env.DB, 'SELECT * FROM TeamMemberAttendance WHERE id = ?', [id]);
    return c.json(updated, 200);
  });
}

// One level deeper grouping for the drill-down table.
async function drilldown(env, level, id, where, params, studentClause) {
  if (level === 'all') {
    return all(env.DB,
      `SELECT s.countryId AS id, co.name AS name,
              SUM(CASE WHEN r.status IN ('present','late') THEN 1 ELSE 0 END) AS attended,
              SUM(CASE WHEN r.status IN ('present','late','absent') THEN 1 ELSE 0 END) AS denom,
              COUNT(*) AS total
       FROM AttendanceRecord r
       JOIN AttendanceSession a ON a.id = r.sessionId
       JOIN School s ON s.id = a.schoolId
       LEFT JOIN Country co ON co.id = s.countryId
       WHERE ${where} GROUP BY s.countryId ORDER BY co.name`, params);
  }
  if (level === 'country') {
    return all(env.DB,
      `SELECT a.schoolId AS id, s.name AS name,
              SUM(CASE WHEN r.status IN ('present','late') THEN 1 ELSE 0 END) AS attended,
              SUM(CASE WHEN r.status IN ('present','late','absent') THEN 1 ELSE 0 END) AS denom,
              COUNT(*) AS total
       FROM AttendanceRecord r
       JOIN AttendanceSession a ON a.id = r.sessionId
       JOIN School s ON s.id = a.schoolId
       WHERE ${where} GROUP BY a.schoolId ORDER BY s.name`, params);
  }
  if (level === 'school') {
    return all(env.DB,
      `SELECT a.classId AS id, cl.name AS name,
              SUM(CASE WHEN r.status IN ('present','late') THEN 1 ELSE 0 END) AS attended,
              SUM(CASE WHEN r.status IN ('present','late','absent') THEN 1 ELSE 0 END) AS denom,
              COUNT(*) AS total
       FROM AttendanceRecord r
       JOIN AttendanceSession a ON a.id = r.sessionId
       JOIN School s ON s.id = a.schoolId
       LEFT JOIN ClassLevel cl ON cl.id = a.classId
       WHERE ${where} GROUP BY a.classId ORDER BY cl.name`, params);
  }
  // 'student' with no id = list every student in range (pick one to see sessions).
  if (level === 'class' || (level === 'student' && !id)) {
    return all(env.DB,
      `SELECT r.studentId AS id, COALESCE(st.fullName, rm.name) AS name, (st.id IS NULL) AS removed,
              COALESCE(NULLIF(st.enrolledDate, ''), substr(st.createdAt, 1, 10)) AS joinedDate,
              SUM(CASE WHEN r.status IN ('present','late') THEN 1 ELSE 0 END) AS attended,
              SUM(CASE WHEN r.status IN ('present','late','absent') THEN 1 ELSE 0 END) AS denom,
              COUNT(*) AS total
       FROM AttendanceRecord r
       JOIN AttendanceSession a ON a.id = r.sessionId
       JOIN School s ON s.id = a.schoolId
       LEFT JOIN Student st ON st.id = r.studentId
       LEFT JOIN RemovedEntity rm ON rm.id = r.studentId
       WHERE ${where} GROUP BY r.studentId ORDER BY (st.id IS NULL), COALESCE(st.fullName, rm.name)`, params);
  }
  if (level === 'student') {
    // Per-session detail for the student.
    return all(env.DB,
      `SELECT a.sessionDate AS date, a.period AS period, a.subject AS subject,
              cl.name AS className, r.status AS status, r.reason AS reason, r.reasonText AS reasonText,
              sm.name AS semesterName
       FROM AttendanceRecord r
       JOIN AttendanceSession a ON a.id = r.sessionId
       JOIN School s ON s.id = a.schoolId
       LEFT JOIN ClassLevel cl ON cl.id = a.classId
       LEFT JOIN Semester sm ON sm.id = a.semesterId
       WHERE ${where}${studentClause} ORDER BY a.sessionDate DESC, a.period ASC`,
      [...params, id]);
  }
  return [];
}
