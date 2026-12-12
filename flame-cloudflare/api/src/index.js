import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { registerBackground } from './background.js';
import { all, one, run, insert, update, del, uuid, nowIso, b, bools, boolsAll, allIn, chunk, txn } from './db.js';
import { PERSON_COLUMNS, coercePerson } from './person.js';
import { requireAuth, requireRole, verifyJwt } from './auth.js';
import { CAN_EDIT_CONTENT, CAN_MANAGE_FORM, CAN_REVIEW_APPLICATIONS } from './permissions.js';
import { registerLogs } from './logs.js';
import { registerUploads } from './uploads.js';
import { registerAccounts } from './accounts.js';
import { registerForms } from './forms.js';
import { registerFollowup } from './followup.js';
import { registerReports } from './reports.js';
import { registerSearch } from './search.js';
import { registerDetails } from './details.js';
import { registerSubscriptions } from './subscriptions.js';
import { registerRoles } from './roles.js';
import { registerAttention } from './attention.js';
import { registerTimetables } from './timetables.js';
import { registerHolidays } from './holidays.js';
import { registerAttendance } from './attendance.js';
import { registerGrades } from './grades.js';
import { registerAcademics } from './academics.js';
import { registerPromotions } from './promotions.js';
import { registerMy } from './my.js';
import { registerPromotionV2, dailyAcademicJob } from './promotion.js';
import { resolveScope, rolesOf, canSeeContent, canSchool, denyWrite, schoolOf, studentListScope, peopleListScope, classListScope, canSeeContacts } from './scope.js';
import { STAFF_TEACHER_WHERE, STAFF_WORKER_WHERE, STAFF_ALL_WHERE } from './staff.js';
import { validatePhoneForPerson, toIntl, DEFAULT_DIAL } from './phone.js';
import { validateCurriculumUrl } from './curriculum.js';
import { hit, clientIp, TOO_MANY, tooMany } from './ratelimit.js';
import { idempotency, IDEMPOTENCY_TTL_MS } from './idempotency.js';
import { errJson } from './errors.js';
import { CAN_POST_NEWS } from './permissions.js';

const app = new Hono();

// Global error handler: a malformed JSON body is the caller's mistake (400),
// not a server crash; everything else is a clean JSON 500 (no stack leaks).
app.onError((err, c) => {
  if (err instanceof SyntaxError || /JSON/i.test(err?.message || '')) return c.json({ error: 'Invalid JSON body' }, 400);
  // Two requests racing into a unique constraint: the loser gets a clear 409.
  if (/UNIQUE constraint failed/i.test(err?.message || '')) return c.json({ error: 'That record already exists.' }, 409);
  console.error(JSON.stringify({ level: 'error', msg: 'unhandled', requestId: c.get('requestId'), method: c.req.method, path: c.req.path, user: c.get('user')?.id, error: String(err?.message || err), stack: String(err?.stack || '').split('\n').slice(0, 6).join(' | ') }));
  return c.json({ error: 'Something went wrong — please try again.', requestId: c.get('requestId') }, 500);
});
// Request id + one structured log line per slow or failed request (Workers
// Logs). The id is returned in X-Request-Id so a user's error can be traced.
app.use('*', async (c, next) => {
  const id = c.req.header('cf-ray') || crypto.randomUUID();
  c.set('requestId', id);
  const t0 = Date.now();
  await next();
  const ms = Date.now() - t0;
  try { c.res.headers.set('X-Request-Id', id); } catch { /* immutable response */ }
  if (c.res.status >= 500 || ms > 3000) {
    console.log(JSON.stringify({ level: c.res.status >= 500 ? 'error' : 'warn', msg: 'request', requestId: id, method: c.req.method, path: c.req.path, status: c.res.status, ms, user: c.get('user')?.id }));
  }
});
// Only the FLAME web app may call the API from a browser (security audit):
// production + Vercel preview builds of this project, local dev, and APP_URL.
app.use('*', async (c, next) => cors({
  origin: (origin) => {
    if (!origin) return origin;
    if (/^https:\/\/flame-platform[a-z0-9-]*\.vercel\.app$/.test(origin)) return origin;
    if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
    const app = String(c.env.APP_URL || '').replace(/\/$/, '');
    if (app && origin === app) return origin;
    return null;
  },
  // Every custom header the web app sends must be listed, or the browser's
  // preflight blocks the call (X-Lang on /attention was blocked this way).
  allowHeaders: ['Content-Type', 'Authorization', 'X-Lang', 'Idempotency-Key'],
  exposeHeaders: ['Retry-After', 'Idempotent-Replayed', 'X-Request-Id'],
  allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  maxAge: 86400,
})(c, next));

// ─────────────────────────────────────────────────────────────────────────
// Global auth gate (spec: login-gated-platform). Every /api/* route requires a
// valid JWT EXCEPT a small allowlist: auth flows, the public Apply form, and
// R2 file serving (images are loaded by <img> tags that can't send headers).
// Sets c.set('user') so downstream requireAuth()/role checks keep working.
// ─────────────────────────────────────────────────────────────────────────
const PUBLIC_API = [
  { m: 'POST', p: '/api/auth/login' },
  { m: 'POST', p: '/api/auth/forgot' },
  { m: 'POST', p: '/api/auth/reset' },
  { m: 'GET',  p: '/api/form-fields' },           // public Apply form fields
  { m: 'POST', p: '/api/applications' },           // public Apply submission
  { m: 'GET',  p: '/api/health' },                 // uptime checks
  { m: 'GET',  p: '/api/keepalive' },              // scheduled DB keepalive ping
];
function isPublicApi(method, path) {
  // /uploads/* (R2 file serving) is always public.
  if (path.startsWith('/uploads/')) return true;
  // Only /api/* is gated; anything else (health, etc.) passes.
  if (!path.startsWith('/api/')) return true;
  return PUBLIC_API.some((e) => e.m === method && (path === e.p || path.startsWith(e.p + '/')));
}
app.use('/api/*', async (c, next) => {
  if (isPublicApi(c.req.method, new URL(c.req.url).pathname)) return next();
  const header = c.req.header('authorization');
  if (!header?.startsWith('Bearer ')) return c.json({ error: 'Not authenticated' }, 401);
  if (!c.env.JWT_SECRET) return c.json({ error: 'Server misconfigured' }, 500);
  let user;
  try { user = await verifyJwt(header.slice(7), c.env.JWT_SECRET); }
  catch { return c.json({ error: 'Invalid token' }, 401); }
  // A deactivated or deleted account must lose access immediately, not when its
  // 7-day token expires. One primary-key read per request.
  const row = await c.env.DB.prepare('SELECT active, role, passwordChangedAt FROM User WHERE id = ?').bind(user.id).first();
  if (!row || row.active === 0) return c.json({ error: 'Account not available' }, 401);
  // A password change/reset ends every session started before it.
  if (row.passwordChangedAt && user.iat && user.iat < Math.floor(Date.parse(String(row.passwordChangedAt).replace(' ', 'T') + 'Z') / 1000)) {
    return c.json({ error: 'Session ended — please sign in again' }, 401);
  }
  // Roles come from the database on every request, not from the token, so a
  // role added or removed in Users applies immediately (security audit).
  user.roles = String(row.role || '').split(',').map((r) => r.trim()).filter(Boolean);
  user.role = row.role || '';
  c.set('user', user);
  return next();
});

// Writes carrying an Idempotency-Key are applied once; repeats get the stored
// answer (see idempotency.js). Runs after the auth gate so keys are per user.
app.use('/api/*', idempotency());

const toArr = (role) => String(role || '').split(',').map(r => r.trim()).filter(Boolean);
const toStr = (roles) => (Array.isArray(roles) ? roles.join(',') : String(roles || ''));
// SQLite datetime comparisons work on ISO-ish strings; normalize a JS date input.
const dt = (v) => (v ? new Date(v).toISOString().replace('T', ' ').slice(0, 19) : null);

// Opt-in pagination (requirements §8). If the request has ?page or ?perPage,
// callers get { items, total, page, perPage }; otherwise the plain array (so
// existing screens keep working). perPage is clamped to 20/50/100.
const wantsPaging = (q) => q.page !== undefined || q.perPage !== undefined;
function pageParams(q) {
  const perPage = [20, 50, 100].includes(Number(q.perPage)) ? Number(q.perPage) : 20;
  const page = Math.max(1, Number(q.page) || 1);
  return { perPage, page, offset: (page - 1) * perPage };
}

// Batched hydration helper. Given a list of ids, run one `WHERE <col> IN (…)`
// query and return a Map keyed by the id column so callers can hydrate N rows
// with a single query instead of N per-row lookups. Returns an empty Map when
// there are no ids (avoids emitting an invalid empty IN () clause).
async function mapByIn(db, table, col, ids, cols = '*') {
  const uniq = [...new Set(ids.filter((v) => v !== null && v !== undefined))];
  const map = new Map();
  // D1 allows 100 bound params per statement: query in chunks.
  for (const part of chunk(uniq)) {
    const rows = await all(db, `SELECT ${cols} FROM ${table} WHERE ${col} IN (${part.map(() => '?').join(', ')})`, part);
    for (const r of rows) map.set(r[col], r);
  }
  return map;
}
// Like mapByIn but groups many rows per key (one-to-many relationships).
async function groupByIn(db, table, col, ids, cols = '*') {
  const uniq = [...new Set(ids.filter((v) => v !== null && v !== undefined))];
  const map = new Map();
  for (const part of chunk(uniq)) {
    const rows = await all(db, `SELECT ${cols} FROM ${table} WHERE ${col} IN (${part.map(() => '?').join(', ')})`, part);
    for (const r of rows) {
      const key = r[col];
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(r);
    }
  }
  return map;
}

// ───────────────────────── Health ─────────────────────────
app.get('/api/health', (c) => c.json({ status: 'ok' }));
app.get('/api/keepalive', async (c) => {
  const secret = c.env.HEALTH_PING_KEY;
  const provided = c.req.query('key');
  if (!secret || provided !== secret) return c.body(null, 204);
  try { await one(c.env.DB, 'SELECT 1 AS ok'); return c.json({ ok: true }); }
  catch { return c.json({ ok: false }, 503); }
});

// Auth + accounts + user management (login, change/forgot/reset password,
// scoped user CRUD) are registered from accounts.js.

// ───────────────────────── Schools ─────────────────────────
app.get('/api/schools', async (c) => {
  const q = c.req.query();
  const conds = []; const params = [];
  if (q.countryId) { conds.push('countryId = ?'); params.push(q.countryId); }
  // kind filter: 'school' (default scope for the Schools tab) | 'education_center'
  // | 'all' to list both. Rows predating this column are treated as 'school'.
  if (q.kind === 'education_center') { conds.push("kind = 'education_center'"); }
  else if (q.kind === 'all') { /* no filter */ }
  else { conds.push("(kind IS NULL OR kind = 'school')"); }
  if (q.q) { conds.push('(lower(name) LIKE ? OR lower(city) LIKE ? OR lower(region) LIKE ?)'); const t = `%${String(q.q).toLowerCase()}%`; params.push(t, t, t); }
  // Opt-in scoping (?scoped=1): restrict to the caller's accessible schools so
  // UI pickers (e.g. the dashboard School filter) only list what they may see.
  if (q.scoped === '1') {
    const scope = await resolveScope(c.env, c.get('user'));
    if (!scope.all) {
      const ids = new Set(scope.schoolIds);
      // A teacher also sees the schools where they actually teach (main school,
      // extra schools, or a subject/class they're assigned to).
      const me = await one(c.env.DB, 'SELECT personId FROM User WHERE id = ?', [c.get('user').id]);
      if (me?.personId) {
        const extra = await all(c.env.DB,
          `SELECT schoolId FROM Person WHERE id = ?1 AND schoolId IS NOT NULL
           UNION SELECT schoolId FROM PersonSchool WHERE personId = ?1
           UNION SELECT cl.schoolId FROM ClassSubjectTeacher cst JOIN ClassSubject cs ON cs.id = cst.classSubjectId JOIN ClassLevel cl ON cl.id = cs.classId WHERE cst.teacherId = ?1
           UNION SELECT cl.schoolId FROM ClassTeacher ct JOIN ClassLevel cl ON cl.id = ct.classId WHERE ct.teacherId = ?1`, [me.personId]);
        for (const r of extra) if (r.schoolId) ids.add(r.schoolId);
      }
      if (!ids.size) { conds.push("id IN ('__none__')"); }
      else { conds.push(`id IN (${[...ids].map(() => '?').join(',')})`); params.push(...ids); }
    }
  }
  const where = conds.length ? ' WHERE ' + conds.join(' AND ') : '';
  // Server-side pagination is the DEFAULT for the admin schools list
  // (requirements §16.5/§16.6): when the caller supplies no page/perPage, apply
  // this endpoint's own default perPage and still return the standard envelope.
  // Callers that need the full plain array (pickers, scoped dashboard filters)
  // opt out with ?paged=0. Schools lists are typically small, so the default
  // perPage is generous.
  const SCHOOLS_DEFAULT_PER_PAGE = 100;
  const paged = q.paged !== '0';
  let limitSql = ''; let pg = null;
  if (paged) {
    const total = (await one(c.env.DB, `SELECT COUNT(*) AS n FROM School${where}`, params)).n;
    const perPage = [20, 50, 100].includes(Number(q.perPage)) ? Number(q.perPage) : SCHOOLS_DEFAULT_PER_PAGE;
    const page = Math.max(1, Number(q.page) || 1);
    limitSql = ` LIMIT ${perPage} OFFSET ${(page - 1) * perPage}`;
    pg = { page, perPage, total };
  }
  const schools = await all(c.env.DB, `SELECT * FROM School${where} ORDER BY name ASC${limitSql}`, params);
  // Batched hydration (requirements §16.2): hydrate Country and ClassLevel with a
  // bounded set of `WHERE … IN (…)` queries grouped in memory, so the query count
  // is independent of the number of schools returned (2 queries instead of 2N).
  const countryMap = await mapByIn(c.env.DB, 'Country', 'id', schools.map((s) => s.countryId));
  for (const ctry of countryMap.values()) bools(ctry, ['active']);
  const classesBySchool = await groupByIn(c.env.DB, 'ClassLevel', 'schoolId', schools.map((s) => s.id));
  // role-based-views: flag schools that have no principal so the admin list can
  // highlight them. A principal is a Person at the school whose position OR
  // layered assignedRole is 'Principal'. One grouped query keeps this O(1).
  const peopleBySchool = await groupByIn(
    c.env.DB, 'Person', 'schoolId', schools.map((s) => s.id),
    'id, schoolId, position, assignedRole',
  ).catch(() => new Map());
  const schoolHasPrincipal = (id) => (peopleBySchool.get(id) || [])
    .some((p) => p.position === 'Principal' || p.assignedRole === 'Principal');
  for (const s of schools) {
    bools(s, ['active']);
    s.countryRef = s.countryId ? (countryMap.get(s.countryId) || null) : null;
    const cls = classesBySchool.get(s.id) || [];
    // Preserve the original ORDER BY "order" ASC within each school.
    cls.sort((a, b2) => (a.order ?? 0) - (b2.order ?? 0));
    s.classes = boolsAll(cls, ['active']);
    // Centers never have a principal (null = N/A); schools get true/false.
    const kind = s.kind === 'education_center' ? 'education_center' : 'school';
    s.hasPrincipal = kind === 'education_center' ? null : schoolHasPrincipal(s.id);
  }
  return c.json(pg ? { items: schools, total: pg.total, page: pg.page, perPage: pg.perPage } : schools);
});
// Paged student list for a school/center (optionally one class, name search).
// Returns { items, total, classes:[{id,name,count}] } — only light columns.
app.get('/api/schools/:id/students', async (c) => {
  const id = c.req.param('id');
  const user = c.get('user'); const roles = rolesOf(user);
  if (roles.includes('viewer') && !roles.some((r) => r !== 'viewer')) return c.json({ error: 'Forbidden' }, 403);
  const scope = await resolveScope(c.env, user);
  if (!canSchool(scope, id)) return c.json({ error: 'Forbidden' }, 403);
  const classId = c.req.query('classId') || '';
  const q = String(c.req.query('q') || '').trim();
  const limit = Math.min(100, Math.max(1, Number(c.req.query('limit')) || 24));
  const offset = Math.max(0, Number(c.req.query('offset')) || 0);
  const where = ['cl.schoolId = ?']; const params = [id];
  if (classId) { where.push('st.classId = ?'); params.push(classId); }
  if (q) { where.push('st.fullName LIKE ?'); params.push(`%${q.replace(/[%_]/g, '')}%`); }
  const W = where.join(' AND ');
  const [items, tot, classes] = await Promise.all([
    all(c.env.DB, `SELECT st.id, st.fullName, st.classId, cl.name AS className, COALESCE(NULLIF(st.enrolledDate, ''), substr(st.createdAt, 1, 10)) AS joinedDate FROM Student st JOIN ClassLevel cl ON cl.id = st.classId
                    WHERE ${W} ORDER BY st.fullName COLLATE NOCASE ASC LIMIT ? OFFSET ?`, [...params, limit, offset]),
    one(c.env.DB, `SELECT COUNT(*) AS n FROM Student st JOIN ClassLevel cl ON cl.id = st.classId WHERE ${W}`, params),
    offset === 0
      ? all(c.env.DB, `SELECT cl.id, cl.name, COUNT(st.id) AS count FROM ClassLevel cl LEFT JOIN Student st ON st.classId = cl.id
                        WHERE cl.schoolId = ? GROUP BY cl.id ORDER BY cl."order" ASC, cl.name ASC`, [id])
      : Promise.resolve(null),
  ]);
  return c.json({ items, total: tot?.n || 0, classes, limit, offset });
});

