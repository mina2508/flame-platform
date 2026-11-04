import { useState, lazy, Suspense } from 'react';
import { useAuth } from '../../lib/auth.jsx';
import { can, capScope, hasRole, roleLabel } from '../../lib/permissions.js';
import UsersAdmin from '../../components/admin/UsersAdmin.jsx';
import FormBuilder from '../../components/admin/FormBuilder.jsx';
import ApplicationsAdmin from '../../components/admin/ApplicationsAdmin.jsx';
import DatabaseAdmin from '../../components/admin/DatabaseAdmin.jsx';
import LogForms from '../../components/admin/LogForms.jsx';
import ContentEditor from '../../components/admin/ContentEditor.jsx';
import Subscriptions from '../../components/admin/Subscriptions.jsx';
import NeedsAttention from '../../components/admin/NeedsAttention.jsx';
import Timetables from '../../components/admin/Timetables.jsx';
import MissionsAdmin from '../../components/admin/MissionsAdmin.jsx';
import AttendanceAdmin from '../../components/admin/AttendanceAdmin.jsx';
import AttendanceReport from '../../components/admin/AttendanceReport.jsx';

// Logs & Reports: the real submissions browser + the 11 report types with PDF
// export. News/Activities/Birthdays/Curriculum/Missions/Dashboard are browsed
// via the top navbar like any other logged-in user — not repeated here.
const LogsView = lazy(() => import('../../components/admin/LogsReports.jsx'));

// Timetable tab is a management tab unless the strongest scope is 'view'
// (principals view but cannot upload).
const scopeIsManage = (roles) => capScope(roles, 'uploadTimetable') !== 'view';

const Fallback = () => (
  <div className="flex items-center justify-center py-16">
    <div className="w-7 h-7 border-3 border-flame border-t-transparent rounded-full animate-spin" />
  </div>
);

export default function AdminHome() {
  const { user } = useAuth();
  const roles = user?.roles || [];
  const isAdmin = hasRole(roles, 'admin');
  const canFillAnyForm = ['fillAssemblyValuesActivities', 'fillFormation', 'fillFollowUpMedical', 'fillVisitation']
    .some((cap) => can(roles, cap));

  // Build the tab list from capabilities (requirements §3). Management tabs are
  // admin-only; everything else appears for any role whose scope allows it.
  // `manage` = this tab lets the user create/edit; otherwise it's read-only.
  const TABS = [
    // Management (admin) — the editable database, users, lists, etc.
    { id: 'database',     label: '🗄️ Database',          show: isAdmin,                        manage: true },
    { id: 'users',        label: '👥 Users',              show: can(roles, 'manageUsers'),      manage: true },
    { id: 'content',      label: '✍️ Post News & Activities', show: can(roles, 'postNews'),     manage: true },
    { id: 'form',         label: '📝 Application Form',   show: can(roles, 'manageForm'),       manage: true },
    { id: 'applications', label: '📨 Applications',       show: can(roles, 'manageApplications'), manage: true },
    // Log a form — anyone who may fill at least one of the 8 forms.
    { id: 'logforms',     label: '📝 Log a Form',         show: canFillAnyForm,                 manage: true },
    // Timetables — upload roles manage; principals get read-only ('view' scope).
    { id: 'timetables',   label: '📅 Timetables',         show: can(roles, 'uploadTimetable'),  manage: scopeIsManage(roles) },
    // Attendance — marking checklist + drill-down reports.
    { id: 'attendance',   label: '🧮 Attendance',         show: can(roles, 'markAttendance'),   manage: true },
    { id: 'attreport',    label: '📈 Attendance Reports', show: can(roles, 'viewAttendance') },
    // Missions — admin-only (create + view), per requirements clarification.
    { id: 'missions',     label: '🚩 Missions',           show: isAdmin,                        manage: true },
    // Logs & Reports is the only read-only portal tab: it needs auth and is NOT
    // a public navbar page. News, Activities, Birthdays, Curriculum, Missions,
    // Dashboard are browsed through the top navbar (for any logged-in user), so
    // they are intentionally NOT repeated here.
    { id: 'logs',         label: '📊 Logs & Reports',     show: can(roles, 'seeLogs') || can(roles, 'seeReports') },
    // Manage subscriptions — any logged-in user (self-gates on having an email).
    { id: 'subs',         label: '✉️ Subscriptions',      show: true },
  ].filter((t) => t.show);

  // Honor ?tab=<id> from navigation search (only if that tab is visible).
  const initialTab = (() => {
    const qp = new URLSearchParams(window.location.search).get('tab');
    return TABS.some((t) => t.id === qp) ? qp : TABS[0]?.id;
  })();
  const [tab, setTab] = useState(initialTab);
  const active = TABS.find((t) => t.id === tab) || TABS[0];

  // No tab at all would mean the account has no permissions — shouldn't happen
  // for the seven roles, but guard so we never render a blank screen.
  if (!TABS.length) {
    return (
      <div className="space-y-6">
        <Header user={user} roles={roles} />
        <div className="glass-card p-6 text-center" style={{ borderRadius: 20, color: 'var(--muted)' }}>
          Your account doesn't have access to any sections yet. Please contact an administrator.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Header user={user} roles={roles} />

      <NeedsAttention />

      <div className="glass-card p-2 flex gap-2 flex-wrap fade-up" style={{ borderRadius: 16 }}>
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className="px-4 py-2 rounded-xl text-sm font-bold transition-all"
            style={active.id === t.id
              ? { background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff', border: 'none', cursor: 'pointer' }
              : { background: 'transparent', color: 'var(--ink)', border: 'none', cursor: 'pointer' }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Read-only roles get a gentle banner so the empty-action UI is clear. */}
      {!active.manage && !isAdmin && (
        <div className="text-xs px-4 py-2 rounded-xl fade-up"
          style={{ background: 'rgba(31,45,61,0.04)', color: 'var(--muted)', border: '1px solid var(--line)' }}>
          You're viewing this section. Your role has read-only access here.
        </div>
      )}

      <Suspense fallback={<Fallback />}>
        {/* ── Management (admin) ── */}
        {active.id === 'database' && <DatabaseAdmin />}
        {active.id === 'users' && <UsersAdmin />}
        {active.id === 'content' && (
          <div className="space-y-6">
            <ContentEditor kind="news" />
            <ContentEditor kind="activity" />
          </div>
        )}
        {active.id === 'form' && <FormBuilder />}
        {active.id === 'applications' && <ApplicationsAdmin />}
        {active.id === 'logforms' && <LogForms />}
        {active.id === 'timetables' && <Timetables />}
        {active.id === 'attendance' && <AttendanceAdmin />}
        {active.id === 'attreport' && <AttendanceReport />}
        {active.id === 'missions' && <MissionsAdmin />}

        {/* ── Read-only: Logs & Reports (only auth-gated, non-navbar view) ── */}
        {active.id === 'logs' && <LogsView />}
        {active.id === 'subs' && <Subscriptions />}
      </Suspense>
    </div>
  );
}

function Header({ user, roles }) {
  return (
    <div className="fade-up">
      <p className="eyebrow">Admin Portal</p>
      <h1 className="font-serif text-ink" style={{ fontSize: 'clamp(1.6rem, 4vw, 2.4rem)' }}>Management Panel</h1>
      <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
        Logged in as {user?.name} ({roleLabel(roles)})
      </p>
    </div>
  );
}
