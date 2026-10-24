import { useState, lazy, Suspense } from 'react';
import { useAuth } from '../../lib/auth.jsx';
import { can, hasRole, roleLabel } from '../../lib/permissions.js';
import CrudSection from '../../components/admin/CrudSection.jsx';
import UsersAdmin from '../../components/admin/UsersAdmin.jsx';
import FormBuilder from '../../components/admin/FormBuilder.jsx';
import ApplicationsAdmin from '../../components/admin/ApplicationsAdmin.jsx';
import DatabaseAdmin from '../../components/admin/DatabaseAdmin.jsx';
import MissionsAdmin from '../../components/admin/MissionsAdmin.jsx';
import LogForms from '../../components/admin/LogForms.jsx';

// Read-only views reuse the existing public pages (self-contained, scoped by
// the API to what the user may see).
const NewsView = lazy(() => import('../public/News.jsx'));
const ActivitiesView = lazy(() => import('../public/Activities.jsx'));
const BirthdaysView = lazy(() => import('../public/Birthdays.jsx'));
const CurriculumView = lazy(() => import('../public/Curriculum.jsx'));
const LogsView = lazy(() => import('../public/Dashboard.jsx'));
const MissionsView = lazy(() => import('../public/Missions.jsx'));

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
    // Read-only / shared views — visible to viewers and scoped roles.
    { id: 'logs',         label: '📊 Logs & Reports',     show: can(roles, 'seeLogs') || can(roles, 'seeReports') },
    { id: 'news',         label: '📰 News',               show: can(roles, 'seeNews') },
    { id: 'activities',   label: '🎒 Activities',         show: can(roles, 'seeActivities') },
    { id: 'birthdays',    label: '🎂 Birthdays',          show: can(roles, 'seeBirthdays') },
    { id: 'curriculum',   label: '📚 Curriculum',         show: can(roles, 'seeCurriculum') },
    { id: 'missions',     label: '🌍 Missions',           show: can(roles, 'seeMissions') },
  ].filter((t) => t.show);

  const [tab, setTab] = useState(TABS[0]?.id);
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
          <div className="space-y-4">
            <CrudSection title="News Posts" endpoint="/news" fields={[
              { key: 'title', label: 'Title' }, { key: 'body', label: 'Body' },
              { key: 'postDate', label: 'Date' }, { key: 'imageUrl', label: 'Image URL' },
            ]} />
            <CrudSection title="Activities" endpoint="/activities" fields={[
              { key: 'caption', label: 'Caption' }, { key: 'activityDate', label: 'Date' },
              { key: 'scope', label: 'Scope (school/local_flame/other)' }, { key: 'summary', label: 'Summary' },
              { key: 'imageUrl', label: 'Image URL' },
            ]} />
          </div>
        )}
        {active.id === 'form' && <FormBuilder />}
        {active.id === 'applications' && <ApplicationsAdmin />}
        {active.id === 'logforms' && <LogForms />}

        {/* ── Read-only / shared ── */}
        {active.id === 'logs' && <LogsView />}
        {active.id === 'news' && <NewsView />}
        {active.id === 'activities' && <ActivitiesView />}
        {active.id === 'birthdays' && <BirthdaysView />}
        {active.id === 'curriculum' && <CurriculumView />}
        {active.id === 'missions' && (isAdmin ? <MissionsAdmin /> : <MissionsView />)}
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