// Paged staff list for a school/center. kind = teacher | worker | all.
//   teacher: Teacher by position or layered role here, extra-school teachers
//            (PersonSchool) and anyone teaching a class/subject here.
//   worker:  this school's Worker/Servant/Other staff.
//   all:     everyone whose school this is + extra-school teachers (People & Roles).
app.get('/api/schools/:id/staff', async (c) => {
  const id = c.req.param('id');
  const user = c.get('user'); const roles = rolesOf(user);
  const canPeople = roles.some((r) => ['admin', 'team_member', 'resident', 'priest', 'principal'].includes(r));
  if (!canPeople) return c.json({ error: 'Forbidden' }, 403);
  const scope = await resolveScope(c.env, user);
  if (!canSchool(scope, id)) return c.json({ error: 'Forbidden' }, 403);
  const showContact = roles.some((r) => ['admin', 'team_member', 'resident', 'priest'].includes(r));
  const kind = ['teacher', 'worker', 'all'].includes(c.req.query('kind')) ? c.req.query('kind') : 'all';
  const q = String(c.req.query('q') || '').trim().replace(/[%_]/g, '');
  const limit = Math.min(100, Math.max(1, Number(c.req.query('limit')) || 24));
  const offset = Math.max(0, Number(c.req.query('offset')) || 0);
  const base = kind === 'teacher' ? STAFF_TEACHER_WHERE : kind === 'worker' ? STAFF_WORKER_WHERE : STAFF_ALL_WHERE;
  const W = q ? `${base} AND p.fullName LIKE ?2` : base;
  const params = q ? [id, `%${q}%`] : [id];
  const lp = params.length;
  const [items, tot, counts] = await Promise.all([
    all(c.env.DB,
      `SELECT p.id, p.fullName, p.position, p.assignedRole, p.isPriest, p.schoolId, p.teacherLeftAt, ${showContact ? 'p.contact' : 'NULL AS contact'},
              (SELECT group_concat(flag) FROM TeacherFlag tf WHERE tf.personId = p.id) AS flags
         FROM Person p WHERE ${W} ORDER BY p.fullName COLLATE NOCASE ASC LIMIT ?${lp + 1} OFFSET ?${lp + 2}`,
      [...params, limit, offset]),
    one(c.env.DB, `SELECT COUNT(*) AS n FROM Person p WHERE ${W}`, params),
    offset === 0 && !q
      ? one(c.env.DB, `SELECT (SELECT COUNT(*) FROM Person p WHERE ${STAFF_TEACHER_WHERE}) AS teachers,
                              (SELECT COUNT(*) FROM Person p WHERE ${STAFF_WORKER_WHERE}) AS workers,
                              (SELECT COUNT(*) FROM Person p WHERE ${STAFF_ALL_WHERE}) AS allStaff`, [id])
      : Promise.resolve(null),
  ]);
  for (const r of items) {
    r.isPriest = !!r.isPriest;
    r.alsoHere = r.schoolId !== id;
    r.teacherFlags = r.flags ? String(r.flags).split(',') : [];
    delete r.flags;
  }
  return c.json({ items, total: tot?.n || 0, counts, limit, offset });
});

app.get('/api/schools/:id', async (c) => {
  const id = c.req.param('id');
  const scope0 = await resolveScope(c.env, c.get('user'));
  if (!canSchool(scope0, id)) return c.json({ error: 'Forbidden' }, 403);
  const s = await one(c.env.DB, 'SELECT * FROM School WHERE id = ?', [id]);
  if (!s) return c.json({ error: 'Not found' }, 404);
  bools(s, ['active']);
  s.countryRef = s.countryId ? bools(await one(c.env.DB, 'SELECT * FROM Country WHERE id = ?', [s.countryId]), ['active']) : null;
  s.classes = boolsAll(await all(c.env.DB, 'SELECT * FROM ClassLevel WHERE schoolId = ? ORDER BY "order" ASC', [id]), ['active']);
  // Batched hydration (requirements §16.3): fetch students and teachers for all
  // classes in two `WHERE … IN (…)` queries grouped by classId, so the query
  // count is independent of the number of classes (2 queries instead of 2N).
  // Student COUNTS only (a school can have thousands); the list itself is
  // paged via GET /api/schools/:id/students.
  const countRows = s.classes.length
    ? await all(c.env.DB, `SELECT classId, COUNT(*) AS n FROM Student WHERE classId IN (${s.classes.map(() => '?').join(',')}) GROUP BY classId`, s.classes.map((cls) => cls.id))
    : [];
  const countByClass = new Map(countRows.map((r) => [r.classId, r.n]));
  const teacherMap = await mapByIn(c.env.DB, 'Person', 'id', s.classes.map((cls) => cls.teacherId));
  for (const t of teacherMap.values()) bools(t, ['isPriest', 'available']);
  // All teachers / curricula per class (centers can have several of each).
  const classIds = s.classes.map((cls) => cls.id);
  const ph = classIds.map(() => '?').join(',');
  const ctRows = classIds.length ? await all(c.env.DB, `SELECT classId, teacherId FROM ClassTeacher WHERE classId IN (${ph})`, classIds) : [];
  const ccRows = classIds.length ? await all(c.env.DB, `SELECT classId, curriculumId FROM CurriculumClass WHERE classId IN (${ph})`, classIds) : [];
  for (const cls of s.classes) {
    cls.teacher = cls.teacherId ? (teacherMap.get(cls.teacherId) || null) : null;
    cls.studentCount = countByClass.get(cls.id) || 0;
    cls.teacherIds = [...new Set([...(cls.teacherId ? [cls.teacherId] : []), ...ctRows.filter((r) => r.classId === cls.id).map((r) => r.teacherId)])];
    cls.curriculumIds = [...new Set([...(cls.curriculumId ? [cls.curriculumId] : []), ...ccRows.filter((r) => r.classId === cls.id).map((r) => r.curriculumId)])];
  }
  // Leadership only (principal, priests/residents placed here); teachers and
  // workers are paged via GET /api/schools/:id/staff. Counts for headers.
  s.people = boolsAll(await all(c.env.DB,
    `SELECT id, fullName, position, assignedRole, isPriest, schoolId, priestCountryId FROM Person
      WHERE schoolId = ? AND (position IN ('Principal','Priest','Resident') OR assignedRole = 'Principal' OR isPriest = 1)
      ORDER BY fullName ASC`, [id]), ['isPriest']);
  s.staffCounts = await one(c.env.DB,
    `SELECT (SELECT COUNT(*) FROM Person p WHERE ${STAFF_TEACHER_WHERE}) AS teachers,
            (SELECT COUNT(*) FROM Person p WHERE ${STAFF_WORKER_WHERE}) AS workers,
            (SELECT COUNT(*) FROM Person p WHERE ${STAFF_ALL_WHERE}) AS allStaff`, [id]);
  return c.json(s);
});
app.get('/api/schools/:id/tasks', async (c) => {
  const schoolId = c.req.param('id');
  const curr = await all(c.env.DB, `SELECT cs.status, cu.id, cu.title FROM CurriculumSchool cs JOIN Curriculum cu ON cu.id = cs.curriculumId WHERE cs.schoolId = ?`, [schoolId]);
  const values = await all(c.env.DB, `SELECT vs.status, v.id, v.title FROM ValuesClassSchool vs JOIN ValuesClass v ON v.id = vs.valuesClassId WHERE vs.schoolId = ?`, [schoolId]);
  const formation = await all(c.env.DB, `SELECT fs.status, f.id, f.title FROM FormationSchool fs JOIN Formation f ON f.id = fs.formationId WHERE fs.schoolId = ?`, [schoolId]);
  const logs = await all(c.env.DB, `SELECT ml.id, ml.logDate, ml.status, ml.notes, ml.showOnDashboard, ml.logTypeId, lt.label AS logLabel FROM MissionLog ml LEFT JOIN LogType lt ON lt.id = ml.logTypeId WHERE ml.schoolId = ? ORDER BY ml.logDate DESC`, [schoolId]);
  const norm = (s) => (s === 'completed' ? 'completed' : s === 'expected' ? 'expected' : 'pending');
  return c.json({
    curriculum: curr.map(x => ({ kind: 'curriculum', id: x.id, title: x.title, status: x.status })),
    values: values.map(x => ({ kind: 'values', id: x.id, title: x.title, status: x.status })),
    formation: formation.map(x => ({ kind: 'formation', id: x.id, title: x.title, status: x.status })),
    logs: logs.map(l => ({ kind: 'log', id: l.id, title: l.logLabel || l.logTypeId, logDate: l.logDate, status: norm(l.status), notes: l.notes, showOnDashboard: !!l.showOnDashboard })),
  });
});
// InstitutionHub summary (requirements §2.1–2.4): a scoped, single-call payload
// the hub uses to render its header + module tabs. Returns the institution
// summary, counts per module, and which modules are available for this
// institution's `kind`. The principal module is school-only; centers hide it.
app.get('/api/schools/:id/hub', requireAuth(), async (c) => {
  const id = c.req.param('id');
  const s = await one(c.env.DB, 'SELECT * FROM School WHERE id = ?', [id]);
  if (!s) return c.json({ error: 'Not found' }, 404);
  // Scope: a non-global user may only open a hub for a school in their scope.
  const scope = await resolveScope(c.env, c.get('user'));
  if (!canSchool(scope, id)) return c.json({ error: 'Outside your scope' }, 403);
  bools(s, ['active']);
  // Rows predating the `kind` column are treated as schools.
  const kind = s.kind === 'education_center' ? 'education_center' : 'school';
  const isSchool = kind === 'school';

  const country = s.countryId
    ? await one(c.env.DB, 'SELECT id, name FROM Country WHERE id = ?', [s.countryId])
    : null;

  // Counts. Students live under the institution's classes (Student.classId),
  // so count them by joining through ClassLevel. Staff counts come from Person
  // (schoolId) grouped by position. Classes count from ClassLevel.
  const classCount = (await one(c.env.DB,
    'SELECT COUNT(*) AS n FROM ClassLevel WHERE schoolId = ?', [id])).n;
  const studentCount = (await one(c.env.DB,
    'SELECT COUNT(*) AS n FROM Student st JOIN ClassLevel cl ON cl.id = st.classId WHERE cl.schoolId = ?', [id])).n;
  const byPosition = await all(c.env.DB,
    'SELECT position, COUNT(*) AS n FROM Person WHERE schoolId = ? GROUP BY position', [id]);
  const posCount = {};
  for (const r of byPosition) posCount[r.position || ''] = r.n;

  const counts = {
    students: studentCount,
    teachers: posCount['Teacher'] || 0,
    workers: posCount['Worker'] || 0,
    priests: posCount['Priest'] || 0,
    principal: posCount['Principal'] || 0,
    classes: classCount,
  };

  // Module availability by kind. Both kinds share every module except the
  // principal module, which is only available for schools (§2.3, §2.4).
  const modules = [
    { key: 'overview', available: true },
    { key: 'students', available: true },
    { key: 'teachers', available: true },
    { key: 'principal', available: isSchool },
    { key: 'workers', available: true },
    { key: 'priests', available: true },
    { key: 'classes', available: true },
    { key: 'academics', available: true },
    { key: 'grades', available: true },
    { key: 'timetable', available: true },
    { key: 'attendance', available: true },
  ];

  return c.json({
    summary: {
      id: s.id,
      name: s.name,
      kind,
      city: s.city,
      region: s.region,
      active: s.active,
      countryId: s.countryId,
      country: country ? country.name : (s.country || null),
    },
    counts,
    modules,
  });
});
// Principal assignment from the hub (requirements §11.1–11.3). Assigns an
// existing person (`{ personId }`) or creates and assigns a new one
// (`{ newPerson: { fullName, contact, ... } }`) as the school's principal.
// A school may have at most one principal; centers have no principal module.
app.post('/api/schools/:id/principal', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  try {
    const schoolId = c.req.param('id');
    const s = await one(c.env.DB, 'SELECT * FROM School WHERE id = ?', [schoolId]);
    if (!s) return c.json({ error: 'Not found' }, 404);
    // Scope: a non-global user may only assign within a school in their scope.
    const scope = await resolveScope(c.env, c.get('user'));
    if (!canSchool(scope, schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    // Principal is a school-only concept; centers hide the module (§2.4).
    const kind = s.kind === 'education_center' ? 'education_center' : 'school';
    if (kind !== 'school') return c.json({ error: 'Centers do not have a principal' }, 400);

    const body = await c.req.json().catch(() => ({}));

    if (body.personId) {
      // Assign an existing person as this school's principal (§11.1).
      const person = await one(c.env.DB, 'SELECT * FROM Person WHERE id = ?', [body.personId]);
      if (!person) return c.json({ error: 'Person not found' }, 404);
      // At most one principal per school; ignore this person if they already hold it (§11.3).
      await assertOnePrincipal(c.env, schoolId, person.id);
      // Keep the person within the school's country (same rule as people writes).
      await assertSameCountry(c.env, person, schoolId);
      // Dual-role: a Resident/Priest keeps their base identity (`position`) and
      // takes the Principal role in `assignedRole`; a plain person becomes a
      // Principal outright. Either way they are linked to the school.
      const principalPatch = COUNTRY_BOUND.includes(person.position)
        ? { schoolId, assignedRole: 'Principal' }
        : { schoolId, position: 'Principal' };
      await update(c.env.DB, 'Person', person.id, principalPatch);
      const saved = bools(await one(c.env.DB, 'SELECT * FROM Person WHERE id = ?', [person.id]), ['isPriest', 'available']);
      return c.json(saved, 200);
    }

    if (body.newPerson && typeof body.newPerson === 'object') {
      // Create a new person and assign them as the school's principal (§11.2).
      const data = coercePerson(body.newPerson);
      delete data.teacherFlags; // not a Person column; principals carry none
      const id = data.id || uuid();
      // Force the principal shape regardless of what the caller sent.
      data.position = 'Principal';
      data.schoolId = schoolId;
      // At most one principal per school (§11.3).
      await assertOnePrincipal(c.env, schoolId, id);
      // Phone required + country-format rules shared with people creation.
      const ph = await validatePhoneForPerson(c.env, data, data.contact);
      if (!ph.ok) return c.json({ error: ph.error }, 400);
      if (ph.value !== undefined) data.contact = ph.value;
      await insert(c.env.DB, 'Person', { id, createdAt: nowIso(), ...data });
      const saved = bools(await one(c.env.DB, 'SELECT * FROM Person WHERE id = ?', [id]), ['isPriest', 'available']);
      return c.json(saved, 201);
    }

    return c.json({ error: 'Provide an existing personId or newPerson details' }, 400);
  } catch (e) { return errJson(c, e); }
});
// Eligible priests for a school (requirements §11.4). Returns country-scoped
// priests that are NOT yet linked to this school. A priest is country-scoped
// via `priestCountryId`; "linked" means their `schoolId` already points at this
// school. Every priest outside the school's country is excluded regardless of
// link status — the query filters strictly on the school's `countryId`.
app.get('/api/schools/:id/eligible-priests', requireAuth(), async (c) => {
  const id = c.req.param('id');
  const s = await one(c.env.DB, 'SELECT * FROM School WHERE id = ?', [id]);
  if (!s) return c.json({ error: 'Not found' }, 404);
  // Scope: a non-global user may only look up priests for a school in their scope.
  const scope = await resolveScope(c.env, c.get('user'));
  if (!canSchool(scope, id)) return c.json({ error: 'Outside your scope' }, 403);
  // A school with no country can have no country-scoped priests.
  if (!s.countryId) return c.json([]);
  // Country-scoped priests not already linked to this school. Priests in another
  // country are excluded by the `priestCountryId = ?` filter; priests already
  // linked here are excluded by `(schoolId IS NULL OR schoolId != ?)`.
  const rows = await all(c.env.DB,
    `SELECT * FROM Person
       WHERE position = 'Priest'
         AND priestCountryId = ?
         AND (schoolId IS NULL OR schoolId != ?)
       ORDER BY fullName ASC`,
    [s.countryId, id]);
  return c.json(boolsAll(rows, ['isPriest', 'available']));
});
// Priest assignment from the hub (requirements §11.5). Assigns an existing
// country priest (`{ personId }`) or creates and assigns a new one
// (`{ newPerson: { fullName, contact, ... } }`). The priest is linked to the
// school by setting `schoolId`; the priest must remain within the school's
// country (same rule as other people writes).
app.post('/api/schools/:id/priest', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  try {
    const schoolId = c.req.param('id');
    const s = await one(c.env.DB, 'SELECT * FROM School WHERE id = ?', [schoolId]);
    if (!s) return c.json({ error: 'Not found' }, 404);
    // Scope: a non-global user may only assign within a school in their scope.
    const scope = await resolveScope(c.env, c.get('user'));
    if (!canSchool(scope, schoolId)) return c.json({ error: 'Outside your scope' }, 403);
    // A priest is country-scoped; a school with no country can take no priest.
    if (!s.countryId) return c.json({ error: "This school has no country; assign a country before adding a priest" }, 400);

    const body = await c.req.json().catch(() => ({}));

    if (body.personId) {
      // Assign an existing priest to this school (§11.5).
      const person = await one(c.env.DB, 'SELECT * FROM Person WHERE id = ?', [body.personId]);
      if (!person) return c.json({ error: 'Person not found' }, 404);
      if (person.position !== 'Priest') return c.json({ error: 'Person is not a priest' }, 400);
      // Country scoping: the priest must belong to the school's country (§11.4).
      if (person.priestCountryId !== s.countryId) {
        return c.json({ error: "Priest is not in this school's country" }, 409);
      }
      await update(c.env.DB, 'Person', person.id, { schoolId });
      const saved = bools(await one(c.env.DB, 'SELECT * FROM Person WHERE id = ?', [person.id]), ['isPriest', 'available']);
      return c.json(saved, 200);
    }

    if (body.newPerson && typeof body.newPerson === 'object') {
      // Create a new priest and link them to this school (§11.5).
      const data = coercePerson(body.newPerson);
      delete data.teacherFlags; // not a Person column; priests carry none
      const id = data.id || uuid();
      // Force the priest shape and country regardless of what the caller sent.
      data.position = 'Priest';
      data.isPriest = 1;
      data.schoolId = schoolId;
      data.priestCountryId = s.countryId;
      // Phone required + country-format rules shared with people creation.
      const ph = await validatePhoneForPerson(c.env, data, data.contact);
      if (!ph.ok) return c.json({ error: ph.error }, 400);
      if (ph.value !== undefined) data.contact = ph.value;
      await insert(c.env.DB, 'Person', { id, createdAt: nowIso(), ...data });
      const saved = bools(await one(c.env.DB, 'SELECT * FROM Person WHERE id = ?', [id]), ['isPriest', 'available']);
      return c.json(saved, 201);
    }

    return c.json({ error: 'Provide an existing personId or newPerson details' }, 400);
  } catch (e) { return errJson(c, e); }
});
app.post('/api/schools', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  const body = await c.req.json(); const id = body.id || uuid();
  // A school/center must belong to a country (requirements: every institution
  // is scoped to a country). Reject creation without one.
  if (!body.countryId) {
    return c.json({ error: (body.kind === 'education_center' ? 'A country is required for an education center' : 'A country is required for a school') }, 400);
  }
  // Centers' fallback monthly-grade scale: the pass mark can never exceed the max.
  if (body.gradeScaleMax != null && body.gradePassMark != null && Number(body.gradePassMark) > Number(body.gradeScaleMax)) {
    return c.json({ error: 'Pass mark cannot be higher than the grade max.' }, 400);
  }
  // School phone: same country-aware rule as people (optional, but if given it
  // must match the country's dial code; a local 0-prefix is converted).
  if (body.phone !== undefined) {
    const ph = await validatePhoneForPerson(c.env, { position: 'School', priestCountryId: body.countryId }, body.phone);
    if (!ph.ok) return c.json({ error: ph.error }, 400);
    body.phone = ph.value;
  }
  const data = { id, createdAt: nowIso(), ...body };
  data.active = data.active === undefined ? 1 : b(data.active);
  await insert(c.env.DB, 'School', data);
  return c.json(bools(await one(c.env.DB, 'SELECT * FROM School WHERE id = ?', [id]), ['active']), 201);
});
app.patch('/api/schools/:id', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  { const deny = await denyWrite(c, { schoolId: c.req.param('id') }); if (deny) return deny; }
  { const nb = await c.req.raw.clone().json().catch(() => ({})); if (nb.countryId) { const deny = await denyWrite(c, { countryId: nb.countryId }); if (deny) return deny; } }
  const id = c.req.param('id'); const body = await c.req.json();
  if (body.active !== undefined) body.active = b(body.active);
  if (body.phone !== undefined) {
    const cur = await one(c.env.DB, 'SELECT countryId FROM School WHERE id = ?', [id]);
    const ph = await validatePhoneForPerson(c.env, { position: 'School', priestCountryId: body.countryId || cur?.countryId }, body.phone);
    if (!ph.ok) return c.json({ error: ph.error }, 400);
    body.phone = ph.value;
  }
  await update(c.env.DB, 'School', id, body);
  return c.json(bools(await one(c.env.DB, 'SELECT * FROM School WHERE id = ?', [id]), ['active']));
});
app.delete('/api/schools/:id', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  { const deny = await denyWrite(c, { schoolId: c.req.param('id') }); if (deny) return deny; }
  await del(c.env.DB, 'School', c.req.param('id')); return c.body(null, 204);
});

