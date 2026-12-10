// Scope resolution: which schools/countries a user may see/act on.
// Global roles (admin/viewer/legacy) see everything. Scoped roles are limited
// to their assigned schools + every school in their assigned countries
// (country assignment includes future schools automatically).
import { all, one } from './db.js';
import { GLOBAL_ROLES } from './permissions.js';

export function rolesOf(user) {
  return Array.isArray(user?.roles)
    ? user.roles
    : String(user?.role || '').split(',').map(r => r.trim()).filter(Boolean);
}

export function isGlobal(user) {
  return rolesOf(user).some(r => GLOBAL_ROLES.includes(r));
}

// Returns { all: true } for global roles, or { all:false, schoolIds:Set, countryIds:Set }.
export async function resolveScope(env, user) {
  if (isGlobal(user)) return { all: true, schoolIds: null, countryIds: null };
  const schoolRows = await all(env.DB, 'SELECT schoolId FROM UserSchool WHERE userId = ?', [user.id]);
  const countryRows = await all(env.DB, 'SELECT countryId FROM UserCountry WHERE userId = ?', [user.id]);
  const countryIds = new Set(countryRows.map(r => r.countryId));
  const schoolIds = new Set(schoolRows.map(r => r.schoolId));
  // Expand country assignments to their schools (incl. future — resolved live).
  // Teachers / principals (without a country-level role) are linked to a country
  // only for country news; their SCHOOL scope stays their own school(s).
  const rl = rolesOf(user);
  const countryLevel = rl.some((r) => ['resident', 'priest', 'team_member', 'viewer', 'content_editor', 'reviewer', 'form_manager'].includes(r));
  if (countryIds.size && countryLevel) {
    const placeholders = [...countryIds].map(() => '?').join(',');
    const schoolsInCountries = await all(env.DB, `SELECT id FROM School WHERE countryId IN (${placeholders})`, [...countryIds]);
    for (const s of schoolsInCountries) schoolIds.add(s.id);
  }
  // Teachers / principals: also every school they actually work at (main
  // school, extra schools, or a class/subject they teach there).
  if (!countryLevel && rl.some((r) => ['teacher', 'principal'].includes(r))) {
    const extra = await all(env.DB,
      `SELECT p.schoolId AS id FROM User u JOIN Person p ON p.id = u.personId WHERE u.id = ?1 AND p.schoolId IS NOT NULL
       UNION SELECT ps.schoolId FROM User u JOIN PersonSchool ps ON ps.personId = u.personId WHERE u.id = ?1
       UNION SELECT cl.schoolId FROM User u JOIN ClassSubjectTeacher cst ON cst.teacherId = u.personId JOIN ClassSubject cs ON cs.id = cst.classSubjectId JOIN ClassLevel cl ON cl.id = cs.classId WHERE u.id = ?1
       UNION SELECT cl.schoolId FROM User u JOIN ClassTeacher ct ON ct.teacherId = u.personId JOIN ClassLevel cl ON cl.id = ct.classId WHERE u.id = ?1`, [user.id]);
    for (const r of extra) if (r.id) schoolIds.add(r.id);
  }
  return { all: false, schoolIds, countryIds };
}

// True if the user may access a given school.
export function canSchool(scope, schoolId) {
  return scope.all || (schoolId && scope.schoolIds.has(schoolId));
}

// True if the user may access a given country (assigned country, or country of
// an assigned school, or a priest/resident whose priestCountryId matches).
export function canCountry(scope, countryId) {
  if (!countryId) return false;
  if (scope.all) return true;
  return scope.countryIds?.has(countryId) || false;
}

