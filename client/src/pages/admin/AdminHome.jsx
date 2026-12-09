import { useState, useEffect, useMemo, lazy, Suspense, Component } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../lib/auth.jsx';
import { hasRole, roleLabel } from '../../lib/permissions.js';
import { adminAreasFor, resolveLegacyTabId, AREA_KIND } from '../../lib/adminSections.js';
import SectionGuide from '../../components/SectionGuide.jsx';
import NeedsAttention from '../../components/admin/NeedsAttention.jsx';
import InstitutionSwitch from '../../components/admin/InstitutionSwitch.jsx';

// Every admin screen now lives in exactly one management area (School or
// Center) and is pre-scoped to that area's institution kind, so there is no
// longer a Schools ⇄ Centers switch straddling shared screens. Kept as an empty
// set so the (now always-false) switch guard below stays valid without a wider
// refactor.
const SWITCHABLE_TABS = new Set();

// Route-level code splitting: every admin screen loads its own chunk on demand
// instead of being bundled eagerly into the initial admin payload. Only one
// screen renders at a time (the active tab / hub), so there is no benefit to
// shipping them all up front. They render inside the <Suspense> boundary below.
const UsersAdmin = lazy(() => import('../../components/admin/UsersAdmin.jsx'));
const FormBuilder = lazy(() => import('../../components/admin/FormBuilder.jsx'));
const ApplicationsAdmin = lazy(() => import('../../components/admin/ApplicationsAdmin.jsx'));
const DatabaseAdmin = lazy(() => import('../../components/admin/DatabaseAdmin.jsx'));
const LogForms = lazy(() => import('../../components/admin/LogForms.jsx'));
const Subscriptions = lazy(() => import('../../components/admin/Subscriptions.jsx'));
const Timetables = lazy(() => import('../../components/admin/Timetables.jsx'));
const ClassOverview = lazy(() => import('../../components/admin/ClassOverview.jsx'));
const MissingGrades = lazy(() => import('../../components/admin/MissingGrades.jsx'));
const AttendanceAdmin = lazy(() => import('../../components/admin/AttendanceAdmin.jsx'));
const AttendanceReport = lazy(() => import('../../components/admin/AttendanceReport.jsx'));
const CenterGrades = lazy(() => import('../../components/admin/CenterGrades.jsx'));
const AcademicsAdmin = lazy(() => import('../../components/admin/AcademicsAdmin.jsx'));
const GradeEntry = lazy(() => import('../../components/admin/GradeEntry.jsx'));
const GradesReport = lazy(() => import('../../components/admin/GradesReport.jsx'));
const Promotion = lazy(() => import('../../components/admin/Promotion.jsx'));
const ServantsAdmin = lazy(() => import('../../components/admin/ServantsAdmin.jsx'));
const ServantAttendance = lazy(() => import('../../components/admin/ServantAttendance.jsx'));
const ServantAttendanceReport = lazy(() => import('../../components/admin/ServantAttendanceReport.jsx'));
const TeamAttendance = lazy(() => import('../../components/admin/TeamAttendance.jsx'));
const FollowUpBuilder = lazy(() => import('../../components/admin/FollowUpBuilder.jsx'));
const LevelsAdmin = lazy(() => import('../../components/admin/LevelsAdmin.jsx'));
const CenterGradesReport = lazy(() => import('../../components/admin/CenterGradesReport.jsx'));
const CenterCourses = lazy(() => import('../../components/admin/CenterCourses.jsx'));
const CenterAttendance = lazy(() => import('../../components/admin/CenterAttendance.jsx'));

// Logs & Reports: the real submissions browser + the 11 report types with PDF
// export. News/Activities/Birthdays/Curriculum/Missions/Dashboard are browsed
// via the top navbar like any other logged-in user — not repeated here.
const LogsView = lazy(() => import('../../components/admin/LogsReports.jsx'));

// The single-institution management surface, loaded as its own chunk and
// mounted via ?manage=<kind>:<id>.
const InstitutionHub = lazy(() => import('./InstitutionHub.jsx'));

const Fallback = () => (
  <div className="flex items-center justify-center py-16">
    <div className="w-7 h-7 border-[3px] border-flame border-t-transparent rounded-full animate-spin" />
  </div>
);