// ───────────────────────── People ─────────────────────────
app.get('/api/people', async (c) => {
  // Viewers (and any role with no people access) must not list staff/people
  // (requirements §3: viewer sees public content only). Other roles are scoped
  // by the dedicated admin screens; the list itself stays available to them.
  const roles = rolesOf(c.get('user'));
  const canPeople = roles.includes('admin') || roles.includes('team_member') || roles.includes('resident') || roles.includes('priest') || roles.includes('principal') || roles.includes('teacher');
  if (!canPeople) return c.json([]);
  const q = c.req.query();
  const conds = []; const params = [];
  // Only people within this user's area (security audit 2026-12-12).
  const pScope = await peopleListScope(c.env, c.get('user'));
  if (pScope.none) return c.json(q.light === '1' || q.paged === '0' ? [] : { items: [], total: 0, page: 1, perPage: 50 });
  if (pScope.sql) { conds.push(pScope.sql); params.push(...pScope.params); }
  const showPeopleContacts = canSeeContacts(c.get('user'));
  if (q.schoolId) { conds.push('schoolId = ?'); params.push(q.schoolId); }
  if (q.type) {
    // School roles (Teacher/Principal) may be a person's base `position` OR a
    // role layered on a Resident/Priest via `assignedRole` — match either so a
    // resident-who-is-also-a-teacher still appears in the Teachers list.
    if (q.type === 'Teacher' || q.type === 'Principal') {
      conds.push('(position = ? OR assignedRole = ?)'); params.push(q.type, q.type);
    } else {
      conds.push('position = ?'); params.push(q.type);
    }
  }
  if (q.isPriest !== undefined) { conds.push('isPriest = ?'); params.push(b(q.isPriest === 'true')); }
  // schoolKind: scope the list to people at education centers vs real schools.
  // 'education_center' → only people whose school is a center.
  // 'school' → people at a real school (incl. NULL-kind legacy rows).
  if (q.schoolKind === 'education_center') {
    conds.push("schoolId IN (SELECT id FROM School WHERE kind = 'education_center')");
  } else if (q.schoolKind === 'school') {
    conds.push("(schoolId IS NULL OR schoolId IN (SELECT id FROM School WHERE kind IS NULL OR kind != 'education_center'))");
  }
  if (q.available !== undefined) { conds.push('available = ?'); params.push(b(q.available === 'true')); }
  if (q.q) { conds.push('lower(fullName) LIKE ?'); params.push(`%${String(q.q).toLowerCase()}%`); }
  let where = conds.length ? ' WHERE ' + conds.join(' AND ') : '';
  // country filter: school's country OR priest's country
  if (q.countryId) {
    const pre = conds.length ? ' AND ' : ' WHERE ';
    where += `${pre}(schoolId IN (SELECT id FROM School WHERE countryId = ?) OR priestCountryId = ? OR id IN (SELECT personId FROM PersonCountry WHERE countryId = ?))`;
    params.push(q.countryId, q.countryId, q.countryId);
  }
  if (q.light === '1') {
    const rows = await all(c.env.DB, `SELECT id, fullName, available, position, assignedRole, isPriest, schoolId, priestCountryId, email, jobDescription FROM Person${where} ORDER BY fullName ASC`, params);
    const out = boolsAll(rows, ['available', 'isPriest']);
    // Teachers who also work at this school (their main school is elsewhere).
    if (q.schoolId) for (const r of out) r.alsoHere = r.schoolId !== q.schoolId;
    // Include account linkage so the Users picker can hide people who already
    // have an account (spec: login-gated-platform §6).
    if (q.withAccount === '1') {
      for (const r of out) {
        let acct = await one(c.env.DB, 'SELECT id FROM User WHERE personId = ?', [r.id]);
        if (!acct && r.email) acct = await one(c.env.DB, 'SELECT id FROM User WHERE lower(email) = ?', [String(r.email).toLowerCase()]);
        r.hasAccount = !!acct;
      }
    }
    if (!showPeopleContacts) for (const r of out) r.email = null;
    return c.json(out);
  }
  // Server-side pagination is the DEFAULT for the admin people list
  // (requirements §16.5/§16.6): when the caller supplies no page/perPage, apply
  // this endpoint's own default perPage and still return the standard envelope.
  // Callers that need the full plain array (pickers, report/log teacher fetches)
  // opt out with ?paged=0.
  const PEOPLE_DEFAULT_PER_PAGE = 50;
  const paged = q.paged !== '0';
  let limitSql = '';
  let pg = null;
  if (paged) {
    const total = (await one(c.env.DB, `SELECT COUNT(*) AS n FROM Person${where}`, params)).n;
    const perPage = [20, 50, 100].includes(Number(q.perPage)) ? Number(q.perPage) : PEOPLE_DEFAULT_PER_PAGE;
    const page = Math.max(1, Number(q.page) || 1);
    limitSql = ` LIMIT ${perPage} OFFSET ${(page - 1) * perPage}`;
    pg = { page, perPage, total };
  }
  const people = boolsAll(await all(c.env.DB, `SELECT * FROM Person${where} ORDER BY fullName ASC${limitSql}`, params), ['isPriest', 'available']);

  // Batched hydration (requirements §16.1): build in-memory maps from a bounded
  // set of `WHERE id IN (…)` queries so the number of queries is independent of
  // the number of people returned (~6 queries total instead of ~1 + 7N).
  const schoolMap = await mapByIn(c.env.DB, 'School', 'id', people.map((p) => p.schoolId));
  for (const s of schoolMap.values()) bools(s, ['active']);
  const countryIds = [
    ...people.map((p) => p.priestCountryId),
    ...[...schoolMap.values()].map((s) => s.countryId),
  ];
  const countryMap = await mapByIn(c.env.DB, 'Country', 'id', countryIds);
  for (const s of schoolMap.values()) s.countryRef = s.countryId ? (countryMap.get(s.countryId) || null) : null;
  const classesByTeacher = await groupByIn(c.env.DB, 'ClassLevel', 'teacherId', people.map((p) => p.id));
  const flagsByPerson = await groupByIn(c.env.DB, 'TeacherFlag', 'personId', people.filter((p) => p.position === 'Teacher').map((p) => p.id), 'personId, flag');
  // Account linkage: one query by personId, plus one email-match pass for the
  // people a personId row didn't cover (spec: login-gated-platform §7).
  const userByPerson = await mapByIn(c.env.DB, 'User', 'personId', people.map((p) => p.id), 'personId, id, mustChangePassword, active');
  const emailsToLookup = people.filter((p) => !userByPerson.has(p.id) && p.email).map((p) => String(p.email).toLowerCase());
  let userByEmail = new Map();
  if (emailsToLookup.length) {
    const placeholders = [...new Set(emailsToLookup)].map(() => '?').join(', ');
    const rows = await all(c.env.DB, `SELECT id, mustChangePassword, active, lower(email) AS lemail FROM User WHERE lower(email) IN (${placeholders})`, [...new Set(emailsToLookup)]);
    for (const r of rows) userByEmail.set(r.lemail, r);
  }

  // Extra countries (a Flame servant can follow several countries).
  const pcByPerson = new Map();
  try { for (const r of await allIn(c.env.DB, 'SELECT personId, countryId FROM PersonCountry WHERE personId IN ({IN})', people.map((p) => p.id))) (pcByPerson.get(r.personId) || pcByPerson.set(r.personId, []).get(r.personId)).push(r.countryId); } catch { /* table missing */ }
  for (const p of people) {
    p.countryIds = [...new Set([p.priestCountryId, ...(pcByPerson.get(p.id) || [])].filter(Boolean))];
    p.school = p.schoolId ? (schoolMap.get(p.schoolId) || null) : null;
    p.priestCountry = p.priestCountryId ? (countryMap.get(p.priestCountryId) || null) : null;
    p.classesTaught = classesByTeacher.get(p.id) || [];
    if (p.position === 'Teacher') p.teacherFlags = (flagsByPerson.get(p.id) || []).map((r) => r.flag);
    const acct = userByPerson.get(p.id) || (p.email ? userByEmail.get(String(p.email).toLowerCase()) : null) || null;
    p.hasAccount = !!acct;
    p.accountActive = acct ? acct.active !== 0 : false;
    p.accountActivated = acct ? !acct.mustChangePassword : false;
    p.accountStatus = !acct ? 'none' : (acct.mustChangePassword ? 'pending' : 'active');
    if (!showPeopleContacts) { p.contact = null; p.email = null; }
  }
  return c.json(pg ? { items: people, total: pg.total, page: pg.page, perPage: pg.perPage } : people);
});
// `PERSON_COLUMNS` and `coercePerson` now live in ./person.js so they can be
// imported directly by tests without booting the whole Hono app. See that
// module for why residence fields and other stray keys are dropped (§9.3) and
// why `residenceId` is excluded from the allow-list (Residence removal §10.2).
// Positions that live at a school (country derived from the school).
const SCHOOL_BOUND = ['Teacher', 'Worker', 'Principal'];
// Positions tied to a country directly.
const COUNTRY_BOUND = ['Resident', 'Priest'];
// Enforce that a person being placed at a school is in that school's country.
// `person` may be the existing row (patch) or the incoming body (post).
async function assertSameCountry(env, person, schoolId) {
  if (!schoolId) return;
  const school = await one(env.DB, 'SELECT countryId FROM School WHERE id = ?', [schoolId]);
  if (!school) { const e = new Error('School not found'); e.status = 400; throw e; }
  // Resolve the person's country: country-bound → priestCountryId; else their
  // (current) school's country.
  let personCountry = person.priestCountryId || null;
  if (!personCountry && person.schoolId && person.schoolId !== schoolId) {
    const ps = await one(env.DB, 'SELECT countryId FROM School WHERE id = ?', [person.schoolId]);
    personCountry = ps?.countryId || null;
  }
  // If we can't determine a prior country (brand-new or school-less teacher),
  // the school assignment itself sets the country — allow it.
  if (personCountry && school.countryId && personCountry !== school.countryId) {
    const e = new Error("Person is not in this school's country"); e.status = 409; throw e;
  }
}
// Enforce "exactly 1 principal per school" (requirements §2). Throws if the
// target school already has a different person as Principal.
async function assertOnePrincipal(env, schoolId, selfId) {
  if (!schoolId) return;
  // A principal is anyone holding the Principal role here, whether as their base
  // `position` or as an `assignedRole` layered on a Resident/Priest identity.
  const existing = await one(env.DB,
    "SELECT id, fullName FROM Person WHERE schoolId = ? AND (position = 'Principal' OR assignedRole = 'Principal') AND id != ? LIMIT 1",
    [schoolId, selfId || '__none__']);
  if (existing) {
    const e = new Error(`This school already has a principal (${existing.fullName}). A school can have exactly one principal.`);
    e.status = 409; throw e;
  }
}

