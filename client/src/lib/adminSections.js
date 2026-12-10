// Single source of truth for the admin/management sections (spec:
// login-gated-platform §4 "unified navigation"). Both the top navbar and the
// AdminHome tab bar build their lists from this so the two always agree and are
// filtered by the same capability rules.
//
// school-center-management §1: the admin surface is now organized into two
// distinct areas — School Management (`schoolMgmt`) and Center Management
// (`centerMgmt`) — each fronted by its institution list plus the shared
// operational screens scoped to that institution kind. Sections that are not
// institution-specific (users, forms, logs, subscriptions, …) live outside the
// two areas as `global` sections. Legacy `?tab=` identifiers continue to
// resolve to the new screens via `resolveLegacyTabId`.
import { can, capScope, hasRole } from './permissions.js';

// Area identifiers used to group institution-specific sections.
// Two-level admin nav: pick an AREA (top row), then a SECTION inside it.
// Reports live WITH their data (School/Center/Servants each own their reports);
// Administration is a muted settings area, sub-grouped by intent.
export const AREA_SCHOOL = 'schoolMgmt';
export const AREA_CENTER = 'centerMgmt';
// FLAME Servants Management: the Servant people — list, attendance, report.
export const AREA_SERVANTS = 'servants';
// Administration: cross-cutting system settings (muted gear area).
export const AREA_ADMIN = 'admin';

// The institution kind each area targets for its list + shared screens. The
// Reports area is cross-institution and intentionally has no kind.
export const AREA_KIND = {
  [AREA_SCHOOL]: 'school',
  [AREA_CENTER]: 'education_center',
};

// Legacy `?tab=` ids that used to exist before the School/Center restructure.
// They must keep resolving to the new screen ids so old links/bookmarks and the
// navbar deep-links keep working (Requirement 1.4).
const LEGACY_TAB_IDS = {
  // The old flat "Database" tab landed on People.
  database: 'people',
  // Historic aliases that pointed at the now-split institution screens.
  institutions: 'schools',
  educationcenters: 'centers',
  'education-centers': 'centers',
  centergrades: 'grades',
  schoolacademics: 'academics',
  markentry: 'marks',
  'mark-entry': 'marks',
  'grade-entry': 'marks',
  globallevels: 'levels',
  'class-levels': 'levels',
  // Old center 'Structure'/'Academics' links now open Center -> Courses.
  centercourses: 'centercourses',
  courses: 'centercourses',
  centerstructure: 'centercourses',
  'center-structure': 'centercourses',
  centeracademics: 'centercourses',
  'center-academics': 'centercourses',
  // platform-enhancements-v2 §17.2: prior links to the Grades and Attendance
  // reports must keep resolving now that both live under the Reports area. The
  // canonical screen ids (`gradereport`, `attreport`) are unchanged; only their
  // grouping moved, so these aliases cover older/alternate spellings.
  gradesreport: 'gradereport',
  gradereports: 'gradereport',
  'grades-report': 'gradereport',
  attendancereport: 'attreport',
  attendancereports: 'attreport',
  'attendance-report': 'attreport',
  reports: 'gradereport',
  // Servant-area aliases. NOTE: `teamattendance`/`teamattreport` are now REAL
  // section ids for the team-member attendance screens (role-based-views Req 9),
  // so they are intentionally NOT aliased here. Only the older servant-specific
  // spellings resolve to the servant report.
  teamattendancereport: 'servantreport',
  servantattreport: 'servantreport',
  servantslist: 'servants',
  servantatt: 'servantattendance',
};

// Resolve a (possibly legacy) tab id to the canonical screen id in use today.
// Unknown/current ids pass through unchanged so callers can use this freely.
export function resolveLegacyTabId(id) {
  if (!id) return id;
  return LEGACY_TAB_IDS[id] || id;
}

