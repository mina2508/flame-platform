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
export const AREA_SCHOOL = 'schoolMgmt';
export const AREA_CENTER = 'centerMgmt';
// platform-enhancements-v2 §17: Grades, Attendance, and Team Member reports are
// grouped under a single Reports area. The area is not institution-specific, so
// it has no target `kind`; each entry is gated by its own report-view
// permission and the area hides entirely when none are permitted (Req 17.3/17.4).
export const AREA_REPORTS = 'reports';
// FLAME Servants Management: a dedicated admin area for the Servant people
// (added in the Servants list). Holds the servants list, daily attendance
// recording, and the servant-only attendance report. Not institution-specific.
export const AREA_SERVANTS = 'servants';

// The institution kind each area targets for its list + shared screens. The
// Reports area is cross-institution and intentionally has no kind.
export const AREA_KIND = {
  [AREA_SCHOOL]: 'school',
  [AREA_CENTER]: 'education_center',
};

// platform-enhancements-v2 §17/§20.4: the report entries grouped under the
// Reports area, each gated by its own report-view permission. The area is
// shown iff at least one entry is permitted and is hidden entirely otherwise
// (Req 17.3/17.4). Centralizing the ids here keeps AdminHome's render switch,
// the legacy-alias table, and the visibility predicate in agreement.
export const REPORT_ENTRIES = [
  { id: 'gradereport',   label: '📈 Grades Report',          cap: 'viewAttendance' },
  { id: 'attreport',     label: '🧮 Attendance Report',      cap: 'viewAttendance' },
  // The servant (team-member) attendance report now lives in the FLAME Servants
  // Management area, scoped to servants only — not under generic Reports.
];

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
  // Center academics was previously "Center Structure" (id centerstruct, kept).
  centerstructure: 'centerstruct',
  'center-structure': 'centerstruct',
  centeracademics: 'centerstruct',
  'center-academics': 'centerstruct',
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
  // The team-member report moved into the FLAME Servants area as the servant
  // attendance report; old ids (and earlier draft ids) resolve to it.
  teamattendance: 'servantreport',
  'team-attendance': 'servantreport',
  teamattendancereport: 'servantreport',
  teamattreport: 'servantreport',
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
export function adminSectionsFor(roles) {
  const isAdmin = hasRole(roles, 'admin');
  const canFillAnyForm = ['fillAssemblyValuesActivities', 'fillFormation', 'fillFollowUpMedical', 'fillVisitation']
    .some((cap) => can(roles, cap));
  const scopeIsManage = capScope(roles, 'uploadTimetable') !== 'view';

  return [
    // ── School Management area: everything school-related, pre-scoped to schools ──
    { id: 'schools',      label: '🏫 Schools',                group: AREA_SCHOOL, show: isAdmin,                          manage: true },
    { id: 'academics',    label: '📚 School Academics',        group: AREA_SCHOOL, show: isAdmin,                          manage: true },
    { id: 'marks',        label: '✏️ Grade Entry',             group: AREA_SCHOOL, show: can(roles, 'markAttendance'),     manage: true },
    { id: 'timetables',   label: '📅 School Timetables',      group: AREA_SCHOOL, show: can(roles, 'uploadTimetable'),    manage: scopeIsManage },
    { id: 'attendance',   label: '🧮 School Attendance',      group: AREA_SCHOOL, show: can(roles, 'markAttendance'),     manage: true },
    { id: 'promotion',    label: '⬆️ Promotion',               group: AREA_SCHOOL, show: isAdmin,                          manage: true },

    // ── Center Management area: everything center-related, pre-scoped to centers ──
    { id: 'centers',        label: '🎓 Education Centers',     group: AREA_CENTER, show: isAdmin,                          manage: true },
    { id: 'centerstruct',   label: '🗂️ Center Academics',       group: AREA_CENTER, show: isAdmin,                          manage: true },
    { id: 'centertimetables', label: '📅 Center Timetables',   group: AREA_CENTER, show: can(roles, 'uploadTimetable'),    manage: scopeIsManage },
    { id: 'centerattendance', label: '🧮 Center Attendance',   group: AREA_CENTER, show: can(roles, 'markAttendance'),     manage: true },
    { id: 'grades',         label: '🏅 Center Grades',         group: AREA_CENTER, show: can(roles, 'markAttendance'),     manage: true },

    // ── FLAME Servants Management area: servant list + attendance + reports ──
    { id: 'servants',          label: '🙏 Servants',            group: AREA_SERVANTS, show: isAdmin,                        manage: true },
    { id: 'servantattendance', label: '🧮 Take Attendance',     group: AREA_SERVANTS, show: can(roles, 'markAttendance'),   manage: true },
    { id: 'servantreport',     label: '📊 Attendance Reports',  group: AREA_SERVANTS, show: can(roles, 'seeReports') || can(roles, 'viewAttendance'), manage: false },

    // ── Reports area (platform-enhancements-v2 §17/§20.4) ──
    // Grades and Attendance reports grouped together. Each entry is shown iff
    // its own report-view permission passes; the area as a whole is hidden when
    // none are permitted (handled by adminAreasFor). The servant/team report
    // moved into the FLAME Servants area above.
    ...REPORT_ENTRIES.map((e) => ({ id: e.id, label: e.label, group: AREA_REPORTS, show: can(roles, e.cap) })),

    // ── Global sections (not institution-specific) ──
    { id: 'people',       label: '👥 People',                 show: isAdmin,                          manage: true },
    { id: 'countries',    label: '🌍 Countries',              show: isAdmin,                          manage: true },
    { id: 'users',        label: '🔑 Users',                  show: can(roles, 'manageUsers'),        manage: true },
    // News & Activities are managed in-place on their own pages now (no separate tab).
    { id: 'form',         label: '📝 Application Form',       show: can(roles, 'manageForm'),         manage: true },
    { id: 'applications', label: '📨 Applications',           show: can(roles, 'manageApplications'), manage: true },
    { id: 'logforms',     label: '📝 Log a Form',             show: canFillAnyForm,                   manage: true },
    { id: 'followup',     label: '🔁 Follow-up Questions',    show: isAdmin,                          manage: true },
    // Missions is a top-nav destination now (role-aware inside the page); it is
    // no longer repeated as an admin tab.
    { id: 'logs',         label: '📊 Logs & Reports',         show: can(roles, 'seeLogs') || can(roles, 'seeReports') },
    { id: 'subs',         label: '✉️ Subscriptions',          show: true },
  ].filter((t) => t.show);
}