// Valid teacher form flags (requirements §4.7).
const TEACHER_FLAGS = ['morning_assembly', 'values', 'activities'];
// Replace a person's teacher-flag set with the given list (ignores invalid flags).
async function setTeacherFlags(env, personId, flags) {
  const clean = (Array.isArray(flags) ? flags : []).filter((f) => TEACHER_FLAGS.includes(f));
  // One batch: concurrent saves can't interleave and leave a mixed flag set.
  const t = txn(env.DB).run('DELETE FROM TeacherFlag WHERE personId = ?', [personId]);
  // TeacherFlag uses a composite primary key (personId, flag) — no `id` column.
  for (const f of clean) t.run('INSERT OR IGNORE INTO TeacherFlag (personId, flag) VALUES (?, ?)', [personId, f]);
  await t.commit();
  return clean;
}
async function getTeacherFlags(env, personId) {
  const rows = await all(env.DB, 'SELECT flag FROM TeacherFlag WHERE personId = ?', [personId]);
  return rows.map((r) => r.flag);
}

// Several countries for one person (Flame servants). The first is also kept in
// Person.priestCountryId; a linked team-member account follows these countries.
async function setPersonCountries(env, personId, ids) {
  const list = [...new Set((ids || []).filter(Boolean))];
  const u = await one(env.DB, "SELECT id, role FROM User WHERE personId = ? AND role LIKE '%team_member%'", [personId]);
  // All-or-nothing: the person's countries and the linked account's countries change together.
  const t = txn(env.DB).run('DELETE FROM PersonCountry WHERE personId = ?', [personId]);
  for (const cid of list) t.run('INSERT OR IGNORE INTO PersonCountry (personId, countryId) VALUES (?, ?)', [personId, cid]);
  t.run('UPDATE Person SET priestCountryId = ? WHERE id = ?', [list[0] || null, personId]);
  if (u && list.length) {
    t.run('DELETE FROM UserCountry WHERE userId = ?', [u.id]);
    for (const cid of list) t.run('INSERT OR IGNORE INTO UserCountry (userId, countryId) VALUES (?, ?)', [u.id, cid]);
  }
  await t.commit();
}
app.post('/api/people', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  { const nb = await c.req.raw.clone().json().catch(() => ({})); const deny = await denyWrite(c, { schoolId: nb.schoolId || null, countryId: nb.priestCountryId || null }); if (deny) return deny;
    for (const cid of Array.isArray(nb.countryIds) ? nb.countryIds : []) { const d2 = await denyWrite(c, { countryId: cid }); if (d2) return d2; } }
  try {
    const raw = await c.req.json();
    const teacherFlags = raw.teacherFlags; // not a Person column
    const multiCountries = Array.isArray(raw.countryIds) ? raw.countryIds.filter(Boolean) : null;
    if (multiCountries && multiCountries.length && !raw.priestCountryId) raw.priestCountryId = multiCountries[0];
    const body = coercePerson(raw); delete body.teacherFlags; const id = body.id || uuid();
    const pos = body.position;
    // Residence is removed (requirements §10): a resident is NOT tied to a
    // residence, and no residence field is read or required. `coercePerson`
    // already dropped any stray `residenceId`/`address` so creation can never
    // fail on them (requirements §9.3). A resident's country comes from the
    // country-bound check below.
    // Scope rules (requirements §1-3): Teacher/Worker need a school; Resident/
    // Priest need a country. Other positions (Student/Servant/etc.) unchanged.
    if (SCHOOL_BOUND.includes(pos) && !body.schoolId) {
      return c.json({ error: 'A school is required for teachers and workers' }, 400);
    }
    if (COUNTRY_BOUND.includes(pos) && !body.priestCountryId) {
      // Field-tagged so the create form can highlight the Country select
      // (requirements §12.3): a Resident needs a country or a derivable residence.
      return c.json({ error: 'A country is required for residents and priests', field: 'priestCountryId' }, 400);
    }
    // Exactly 1 principal per school (requirements §2).
    if (pos === 'Principal') await assertOnePrincipal(c.env, body.schoolId, id);
    // Phone required + country-format for priests/residents/servants (§2).
    const ph = await validatePhoneForPerson(c.env, body, body.contact);
    // Field-tagged so the create form can highlight the phone input (§12.4).
    if (!ph.ok) return c.json({ error: ph.error, field: 'contact' }, 400);
    if (ph.value !== undefined) body.contact = ph.value;
    await insert(c.env.DB, 'Person', { id, createdAt: nowIso(), ...body });
    // Teacher form flags (requirements §4.7): set at creation for Teachers.
    if (pos === 'Teacher' && teacherFlags !== undefined) await setTeacherFlags(c.env, id, teacherFlags);
    if (multiCountries) await setPersonCountries(c.env, id, multiCountries);
    const saved = bools(await one(c.env.DB, 'SELECT * FROM Person WHERE id = ?', [id]), ['isPriest', 'available']);
    saved.teacherFlags = await getTeacherFlags(c.env, id);
    return c.json(saved, 201);
  } catch (e) { return errJson(c, e); }
});
app.patch('/api/people/:id', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  { const ex = await one(c.env.DB, 'SELECT schoolId, priestCountryId FROM Person WHERE id = ?', [c.req.param('id')]); if (ex) { const deny = await denyWrite(c, { schoolId: ex.schoolId, countryId: ex.priestCountryId }); if (deny) return deny; } const nb = await c.req.raw.clone().json().catch(() => ({})); if (nb.schoolId) { const deny = await denyWrite(c, { schoolId: nb.schoolId }); if (deny) return deny; } }
  try {
    const id = c.req.param('id'); const raw = await c.req.json();
    const teacherFlags = raw.teacherFlags;
    const multiCountries = Array.isArray(raw.countryIds) ? raw.countryIds.filter(Boolean) : null;
    if (multiCountries) for (const cid of multiCountries) { const d2 = await denyWrite(c, { countryId: cid }); if (d2) return d2; }
    const body = coercePerson(raw); delete body.teacherFlags;
    const existing = await one(c.env.DB, 'SELECT * FROM Person WHERE id = ?', [id]);
    if (!existing) return c.json({ error: 'Not found' }, 404);
    // When this patch places the person at a school (schoolId provided, or a
    // school-bound role is set while they already have a school), enforce the
    // country-match rule (requirements §4.4, §4.8).
    const targetSchool = body.schoolId !== undefined ? body.schoolId : existing.schoolId;
    const settingSchoolRole = body.position && SCHOOL_BOUND.includes(body.position);
    if ((body.schoolId || settingSchoolRole) && targetSchool) {
      await assertSameCountry(c.env, existing, targetSchool);
    }
    // Dual-role: if this patch tries to set a SCHOOL role (Teacher/Principal)
    // on someone whose base identity is a Resident/Priest, don't clobber their
    // base `position` — layer the school role into `assignedRole` instead so
    // the resident/priest identity is preserved and can be un-assigned later.
    if (body.position && SCHOOL_BOUND.concat('Principal').includes(body.position)
        && COUNTRY_BOUND.includes(existing.position)) {
      body.assignedRole = body.position;
      delete body.position;
    }
    // Merge for rule checks (fields not in the patch keep their existing value).
    const merged = { ...existing, ...body };
    if (merged.position === 'Principal' || merged.assignedRole === 'Principal') await assertOnePrincipal(c.env, merged.schoolId, id);
    // Re-validate phone when contact or the person's country/role changes.
    if (body.contact !== undefined || body.position !== undefined || body.priestCountryId !== undefined || body.schoolId !== undefined) {
      const ph = await validatePhoneForPerson(c.env, merged, merged.contact);
      if (!ph.ok) return c.json({ error: ph.error }, 400);
      if (ph.value !== undefined) body.contact = ph.value;
    }
    if (Object.keys(body).length) await update(c.env.DB, 'Person', id, body);
    // Teacher flags can be changed later (requirements §4.7).
    if (teacherFlags !== undefined) await setTeacherFlags(c.env, id, teacherFlags);
    if (multiCountries) await setPersonCountries(c.env, id, multiCountries);
    const saved = bools(await one(c.env.DB, 'SELECT * FROM Person WHERE id = ?', [id]), ['isPriest', 'available']);
    saved.teacherFlags = await getTeacherFlags(c.env, id);
    return c.json(saved);
  } catch (e) { return errJson(c, e); }
});
// Un-assign a layered school role (Teacher/Principal) from a Resident/Priest,
// reverting them to their pure base identity. Only clears the ASSIGNED role —
// the base `position` (Resident/Priest) is preserved. Also unlinks the school
// (the link came with the assignment). If the person has no base identity
// (their `position` itself is the school role), there is nothing to revert to,
// so we reject rather than silently blank their role. Admin only.
app.post('/api/people/:id/unassign-role', requireAuth(), requireRole('admin'), async (c) => {
  const id = c.req.param('id');
  const p = await one(c.env.DB, 'SELECT * FROM Person WHERE id = ?', [id]);
  if (!p) return c.json({ error: 'Not found' }, 404);
  if (!p.assignedRole) {
    // No layered role. If their base position is itself a school role, there is
    // no resident/priest identity to fall back to.
    return c.json({ error: 'This person has no assigned school role to remove.' }, 400);
  }
  // Revert: drop the assigned role and unlink the school; clear teacher flags
  // since they only apply to a teaching assignment.
  { const t = txn(c.env.DB); await t.update('Person', id, { assignedRole: null, schoolId: null }); t.run('DELETE FROM TeacherFlag WHERE personId = ?', [id]); await t.commit(); }
  const saved = bools(await one(c.env.DB, 'SELECT * FROM Person WHERE id = ?', [id]), ['isPriest', 'available']);
  saved.teacherFlags = await getTeacherFlags(c.env, id);
  return c.json(saved, 200);
});
// Dedicated teacher-flags endpoint (requirements §4.7): replace the flag set.
app.put('/api/people/:id/teacher-flags', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  { const ex = await one(c.env.DB, 'SELECT schoolId, priestCountryId FROM Person WHERE id = ?', [c.req.param('id')]); if (ex) { const deny = await denyWrite(c, { schoolId: ex.schoolId, countryId: ex.priestCountryId }); if (deny) return deny; } }
  const id = c.req.param('id');
  const p = await one(c.env.DB, 'SELECT id, position FROM Person WHERE id = ?', [id]);
  if (!p) return c.json({ error: 'Not found' }, 404);
  const body = await c.req.json().catch(() => ({}));
  const flags = await setTeacherFlags(c.env, id, body.flags || body.teacherFlags || []);
  return c.json({ id, teacherFlags: flags });
});
// Keep the NAME of a deleted learner/person so history (attendance, grades,
// timetables) can still show who it was, marked as removed.
async function rememberRemoved(env, kind, id, name) {
  if (!id) return;
  await run(env.DB, 'INSERT OR REPLACE INTO RemovedEntity (id, kind, name, removedAt) VALUES (?, ?, ?, ?)', [id, kind, name || null, nowIso()]);
}
app.delete('/api/people/:id', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  { const ex = await one(c.env.DB, 'SELECT schoolId, priestCountryId FROM Person WHERE id = ?', [c.req.param('id')]); if (ex) { const deny = await denyWrite(c, { schoolId: ex.schoolId, countryId: ex.priestCountryId }); if (deny) return deny; } }
  const p = await one(c.env.DB, 'SELECT fullName FROM Person WHERE id = ?', [c.req.param('id')]);
  if (p) await rememberRemoved(c.env, 'person', c.req.param('id'), p.fullName);
  await txn(c.env.DB).run('DELETE FROM TeacherFlag WHERE personId = ?', [c.req.param('id')]).run('DELETE FROM Person WHERE id = ?', [c.req.param('id')]).commit();
  return c.body(null, 204);
});

// One-time backfill (requirements §5): give every Teacher/Worker with no school
// a random existing school (prefer schools that have a country). Idempotent —
// people who already have a schoolId are skipped. Admin only.
app.post('/api/admin/backfill-people-schools', requireAuth(), requireRole('admin'), async (c) => {
  const schools = await all(c.env.DB, 'SELECT id, countryId FROM School');
  const withCountry = schools.filter((s) => s.countryId);
  const pool = withCountry.length ? withCountry : schools;
  if (!pool.length) return c.json({ error: 'No schools to assign' }, 400);
  const targets = await all(c.env.DB, "SELECT id FROM Person WHERE position IN ('Teacher','Worker') AND (schoolId IS NULL OR schoolId = '')");
  let updated = 0;
  for (const p of targets) {
    const pick = pool[Math.floor(Math.random() * pool.length)];
    await run(c.env.DB, 'UPDATE Person SET schoolId = ? WHERE id = ?', [pick.id, p.id]);
    updated++;
  }
  return c.json({ updated, candidates: targets.length });
});