// ── Content visibility (spec: login-gated-platform) ──
// Decide whether a viewer may see a News/Activity item.
//   item = { isPublic:boolean, countryId, schoolId, schoolCountryId }
//   viewerCountryId = the viewer's own country (priest/resident) if any.
// Rules:
//   - public  → everyone with an account.
//   - admin   → everything.
//   - viewer-only → public only.
//   - school-linked → viewer's scope covers that school, OR priest/resident
//                     whose country == the school's country.
//   - country-linked → viewer's scope covers that country (incl. team_member),
//                     OR priest/resident/teacher/worker/principal in that country.
//   - unlinked & not public → staff with any scope (admin/team/resident/priest).
export function canSeeContent(scope, roles, item, viewerCountryId) {
  if (item.isPublic) return true;
  if (roles.includes('admin')) return true;
  // viewer with no stronger role → public only. Checked BEFORE scope.all:
  // viewer is a global role (scope.all), so the old order let viewers see
  // every non-public item, contradicting the rule documented above.
  const onlyViewer = roles.length > 0 && roles.every((r) => r === 'viewer');
  if (onlyViewer) return false;
  if (scope.all) return true;
  const effCountry = item.countryId || item.schoolCountryId || null;
  if (item.schoolId) {
    if (scope.schoolIds?.has(item.schoolId)) return true;
    if ((roles.includes('priest') || roles.includes('resident')) && viewerCountryId && viewerCountryId === item.schoolCountryId) return true;
    return canCountry(scope, item.schoolCountryId);
  }
  if (effCountry) {
    if (canCountry(scope, effCountry)) return true;
    if (viewerCountryId && viewerCountryId === effCountry) return true;
    return false;
  }
  // Unlinked, not public → any scoped staff (non-viewer) sees it.
  return roles.some((r) => ['team_member', 'resident', 'priest'].includes(r));
}

// Build a SQL "schoolId IN (...)" clause + params for the user's scope, or null
// if global (no restriction). Use to filter list queries by accessible schools.
export function schoolInClause(scope, column = 'schoolId') {
  if (scope.all) return { clause: '', params: [] };
  const ids = [...scope.schoolIds];
  if (!ids.length) return { clause: ` AND ${column} IN ('__none__')`, params: [] };
  return { clause: ` AND ${column} IN (${ids.map(() => '?').join(',')})`, params: ids };
}


// ── Write guards (used by every school-bound write) ──
// Admins/global roles pass; everyone else must have the target school (or,
// for country-level records, the country) in their scope. Returns a Response
// to send back, or null when allowed. A missing target is denied for
// non-global users (they can't act on things we can't place).
export async function denyWrite(c, { schoolId = null, countryId = null } = {}) {
  const scope = await resolveScope(c.env, c.get('user'));
  if (scope.all) return null;
  if (schoolId && scope.schoolIds.has(schoolId)) return null;
  if (!schoolId && countryId && scope.countryIds.has(countryId)) return null;
  return c.json({ error: 'Outside your scope — you can only change schools in your own country/school.' }, 403);
}

// Resolve the school that owns a record (null when not found).
export async function schoolOf(env, kind, id) {
  if (!id) return null;
  const q = {
    class: 'SELECT schoolId AS s FROM ClassLevel WHERE id = ?',
    classSubject: 'SELECT cl.schoolId AS s FROM ClassSubject cs JOIN ClassLevel cl ON cl.id = cs.classId WHERE cs.id = ?',
    classSubjectTeacher: 'SELECT cl.schoolId AS s FROM ClassSubjectTeacher cst JOIN ClassSubject cs ON cs.id = cst.classSubjectId JOIN ClassLevel cl ON cl.id = cs.classId WHERE cst.id = ?',
    component: 'SELECT cl.schoolId AS s FROM GradeComponent gc JOIN ClassSubject cs ON cs.id = gc.classSubjectId JOIN ClassLevel cl ON cl.id = cs.classId WHERE gc.id = ?',
    subject: 'SELECT schoolId AS s FROM Subject WHERE id = ?',
    year: 'SELECT schoolId AS s FROM SchoolYear WHERE id = ?',
    semester: 'SELECT y.schoolId AS s FROM Semester sm JOIN SchoolYear y ON y.id = sm.schoolYearId WHERE sm.id = ?',
    student: 'SELECT cl.schoolId AS s FROM Student st JOIN ClassLevel cl ON cl.id = st.classId WHERE st.id = ?',
    markItem: 'SELECT cl.schoolId AS s FROM MarkItem mi JOIN GradeComponent gc ON gc.id = mi.componentId JOIN ClassSubject cs ON cs.id = gc.classSubjectId JOIN ClassLevel cl ON cl.id = cs.classId WHERE mi.id = ?',
  }[kind];
  if (!q) return null;
  const r = await one(env.DB, q, [id]);
  return r?.s || null;
}
