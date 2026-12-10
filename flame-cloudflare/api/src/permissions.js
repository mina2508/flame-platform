// ── FLAME 7-role model (requirements §3) ──
// admin        - everything
// viewer       - read all countries/schools (not assigned), limited actions
// team_member  - 1+ schools or a country (= all its schools, incl. future)
// resident     - 1+ schools (can manage teachers/students/forms in own schools)
// priest       - same perms as resident (only the user type differs)
// principal    - 1 school (classroom visitation, own-school read)
// teacher      - 1 school, login only if at least one form flag is on
export const ROLES = ['admin', 'viewer', 'team_member', 'resident', 'priest', 'principal', 'teacher'];

// Legacy roles still accepted so existing accounts keep working.
export const LEGACY_ROLES = ['content_editor', 'reviewer', 'form_manager'];

// Capability groups (who may perform an action, before scope is applied).
// role-based-views: Team Member is view-everything with NO write access except
// coordinator-gated team-member attendance (Req 8). It is therefore removed from
// content/news/holiday/form-submit groups below.
export const CAN_EDIT_CONTENT = ['admin', 'content_editor', 'resident', 'priest'];
export const CAN_POST_NEWS = ['admin', 'content_editor', 'resident', 'priest'];
export const CAN_MANAGE_TEACHERS = ['admin', 'resident', 'priest'];       // within own schools
export const CAN_MANAGE_STUDENTS = ['admin', 'resident', 'priest'];       // within own schools
export const CAN_FILL_VISITATION = ['admin', 'principal', 'resident', 'priest'];
export const CAN_FILL_FORMS = ['admin', 'resident', 'priest', 'teacher']; // teacher gated by flags
export const CAN_REVIEW_APPLICATIONS = ['admin', 'reviewer'];
export const CAN_MANAGE_FORM = ['admin', 'form_manager'];
export const CAN_MANAGE_USERS = ['admin'];
export const CAN_MANAGE_SETTINGS = ['admin'];

// ── Missions ──
// Create/edit/delete = admin only. Viewing: admin + team_member see all;
// resident/priest see missions touching their country (scope-filtered at the
// route). Other roles have no mission access.
export const CAN_VIEW_MISSIONS = ['admin', 'team_member', 'resident', 'priest'];
export const CAN_MANAGE_MISSIONS = ['admin'];

// ── Student attendance (spec: student-attendance) ──
// Mark: the period's teacher + school/country staff (scope enforced on top).
export const CAN_MARK_ATTENDANCE = ['admin', 'resident', 'priest', 'principal', 'teacher'];
// View attendance reports (scope-limited: teacher/principal→school, priest/resident→country).
// Viewer and team member are read-only roles that may see reports too (scope still applies).
export const CAN_VIEW_ATTENDANCE = ['admin', 'resident', 'priest', 'principal', 'teacher', 'viewer', 'team_member'];
// Manage per-country holidays. (Team Member removed — view-only role.)
export const CAN_MANAGE_HOLIDAYS = ['admin', 'resident', 'priest'];

// ── Team Member attendance (spec: platform-enhancements-v2 Req 20; role-based-views Req 9) ──
// Recording is now gated by the Coordinator flag on the team-member user, not by
// role membership alone. Admins may always record. Use canRecordTeamAttendance()
// at the route, which checks the flag on the authenticated user.
export const CAN_MARK_TEAM_ATTENDANCE = ['admin']; // base roles that may record without a flag
// View team-member attendance report (role-based-views updated): restricted to
// Admin and a Team Member with the Coordinator flag — NO ONE ELSE. Enforced via
// canRecordTeamAttendance() (same gate as recording), not a plain role list.
export const CAN_VIEW_TEAM_ATTENDANCE = ['admin']; // base roles without the flag

// Record team-member attendance (role-based-views Req 9): admin always, or a
// team member carrying the Coordinator flag. `user` is the authenticated user;
// `roles` its role list. The Coordinator flag lives on the user as `coordinator`.
export function canRecordTeamAttendance(roles, user) {
  const list = Array.isArray(roles) ? roles : [];
  if (list.includes('admin')) return true;
  return list.includes('team_member') && !!(user && user.coordinator);
}

// ── Structured log forms (requirements §6 "Filled by" column) ──
// Who may SUBMIT each of the 8 forms, before scope is applied. Teachers are
// additionally gated by their per-form flags (checked at submit time).
// role-based-views Req 8: Team Member is view-only and is removed as a submitter.
export const FORM_SUBMITTERS = {
  morning_assembly:     ['admin', 'resident', 'priest', 'teacher'], // teacher: flag morning_assembly
  values:               ['admin', 'resident', 'priest', 'teacher'], // teacher: flag values
  formation:            ['admin', 'resident', 'priest'],
  medical_awareness:    ['admin', 'resident', 'priest'],
  medical_checkup:      ['admin', 'resident', 'priest'],
  activity:             ['admin', 'resident', 'priest', 'teacher'], // teacher: flag activities
  classroom_visitation: ['admin', 'principal', 'resident', 'priest'],
  follow_up:            ['admin', 'resident', 'priest'],
};
// Teacher form flags map a flag name to the forms it unlocks.
export const TEACHER_FLAG_FORMS = {
  morning_assembly: 'morning_assembly',
  values: 'values',
  activities: 'activity',
};
// Who may edit/remove entries (requirements §3 "Edit / remove ... entries").
// Teachers may edit only their OWN submissions (enforced at the route).
// role-based-views Req 8: Team Member removed (view-only).
export const FORM_EDITORS = ['admin', 'resident', 'priest', 'principal', 'teacher'];
// Admin-editable question/value lists.
export const CAN_MANAGE_LISTS = ['admin'];

export const ROLE_LABELS = {
  admin: 'Admin', viewer: 'Viewer', team_member: 'Team Member',
  resident: 'Resident', priest: 'Priest', principal: 'Principal', teacher: 'Teacher',
  content_editor: 'Content Editor (legacy)', reviewer: 'Reviewer (legacy)', form_manager: 'Form Manager (legacy)',
};

// A role sees ALL schools/countries (no scope limiting) if it's one of these.
export const GLOBAL_ROLES = ['admin', 'viewer', 'content_editor', 'reviewer', 'form_manager'];