// ───────────────────────── Students ─────────────────────────
app.get('/api/students', async (c) => {
  const q = c.req.query(); const conds = []; const params = [];
  // Only the students this user may see (security audit 2026-12-12): teacher →
  // classes they teach, principal → their school, resident/priest/team member →
  // their countries, admin → all, viewer → none.
  const stScope = await studentListScope(c.env, c.get('user'));
  if (stScope.none) return c.json(q.paged !== '0' ? { items: [], total: 0, page: 1, perPage: 50 } : []);
  if (stScope.sql) { conds.push(stScope.sql); params.push(...stScope.params); }
  const showStudentContacts = canSeeContacts(c.get('user'));
  if (q.classId) { conds.push('s.classId = ?'); params.push(q.classId); }
  if (q.schoolId) { conds.push('cl.schoolId = ?'); params.push(q.schoolId); }
  if (q.countryId) { conds.push('sc.countryId = ?'); params.push(q.countryId); }
  // schoolKind: 'education_center' = learners at centers; 'school' = students at real schools.
  if (q.schoolKind === 'education_center') { conds.push("sc.kind = 'education_center'"); }
  else if (q.schoolKind === 'school') { conds.push("(sc.kind IS NULL OR sc.kind != 'education_center')"); }
  if (q.q) { conds.push('lower(s.fullName) LIKE ?'); params.push(`%${String(q.q).toLowerCase()}%`); }
  const where = conds.length ? ' WHERE ' + conds.join(' AND ') : '';
  const joins = ' FROM Student s LEFT JOIN ClassLevel cl ON cl.id = s.classId LEFT JOIN School sc ON sc.id = cl.schoolId';
  // Server-side pagination is the DEFAULT for the admin students list
  // (requirements §16.5/§16.6): when the caller supplies no page/perPage, apply
  // this endpoint's own default perPage and still return the standard envelope.
  // Students are the largest list, so the default perPage is modest.
  // Callers that need the full plain array (e.g. a single class's roster) opt
  // out with ?paged=0.
  const STUDENTS_DEFAULT_PER_PAGE = 50;
  const paged = q.paged !== '0';
  let limitSql = ''; let pg = null;
  if (paged) {
    const total = (await one(c.env.DB, `SELECT COUNT(*) AS n${joins}${where}`, params)).n;
    const perPage = [20, 50, 100].includes(Number(q.perPage)) ? Number(q.perPage) : STUDENTS_DEFAULT_PER_PAGE;
    const page = Math.max(1, Number(q.page) || 1);
    limitSql = ` LIMIT ${perPage} OFFSET ${(page - 1) * perPage}`;
    pg = { page, perPage, total };
  }
  // Select Student columns explicitly: `SELECT s.*` in a JOIN clobbers s.id
  // with the joined tables' `id` column (SQLite returns the last one) — so the
  // student id came back empty. Aliasing each column avoids the collision.
  // The ClassLevel (cl) and School (sc) rows are folded into this base JOIN
  // with prefixed aliases, so no per-row classLevel/school lookups are needed.
  const rows = await all(c.env.DB, `SELECT s.id AS id, s.fullName AS fullName, s.birthday AS birthday, s.phone AS phone, s.fatherName AS fatherName, s.fatherContact AS fatherContact, s.motherName AS motherName, s.motherContact AS motherContact, s.classId AS classId, s.createdAt AS createdAt, s.enrolledDate AS enrolledDate, cl.id AS cl_id, cl.name AS cl_name, cl.stage AS cl_stage, cl."order" AS cl_order, cl.active AS cl_active, cl.schoolId AS cl_schoolId, cl.teacherId AS cl_teacherId, cl.levelId AS cl_levelId, cl.timeSlot AS cl_timeSlot, cl.schedule AS cl_schedule, cl.level AS cl_level, cl.createdAt AS cl_createdAt, sc.id AS sc_id, sc.name AS sc_name, sc.city AS sc_city, sc.address AS sc_address, sc.phone AS sc_phone, sc.email AS sc_email, sc.country AS sc_country, sc.countryId AS sc_countryId, sc.region AS sc_region, sc.workingDays AS sc_workingDays, sc.latitude AS sc_latitude, sc.longitude AS sc_longitude, sc.active AS sc_active, sc.kind AS sc_kind, sc.gradeScaleMax AS sc_gradeScaleMax, sc.gradePassMark AS sc_gradePassMark, sc.createdAt AS sc_createdAt${joins}${where} ORDER BY s.fullName ASC${limitSql}`, params);
  const items = rows.map((r) => {
    const classLevel = r.cl_id == null ? null : {
      id: r.cl_id, name: r.cl_name, stage: r.cl_stage, order: r.cl_order, active: r.cl_active,
      schoolId: r.cl_schoolId, teacherId: r.cl_teacherId, levelId: r.cl_levelId,
      timeSlot: r.cl_timeSlot, schedule: r.cl_schedule, level: r.cl_level, createdAt: r.cl_createdAt,
    };
    if (classLevel) {
      classLevel.school = r.sc_id == null ? null : {
        id: r.sc_id, name: r.sc_name, city: r.sc_city, address: r.sc_address, phone: r.sc_phone,
        email: r.sc_email, country: r.sc_country, countryId: r.sc_countryId, region: r.sc_region,
        workingDays: r.sc_workingDays, latitude: r.sc_latitude, longitude: r.sc_longitude,
        active: r.sc_active, kind: r.sc_kind, gradeScaleMax: r.sc_gradeScaleMax,
        gradePassMark: r.sc_gradePassMark, createdAt: r.sc_createdAt,
      };
    }
    return {
      id: r.id, fullName: r.fullName, birthday: r.birthday,
      // Phone numbers only for roles allowed to see contacts.
      phone: showStudentContacts ? r.phone : null,
      fatherName: r.fatherName, fatherContact: showStudentContacts ? r.fatherContact : null, motherName: r.motherName,
      motherContact: showStudentContacts ? r.motherContact : null, classId: r.classId, createdAt: r.createdAt, classLevel,
      enrolledDate: r.enrolledDate || (r.createdAt ? String(r.createdAt).slice(0, 10) : null),
    };
  });
  return c.json(pg ? { items, total: pg.total, page: pg.page, perPage: pg.perPage } : items);
});
function coerceStudent(d) {
  if (!d.classId) { const e = new Error('Student must be linked to a class (school)'); e.status = 400; throw e; }
  const o = { ...d };
  if (o.birthday) { if (new Date(o.birthday).getTime() > Date.now()) { const e = new Error('Birthday cannot be in the future'); e.status = 400; throw e; } o.birthday = dt(o.birthday); }
  // Joining date: when the student joined (defaults to today). Attendance and
  // grades only count them from this date; past years only ask for history
  // from students who had joined by then.
  o.enrolledDate = joiningDate(o.enrolledDate) || new Date().toISOString().slice(0, 10);
  return o;
}
function joiningDate(v) {
  if (v == null || v === '') return null;
  const s = String(v).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) { const e = new Error('Joining date must be a date (YYYY-MM-DD)'); e.status = 400; throw e; }
  return s;
}
app.post('/api/students', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  { const nb = await c.req.raw.clone().json().catch(() => ({})); const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'class', nb.classId) }); if (deny) return deny; }
  try {
    const body = coerceStudent(await c.req.json()); const id = body.id || uuid();
    await insert(c.env.DB, 'Student', { id, createdAt: nowIso(), ...body });
    return c.json(await one(c.env.DB, 'SELECT * FROM Student WHERE id = ?', [id]), 201);
  } catch (e) { return errJson(c, e); }
});
app.patch('/api/students/:id', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  { const sid = await schoolOf(c.env, 'student', c.req.param('id')); if (sid) { const deny = await denyWrite(c, { schoolId: sid }); if (deny) return deny; } const nb = await c.req.raw.clone().json().catch(() => ({})); if (nb.classId) { const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'class', nb.classId) }); if (deny) return deny; } }
  try {
    const id = c.req.param('id'); const o = { ...(await c.req.json()) };
    if ('enrolledDate' in o) o.enrolledDate = joiningDate(o.enrolledDate) || new Date().toISOString().slice(0, 10);
    if (o.birthday) { if (new Date(o.birthday).getTime() > Date.now()) { const e = new Error('Birthday cannot be in the future'); e.status = 400; throw e; } o.birthday = dt(o.birthday); }
    await update(c.env.DB, 'Student', id, o);
    return c.json(await one(c.env.DB, 'SELECT * FROM Student WHERE id = ?', [id]));
  } catch (e) { return errJson(c, e); }
});
app.delete('/api/students/:id', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  { const sid = await schoolOf(c.env, 'student', c.req.param('id')); if (sid) { const deny = await denyWrite(c, { schoolId: sid }); if (deny) return deny; } }
  const st = await one(c.env.DB, 'SELECT fullName FROM Student WHERE id = ?', [c.req.param('id')]);
  if (st) await rememberRemoved(c.env, 'student', c.req.param('id'), st.fullName);
  await del(c.env.DB, 'Student', c.req.param('id'));
  return c.body(null, 204);
});

// ───────────────────────── Reference CRUD (countries/classes/medical/misc) ─────────────────────────
// readRoles: who may read (default: any signed-in user); writeRoles: who may
// create/edit/delete (default CAN_EDIT_CONTENT); scoped: rows carry schoolId and
// are limited to the user's schools for reads and writes.
function crud(path, table, { order = 'name', boolCols = [], before, searchCols, readRoles, writeRoles = CAN_EDIT_CONTENT, scoped = false } = {}) {
  const canRead = (c) => !readRoles || rolesOf(c.get('user')).some((r) => readRoles.includes(r));
  const writeGuard = async (c, id) => {
    if (!scoped || !id) return null;
    const row = await one(c.env.DB, `SELECT schoolId FROM ${table} WHERE id = ?`, [id]);
    return row ? denyWrite(c, { schoolId: row.schoolId }) : null;
  };
  // Columns searched by ?q= (defaults to the sort column, usually `name`).
  const sCols = searchCols || [order === 'order' ? 'name' : order];
  app.get(`/api/${path}`, async (c) => {
    if (!canRead(c)) return c.json([]);
    const q = c.req.query(); const conds = []; const params = [];
    if (scoped) {
      const sc = await classListScope(c.env, c.get('user'));
      if (!sc.all) {
        const ids = [...sc.schoolIds];
        if (!ids.length) return c.json(wantsPaging(q) ? { items: [], total: 0, page: 1, perPage: 20 } : []);
        conds.push(`schoolId IN (${ids.map(() => '?').join(',')})`); params.push(...ids);
      }
    }
    for (const k of ['schoolId', 'classId', 'countryId']) if (q[k] !== undefined) { conds.push(`${k} = ?`); params.push(q[k]); }
    if (q.type !== undefined) { conds.push('position = ?'); params.push(q.type); }
    if (q.available !== undefined) { conds.push('available = ?'); params.push(b(q.available === 'true')); }
    if (q.q) {
      const t = `%${String(q.q).toLowerCase()}%`;
      conds.push('(' + sCols.map((col) => `lower(${col}) LIKE ?`).join(' OR ') + ')');
      for (const _ of sCols) params.push(t);
    }
    const where = conds.length ? ' WHERE ' + conds.join(' AND ') : '';
    const col = order === 'order' ? '"order"' : order;
    // Opt-in server-side pagination (same envelope as /people and /schools).
    let limitSql = ''; let pg = null;
    if (wantsPaging(q)) {
      const { perPage, page, offset } = pageParams(q);
      const total = (await one(c.env.DB, `SELECT COUNT(*) AS n FROM ${table}${where}`, params)).n;
      limitSql = ` LIMIT ${perPage} OFFSET ${offset}`;
      pg = { page, perPage, total };
    }
    const rows = boolsAll(await all(c.env.DB, `SELECT * FROM ${table}${where} ORDER BY ${col} ASC${limitSql}`, params), boolCols);
    return c.json(pg ? { items: rows, total: pg.total, page: pg.page, perPage: pg.perPage } : rows);
  });
  app.get(`/api/${path}/:id`, async (c) => {
    if (!canRead(c)) return c.json({ error: 'Forbidden' }, 403);
    const item = await one(c.env.DB, `SELECT * FROM ${table} WHERE id = ?`, [c.req.param('id')]);
    if (!item) return c.json({ error: 'Not found' }, 404);
    if (scoped && !canSchool(await resolveScope(c.env, c.get('user')), item.schoolId)) return c.json({ error: 'Not found' }, 404);
    return c.json(bools(item, boolCols));
  });
  app.post(`/api/${path}`, requireAuth(), requireRole(...writeRoles), async (c) => {
    try {
      let body = await c.req.json(); if (before) body = before(body);
      if (scoped) { const d = await denyWrite(c, { schoolId: body.schoolId || null }); if (d) return d; }
      const id = body.id || uuid();
      for (const bc of boolCols) if (body[bc] !== undefined) body[bc] = b(body[bc]);
      await insert(c.env.DB, table, { id, createdAt: nowIso(), ...body });
      return c.json(bools(await one(c.env.DB, `SELECT * FROM ${table} WHERE id = ?`, [id]), boolCols), 201);
    } catch (e) { return errJson(c, e); }
  });
  app.patch(`/api/${path}/:id`, requireAuth(), requireRole(...writeRoles), async (c) => {
    try {
      const id = c.req.param('id'); let body = await c.req.json(); if (before) body = before(body);
      { const d = await writeGuard(c, id); if (d) return d; }
      for (const bc of boolCols) if (body[bc] !== undefined) body[bc] = b(body[bc]);
      await update(c.env.DB, table, id, body);
      return c.json(bools(await one(c.env.DB, `SELECT * FROM ${table} WHERE id = ?`, [id]), boolCols));
    } catch (e) { return errJson(c, e); }
  });
  app.delete(`/api/${path}/:id`, requireAuth(), requireRole(...writeRoles), async (c) => {
    { const d = await writeGuard(c, c.req.param('id')); if (d) return d; }
    await del(c.env.DB, table, c.req.param('id')); return c.body(null, 204);
  });
}
crud('countries', 'Country', { order: 'name', boolCols: ['active'], writeRoles: ['admin'] });

// ── Residence removal (requirements §10.1/§10.2) ────────────────────────────
// The Residence concept is fully removed from the platform. The legacy
// `/api/residences` routes are retired: any call returns 410 Gone so stale
// clients/links fail loudly instead of operating on a concept that no longer
// exists. `residenceId` is no longer read or written anywhere (people create/
// update, the people list hydration, and the reference CRUD query filter were
// all stripped).
const RESIDENCE_GONE = { error: 'Residence has been removed', code: 'residence_removed' };
app.all('/api/residences', (c) => c.json(RESIDENCE_GONE, 410));
app.all('/api/residences/:id', (c) => c.json(RESIDENCE_GONE, 410));

// ── Global Level catalog (ordered; admin-managed). Standard education terms. ──
app.get('/api/levels', async (c) => {
  const rows = boolsAll(await all(c.env.DB, 'SELECT * FROM Level WHERE active = 1 ORDER BY ordinal ASC'), ['active']);
  return c.json(rows);
});
app.post('/api/levels', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  if (!rolesOf(c.get('user')).includes('admin')) return c.json({ error: 'Levels are shared by every school — only an admin can change them.' }, 403);
  const b2 = await c.req.json();
  if (b2.ordinal === undefined || b2.ordinal === null || b2.ordinal === '') return c.json({ error: 'ordinal is required' }, 400);
  const dup = await one(c.env.DB, 'SELECT id FROM Level WHERE ordinal = ?', [Number(b2.ordinal)]);
  if (dup) return c.json({ error: 'A level with that order already exists' }, 409);
  const id = b2.id || uuid();
  await insert(c.env.DB, 'Level', { id, ordinal: Number(b2.ordinal), label: b2.label || null, active: 1, createdAt: nowIso() });
  return c.json(bools(await one(c.env.DB, 'SELECT * FROM Level WHERE id = ?', [id]), ['active']), 201);
});
app.patch('/api/levels/:id', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  if (!rolesOf(c.get('user')).includes('admin')) return c.json({ error: 'Levels are shared by every school — only an admin can change them.' }, 403);
  const id = c.req.param('id'); const b2 = await c.req.json();
  const patch = {};
  if (b2.label !== undefined) patch.label = b2.label || null;
  if (b2.ordinal !== undefined) {
    const dup = await one(c.env.DB, 'SELECT id FROM Level WHERE ordinal = ? AND id != ?', [Number(b2.ordinal), id]);
    if (dup) return c.json({ error: 'A level with that order already exists' }, 409);
    patch.ordinal = Number(b2.ordinal);
  }
  if (b2.active !== undefined) patch.active = b(b2.active);
  if (Object.keys(patch).length) await update(c.env.DB, 'Level', id, patch);
  return c.json(bools(await one(c.env.DB, 'SELECT * FROM Level WHERE id = ?', [id]), ['active']));
});
app.delete('/api/levels/:id', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  if (!rolesOf(c.get('user')).includes('admin')) return c.json({ error: 'Levels are shared by every school — only an admin can change them.' }, 403);
  // Soft-delete so classes that referenced it keep working.
  await update(c.env.DB, 'Level', c.req.param('id'), { active: 0 });
  return c.body(null, 204);
});

