import { useState, useEffect, lazy, Suspense } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../lib/auth.jsx';
import { can, hasRole, roleLabel } from '../../lib/permissions.js';
import { adminSectionsFor } from '../../lib/adminSections.js';
import SectionGuide from '../../components/SectionGuide.jsx';
import UsersAdmin from '../../components/admin/UsersAdmin.jsx';
import FormBuilder from '../../components/admin/FormBuilder.jsx';
import ApplicationsAdmin from '../../components/admin/ApplicationsAdmin.jsx';
import DatabaseAdmin from '../../components/admin/DatabaseAdmin.jsx';
import LogForms from '../../components/admin/LogForms.jsx';
import Subscriptions from '../../components/admin/Subscriptions.jsx';
import NeedsAttention from '../../components/admin/NeedsAttention.jsx';
import Timetables from '../../components/admin/Timetables.jsx';
import AttendanceAdmin from '../../components/admin/AttendanceAdmin.jsx';
import AttendanceReport from '../../components/admin/AttendanceReport.jsx';
import CenterGrades from '../../components/admin/CenterGrades.jsx';
import AcademicsAdmin from '../../components/admin/AcademicsAdmin.jsx';
import MarkEntry from '../../components/admin/MarkEntry.jsx';
import GradesReport from '../../components/admin/GradesReport.jsx';
import Promotion from '../../components/admin/Promotion.jsx';

// Logs & Reports: the real submissions browser + the 11 report types with PDF
// export. News/Activities/Birthdays/Curriculum/Missions/Dashboard are browsed
// via the top navbar like any other logged-in user — not repeated here.
const LogsView = lazy(() => import('../../components/admin/LogsReports.jsx'));

const Fallback = () => (
  <div className="flex items-center justify-center py-16">
    <div className="w-7 h-7 border-3 border-flame border-t-transparent rounded-full animate-spin" />
  </div>
);

export default function AdminHome() {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const roles = user?.roles || [];
  const isAdmin = hasRole(roles, 'admin');

  // Tab list comes from the shared source so the navbar and this bar agree.
  const TABS = adminSectionsFor(roles);

  // Honor ?tab=<id> from navigation search (only if that tab is visible).
  const tabFromUrl = () => {
    const qp = new URLSearchParams(location.search).get('tab');
    return TABS.some((t) => t.id === qp) ? qp : TABS[0]?.id;
  };
  const [tab, setTab] = useState(tabFromUrl);
  // Deep-links from the navbar change the query string while already on /admin;
  // keep the active tab in sync with the URL.
  useEffect(() => { const q = tabFromUrl(); if (q) setTab(q); /* eslint-disable-next-line */ }, [location.search]);
  const active = TABS.find((t) => t.id === tab) || TABS[0];

  // Switching a tab updates the URL (?tab=<id>) so the address bar reflects the
  // current section, the page is shareable/bookmarkable, and back/forward work.
  const selectTab = (id) => {
    setTab(id);
    const params = new URLSearchParams(location.search);
    params.set('tab', id);
    navigate({ pathname: '/admin', search: `?${params.toString()}` }, { replace: false });
  };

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
            onClick={() => selectTab(t.id)}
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

      {/* Role-aware manual for the active section. */}
      {active && <SectionGuide section={active.id} />}

      <Suspense fallback={<Fallback />}>
        {/* ── Management (admin) ── */}
        {active.id === 'people' && <DatabaseAdmin section="people" />}
        {active.id === 'countries' && <DatabaseAdmin section="countries" />}
        {active.id === 'schools' && <DatabaseAdmin section="schools" />}
        {active.id === 'centers' && <DatabaseAdmin section="centers" />}
        {active.id === 'grades' && <CenterGrades />}
        {active.id === 'academics' && <AcademicsAdmin />}
        {active.id === 'marks' && <MarkEntry />}
        {active.id === 'gradereport' && <GradesReport />}
        {active.id === 'promotion' && <Promotion />}
        {/* Legacy: old ?tab=database still lands on People. */}
        {active.id === 'database' && <DatabaseAdmin section="people" />}
        {active.id === 'users' && <UsersAdmin />}
        {active.id === 'form' && <FormBuilder />}
        {active.id === 'applications' && <ApplicationsAdmin />}
        {active.id === 'logforms' && <LogForms />}
        {active.id === 'timetables' && <Timetables />}
        {active.id === 'attendance' && <AttendanceAdmin />}
        {active.id === 'attreport' && <AttendanceReport />}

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