// A tab lets the user create/edit when `manage` is true; otherwise it's read-only.
// `group` tags institution-specific sections with their area; sections without a
// group are global (shown outside the two management areas).
export function adminSectionsFor(roles, opts) {
  const isAdmin = hasRole(roles, 'admin');
  const canFillAnyForm = ['fillAssemblyValuesActivities', 'fillFormation', 'fillFollowUpMedical', 'fillVisitation']
    .some((cap) => can(roles, cap));
  const scopeIsManage = capScope(roles, 'uploadTimetable') !== 'view';

  const canViewReports = can(roles, 'viewAttendance') || can(roles, 'seeReports');
  // role-based-views Req 9: recording team-member attendance needs admin or the
  // Coordinator flag (passed via opts); viewing the report follows the capability.
  const coordinator = !!(opts && opts.coordinator);
  // Recording AND viewing the team-member report are both restricted to Admin
  // and a Coordinator-flagged Team Member — no one else (updated rule).
  const canRecordTeamAtt = isAdmin || (hasRole(roles, 'team_member') && coordinator);
  const canViewTeamAtt = canRecordTeamAtt;

  return [
    // ── 🏫 School area ── (Manage then Reports; labels are short since the area implies context)
    { id: 'schools',      label: '🏫 Schools',          group: AREA_SCHOOL, sub: 'Manage',  show: isAdmin,                          manage: true },
    { id: 'classoverview', label: '🗂️ Class Overview', group: AREA_SCHOOL, sub: 'Manage',  show: isAdmin || canViewReports,       manage: false },
    { id: 'academics',    label: '📚 Academics',        group: AREA_SCHOOL, sub: 'Manage',  show: isAdmin,                          manage: true },
    { id: 'marks',        label: '✏️ Grade Entry',       group: AREA_SCHOOL, sub: 'Manage',  show: can(roles, 'markAttendance'),     manage: true },
    { id: 'timetables',   label: '📅 Timetables',       group: AREA_SCHOOL, sub: 'Manage',  show: can(roles, 'uploadTimetable'),    manage: scopeIsManage },
    { id: 'attendance',   label: '🧮 Attendance',       group: AREA_SCHOOL, sub: 'Manage',  show: can(roles, 'markAttendance'),     manage: true },
    // Promotion: admin decides; residents/priests see their schools' results read-only.
    { id: 'promotion',    label: '⬆️ Promotion',         group: AREA_SCHOOL, sub: 'Manage',  show: isAdmin || hasRole(roles, 'resident') || hasRole(roles, 'priest'), manage: isAdmin },
    { id: 'missinggrades', label: '⚠️ Missing Grades', group: AREA_SCHOOL, sub: 'Reports', show: isAdmin || canViewReports,       manage: false },
    { id: 'gradereport',  label: '📈 Grades Report',    group: AREA_SCHOOL, sub: 'Reports', show: canViewReports,                   manage: false },
    { id: 'attreport',    label: '📊 Attendance Report', group: AREA_SCHOOL, sub: 'Reports', show: canViewReports,                  manage: false },

    // ── 🎓 Center area ──
    { id: 'centers',          label: '🎓 Education Centers', group: AREA_CENTER, sub: 'Manage',  show: isAdmin,                        manage: true },
    { id: 'centercourses',    label: '📘 Courses',           group: AREA_CENTER, sub: 'Manage',  show: isAdmin,                        manage: true },
    { id: 'centertimetables', label: '📅 Timetables',        group: AREA_CENTER, sub: 'Manage',  show: can(roles, 'uploadTimetable'),  manage: scopeIsManage },
    { id: 'centerattendance', label: '🧮 Attendance',        group: AREA_CENTER, sub: 'Manage',  show: can(roles, 'markAttendance'),   manage: true },
    { id: 'grades',           label: '🏅 Grades',            group: AREA_CENTER, sub: 'Manage',  show: can(roles, 'markAttendance'),   manage: true },
    { id: 'centergradereport', label: '📈 Grades Report',    group: AREA_CENTER, sub: 'Reports', show: canViewReports,                 manage: false },
    { id: 'centerattreport',   label: '📊 Attendance Report', group: AREA_CENTER, sub: 'Reports', show: canViewReports,                manage: false },

    // ── 🙏 FLAME Servants area ── (role-based-views Req 2: Admin ONLY)
    { id: 'servants',          label: '🙏 Servants',           group: AREA_SERVANTS, sub: 'Manage',  show: isAdmin, manage: true },
    { id: 'servantattendance', label: '🧮 Take Attendance',    group: AREA_SERVANTS, sub: 'Manage',  show: isAdmin, manage: true },
    { id: 'servantreport',     label: '📊 Attendance Report',  group: AREA_SERVANTS, sub: 'Reports', show: isAdmin, manage: false },

    // ── ⚙️ Administration area ── (muted, far right; sub-grouped by intent)
    { id: 'people',       label: '👥 People',               group: AREA_ADMIN, sub: 'Directory',   show: isAdmin,                          manage: true },
    { id: 'countries',    label: '🌍 Countries',            group: AREA_ADMIN, sub: 'Directory',   show: isAdmin,                          manage: true },
    { id: 'levels',       label: '🌐 Class Levels',         group: AREA_ADMIN, sub: 'Directory',   show: isAdmin,                          manage: true },
    { id: 'users',        label: '🔑 Users',                group: AREA_ADMIN, sub: 'Access',      show: can(roles, 'manageUsers'),        manage: true },
    { id: 'form',         label: '📝 Application Form',     group: AREA_ADMIN, sub: 'Recruitment', show: can(roles, 'manageForm'),         manage: true },
    { id: 'applications', label: '📨 Applications',         group: AREA_ADMIN, sub: 'Recruitment', show: can(roles, 'manageApplications'), manage: true },
    { id: 'logforms',     label: '📝 Log a Form',           group: AREA_ADMIN, sub: 'Logging',     show: canFillAnyForm,                   manage: true },
    { id: 'followup',     label: '🔁 Follow-up Questions',  group: AREA_ADMIN, sub: 'Logging',     show: isAdmin,                          manage: true },
    { id: 'logs',         label: '📊 Logs & Reports',       group: AREA_ADMIN, sub: 'Logging',     show: can(roles, 'seeLogs') || can(roles, 'seeReports') },
    // Team-member attendance (role-based-views Req 9). Recording is gated by the
    // Coordinator flag; the report is visible to team members / residents / priests.
    { id: 'teamattendance', label: '🧮 Team Attendance',     group: AREA_ADMIN, sub: 'Team',       show: canRecordTeamAtt, manage: true },
    { id: 'teamattreport',  label: '📊 Team Att. Report',    group: AREA_ADMIN, sub: 'Team',       show: canViewTeamAtt,   manage: false },
    { id: 'subs',         label: '✉️ Subscriptions',         group: AREA_ADMIN, sub: 'System',      show: true },
  ].filter((t) => t.show);
}