// ── Classes: custom POST/PATCH enforce a required, unique-per-school level for
// real schools. Registered BEFORE the generic crud so these take precedence.
// Education centers (kind='education_center') keep the free-text name model. ──
// A center course links to ONE curriculum (ClassLevel.curriculumId). Keep the
// curriculum's own assignment tables in sync so the Library shows the link too.
// Center courses can have SEVERAL teachers (ClassTeacher) and SEVERAL curricula
// (CurriculumClass). ClassLevel.teacherId / curriculumId keep the FIRST one for
// screens that only know a single value. Pulls teacherIds/curriculumIds out of
// the body (they are not ClassLevel columns) and returns a function that writes
// the link tables once the class row exists.
function takeCourseLinks(body) {
  const teacherIds = Array.isArray(body.teacherIds) ? [...new Set(body.teacherIds.filter(Boolean))] : null;
  const curriculumIds = Array.isArray(body.curriculumIds) ? [...new Set(body.curriculumIds.filter(Boolean))] : null;
  delete body.teacherIds; delete body.curriculumIds;
  if (teacherIds) body.teacherId = teacherIds[0] || null;
  if (curriculumIds) body.curriculumId = curriculumIds[0] || null;
  return async (env, classId, schoolId) => {
    const tx = txn(env.DB);
    if (teacherIds) {
      tx.run('DELETE FROM ClassTeacher WHERE classId = ?', [classId]);
      for (const t of teacherIds) tx.run('INSERT OR IGNORE INTO ClassTeacher (id, classId, teacherId, createdAt) VALUES (?, ?, ?, ?)', [uuid(), classId, t, nowIso()]);
    }
    if (curriculumIds) {
      tx.run('DELETE FROM CurriculumClass WHERE classId = ?', [classId]);
      for (const cu of curriculumIds) {
        tx.run('INSERT OR IGNORE INTO CurriculumClass (curriculumId, classId) VALUES (?, ?)', [cu, classId]);
        tx.run("INSERT OR IGNORE INTO CurriculumSchool (curriculumId, schoolId, status) VALUES (?, ?, 'expected')", [cu, schoolId]);
      }
    }
    await tx.commit();
    return !!curriculumIds;
  };
}
async function syncCourseCurriculum(env, classId, schoolId, oldCur, newCur) {
  if (oldCur === newCur) return;
  if (oldCur) await run(env.DB, 'DELETE FROM CurriculumClass WHERE curriculumId = ? AND classId = ?', [oldCur, classId]);
  if (newCur) {
    await run(env.DB, 'INSERT OR IGNORE INTO CurriculumClass (curriculumId, classId) VALUES (?, ?)', [newCur, classId]);
    await run(env.DB, "INSERT OR IGNORE INTO CurriculumSchool (curriculumId, schoolId, status) VALUES (?, ?, 'expected')", [newCur, schoolId]);
  }
}
async function validateClassLevel(env, body, selfId) {
  const schoolId = body.schoolId;
  if (!schoolId) { const e = new Error('schoolId is required'); e.status = 400; throw e; }
  const school = await one(env.DB, 'SELECT kind FROM School WHERE id = ?', [schoolId]);
  const isCenter = school?.kind === 'education_center';
  if (!isCenter) {
    // Real schools: level is mandatory and unique within the school.
    if (!body.levelId) { const e = new Error('A level is required for a class grade'); e.status = 400; throw e; }
    const lvl = await one(env.DB, 'SELECT id, label FROM Level WHERE id = ? AND active = 1', [body.levelId]);
    if (!lvl) { const e = new Error('Unknown level'); e.status = 400; throw e; }
    const clash = await one(env.DB,
      'SELECT id FROM ClassLevel WHERE schoolId = ? AND levelId = ? AND id != ?',
      [schoolId, body.levelId, selfId || '__none__']);
    if (clash) { const e = new Error('This school already has a class grade at that level'); e.status = 409; throw e; }
    // Default the display name from the level label when not provided.
    if (!body.name && lvl.label) body.name = lvl.label;
  }
  // Monthly-grade scale (center courses): pass mark can never exceed the max.
  const num = (v) => (v === '' || v === undefined ? null : v === null ? null : Number(v));
  if (body.gradeScaleMax !== undefined) body.gradeScaleMax = num(body.gradeScaleMax);
  if (body.gradePassMark !== undefined) body.gradePassMark = num(body.gradePassMark);
  const max = body.gradeScaleMax, pass = body.gradePassMark;
  if (max != null && (!Number.isFinite(max) || max <= 0)) { const e = new Error('Grade max must be more than 0.'); e.status = 400; throw e; }
  if (pass != null && (!Number.isFinite(pass) || pass < 0)) { const e = new Error('Pass mark can\u2019t be negative.'); e.status = 400; throw e; }
  if (pass != null && pass > (max ?? 20)) { const e = new Error('Pass mark cannot be higher than the grade max.'); e.status = 400; throw e; }
  return body;
}
app.post('/api/classes', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  { const nb = await c.req.raw.clone().json().catch(() => ({})); const deny = await denyWrite(c, { schoolId: nb.schoolId || null }); if (deny) return deny; }
  try {
    let body = await c.req.json();
    const writeLinks = takeCourseLinks(body);
    body = await validateClassLevel(c.env, body, null);
    const id = body.id || uuid();
    if (body.active !== undefined) body.active = b(body.active);
    if (body.curriculumId === '') body.curriculumId = null;
    await insert(c.env.DB, 'ClassLevel', { id, createdAt: nowIso(), ...body });
    const curDone = await writeLinks(c.env, id, body.schoolId);
    if (!curDone && body.curriculumId) await syncCourseCurriculum(c.env, id, body.schoolId, null, body.curriculumId);
    return c.json(bools(await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [id]), ['active']), 201);
  } catch (e) { return errJson(c, e); }
});
app.patch('/api/classes/:id', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  { const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'class', c.req.param('id')) }); if (deny) return deny; const nb = await c.req.raw.clone().json().catch(() => ({})); if (nb.schoolId) { const d2 = await denyWrite(c, { schoolId: nb.schoolId }); if (d2) return d2; } }
  try {
    const id = c.req.param('id'); let body = await c.req.json();
    const writeLinks = takeCourseLinks(body);
    // Merge with existing so a partial patch (e.g. just name) still validates level/school.
    const existing = await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [id]);
    if (!existing) return c.json({ error: 'Not found' }, 404);
    const merged = { ...existing, ...body };
    await validateClassLevel(c.env, merged, id);
    if (body.active !== undefined) body.active = b(body.active);
    if (body.gradeScaleMax !== undefined) body.gradeScaleMax = merged.gradeScaleMax;
    if (body.gradePassMark !== undefined) body.gradePassMark = merged.gradePassMark;
    if (body.curriculumId === '') body.curriculumId = null;
    await update(c.env.DB, 'ClassLevel', id, body);
    const curDone = await writeLinks(c.env, id, existing.schoolId);
    if (!curDone && body.curriculumId !== undefined) await syncCourseCurriculum(c.env, id, existing.schoolId, existing.curriculumId || null, body.curriculumId || null);
    return c.json(bools(await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [id]), ['active']));
  } catch (e) { return errJson(c, e); }
});
crud('classes', 'ClassLevel', { order: 'order', boolCols: ['active'], scoped: true });

// ── Eligible timetable teachers for a school (attendance spec) ──
// Who may be the teacher of a timetable period at this school:
//   • Teacher or Worker whose schoolId = this school
//   • Priest or Resident whose country = this school's country
// Returns [{ id, fullName, position }].
async function eligibleTeachersForSchool(env, school) {
  if (!school) return [];
  const rows = await all(env.DB,
    `SELECT id, fullName, position, joinDate FROM Person
       WHERE teacherLeftAt IS NULL AND ((position IN ('Teacher','Worker') AND schoolId = ?)
          OR id IN (SELECT personId FROM PersonSchool WHERE schoolId = ?)
          OR (position IN ('Priest','Resident') AND priestCountryId = ?))
       ORDER BY position ASC, fullName ASC`,
    [school.id, school.id, school.countryId || '__none__']);
  return rows;
}
// ── A teacher can work at several schools: the main school is Person.schoolId,
// extra schools are rows in PersonSchool (same country only).
app.post('/api/schools/:id/extra-teachers', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  { const deny = await denyWrite(c, { schoolId: c.req.param('id') }); if (deny) return deny; }
  const schoolId = c.req.param('id');
  const { personId } = await c.req.json();
  const person = personId ? await one(c.env.DB, 'SELECT * FROM Person WHERE id = ?', [personId]) : null;
  if (!person) return c.json({ error: 'Person not found' }, 404);
  if (!(person.position === 'Teacher' || person.assignedRole === 'Teacher')) return c.json({ error: 'Only teachers can be added to more than one school.' }, 422);
  if (person.schoolId === schoolId) return c.json({ error: 'This teacher already works here.' }, 409);
  if (!person.schoolId) {
    await update(c.env.DB, 'Person', personId, { schoolId });
    return c.json({ ok: true, main: true }, 201);
  }
  try { await assertSameCountry(c.env, person, schoolId); } catch (e) { return c.json({ error: e.message }, e.status || 409); }
  await run(c.env.DB, 'INSERT OR IGNORE INTO PersonSchool (id, personId, schoolId, createdAt) VALUES (?, ?, ?, ?)', [uuid(), personId, schoolId, nowIso()]);
  return c.json({ ok: true }, 201);
});
app.delete('/api/schools/:id/extra-teachers/:personId', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  { const deny = await denyWrite(c, { schoolId: c.req.param('id') }); if (deny) return deny; }
  await run(c.env.DB, 'DELETE FROM PersonSchool WHERE schoolId = ? AND personId = ?', [c.req.param('id'), c.req.param('personId')]);
  return c.body(null, 204);
});

app.get('/api/schools/:id/eligible-teachers', requireAuth(), async (c) => {
  const school = await one(c.env.DB, 'SELECT * FROM School WHERE id = ?', [c.req.param('id')]);
  if (!school) return c.json({ error: 'School not found' }, 404);
  return c.json(await eligibleTeachersForSchool(c.env, school));
});

// ── Class ↔ Teacher many-to-many (attendance spec) ──
// A grade may have many teachers and a teacher many grades. The teacher must be
// eligible for the class's school (teacher/worker of the school, or priest/
// resident of the school's country).
app.get('/api/classes/:id/teachers', requireAuth(), async (c) => {
  const rows = await all(c.env.DB,
    `SELECT ct.teacherId, p.fullName FROM ClassTeacher ct JOIN Person p ON p.id = ct.teacherId WHERE ct.classId = ? ORDER BY p.fullName ASC`,
    [c.req.param('id')]);
  return c.json(rows);
});
app.post('/api/classes/:id/teachers', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  { const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'class', c.req.param('id')) }); if (deny) return deny; }
  const classId = c.req.param('id');
  const { teacherId } = await c.req.json();
  if (!teacherId) return c.json({ error: 'teacherId is required' }, 400);
  const cls = await one(c.env.DB, 'SELECT * FROM ClassLevel WHERE id = ?', [classId]);
  if (!cls) return c.json({ error: 'Class not found' }, 404);
  const person = await one(c.env.DB, 'SELECT * FROM Person WHERE id = ?', [teacherId]);
  if (!person) return c.json({ error: 'Teacher not found' }, 404);
  const school = await one(c.env.DB, 'SELECT * FROM School WHERE id = ?', [cls.schoolId]);
  const alsoHere = await one(c.env.DB, 'SELECT id FROM PersonSchool WHERE personId = ? AND schoolId = ?', [teacherId, cls.schoolId]);
  const eligible = (['Teacher', 'Worker'].includes(person.position) && (person.schoolId === cls.schoolId || !!alsoHere))
    || (['Priest', 'Resident'].includes(person.position) && person.priestCountryId && person.priestCountryId === school?.countryId);
  if (!eligible) return c.json({ error: 'Teacher must be a teacher/worker of this school, or a priest/resident of its country' }, 422);
  await run(c.env.DB, 'INSERT OR IGNORE INTO ClassTeacher (id, classId, teacherId, createdAt) VALUES (?, ?, ?, ?)', [uuid(), classId, teacherId, nowIso()]);
  return c.json({ ok: true }, 201);
});
app.delete('/api/classes/:id/teachers/:teacherId', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  { const deny = await denyWrite(c, { schoolId: await schoolOf(c.env, 'class', c.req.param('id')) }); if (deny) return deny; }
  await run(c.env.DB, 'DELETE FROM ClassTeacher WHERE classId = ? AND teacherId = ?', [c.req.param('id'), c.req.param('teacherId')]);
  return c.body(null, 204);
});
crud('medical-team', 'MedicalTeamMember', { order: 'fullName', boolCols: ['available'], searchCols: ['fullName', 'specialty'], readRoles: ['admin', 'content_editor', 'team_member', 'resident', 'priest'] });
crud('misc', 'MiscEntry', { order: 'category', writeRoles: ['admin'] });

// ───────────────────────── Log types ─────────────────────────
app.get('/api/log-types', async (c) => { c.header('Cache-Control', 'private, max-age=60'); return c.json(await all(c.env.DB, 'SELECT * FROM LogType')); });

// ───────────────────────── Activities / News ─────────────────────────
// Apply country/school defaults to a News/Activity create body by the poster's
// role: a school implies its country; resident/priest default to their country
// (first assigned country) when none is given. admin/team_member choose freely.
async function applyContentDefaults(c, body) {
  const user = c.get('user'); const roles = rolesOf(user); const scope = await resolveScope(c.env, user);
  if (body.schoolId) {
    const s = await one(c.env.DB, 'SELECT countryId FROM School WHERE id = ?', [body.schoolId]);
    if (s?.countryId) body.countryId = s.countryId; // school implies its country
  }
  if (!body.countryId && (roles.includes('resident') || roles.includes('priest')) && !scope.all) {
    const first = [...(scope.countryIds || [])][0];
    if (first) body.countryId = first;
  }
}

app.get('/api/activities', requireAuth(), async (c) => {
  const q = c.req.query();
  const user = c.get('user'); const roles = rolesOf(user); const scope = await resolveScope(c.env, user);
  const conds = []; const params = [];
  if (q.schoolId) { conds.push('schoolId = ?'); params.push(q.schoolId); }
  if (q.q) { conds.push('(lower(title) LIKE ? OR lower(caption) LIKE ? OR lower(summary) LIKE ?)'); const t = `%${String(q.q).toLowerCase()}%`; params.push(t, t, t); }
  const where = conds.length ? ' WHERE ' + conds.join(' AND ') : '';
  // Fetch candidates then filter per viewer's content-visibility scope.
  const all0 = await all(c.env.DB, `SELECT * FROM Activity${where} ORDER BY activityDate DESC`, params);
  const schoolById = await mapByIn(c.env.DB, 'School', 'id', [...new Set(all0.map((a) => a.schoolId).filter(Boolean))]);
  const visible = [];
  for (const a of all0) {
    a.school = a.schoolId ? schoolById.get(a.schoolId) || null : null;
    a.imageUrl = a.localPath || a.imageUrl;
    const item = { isPublic: a.public === 1 || a.public === null || a.public === undefined, countryId: a.countryId || null, schoolId: a.schoolId || null, schoolCountryId: a.school?.countryId || null };
    if (canSeeContent(scope, roles, item, null)) visible.push(a);
  }
  if (wantsPaging(q)) {
    const { perPage, page, offset } = pageParams(q);
    const items = visible.slice(offset, offset + perPage);
    return c.json({ items, total: visible.length, page, perPage });
  }
  return c.json(visible);
});
// Single activity (raw record) — used by the editor to pre-fill the edit form.
app.get('/api/activities/:id', requireAuth(), async (c) => {
  const a = await one(c.env.DB, 'SELECT * FROM Activity WHERE id = ?', [c.req.param('id')]);
  if (!a) return c.json({ error: 'Not found' }, 404);
  const imgRows = await all(c.env.DB, 'SELECT fileUrl FROM ActivityImage WHERE activityId = ? ORDER BY "order" ASC', [a.id]);
  a.images = imgRows.length ? imgRows.map((r) => r.fileUrl) : [a.localPath || a.imageUrl].filter(Boolean);
  a.imageUrl = a.localPath || a.imageUrl;
  return c.json(a);
});
app.post('/api/activities', requireAuth(), requireRole(...CAN_POST_NEWS), async (c) => {
  { const nb = await c.req.raw.clone().json().catch(() => ({})); if (nb.schoolId || nb.countryId) { const deny = await denyWrite(c, { schoolId: nb.schoolId || null, countryId: nb.schoolId ? null : nb.countryId }); if (deny) return deny; } }
  const body = await c.req.json(); const id = body.id || uuid();
  if (body.activityDate) body.activityDate = dt(body.activityDate);
  // "Publish to public" flag (default public when not provided).
  body.public = body.public === undefined ? 1 : b(body.public);
  // Country/school defaults by poster role (resident/priest default to their country).
  await applyContentDefaults(c, body);
  // Multi-image (max 5) stored in ActivityImage; keep first in imageUrl for
  // back-compat with list thumbnails.
  const imageUrls = Array.isArray(body.imageUrls) ? body.imageUrls.filter(Boolean).slice(0, 5) : [];
  delete body.imageUrls;
  if (imageUrls.length && !body.imageUrl) body.imageUrl = imageUrls[0];
  { const t = txn(c.env.DB); await t.insert('Activity', { id, createdAt: nowIso(), ...body });
    for (let i = 0; i < imageUrls.length; i++) t.run('INSERT INTO ActivityImage (id, activityId, fileUrl, "order") VALUES (?, ?, ?, ?)', [uuid(), id, imageUrls[i], i]);
    await t.commit(); }
  return c.json(await one(c.env.DB, 'SELECT * FROM Activity WHERE id = ?', [id]), 201);
});
app.patch('/api/activities/:id', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  { const a = await one(c.env.DB, 'SELECT schoolId, countryId FROM Activity WHERE id = ?', [c.req.param('id')]); if (a && (a.schoolId || a.countryId)) { const deny = await denyWrite(c, { schoolId: a.schoolId, countryId: a.countryId }); if (deny) return deny; } }
  const id = c.req.param('id'); const body = await c.req.json();
  if (body.activityDate) body.activityDate = dt(body.activityDate);
  if (body.public !== undefined) body.public = b(body.public);
  if (body.schoolId !== undefined || body.countryId !== undefined) await applyContentDefaults(c, body);
  const t = txn(c.env.DB);
  if (Array.isArray(body.imageUrls)) {
    const imgs = body.imageUrls.filter(Boolean).slice(0, 5);
    t.run('DELETE FROM ActivityImage WHERE activityId = ?', [id]);
    for (let i = 0; i < imgs.length; i++) t.run('INSERT INTO ActivityImage (id, activityId, fileUrl, "order") VALUES (?, ?, ?, ?)', [uuid(), id, imgs[i], i]);
    body.imageUrl = imgs[0] || null;
    delete body.imageUrls;
  }
  await t.update('Activity', id, body);
  await t.commit();
  return c.json(await one(c.env.DB, 'SELECT * FROM Activity WHERE id = ?', [id]));
});
app.delete('/api/activities/:id', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  { const a = await one(c.env.DB, 'SELECT schoolId, countryId FROM Activity WHERE id = ?', [c.req.param('id')]); if (a && (a.schoolId || a.countryId)) { const deny = await denyWrite(c, { schoolId: a.schoolId, countryId: a.countryId }); if (deny) return deny; } }
  await txn(c.env.DB).run('DELETE FROM ActivityImage WHERE activityId = ?', [c.req.param('id')]).run('DELETE FROM Activity WHERE id = ?', [c.req.param('id')]).commit();
  return c.body(null, 204);
});