// Scoped error boundary for the InstitutionHub. Requirement 1.6: if opening the
// hub fails (bad load, render throw), we must NOT leave the user on a broken
// screen — we surface an error and let AdminHome fall back to the list. The
// boundary reports the failure up via `onError` and renders nothing itself so
// the parent decides what to show (the list + an error banner).
class HubBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error, info) {
    console.error('[FLAME] InstitutionHub failed to open:', error, info);
    this.props.onError?.(error);
  }

  componentDidUpdate(prevProps) {
    // Reset when the hub target changes so a fresh open can be attempted.
    if (prevProps.resetKey !== this.props.resetKey && this.state.failed) {
      this.setState({ failed: false });
    }
  }

  render() {
    if (this.state.failed) return null;
    return this.props.children;
  }
}

export default function AdminHome() {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const roles = user?.roles || [];
  const isAdmin = hasRole(roles, 'admin');

  // The admin surface is organized into two areas (School Management, Center
  // Management) plus the global sections. The flat tab list is the union of all
  // three so tab lookup/validation stays simple.
  const { areas, global } = useMemo(
    () => adminAreasFor(roles, { coordinator: !!user?.coordinator }),
    [roles, user?.coordinator],
  );
  const TABS = useMemo(
    () => [...areas.flatMap((a) => a.sections), ...global],
    [areas, global],
  );

  // Honor ?tab=<id> from navigation search, resolving legacy ids to their new
  // screen (Requirement 1.4), and only if that tab is actually visible.
  const tabFromUrl = () => {
    const raw = new URLSearchParams(location.search).get('tab');
    const qp = resolveLegacyTabId(raw);
    return TABS.some((t) => t.id === qp) ? qp : TABS[0]?.id;
  };
  const [tab, setTab] = useState(tabFromUrl);
  // Deep-links from the navbar change the query string while already on /admin;
  // keep the active tab in sync with the URL.
  useEffect(() => { const q = tabFromUrl(); if (q) setTab(q); /* eslint-disable-next-line */ }, [location.search]);
  const active = TABS.find((t) => t.id === tab) || TABS[0];
  // The area the active section belongs to drives the two-level nav's top row.
  const activeArea = active?.group || areas[0]?.id;
  // Switching areas jumps to that area's first section.
  const selectArea = (areaId) => {
    const area = areas.find((a) => a.id === areaId);
    const first = area?.sections?.[0];
    if (first) selectTab(first.id);
  };

  // Schools ⇄ Centers switch value for the shared operational screens used
  // standalone (Requirement 3). It seeds from the active tab's area kind so the
  // switch starts on the kind the user navigated to, then the user can flip it.
  const activeAreaKind = (active?.group && AREA_KIND[active.group]) || 'school';
  const [switchKind, setSwitchKind] = useState(activeAreaKind);
  // Keep the switch aligned with the area the active tab belongs to when the tab
  // changes (e.g. navigating from a Center section to a School section).
  useEffect(() => {
    if (active?.group && AREA_KIND[active.group]) setSwitchKind(AREA_KIND[active.group]);
    /* eslint-disable-next-line */
  }, [active?.id]);
  const showSwitch = !!active && SWITCHABLE_TABS.has(active.id);

  // Requirement 1.6: when opening the hub fails we show an error and keep the
  // user on the list. This holds the error message while `manage` is cleared.
  const [hubError, setHubError] = useState(null);
  const manageParam = new URLSearchParams(location.search).get('manage');

  // Parse + validate the ?manage=<kind>:<id> target. A missing id or an unknown
  // kind is itself an open failure, so we don't mount the hub in that case.
  const [manageKind, manageId] = manageParam ? manageParam.split(':') : [];
  const manageValid = !!manageParam
    && Object.values(AREA_KIND).includes(manageKind)
    && !!manageId;

  // An invalid manage target is an open failure: strip ?manage, drop back to
  // the list, and flag the error (Requirement 1.6). Done in an effect so we
  // never navigate or set state during render.
  useEffect(() => {
    if (manageParam && !manageValid) {
      setHubError("Couldn't open that institution — the link looks invalid.");
      const params = new URLSearchParams(location.search);
      params.delete('manage');
      navigate({ pathname: '/admin', search: `?${params.toString()}` }, { replace: true });
    } else if (!manageParam) {
      // Clear any stale error once we're back on the list.
      setHubError(null);
    }
    /* eslint-disable-next-line */
  }, [manageParam, manageValid]);

  // Strip ?manage from the URL and return to the list with an error. Called by
  // the hub boundary when the hub throws while opening.
  const closeHub = (message) => {
    setHubError(message || null);
    const params = new URLSearchParams(location.search);
    params.delete('manage');
    navigate({ pathname: '/admin', search: `?${params.toString()}` }, { replace: true });
  };

  // ?manage=<kind>:<id> opens the single-institution management surface
  // (InstitutionHub). Mount it only when the target is valid; a render/load
  // failure is caught by HubBoundary which drops us back to the list.
  if (manageValid) {
    return (
      <div className="space-y-6">
        <Header user={user} roles={roles} />
        <Suspense fallback={<Fallback />}>
          <HubBoundary
            resetKey={manageParam}
            onError={() => closeHub("Couldn't open that institution. Please try again.")}
          >
            <InstitutionHub kind={manageKind} id={manageId} onBack={() => closeHub()} />
          </HubBoundary>
        </Suspense>
      </div>
    );
  }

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

  // Switching a tab updates the URL (?tab=<id>) so the address bar reflects the
  // current section, the page is shareable/bookmarkable, and back/forward work.
  const selectTab = (id) => {
    setTab(id);
    const params = new URLSearchParams(location.search);
    params.set('tab', id);
    params.delete('manage');
    navigate({ pathname: '/admin', search: `?${params.toString()}` }, { replace: false });
  };

  return (
    <div className="space-y-6">
      <Header user={user} roles={roles} />

      <NeedsAttention />

      {/* Requirement 1.6: open-failure keeps the user on the list with an error. */}
      {hubError && (
        <div
          role="alert"
          className="text-sm px-4 py-3 rounded-xl fade-up flex items-center justify-between gap-3"
          style={{ background: '#fff2ec', color: 'var(--flame-deep)', border: '1px solid var(--flame)' }}
        >
          <span>{hubError}</span>
          <button
            onClick={() => setHubError(null)}
            className="pill-btn text-xs"
            style={{ cursor: 'pointer' }}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Two-level navigation: pick an AREA (top row), then a SECTION inside it.
          Only the active area's sections show, so the whole admin surface is one
          area-row + a handful of section pills instead of ~25 tabs at once. */}
      <AdminNav
        areas={areas}
        activeArea={activeArea}
        activeId={active?.id}
        onSelectArea={selectArea}
        onSelect={selectTab}
      />

      {/* Read-only roles get a gentle banner so the empty-action UI is clear. */}
      {active && !active.manage && !isAdmin && (
        <div className="text-xs px-4 py-2 rounded-xl fade-up"
          style={{ background: 'rgba(31,45,61,0.04)', color: 'var(--muted)', border: '1px solid var(--line)' }}>
          You're viewing this section. Your role has read-only access here.
        </div>
      )}

      {/* Role-aware manual for the active section. */}
      {active && <SectionGuide section={active.id} />}

      {/* Requirement 3.1/3.2: a shared operational screen used standalone shows
          the Schools ⇄ Centers switch; changing it re-targets the screen's data
          fetches and operating mode (Requirement 3.3). */}
      {showSwitch && (
        <div className="flex items-center gap-2 fade-up">
          <span className="text-xs font-bold" style={{ color: 'var(--muted)' }}>Targeting</span>
          <InstitutionSwitch value={switchKind} onChange={setSwitchKind} />
        </div>
      )}

      <Suspense fallback={<Fallback />}>
        {/* ── Management (admin) ── */}
        {active?.id === 'people' && <DatabaseAdmin section="people" />}
        {active?.id === 'countries' && <DatabaseAdmin section="countries" />}
        {active?.id === 'levels' && <LevelsAdmin />}
        {active?.id === 'schools' && <DatabaseAdmin section="schools" />}
        {active?.id === 'centers' && <DatabaseAdmin section="centers" />}
        {active?.id === 'centercourses' && <CenterCourses />}
        {active?.id === 'centerattendance' && <CenterAttendance />}
        {active?.id === 'grades' && <CenterGrades institutionType="education_center" />}
        {active?.id === 'classoverview' && <ClassOverview />}
        {active?.id === 'missinggrades' && <MissingGrades />}
        {active?.id === 'academics' && <AcademicsAdmin institutionType="school" />}
        {active?.id === 'marks' && <GradeEntry institutionType="school" />}
        {active?.id === 'gradereport' && <GradesReport institutionType="school" />}
        {active?.id === 'centergradereport' && <CenterGradesReport />}
        {active?.id === 'centerattreport' && <AttendanceReport institutionType="education_center" />}
        {active?.id === 'promotion' && <Promotion />}
        {/* Legacy: old ?tab=database still lands on People. */}
        {active?.id === 'database' && <DatabaseAdmin section="people" />}
        {active?.id === 'users' && <UsersAdmin />}
        {active?.id === 'form' && <FormBuilder />}
        {active?.id === 'applications' && <ApplicationsAdmin />}
        {active?.id === 'logforms' && <LogForms />}
        {active?.id === 'followup' && <FollowUpBuilder />}
        {active?.id === 'timetables' && <Timetables institutionType="school" />}
        {active?.id === 'centertimetables' && <Timetables institutionType="education_center" />}
        {active?.id === 'attendance' && <AttendanceAdmin institutionType="school" />}

        {/* ── FLAME Servants Management area: list + attendance + report (servants only) ── */}
        {active?.id === 'servants' && <ServantsAdmin />}
        {active?.id === 'servantattendance' && <ServantAttendance />}
        {active?.id === 'servantreport' && <ServantAttendanceReport />}

        {/* ── Team-member attendance (role-based-views Req 9) ── */}
        {active?.id === 'teamattendance' && <TeamAttendance view="record" />}
        {active?.id === 'teamattreport' && <TeamAttendance view="report" />}

        {/* ── Reports area (platform-enhancements-v2 §17/§20.4) ── */}
        {active?.id === 'attreport' && <AttendanceReport />}

        {/* ── Read-only: Logs & Reports (only auth-gated, non-navbar view) ── */}
        {active?.id === 'logs' && <LogsView />}
        {active?.id === 'subs' && <Subscriptions />}
      </Suspense>
    </div>
  );
}

// Two-level admin navigation: a top row of AREAS, then only the active area's
// SECTION pills (grouped by sub-group). The muted gear area (Administration) is
// pushed to the far right and styled quietly to read as "settings".
function AdminNav({ areas, activeArea, activeId, onSelectArea, onSelect }) {
  const current = areas.find((a) => a.id === activeArea) || areas[0];
  if (!current) return null;
  const gearIdx = areas.findIndex((a) => a.gear);

  return (
    <div className="space-y-3 fade-up">
      {/* Level 1 — areas */}
      <div className="flex gap-2 flex-wrap items-center">
        {areas.map((a, i) => {
          const isActive = a.id === activeArea;
          const base = { display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontWeight: 800 };
          const style = a.gear
            ? (isActive
                ? { ...base, background: 'var(--ink)', color: '#fff', border: 'none' }
                : { ...base, background: 'transparent', color: 'var(--muted)', border: '1px solid var(--line)' })
            : (isActive
                ? { ...base, background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff', border: 'none' }
                : { ...base, background: 'var(--card, #fff)', color: 'var(--ink)', border: '1px solid var(--line)' });
          return (
            <span key={a.id} style={{ display: 'contents' }}>
              {/* push the gear area to the far right */}
              {i === gearIdx && gearIdx > 0 && <span style={{ flex: 1 }} />}
              <button onClick={() => onSelectArea(a.id)} className="px-4 py-2.5 rounded-2xl text-sm transition-all" style={style}>
                <span>{a.label}</span>
                <span className="text-xs" style={{ background: isActive ? 'rgba(255,255,255,.22)' : 'rgba(31,45,61,.06)', color: isActive ? '#fff' : 'var(--muted)', borderRadius: 999, padding: '1px 8px', fontWeight: 700 }}>
                  {a.sections.length}
                </span>
              </button>
            </span>
          );
        })}
      </div>

      {/* Level 2 — the active area's sections, grouped by sub-group */}
      <div className="glass-card p-3" style={{ borderRadius: 16 }}>
        <p className="eyebrow mb-2" style={{ color: 'var(--muted)' }}>{current.label}</p>
        {current.groups.map((g) => (
          <div key={g.name || '_'} className="mb-1.5 last:mb-0">
            {current.groups.length > 1 && g.name && (
              <p className="text-xs font-black uppercase mb-1" style={{ color: 'var(--muted)', letterSpacing: '0.05em', opacity: 0.8 }}>{g.name}</p>
            )}
            <div className="flex gap-2 flex-wrap">
              {g.sections.map((t) => (
                <button
                  key={t.id}
                  onClick={() => onSelect(t.id)}
                  className="px-4 py-2 rounded-xl text-sm font-bold transition-all"
                  style={activeId === t.id
                    ? { background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff', border: 'none', cursor: 'pointer' }
                    : { background: 'transparent', color: 'var(--ink)', border: '1px solid var(--line)', cursor: 'pointer' }}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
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