// Two-level nav model. Returns the ordered AREAS; each area carries its visible
// sections, further split into ordered SUB-GROUPS (by each section's `sub`).
// AdminHome shows one area at a time: the area row on top, then only the active
// area's grouped section pills. Empty areas (no permitted sections) are dropped.
//
// Area order: the three operational areas (School, Center, Servants), then the
// muted Administration (gear:true) pinned to the far right.
const AREA_META = [
  { id: AREA_SCHOOL,   label: '🏫 School',        kind: AREA_KIND[AREA_SCHOOL] },
  { id: AREA_CENTER,   label: '🎓 Center',        kind: AREA_KIND[AREA_CENTER] },
  { id: AREA_SERVANTS, label: '🙏 FLAME Servants' },
  { id: AREA_ADMIN,    label: '⚙️ Administration', gear: true },
];

// Build an area's ordered sub-groups: [{ name, sections:[...] }, ...], keeping
// the first-seen order of both the groups and the sections within them.
function groupSections(sections) {
  const order = [];
  const map = new Map();
  for (const s of sections) {
    const name = s.sub || '';
    if (!map.has(name)) { map.set(name, []); order.push(name); }
    map.get(name).push(s);
  }
  return order.map((name) => ({ name, sections: map.get(name) }));
}

export function adminAreasFor(roles, opts) {
  const sections = adminSectionsFor(roles, opts);
  const areas = AREA_META
    .map((a) => {
      const own = sections.filter((s) => s.group === a.id);
      return { ...a, sections: own, groups: groupSections(own) };
    })
    .filter((a) => a.sections.length);
  // `global` kept for backward-compat (now always empty — every section has an
  // area). AdminHome reads `areas`; the flat union is still handy for tab lookup.
  return { areas, global: sections.filter((s) => !s.group) };
}