app.get('/api/news', requireAuth(), async (c) => {
  const q = c.req.query();
  const user = c.get('user'); const roles = rolesOf(user); const scope = await resolveScope(c.env, user);
  const conds = ["(status IS NULL OR status = 'published')"]; const params = [];
  if (q.q) { conds.push('(lower(title) LIKE ? OR lower(body) LIKE ?)'); const t = `%${String(q.q).toLowerCase()}%`; params.push(t, t); }
  const where = ' WHERE ' + conds.join(' AND ');
  const all0 = await all(c.env.DB, `SELECT * FROM NewsPost${where} ORDER BY postDate DESC`, params);
  const visible = [];
  for (const n of all0) {
    const schoolCountryId = n.schoolId ? (await one(c.env.DB, 'SELECT countryId FROM School WHERE id = ?', [n.schoolId]))?.countryId : null;
    const item = { isPublic: n.isPublic === 1 || n.isPublic === undefined || n.isPublic === null, countryId: n.countryId || null, schoolId: n.schoolId || null, schoolCountryId };
    if (canSeeContent(scope, roles, item, null)) visible.push({ ...n, imageUrl: n.localPath || n.imageUrl });
  }
  if (wantsPaging(q)) {
    const { perPage, page, offset } = pageParams(q);
    return c.json({ items: visible.slice(offset, offset + perPage), total: visible.length, page, perPage });
  }
  return c.json(visible);
});

// ── News DRAFTS (AI-generated from logs, requirements §11) — review queue ──
app.get('/api/news/drafts', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  const rows = await all(c.env.DB, "SELECT * FROM NewsPost WHERE status = 'draft' ORDER BY createdAt DESC");
  const out = [];
  for (const n of rows) {
    const imgs = (await all(c.env.DB, 'SELECT fileUrl FROM NewsImage WHERE newsId = ? ORDER BY "order" ASC', [n.id])).map(r => r.fileUrl);
    out.push({ ...n, imageUrl: n.localPath || n.imageUrl, images: imgs.length ? imgs : [n.localPath || n.imageUrl].filter(Boolean) });
  }
  return c.json(out);
});
// Publish a draft (requirements §11.4: reviewed, never auto-published).
app.post('/api/news/:id/publish', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  { const a = await one(c.env.DB, 'SELECT schoolId, countryId FROM NewsPost WHERE id = ?', [c.req.param('id')]); if (a && (a.schoolId || a.countryId)) { const deny = await denyWrite(c, { schoolId: a.schoolId, countryId: a.countryId }); if (deny) return deny; } }
  const id = c.req.param('id'); const body = await c.req.json().catch(() => ({}));
  const data = { status: 'published', postDate: nowIso() };
  if (body.title !== undefined) data.title = body.title;
  if (body.body !== undefined) data.body = body.body;
  await update(c.env.DB, 'NewsPost', id, data);
  return c.json(await one(c.env.DB, 'SELECT * FROM NewsPost WHERE id = ?', [id]));
});

// Single news post (raw record) — used by the editor to pre-fill the edit form.
app.get('/api/news/:id', requireAuth(), async (c) => {
  const n = await one(c.env.DB, 'SELECT * FROM NewsPost WHERE id = ?', [c.req.param('id')]);
  if (!n) return c.json({ error: 'Not found' }, 404);
  const imgRows = await all(c.env.DB, 'SELECT fileUrl FROM NewsImage WHERE newsId = ? ORDER BY "order" ASC', [n.id]);
  n.images = imgRows.length ? imgRows.map((r) => r.fileUrl) : [n.localPath || n.imageUrl].filter(Boolean);
  n.imageUrl = n.localPath || n.imageUrl;
  n.isPublic = n.isPublic === 1 || n.isPublic === undefined || n.isPublic === null;
  return c.json(n);
});
app.post('/api/news', requireAuth(), requireRole(...CAN_POST_NEWS), async (c) => {
  { const nb = await c.req.raw.clone().json().catch(() => ({})); if (nb.schoolId || nb.countryId) { const deny = await denyWrite(c, { schoolId: nb.schoolId || null, countryId: nb.schoolId ? null : nb.countryId }); if (deny) return deny; } }
  const body = await c.req.json(); const id = body.id || uuid();
  if (body.postDate) body.postDate = dt(body.postDate);
  // Manually-created news is always a published post (not an AI draft).
  // "Publish to public" is a SEPARATE flag (isPublic): true = everyone, false =
  // scoped by countryId/schoolId.
  body.isPublic = body.isPublic === undefined ? 1 : b(body.isPublic);
  if (!body.status) body.status = 'published';
  await applyContentDefaults(c, body);
  const imageUrls = Array.isArray(body.imageUrls) ? body.imageUrls.filter(Boolean).slice(0, 5) : [];
  delete body.imageUrls;
  if (imageUrls.length && !body.imageUrl) body.imageUrl = imageUrls[0];
  { const t = txn(c.env.DB); await t.insert('NewsPost', { id, createdAt: nowIso(), ...body });
    for (let i = 0; i < imageUrls.length; i++) t.run('INSERT INTO NewsImage (id, newsId, fileUrl, "order") VALUES (?, ?, ?, ?)', [uuid(), id, imageUrls[i], i]);
    await t.commit(); }
  return c.json(await one(c.env.DB, 'SELECT * FROM NewsPost WHERE id = ?', [id]), 201);
});
app.patch('/api/news/:id', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  { const a = await one(c.env.DB, 'SELECT schoolId, countryId FROM NewsPost WHERE id = ?', [c.req.param('id')]); if (a && (a.schoolId || a.countryId)) { const deny = await denyWrite(c, { schoolId: a.schoolId, countryId: a.countryId }); if (deny) return deny; } }
  const id = c.req.param('id'); const body = await c.req.json();
  if (body.postDate) body.postDate = dt(body.postDate);
  // "Publish to public" is a separate flag (isPublic column); it does NOT change
  // the post status. countryId/schoolId linking is normalized by role defaults.
  if (body.isPublic !== undefined) body.isPublic = b(body.isPublic);
  if (body.isPublic !== undefined || body.countryId !== undefined || body.schoolId !== undefined) {
    await applyContentDefaults(c, body);
  }
  // Replace images when imageUrls (R2 keys, max 5) is provided.
  const t = txn(c.env.DB);
  if (Array.isArray(body.imageUrls)) {
    const imgs = body.imageUrls.filter(Boolean).slice(0, 5);
    t.run('DELETE FROM NewsImage WHERE newsId = ?', [id]);
    for (let i = 0; i < imgs.length; i++) t.run('INSERT INTO NewsImage (id, newsId, fileUrl, "order") VALUES (?, ?, ?, ?)', [uuid(), id, imgs[i], i]);
    body.imageUrl = imgs[0] || null;
    delete body.imageUrls;
  }
  await t.update('NewsPost', id, body);
  await t.commit();
  return c.json(await one(c.env.DB, 'SELECT * FROM NewsPost WHERE id = ?', [id]));
});
app.delete('/api/news/:id', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
  { const a = await one(c.env.DB, 'SELECT schoolId, countryId FROM NewsPost WHERE id = ?', [c.req.param('id')]); if (a && (a.schoolId || a.countryId)) { const deny = await denyWrite(c, { schoolId: a.schoolId, countryId: a.countryId }); if (deny) return deny; } }
  await txn(c.env.DB).run('DELETE FROM NewsImage WHERE newsId = ?', [c.req.param('id')]).run('DELETE FROM NewsPost WHERE id = ?', [c.req.param('id')]).commit();
  return c.body(null, 204);
});

// ───────────────────────── Birthdays ─────────────────────────
// Who sees which birthdays (and the phone to call / message):
//   admin, viewer, team member, a Flame servant → everyone in every country;
//   resident / priest → people and students of their country(ies);
//   principal / teacher → everyone at their school(s) (staff + students) and
//   the priests / residents of those schools' countries.
// Roles add up. Medical team birthdays only for the everyone group.
app.get('/api/birthdays', async (c) => {
  const month = c.req.query('month'); const q = c.req.query('q');
  const user = c.get('user');
  const roles = rolesOf(user);
  const me = await one(c.env.DB, 'SELECT p.* FROM User u JOIN Person p ON p.id = u.personId WHERE u.id = ?', [user.id]);
  const everyone = roles.some((r) => ['admin', 'viewer', 'team_member', 'content_editor', 'reviewer', 'form_manager'].includes(r)) || me?.position === 'Servant';
  const countries = new Set();
  const principalSchools = new Set();
  const teacherClasses = new Set();
  if (!everyone) {
    if (roles.includes('resident') || roles.includes('priest')) {
      for (const r of await all(c.env.DB, 'SELECT countryId FROM UserCountry WHERE userId = ?', [user.id])) countries.add(r.countryId);
      if (me?.priestCountryId) countries.add(me.priestCountryId);
    }
    if (roles.includes('principal') && me) {
      if (me.schoolId) principalSchools.add(me.schoolId);
      for (const r of await all(c.env.DB, "SELECT schoolId FROM UserSchool WHERE userId = ?", [user.id])) principalSchools.add(r.schoolId);
    }
    if (roles.includes('teacher') && me) {
      // A teacher sees everyone at the school(s) they work at: main, extra, and
      // any school where they teach a class.
      for (const r of await all(c.env.DB,
        `SELECT ?2 AS id WHERE ?2 IS NOT NULL
         UNION SELECT schoolId FROM PersonSchool WHERE personId = ?1
         UNION SELECT cl.schoolId FROM ClassSubjectTeacher cst JOIN ClassSubject cs ON cs.id = cst.classSubjectId JOIN ClassLevel cl ON cl.id = cs.classId WHERE cst.teacherId = ?1
         UNION SELECT cl.schoolId FROM ClassTeacher ct JOIN ClassLevel cl ON cl.id = ct.classId WHERE ct.teacherId = ?1`, [me.id, me.schoolId || null])) if (r.id) principalSchools.add(r.id);
    }
  }
  // Teachers and principals also see the priests and residents of their schools' countries.
  const leaderCountries = new Set();
  if (!everyone) {
    const sc = await all(c.env.DB, 'SELECT id, countryId FROM School');
    for (const x of sc) if (principalSchools.has(x.id) && x.countryId) leaderCountries.add(x.countryId);
  }
  const schools = await all(c.env.DB, 'SELECT id, name, countryId FROM School');
  const schoolById = new Map(schools.map((s) => [s.id, s]));
  const countryRows = await all(c.env.DB, 'SELECT id, code, phoneCode FROM Country');
  const dialOf = new Map(countryRows.map((r) => [r.id, r.phoneCode || DEFAULT_DIAL[String(r.code || '').toUpperCase()] || null]));
  const extraCountries = new Map();
  try { for (const r of await all(c.env.DB, 'SELECT personId, countryId FROM PersonCountry')) (extraCountries.get(r.personId) || extraCountries.set(r.personId, []).get(r.personId)).push(r.countryId); } catch { /* no table */ }
  const extraSchools = new Map();
  for (const r of await all(c.env.DB, 'SELECT personId, schoolId FROM PersonSchool')) (extraSchools.get(r.personId) || extraSchools.set(r.personId, []).get(r.personId)).push(r.schoolId);
  const parts = (d) => { const x = new Date(d); return { day: x.getUTCDate(), month: x.getUTCMonth() + 1 }; };

  // Month filter in SQL (dates are stored as 'YYYY-MM-DD…'); the JS filter
  // below stays as a safety net for odd formats.
  const mm = month ? parseInt(month, 10) : null;
  const monthSql = (col) => (mm ? ` AND CAST(substr(${col}, 6, 2) AS INTEGER) = ${mm}` : '');
  const out = [];
  for (const p of await all(c.env.DB, `SELECT * FROM Person WHERE COALESCE(birthdate, dob) IS NOT NULL${monthSql('COALESCE(birthdate, dob)')}`)) {
    const pCountries = [p.priestCountryId, schoolById.get(p.schoolId)?.countryId, ...(extraCountries.get(p.id) || [])].filter(Boolean);
    const pSchools = [p.schoolId, ...(extraSchools.get(p.id) || [])].filter(Boolean);
    const isLeader = ['Priest', 'Resident'].includes(p.position) || !!p.isPriest;
    const ok = everyone || pCountries.some((x) => countries.has(x)) || pSchools.some((x) => principalSchools.has(x))
      || (isLeader && pCountries.some((x) => leaderCountries.has(x))) || (me && p.id === me.id);
    if (!ok) continue;
    const dob = p.birthdate || p.dob;
    out.push({ id: p.id, name: p.fullName, position: p.position || 'Person', contact: p.contact || null, contactLabel: p.contact ? 'Contact' : null,
      phone: toIntl(p.contact, dialOf.get(pCountries[0])), forParent: false, dob, ...parts(dob), schoolId: p.schoolId, source: 'person' });
  }
  const studentRows = await all(c.env.DB, `SELECT * FROM Student WHERE birthday IS NOT NULL AND (active IS NULL OR active = 1)${monthSql('birthday')}`);
  const classById = await mapByIn(c.env.DB, 'ClassLevel', 'id', [...new Set(studentRows.map((r) => r.classId).filter(Boolean))]);
  for (const s of studentRows) {
    const cl = s.classId ? classById.get(s.classId) || null : null;
    const sch = cl?.schoolId ? schoolById.get(cl.schoolId) || null : null;
    const ok = everyone || (sch && (countries.has(sch.countryId) || principalSchools.has(sch.id))) || (cl && teacherClasses.has(cl.id));
    if (!ok) continue;
    const contact = s.phone || s.fatherContact || s.motherContact || null;
    const contactLabel = s.phone ? 'Phone' : s.fatherContact ? `Father${s.fatherName ? ` (${s.fatherName})` : ''}` : s.motherContact ? `Mother${s.motherName ? ` (${s.motherName})` : ''}` : null;
    out.push({ id: s.id, name: s.fullName, position: `Student${cl?.name ? ` - ${cl.name}` : ''}${sch?.name ? ` (${sch.name})` : ''}`, contact, contactLabel,
      phone: toIntl(contact, dialOf.get(sch?.countryId)), forParent: !s.phone && !!contact, parentName: !s.phone ? (s.fatherContact ? s.fatherName : s.motherName) || null : null,
      dob: s.birthday, ...parts(s.birthday), schoolId: sch?.id || null, source: 'student' });
  }
  if (everyone) {
    for (const m of await all(c.env.DB, `SELECT * FROM MedicalTeamMember WHERE birthdate IS NOT NULL${monthSql('birthdate')}`)) {
      out.push({ id: m.id, name: m.fullName, position: `Medical Team${m.specialty ? ` - ${m.specialty}` : ''}`, contact: m.contact || null, contactLabel: m.contact ? 'Contact' : null,
        phone: toIntl(m.contact, null), forParent: false, dob: m.birthdate, ...parts(m.birthdate), schoolId: null, source: 'medical' });
    }
  }
  let list = out;
  if (mm) list = list.filter((p) => p.month === mm);
  if (q) { const l = q.toLowerCase(); list = list.filter((p) => p.name.toLowerCase().includes(l) || (p.position || '').toLowerCase().includes(l)); }
  return c.json(list.map((p) => ({ ...p, dob: String(p.dob).slice(0, 10) })));
});

