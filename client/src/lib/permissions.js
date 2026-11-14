// ──────────────────────────────────────────────────────────────
// Client-side role → capability map.
// Mirrors FLAME Requirements v1 §3 (Roles and permissions). This is the
// single source of truth the UI uses to decide which sections/buttons to
// show. The server enforces the same rules independently; this only governs
// what the user sees so a role is never shown an empty or forbidden screen.
//
// Seven roles: admin, viewer, team_member, resident, priest, principal,
// teacher. Priests and residents share permissions for now.
// ──────────────────────────────────────────────────────────────

export const ROLE_LABELS = {
  admin: 'Admin',
  viewer: 'Viewer',
  team_member: 'Team member',
  resident: 'Resident',
  priest: 'Priest',
  principal: 'Principal',
  teacher: 'Teacher',
};

// Capability keys used across the UI. Values here are the "can see at all"
// gate; scope (all / assigned / own) is resolved server-side and reflected in
// the data returned, so the UI just needs to know whether to render a section.
//
// Legend for scope hints (used only for labels/help text):
//   'all'      → every country & school
//   'assigned' → user's assigned schools (team member incl. whole country)
//   'own'      → the user's own school(s)
//   'ownsub'   → only the user's own submissions
//   'country'  → the user's country (principal/teacher news/activities)
const CAPS = {
  // ── Read ──
  seeNews:        { admin: 'all', viewer: 'all', team_member: 'all', resident: 'all', priest: 'all', principal: 'country', teacher: 'country' },
  seeActivities:  { admin: 'all', viewer: 'all', team_member: 'all', resident: 'all', priest: 'all', principal: 'own', teacher: 'own' },
  // role-based-views Req 8: Team Member VIEWS everything (read-all), so read
  // scopes widen to 'all'. Viewer is UNCHANGED from the original map.
  seeLogs:        { admin: 'all', viewer: 'all', team_member: 'all', resident: 'own', priest: 'own', principal: 'own', teacher: 'ownsub' },
  seeWhoEntered:  { admin: 'all', viewer: false, team_member: 'all', resident: 'own', priest: 'own', principal: 'own', teacher: false },
  seeBirthdays:   { admin: 'all', viewer: 'all', team_member: 'all', resident: 'all', priest: 'all', principal: 'all', teacher: false },
  seeCurriculum:  { admin: 'all', viewer: 'all', team_member: 'all', resident: 'all', priest: 'all', principal: 'all', teacher: 'subject' },
  seePeople:      { admin: 'all', viewer: false, team_member: 'all', resident: 'own', priest: 'own', principal: 'own', teacher: false },
  seeLeadership:  { admin: 'all', viewer: false, team_member: 'all', resident: 'own', priest: 'own', principal: false, teacher: false },
  seeReports:     { admin: 'all', viewer: 'all', team_member: 'all', resident: 'own', priest: 'own', principal: 'own', teacher: false },
  // Missions: admin + team_member see all; resident/priest see their country's
  // missions (view only). Create/edit/delete is admin-only (see manageMissions).
  seeMissions:    { admin: 'all', viewer: false, team_member: 'all', resident: 'own', priest: 'own', principal: false, teacher: false },
  manageMissions: { admin: true, viewer: false, team_member: false, resident: false, priest: false, principal: false, teacher: false },

  // ── Write: news/activities ──
  // role-based-views Req 8: Team Member is view-only → no posting.
  postNews:       { admin: true, viewer: false, team_member: false, resident: true, priest: true, principal: false, teacher: false },

  // ── Write: teachers & students ──
  manageTeachers: { admin: true, viewer: false, team_member: false, resident: 'own', priest: 'own', principal: false, teacher: false },
  manageStudents: { admin: true, viewer: false, team_member: false, resident: 'own', priest: 'own', principal: false, teacher: false },

  // ── Fill forms ── (role-based-views Req 8: Team Member removed — view-only)
  fillAssemblyValuesActivities: { admin: true, viewer: false, team_member: false, resident: 'own', priest: 'own', principal: false, teacher: 'flagged' },
  fillFormation:  { admin: true, viewer: false, team_member: false, resident: 'own', priest: 'own', principal: false, teacher: false },
  fillFollowUpMedical: { admin: true, viewer: false, team_member: false, resident: 'own', priest: 'own', principal: false, teacher: false },
  fillVisitation: { admin: true, viewer: false, team_member: false, resident: 'own', priest: 'own', principal: 'own', teacher: false },
  uploadTimetable:{ admin: true, viewer: false, team_member: false, resident: 'own', priest: 'own', principal: 'view', teacher: false },

  // ── Attendance (requirements §— Student Attendance) ──
  // Team Member views all attendance (read-all) but cannot mark it.
  markAttendance: { admin: true, viewer: false, team_member: false, resident: 'own', priest: 'own', principal: 'own', teacher: 'own' },
  viewAttendance: { admin: 'all', viewer: false, team_member: 'all', resident: 'own', priest: 'own', principal: 'own', teacher: 'own' },

  // ── Team-member attendance (role-based-views, updated) ──
  // BOTH recording and viewing the report are restricted to Admin and a Team
  // Member with the Coordinator flag — no one else. The 'coordinator' sentinel
  // means "only with the flag"; refine with canRecordTeamAttendance().
  viewTeamAttendance:   { admin: true, viewer: false, team_member: 'coordinator', resident: false, priest: false, principal: false, teacher: false },
  recordTeamAttendance: { admin: true, viewer: false, team_member: 'coordinator', resident: false, priest: false, principal: false, teacher: false },

  // ── Admin-only management ──
  manageUsers:    { admin: true, viewer: false, team_member: false, resident: false, priest: false, principal: false, teacher: false },
  manageCountriesSchools: { admin: true, viewer: false, team_member: false, resident: false, priest: false, principal: false, teacher: false },
  manageLists:    { admin: true, viewer: false, team_member: false, resident: false, priest: false, principal: false, teacher: false },
  assignResidents:{ admin: true, viewer: false, team_member: false, resident: false, priest: false, principal: false, teacher: false },
  manageApplications: { admin: true, viewer: false, team_member: false, resident: false, priest: false, principal: false, teacher: false },
  manageForm:     { admin: true, viewer: false, team_member: false, resident: false, priest: false, principal: false, teacher: false },
};