// Group the visible sections into the two management areas plus the global
// sections. Each area carries its target institution `kind` and the ordered
// list of sections (its list screen first, then the shared screens). AdminHome
// renders School Management and Center Management from this (Requirements
// 1.1–1.3); sections with no group fall into `global`.
export function adminAreasFor(roles) {
  const sections = adminSectionsFor(roles);
  const inArea = (area) => sections.filter((s) => s.group === area);

  return {
    areas: [
      { id: AREA_SCHOOL,  label: '🏫 School Management',    kind: AREA_KIND[AREA_SCHOOL], sections: inArea(AREA_SCHOOL) },
      { id: AREA_CENTER,  label: '🎓 Center Management',    kind: AREA_KIND[AREA_CENTER], sections: inArea(AREA_CENTER) },
      // FLAME Servants Management: servant list + attendance + reports, servants
      // only. Cross-institution (no `kind`). Dropped by the filter when empty.
      { id: AREA_SERVANTS, label: '🙏 FLAME Servants',      sections: inArea(AREA_SERVANTS) },
      // Reports is cross-institution (no `kind`). It only appears when at least
      // one report entry is permitted; `.filter` below drops it otherwise, which
      // is exactly the "hide the area when none permitted" rule (Req 17.3/17.4).
      { id: AREA_REPORTS, label: '📊 Reports',              sections: inArea(AREA_REPORTS) },
    ].filter((a) => a.sections.length),
    global: sections.filter((s) => !s.group),
  };
}