// ───────────────────────── Map ─────────────────────────
const CENTROIDS = { ghana: [7.95, -1.02], egypt: [26.82, 30.80], kenya: [-0.02, 37.91], nigeria: [9.08, 8.68], ethiopia: [9.15, 40.49], uganda: [1.37, 32.29], tanzania: [-6.37, 34.89], 'south sudan': [6.88, 31.31], sudan: [12.86, 30.22], 'south africa': [-30.56, 22.94], 'ivory coast': [7.54, -5.55], "cote d'ivoire": [7.54, -5.55], togo: [8.62, 0.82], benin: [9.31, 2.32], cameroon: [7.37, 12.35], congo: [-0.23, 15.83], burundi: [-3.37, 29.92], gabon: [-0.80, 11.61], france: [46.6, 2.2], 'united states': [39.8, -98.6], usa: [39.8, -98.6], canada: [56.1, -106.3] };
function centroidFor(name) { if (!name) return null; const k = String(name).trim().toLowerCase(); if (CENTROIDS[k]) return CENTROIDS[k]; for (const [kk, v] of Object.entries(CENTROIDS)) if (k.includes(kk)) return v; return null; }
function jitter(base, seed, i) { if (!base) return null; const d = ((seed.charCodeAt(0) + seed.charCodeAt(seed.length - 1) + i * 37) % 100) / 100; return [base[0] + (d - 0.5) * 1.6, base[1] + ((d * 7 % 1) - 0.5) * 1.6]; }
app.get('/api/map/locations', async (c) => {
  const country = c.req.query('country'); const city = c.req.query('city');
  const schools = await all(c.env.DB, 'SELECT * FROM School');
  let enriched = [];
  // Three grouped queries instead of 3 per school.
  const countryById = await mapByIn(c.env.DB, 'Country', 'id', schools.map((s) => s.countryId), 'id, name');
  const missionCount = Object.fromEntries((await all(c.env.DB, 'SELECT schoolId, COUNT(*) AS n FROM MissionLog GROUP BY schoolId')).map((r) => [r.schoolId, r.n]));
  const peopleCount = Object.fromEntries((await all(c.env.DB, 'SELECT schoolId, COUNT(*) AS n FROM Person GROUP BY schoolId')).map((r) => [r.schoolId, r.n]));
  for (let i = 0; i < schools.length; i++) {
    const s = schools[i];
    const cref = s.countryId ? countryById.get(s.countryId) || null : null;
    const cname = cref?.name || s.country || 'Unknown';
    const mc = { n: missionCount[s.id] || 0 };
    const pc = { n: peopleCount[s.id] || 0 };
    let lat = s.latitude, lng = s.longitude, approx = false;
    if (lat == null || lng == null) { const cc = jitter(centroidFor(cname), s.id, i); if (cc) { lat = cc[0]; lng = cc[1]; approx = true; } }
    enriched.push({ id: s.id, name: s.name, country: cname, city: s.region || s.city, lat, lng, approx, missions: mc.n, people: pc.n, active: !!s.active });
  }
  if (country) enriched = enriched.filter(s => (s.country || '').toLowerCase().includes(country.toLowerCase()));
  if (city) enriched = enriched.filter(s => (s.city || '').toLowerCase().includes(city.toLowerCase()));
  const locations = enriched.filter(s => s.lat != null && s.lng != null);
  const byCountry = {}; for (const loc of locations) { (byCountry[loc.country || 'Unknown'] ||= []).push(loc); }
  return c.json({ locations, byCountry, total: locations.length });
});
app.get('/api/map/filters', async (c) => {
  const schools = await all(c.env.DB, 'SELECT * FROM School');
  const countrySet = new Set(), citySet = new Set(), counts = {};
  const countryById = await mapByIn(c.env.DB, 'Country', 'id', schools.map((s) => s.countryId), 'id, name');
  for (const s of schools) {
    const cref = s.countryId ? countryById.get(s.countryId) || null : null;
    const cn = cref?.name || s.country || null;
    if (cn) { countrySet.add(cn); counts[cn] = (counts[cn] || 0) + 1; }
    if (s.region) citySet.add(s.region); else if (s.city) citySet.add(s.city);
  }
  const countryMarkers = [...countrySet].map(cn => { const cc = centroidFor(cn); return cc ? { name: cn, lat: cc[0], lng: cc[1], schools: counts[cn] || 0 } : null; }).filter(Boolean);
  return c.json({ countries: [...countrySet].sort(), cities: [...citySet].sort(), countryMarkers });
});

// ───────────────────────── Form fields / Applications ─────────────────────────
app.get('/api/form-fields', async (c) => {
  const fields = await all(c.env.DB, 'SELECT * FROM FormField WHERE active = 1 ORDER BY "order" ASC');
  return c.json(fields.map(f => ({ ...f, required: !!f.required, active: !!f.active, options: f.options ? JSON.parse(f.options) : null })));
});
app.get('/api/form-fields/all', requireAuth(), requireRole(...CAN_MANAGE_FORM), async (c) => {
  const fields = await all(c.env.DB, 'SELECT * FROM FormField ORDER BY "order" ASC');
  return c.json(fields.map(f => ({ ...f, required: !!f.required, active: !!f.active, options: f.options ? JSON.parse(f.options) : null })));
});
app.post('/api/form-fields', requireAuth(), requireRole(...CAN_MANAGE_FORM), async (c) => {
  const { label, key, type = 'text', options, required = false, order = 0, active = true } = await c.req.json();
  const id = uuid();
  await insert(c.env.DB, 'FormField', { id, label, key, type, required: b(required), order, active: b(active), options: options ? JSON.stringify(options) : null, createdAt: nowIso() });
  const f = await one(c.env.DB, 'SELECT * FROM FormField WHERE id = ?', [id]);
  return c.json({ ...f, required: !!f.required, active: !!f.active, options: f.options ? JSON.parse(f.options) : null }, 201);
});
app.patch('/api/form-fields/:id', requireAuth(), requireRole(...CAN_MANAGE_FORM), async (c) => {
  const id = c.req.param('id'); const body = await c.req.json();
  if (body.options !== undefined) body.options = body.options ? JSON.stringify(body.options) : null;
  if (body.required !== undefined) body.required = b(body.required);
  if (body.active !== undefined) body.active = b(body.active);
  await update(c.env.DB, 'FormField', id, body);
  const f = await one(c.env.DB, 'SELECT * FROM FormField WHERE id = ?', [id]);
  return c.json({ ...f, required: !!f.required, active: !!f.active, options: f.options ? JSON.parse(f.options) : null });
});
app.delete('/api/form-fields/:id', requireAuth(), requireRole(...CAN_MANAGE_FORM), async (c) => { await del(c.env.DB, 'FormField', c.req.param('id')); return c.body(null, 204); });

app.post('/api/applications', async (c) => {
  // Public form: 10 submissions per IP per hour (security audit).
  if (!(await hit(c.env, `apply-ip:${clientIp(c)}`, 10, 3600))) return tooMany(c, 3600);
  const { values } = await c.req.json(); const id = uuid();
  await insert(c.env.DB, 'Application', { id, values: JSON.stringify(values || {}), submittedAt: nowIso() });
  return c.json({ id, message: 'Application submitted successfully!' }, 201);
});
app.get('/api/applications', requireAuth(), requireRole(...CAN_REVIEW_APPLICATIONS), async (c) => {
  const apps = await all(c.env.DB, 'SELECT * FROM Application ORDER BY submittedAt DESC');
  return c.json(apps.map(a => ({ ...a, values: JSON.parse(a.values) })));
});
app.delete('/api/applications/:id', requireAuth(), requireRole('admin'), async (c) => { await del(c.env.DB, 'Application', c.req.param('id')); return c.body(null, 204); });

// ───────────────────────── Documents: curriculum / values / formation ─────────────────────────
// (File upload omitted here — handled separately via R2; these cover CRUD + assignments.)
function docRoutes(path, table, joinClass, classLink, schoolLink, classCol, scCol, opts = {}) {
  // When `validateUrl` is set (curriculum link mode, Req 1), any submitted
  // `fileUrl` must be a well-formed http(s) URL. Legacy file-based items are
  // created via the multipart upload path (uploads.js) and are untouched, so
  // GET keeps returning both link-based and legacy file-based items (Req 1.4).
  const { validateUrl = false } = opts;
  app.get(`/api/${path}`, async (c) => {
    const items = await all(c.env.DB, `SELECT * FROM ${table} ORDER BY title ASC`);
    for (const it of items) {
      if (joinClass) it.classes = await all(c.env.DB, `SELECT cc.*, cl.name AS className FROM ${classLink} cc JOIN ClassLevel cl ON cl.id = cc.classId WHERE cc.${classCol} = ?`, [it.id]);
      it.schools = await all(c.env.DB, `SELECT sl.*, s.name AS schoolName FROM ${schoolLink} sl JOIN School s ON s.id = sl.schoolId WHERE sl.${scCol} = ?`, [it.id]);
    }
    return c.json(items);
  });
  app.post(`/api/${path}`, requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
    const body = await c.req.json(); const id = body.id || uuid();
    const { classIds, schoolIds, ...rest } = body;
    // Req 1.2 / 1.5: reject a link submission whose fileUrl is not http(s).
    if (validateUrl && rest.fileUrl !== undefined && rest.fileUrl !== null) {
      const res = validateCurriculumUrl(rest.fileUrl);
      if (!res.ok) return c.json({ error: res.error, field: 'fileUrl' }, 422);
      rest.fileUrl = res.value;
    }
    await insert(c.env.DB, table, { id, createdAt: nowIso(), ...rest });
    if (joinClass && Array.isArray(classIds)) for (const cid of classIds) await run(c.env.DB, `INSERT OR IGNORE INTO ${classLink} (${classCol}, classId) VALUES (?, ?)`, [id, cid]);
    if (Array.isArray(schoolIds)) for (const sid of schoolIds) await run(c.env.DB, `INSERT OR IGNORE INTO ${schoolLink} (${scCol}, schoolId, status) VALUES (?, ?, 'expected')`, [id, sid]);
    return c.json(await one(c.env.DB, `SELECT * FROM ${table} WHERE id = ?`, [id]), 201);
  });
  app.patch(`/api/${path}/:id`, requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
    const id = c.req.param('id'); const body = await c.req.json();
    const data = {}; for (const k of ['title', 'description', 'language']) if (body[k] !== undefined) data[k] = body[k];
    // Req 1.2 / 1.5: validate fileUrl on update when a link is provided.
    if (validateUrl && body.fileUrl !== undefined && body.fileUrl !== null) {
      const res = validateCurriculumUrl(body.fileUrl);
      if (!res.ok) return c.json({ error: res.error, field: 'fileUrl' }, 422);
      data.fileUrl = res.value;
    }
    const t = txn(c.env.DB);
    if (Object.keys(data).length) await t.update(table, id, data);
    if (Array.isArray(body.schoolIds)) {
      const keep = body.schoolIds;
      t.run(`DELETE FROM ${schoolLink} WHERE ${scCol} = ? AND schoolId NOT IN (${keep.map(() => '?').join(',') || "''"})`, [id, ...keep]);
      for (const sid of keep) t.run(`INSERT OR IGNORE INTO ${schoolLink} (${scCol}, schoolId, status) VALUES (?, ?, 'expected')`, [id, sid]);
    }
    if (joinClass && Array.isArray(body.classIds)) {
      t.run(`DELETE FROM ${classLink} WHERE ${classCol} = ?`, [id]);
      for (const cid of body.classIds) t.run(`INSERT OR IGNORE INTO ${classLink} (${classCol}, classId) VALUES (?, ?)`, [id, cid]);
    }
    await t.commit();
    return c.json(await one(c.env.DB, `SELECT * FROM ${table} WHERE id = ?`, [id]));
  });
  app.patch(`/api/${path}/:id/school/:schoolId`, requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
    const { status } = await c.req.json();
    await run(c.env.DB, `UPDATE ${schoolLink} SET status = ? WHERE ${scCol} = ? AND schoolId = ?`, [status, c.req.param('id'), c.req.param('schoolId')]);
    return c.json({ ok: true });
  });
  app.delete(`/api/${path}/:id`, requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => { await del(c.env.DB, table, c.req.param('id')); return c.body(null, 204); });
}
docRoutes('curriculum-docs', 'Curriculum', true, 'CurriculumClass', 'CurriculumSchool', 'curriculumId', 'curriculumId', { validateUrl: true });
docRoutes('values-classes', 'ValuesClass', true, 'ValuesClassClass', 'ValuesClassSchool', 'valuesClassId', 'valuesClassId');
docRoutes('formation', 'Formation', false, null, 'FormationSchool', null, 'formationId');

// ───────────────────────── Morning Assembly ─────────────────────────
app.get('/api/morning-assembly', async (c) => {
  const schoolId = c.req.query('schoolId');
  const rows = schoolId
    ? await all(c.env.DB, 'SELECT * FROM MorningAssembly WHERE schoolId = ? ORDER BY date DESC', [schoolId])
    : await all(c.env.DB, 'SELECT * FROM MorningAssembly ORDER BY date DESC');
  return c.json(rows);
});
app.delete('/api/morning-assembly/:id', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => { await del(c.env.DB, 'MorningAssembly', c.req.param('id')); return c.body(null, 204); });

// Auth, accounts, user management (login/change/forgot/reset + scoped user CRUD)
registerAccounts(app);
// Logs, dashboard, missions
registerLogs(app);
// Structured log forms (the 8 forms) + admin-editable question/value lists
registerForms(app);

// Configurable follow-up form question management (platform-enhancements-v2 §6)
registerFollowup(app);
// Reports (the 11 report types, §8) with date-range aggregation
registerReports(app);
// Global search (people/schools/news/activities, scope-aware)
registerSearch(app);
// Detail endpoints (person/school/news/activity) for search + list clicks
registerDetails(app);
// Email subscriptions (news/school/country/birthdays) + unsubscribe
registerSubscriptions(app);
// Email verification (prerequisite for subscription opt-in)
const { registerVerify } = await import('./verify.js');
registerVerify(app);
// "Needs attention" panel (role-specific, scope-limited)
registerAttention(app);
registerRoles(app);
// Timetables (§13): CSV upload + ministry-rule validation + visitation prefill
registerTimetables(app);
// Per-country holidays (attendance spec)
registerHolidays(app);
// Student attendance (attendance spec)
registerAttendance(app);
// Monthly grades (education center academics)
registerGrades(app);
// School academic module (subjects, marks, promotion, grade reports)
registerAcademics(app);

// Automatic promotions flow (platform-enhancements-v2 §13): compute → apply
registerPromotions(app);
// Personal "My …" views for teacher/principal/priest/resident (read-only)
registerMy(app);
registerBackground(app);
registerPromotionV2(app);
// R2 uploads + file serving
registerUploads(app);

// Manual trigger for the weekly emails (admin) — lets you test without waiting
// for the cron. ?freq=weekly|monthly.
app.post('/api/admin/send-digests', requireAuth(), requireRole('admin'), async (c) => {
  const { runWeeklyEmails } = await import('./mailer.js');
  const freq = c.req.query('freq') === 'monthly' ? 'monthly' : 'weekly';
  const res = await runWeeklyEmails(c.env, { freq });
  return c.json(res);
});

// 404 fallback
app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

// Export both the HTTP handler (Hono app) and the scheduled (cron) handler so
// Cloudflare can run weekly/monthly subscription emails.
export default {
  fetch: app.fetch,
  async scheduled(event, env, ctx) {
    const { runWeeklyEmails } = await import('./mailer.js');
    // Each run records its result in Setting (`job:<name>`) so a failure is
    // visible: admins get a Needs-attention alert (attention.js).
    const record = async (name, fn) => {
      const started = new Date().toISOString();
      try {
        await fn();
        await env.DB.prepare('INSERT INTO Setting (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
          .bind(`job:${name}`, JSON.stringify({ ok: true, at: started })).run();
      } catch (e) {
        console.error(`Scheduled job ${name} failed:`, e?.stack || e);
        await env.DB.prepare('INSERT INTO Setting (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
          .bind(`job:${name}`, JSON.stringify({ ok: false, at: started, error: String(e?.message || e).slice(0, 300) })).run().catch(() => {});
      }
    };
    // 00:30 UTC daily: auto-finalize ended semesters with every grade, year-end
    // promotion, close expired summer make-ups.
    if (event.cron === '30 0 * * *') {
      ctx.waitUntil((async () => {
        await record('daily', () => dailyAcademicJob(env));
        // Housekeeping: expired rate-limit windows, idempotency keys and reset tokens.
        await record('cleanup', () => env.DB.batch([
          env.DB.prepare('DELETE FROM RateLimit WHERE windowStart < ?').bind(Math.floor(Date.now() / 1000) - 86400),
          env.DB.prepare('DELETE FROM IdempotencyKey WHERE createdAt < ?').bind(Date.now() - IDEMPOTENCY_TTL_MS),
          env.DB.prepare("DELETE FROM PasswordReset WHERE expiresAt < datetime('now', '-7 days')"),
        ]));
        // Digests that a capped Sunday / 1st-of-month run didn't finish.
        await record('email-resume', async () => {
          await runWeeklyEmails(env, { freq: 'weekly', resume: true });
          await runWeeklyEmails(env, { freq: 'monthly', resume: true });
        });
      })());
      return;
    }
    // Sunday 07:00 → weekly digests; 1st of the month 07:00 → monthly digests.
    // (The monthly trigger used to send the weekly digest a second time.)
    if (event.cron === '0 7 1 * *') { ctx.waitUntil(record('monthly-email', () => runWeeklyEmails(env, { freq: 'monthly' }))); return; }
    ctx.waitUntil(record('weekly-email', () => runWeeklyEmails(env, { freq: 'weekly' })));
  },
};