const toArr = (roles) => (Array.isArray(roles) ? roles : String(roles || '').split(',')).map((r) => String(r).trim()).filter(Boolean);

// Returns the "strongest" scope the user's roles grant for a capability, or
// false if none allow it. Scope precedence: all > assigned > own > ownsub.
//
// role-based-views Req 6 (Union_Merge): a user holding multiple roles (e.g. a
// dual-role resident+teacher) resolves to the BROADEST scope any of their roles
// grants — this function already implements that by ranking across all roles.
const SCOPE_RANK = { all: 5, assigned: 4, own: 3, country: 3, subject: 3, coordinator: 3, flagged: 2, view: 2, ownsub: 1, true: 6 };
export function capScope(roles, cap) {
  const map = CAPS[cap];
  if (!map) return false;
  let best = false, bestRank = -1;
  for (const r of toArr(roles)) {
    const v = map[r];
    if (v === undefined || v === false) continue;
    const rank = v === true ? SCOPE_RANK.true : (SCOPE_RANK[v] ?? 0);
    if (rank > bestRank) { bestRank = rank; best = v; }
  }
  return best;
}

// Boolean convenience: does any of the user's roles grant this capability?
export function can(roles, cap) {
  return capScope(roles, cap) !== false;
}

export function hasRole(roles, role) {
  return toArr(roles).includes(role);
}

export function roleLabel(roles) {
  return toArr(roles).map((r) => ROLE_LABELS[r] || r).join(', ');
}

// role-based-views Req 9: recording team-member attendance is granted to admins
// and to a team member carrying the Coordinator flag. The flag lives on the
// authenticated user object (`user.coordinator`), so pass it in. The `can()`
// gate above returns true for team_member (sentinel 'coordinator'); this refines
// it to the actual flag so the UI only shows the action to real coordinators.
export function canRecordTeamAttendance(roles, user) {
  if (hasRole(roles, 'admin')) return true;
  return hasRole(roles, 'team_member') && !!(user && user.coordinator);
}
