// Role-aware "What you can do here" manuals for every tab/page. Each guide is
// COMPUTED from the same capability map the UI uses (permissions.js) so the
// manual always matches the buttons the user actually sees — it can't drift.
//
// guideFor(section, roles) → { icon, title, intro, canDo:[], cantDo:[] } | null
import { can, hasRole } from './permissions.js';

// Small helper: push a line into the right bucket based on a condition.
function mk(roles) {
  const canDo = [];
  const cantDo = [];
  const add = (cond, yes, no) => { if (cond) canDo.push(yes); else if (no) cantDo.push(no); };
  return { canDo, cantDo, add };
}

const GUIDES = {
  home: (roles) => {
    const g = mk(roles);
    g.canDo.push('See your live service dashboard: KPIs, schools × areas, and progress.');
    g.canDo.push('Use the quick-link cards to jump to any section you can access.');
    g.add(can(roles, 'seeNews'), 'Open News and Activities to see what is happening.');
    return { icon: '🏠', title: 'Welcome to your workspace', intro: 'This is your home. Everything below is scoped to what your role may see.', ...g };
  },

  news: (roles) => {
    const g = mk(roles);
    g.canDo.push('Browse published news and open any item for full details and photos.');
    g.add(can(roles, 'postNews'),
      'Create, edit, and delete news posts with the editor (search existing posts to manage them).',
      'Only content roles (admin, team member, resident, priest) can post news.');
    g.add(hasRole(roles, 'admin'), 'Review and publish AI-generated news drafts.');
    return { icon: '📰', title: 'News', intro: 'Service news and announcements.', ...g };
  },

  activities: (roles) => {
    const g = mk(roles);
    g.canDo.push('Browse activities and open any for its photo gallery and details.');
    g.add(can(roles, 'postNews'),
      'Log a new activity (title, school, photos), and edit or delete existing ones.',
      'Only content roles (admin, team member, resident, priest) can post activities.');
    return { icon: '🎒', title: 'Activities', intro: 'Day-to-day activities across the service.', ...g };
  },

  curriculum: (roles) => {
    const g = mk(roles);
    g.canDo.push('Browse and open curriculum, values, and formation materials.');
    g.add(can(roles, 'postNews') || hasRole(roles, 'admin'),
      'Upload new documents and edit or remove existing ones.',
      'Uploading and editing documents is limited to content roles.');
    return { icon: '📚', title: 'Curriculum & Materials', intro: 'The shared library of learning materials.', ...g };
  },

  birthdays: () => ({
    icon: '🎂', title: 'Birthdays',
    intro: 'A friendly calendar of upcoming birthdays in your scope.',
    canDo: ['See whose birthday is coming up, filtered to the people you can view.'],
    cantDo: [],
  }),

  missions: (roles) => {
    const admin = hasRole(roles, 'admin');
    const g = mk(roles);
    if (admin) {
      g.canDo.push('Create missions: set schools, dates, participants (priests/servants) and medical team.');
      g.canDo.push('Edit or delete missions and set per-school status and notes.');
      g.canDo.push('See every participant’s mission log and who is still missing one.');
    } else {
      g.canDo.push('View missions in your area.');
      g.canDo.push('After a mission is completed, add your own mission log and attach files (PDF, Word, image).');
      g.canDo.push('Edit your log for 24 hours after submitting; after that it locks.');
      g.cantDo.push('Only admins can create or edit missions.');
      g.cantDo.push('You can only see your own log, not other participants’.');
    }
    return { icon: '🚩', title: admin ? 'Missions' : 'My Missions', intro: admin ? 'Plan and track service missions.' : 'Missions you take part in or that fall in your area.', ...g };
  },

  map: () => ({
    icon: '🗺️', title: 'Map',
    intro: 'Where the service operates.',
    canDo: ['Explore schools and countries on the interactive map.'],
    cantDo: [],
  }),

  // ── Admin / management sections ──
  people: () => ({
    icon: '👥', title: 'People',
    intro: 'Everyone in the service — add, edit, and open any person for full details.',
    canDo: [
      'Manage teachers, students, priests, servants, workers, residents and the medical team.',
      'Open any person to see their details and related records, and edit them there.',
    ],
    cantDo: [],
  }),
  countries: () => ({
    icon: '🌍', title: 'Countries',
    intro: 'The countries you serve (set these up first).',
    canDo: ['Add/edit countries with their code, default language and phone code; manage residences.'],
    cantDo: [],
  }),
  schools: () => ({
    icon: '🏫', title: 'Schools',
    intro: 'Schools, their classes and map location.',
    canDo: ['Add/edit schools and their classes; open a school to see students, teachers, missions, timetable and logs.'],
    cantDo: [],
  }),
  // Legacy alias.
  database: (roles) => GUIDES.people(roles),

  users: () => ({
    icon: '👥', title: 'Users & Roles',
    intro: 'Create and manage accounts and their scope.',
    canDo: [
      'Create users with a role and scope (schools/countries).',
      'Link staff roles (team member, resident, priest, principal, teacher) to a person record — pick an existing person or create a new one.',
      'Reset passwords, activate/deactivate, and send welcome emails.',
    ],
    cantDo: [],
  }),

  content: (roles) => GUIDES.news(roles), // legacy alias (merged into News/Activities)

  form: () => ({
    icon: '📝', title: 'Application Form',
    intro: 'Design the public “Apply to FLAME” form.',
    canDo: ['Add, edit, and reorder the fields applicants fill in.'],
    cantDo: [],
  }),

  applications: () => ({
    icon: '📨', title: 'Applications',
    intro: 'Review submissions from the public Apply form.',
    canDo: ['Read applications and accept or decline them.'],
    cantDo: [],
  }),

  logforms: (roles) => {
    const g = mk(roles);
    g.canDo.push('Fill the structured service forms you are allowed to submit (morning assembly, values, visitation, activities, and more).');
    g.canDo.push('Attach photos where relevant. Your submissions feed the dashboard and reports.');
    if (hasRole(roles, 'teacher')) g.cantDo.push('Teachers can only fill the forms their flags enable.');
    return { icon: '🗒️', title: 'Log a Form', intro: 'Record what happened, day to day.', ...g };
  },

  timetables: (roles) => {
    const manage = can(roles, 'uploadTimetable') && !hasRole(roles, 'principal');
    const g = mk(roles);
    if (manage) {
      g.canDo.push('Build and update class timetables (periods, days, and the teacher per period).');
      g.canDo.push('Manage per-country holidays that are excluded from attendance.');
    } else {
      g.canDo.push('View the timetables for your school.');
      g.cantDo.push('Editing timetables is limited to admins, residents and priests.');
    }
    return { icon: '📅', title: 'Timetables', intro: 'Class schedules that drive attendance.', ...g };
  },

  attendance: (roles) => ({
    icon: '🧮', title: 'Attendance',
    intro: 'Mark per-student attendance from the timetable.',
    canDo: [
      'Open a class period and mark each student present, late, absent, or excused.',
      'Attendance is per student, per period, per day.',
    ],
    cantDo: [],
  }),

  attreport: () => ({
    icon: '📈', title: 'Attendance Reports',
    intro: 'Analyse attendance across your scope.',
    canDo: ['View attendance rates by school, class, or student and drill into details.'],
    cantDo: [],
  }),

  logs: (roles) => {
    const g = mk(roles);
    g.canDo.push('Browse submitted logs for the schools in your scope.');
    g.add(can(roles, 'seeReports'), 'Open the report types and export them to PDF.');
    return { icon: '📊', title: 'Logs & Reports', intro: 'The record of everything logged, plus printable reports.', ...g };
  },

  subs: () => ({
    icon: '✉️', title: 'Subscriptions',
    intro: 'Email updates.',
    canDo: ['Manage whether you receive email updates (needs an email on your account).'],
    cantDo: [],
  }),
};

export function guideFor(section, roles) {
  const fn = GUIDES[section];
  if (!fn) return null;
  const g = fn(roles || []);
  // Never show an empty manual.
  if (!g || (!g.canDo.length && !g.cantDo.length)) return null;
  return g;
}
