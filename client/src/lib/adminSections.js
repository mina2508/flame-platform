// Single source of truth for the admin/management sections (spec:
// login-gated-platform §4 "unified navigation"). Both the top navbar and the
// AdminHome tab bar build their lists from this so the two always agree and are
// filtered by the same capability rules.
import { can, capScope, hasRole } from './permissions.js';

// A tab lets the user create/edit when `manage` is true; otherwise it's read-only.
export function adminSectionsFor(roles) {
  const isAdmin = hasRole(roles, 'admin');
  const canFillAnyForm = ['fillAssemblyValuesActivities', 'fillFormation', 'fillFollowUpMedical', 'fillVisitation']
    .some((cap) => can(roles, cap));
  const scopeIsManage = capScope(roles, 'uploadTimetable') !== 'view';

  return [
    // "Database" is split into three real destinations.
    { id: 'people',       label: '👥 People',                 show: isAdmin,                          manage: true },
    { id: 'countries',    label: '🌍 Countries',              show: isAdmin,                          manage: true },
    { id: 'schools',      label: '🏫 Schools',                show: isAdmin,                          manage: true },
    { id: 'centers',      label: '🎓 Education Centers',       show: isAdmin,                          manage: true },
    { id: 'academics',    label: '📚 School Academics',        show: isAdmin,                          manage: true },
    { id: 'marks',        label: '✏️ Mark Entry',              show: can(roles, 'markAttendance'),     manage: true },
    { id: 'gradereport',  label: '📈 Grades Report',           show: can(roles, 'viewAttendance') },
    { id: 'promotion',    label: '⬆️ Promotion',               show: isAdmin,                          manage: true },
    { id: 'grades',       label: '🏅 Center Grades',           show: can(roles, 'markAttendance'),     manage: true },
    { id: 'users',        label: '🔑 Users',                  show: can(roles, 'manageUsers'),        manage: true },
    // News & Activities are managed in-place on their own pages now (no separate tab).
    { id: 'form',         label: '📝 Application Form',       show: can(roles, 'manageForm'),         manage: true },
    { id: 'applications', label: '📨 Applications',           show: can(roles, 'manageApplications'), manage: true },
    { id: 'logforms',     label: '📝 Log a Form',             show: canFillAnyForm,                   manage: true },
    { id: 'timetables',   label: '📅 Timetables',             show: can(roles, 'uploadTimetable'),    manage: scopeIsManage },
    { id: 'attendance',   label: '🧮 Attendance',             show: can(roles, 'markAttendance'),     manage: true },
    { id: 'attreport',    label: '📈 Attendance Reports',     show: can(roles, 'viewAttendance') },
    // Missions is a top-nav destination now (role-aware inside the page); it is
    // no longer repeated as an admin tab.
    { id: 'logs',         label: '📊 Logs & Reports',         show: can(roles, 'seeLogs') || can(roles, 'seeReports') },
    { id: 'subs',         label: '✉️ Subscriptions',          show: true },
  ].filter((t) => t.show);
}
