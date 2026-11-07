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
    { id: 'database',     label: '🗄️ Database',              show: isAdmin,                          manage: true },
    { id: 'users',        label: '👥 Users',                  show: can(roles, 'manageUsers'),        manage: true },
    { id: 'content',      label: '✍️ Post News & Activities', show: can(roles, 'postNews'),           manage: true },
    { id: 'form',         label: '📝 Application Form',       show: can(roles, 'manageForm'),         manage: true },
    { id: 'applications', label: '📨 Applications',           show: can(roles, 'manageApplications'), manage: true },
    { id: 'logforms',     label: '📝 Log a Form',             show: canFillAnyForm,                   manage: true },
    { id: 'timetables',   label: '📅 Timetables',             show: can(roles, 'uploadTimetable'),    manage: scopeIsManage },
    { id: 'attendance',   label: '🧮 Attendance',             show: can(roles, 'markAttendance'),     manage: true },
    { id: 'attreport',    label: '📈 Attendance Reports',     show: can(roles, 'viewAttendance') },
    // Admin → full "Missions" management. team_member/resident/priest → "My
    // Missions" (view scoped missions + their own participant log).
    { id: 'missions',     label: isAdmin ? '🚩 Missions' : '🚩 My Missions', show: isAdmin || can(roles, 'seeMissions'), manage: isAdmin },
    { id: 'logs',         label: '📊 Logs & Reports',         show: can(roles, 'seeLogs') || can(roles, 'seeReports') },
    { id: 'subs',         label: '✉️ Subscriptions',          show: true },
  ].filter((t) => t.show);
}
