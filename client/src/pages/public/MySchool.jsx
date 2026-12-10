// MySchool — the focused, role-scoped single-school workspace for non-admin
// staff (teacher, principal, resident, priest). Reached from "My Schools"
// (/my-school/:id). It reuses the shared operational screens pre-scoped to this
// school, with the tab set and edit rights decided per role (role-based-views
// Req 3–6). Admins never see this — they use the full admin hub.
//
// Responsive (Req 10): mobile-first. Header/stats stack; the tab strip scrolls
// horizontally on narrow screens; embedded screens keep their own responsive
// behavior (no fixed-width wrappers).
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useAuth } from '../../lib/auth.jsx';
import { useI18n } from '../../lib/i18n.jsx';
import { hasRole } from '../../lib/permissions.js';
import BackButton from '../../components/ui/BackButton.jsx';
import StudentBrowser from '../../components/ui/StudentBrowser.jsx';
import StaffBrowser from '../../components/ui/StaffBrowser.jsx';

const Timetables = lazy(() => import('../../components/admin/Timetables.jsx'));
const AttendanceAdmin = lazy(() => import('../../components/admin/AttendanceAdmin.jsx'));
const GradeEntry = lazy(() => import('../../components/admin/GradeEntry.jsx'));
const CenterGrades = lazy(() => import('../../components/admin/CenterGrades.jsx'));
const AcademicsAdmin = lazy(() => import('../../components/admin/AcademicsAdmin.jsx'));
const LogForms = lazy(() => import('../../components/admin/LogForms.jsx'));
const ClassOverview = lazy(() => import('../../components/admin/ClassOverview.jsx'));
const MissingGrades = lazy(() => import('../../components/admin/MissingGrades.jsx'));
const Promotion = lazy(() => import('../../components/admin/Promotion.jsx'));
const GradesReport = lazy(() => import('../../components/admin/GradesReport.jsx'));
const AttendanceReport = lazy(() => import('../../components/admin/AttendanceReport.jsx'));

const isCenterKind = (k) => k === 'education_center';

// Per-role tab set with an `edit` hint (edit hint is informational; the embedded
// screens enforce permissions themselves). role-based-views Req 3.5–3.8 (teacher),
// Req 4.5–4.7 (principal), Req 5.5–5.6 (resident/priest), Req 6.3 (dual principal).
function tabsForRole({ base, layer }) {
  if (base === 'teacher') {
    return [
      { id: 'overview', label: '📋 Details', edit: false },
      { id: 'classes', label: '🏫 Classes', edit: false },
      { id: 'timetable', label: '📅 Timetable', edit: false },
      { id: 'attendance', label: '🧮 Attendance', edit: true },
      { id: 'grades', label: '🏅 Grades / Marks', edit: true },
      { id: 'missing', label: '⚠️ Missing Grades', edit: false, schoolOnly: true },
      { id: 'subjects', label: '🗂️ Subjects & Teachers', edit: false, schoolOnly: true },
    ];
  }
  if (base === 'principal') {
    return [
      { id: 'overview', label: '📋 Details', edit: false },
      { id: 'classes', label: '🏫 Classes', edit: false },
      { id: 'teachers', label: '👩‍🏫 Teachers', edit: false },
      { id: 'students', label: '🎒 Students', edit: false },
      { id: 'timetable', label: '📅 Timetable', edit: false },
      { id: 'attendance', label: '🧮 Attendance', edit: true },
      { id: 'grades', label: '🏅 Grades', edit: false },
      { id: 'missing', label: '⚠️ Missing Grades', edit: false, schoolOnly: true },
      { id: 'subjects', label: '🗂️ Subjects & Teachers', edit: false, schoolOnly: true },
      { id: 'reports', label: '📈 Reports', edit: false },
      { id: 'promotion', label: '⬆️ Promotion', edit: false, schoolOnly: true },
      { id: 'visitation', label: '🔎 Classroom Visitation', edit: true },
    ];
  }
  // resident / priest — full operational workspace. They may manage teachers in
  // their own schools (Req: CAN_MANAGE_TEACHERS), so the Teachers tab is editable.
  // A principal layer appends Classroom Visitation (union).
  const tabs = [
    { id: 'overview', label: '📋 Details', edit: false },
    { id: 'classes', label: '🏫 Classes', edit: false },
    { id: 'teachers', label: '👩‍🏫 Teachers', edit: true },
    { id: 'students', label: '🎒 Students', edit: true },
    { id: 'timetable', label: '📅 Timetable', edit: true },
    { id: 'attendance', label: '🧮 Attendance', edit: true },
    { id: 'grades', label: '🏅 Grades', edit: true },
    { id: 'missing', label: '⚠️ Missing Grades', edit: false, schoolOnly: true },
    { id: 'curriculum', label: '📚 Academics', edit: true },
    { id: 'reports', label: '📈 Reports', edit: false },
    { id: 'promotion', label: '⬆️ Promotion', edit: false, schoolOnly: true },
  ];
  if (layer === 'principal') tabs.push({ id: 'visitation', label: '🔎 Classroom Visitation', edit: true });
  return tabs;
}

// Resolve the user's base role (for the tab set) and any layered school role.
function resolveRoles(roles, person) {
  const base = hasRole(roles, 'resident') ? 'resident'
    : hasRole(roles, 'priest') ? 'priest'
    : hasRole(roles, 'principal') ? 'principal'
    : 'teacher';
  // assignedRole (dual-role layer) comes from the person record when present.
  const assigned = String(person?.assignedRole || '').toLowerCase();
  const layer = (assigned === 'principal' || assigned === 'teacher') ? assigned : null;
  return { base, layer };
}

export default function MySchool() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { t } = useI18n();
  const { user } = useAuth();
  const roles = user?.roles || [];

  const [inst, setInst] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  // Preserve the active tab across institution switches via ?tab=.
  const initialTab = new URLSearchParams(window.location.search).get('tab') || 'overview';
  const [tab, setTab] = useState(initialTab);
  // The user's institutions (for the header switcher). Only meaningful when
  // they belong to more than one (resident/priest); single-institution users
  // get no switcher.
  const [myList, setMyList] = useState([]);

  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    api.get(`/schools/${id}`)
      .then((r) => { if (active) setInst(r.data); })
      .catch((e) => {
        if (!active) return;
        setError(e.response?.status === 404 ? t('This school no longer exists.') : t("Couldn't load this school."));
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id, t]);

  // Load the switcher list once.
  useEffect(() => {
    let active = true;
    api.get('/my/schools').then((r) => { if (active) setMyList(r.data?.schools || []); }).catch(() => {});
    return () => { active = false; };
  }, []);

  const kind = inst?.kind || 'school';
  const center = isCenterKind(kind);
  const { base, layer } = useMemo(() => resolveRoles(roles, user?.person), [roles, user]);
  // School-only tabs (semesters, promotion…) are hidden for education centers.
  const tabs = useMemo(() => tabsForRole({ base, layer }).filter((m) => !(m.schoolOnly && center)), [base, layer, center]);

  useEffect(() => {
    if (!tabs.some((m) => m.id === tab)) setTab('overview');
    /* eslint-disable-next-line */
  }, [tabs]);

  if (loading) return <div className="flex items-center justify-center py-16"><span className="flame-spinner" /></div>;
  if (error) return (
    <div className="max-w-4xl mx-auto">
      <BackButton onClick={() => navigate('/my-schools')} label={t('Back to my schools')} />
      <div className="glass-card p-6 text-center mt-4" style={{ borderRadius: 20, color: 'var(--danger)' }}>{error}</div>
    </div>
  );
  if (!inst) return null;

  return (
    <div className="max-w-5xl mx-auto space-y-4 fade-up">
      {myList.length > 1 && <BackButton onClick={() => navigate('/my-schools')} label={t('Back to my schools')} />}
      <Header inst={inst} center={center} list={myList} currentId={id}
        onSwitch={(nid) => navigate(`/my-school/${nid}?tab=${tab}`)} />

      {/* Tab strip — wraps on desktop, scrolls horizontally on mobile. */}
      <div className="glass-card p-2 flex gap-2 overflow-x-auto sm:flex-wrap" style={{ borderRadius: 16 }}>
        {tabs.map((m) => (
          <button
            key={m.id}
            onClick={() => setTab(m.id)}
            className="px-4 py-2 rounded-xl text-sm font-bold transition-all whitespace-nowrap shrink-0"
            style={tab === m.id
              ? { background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff', border: 'none', cursor: 'pointer' }
              : { background: 'transparent', color: 'var(--ink)', border: '1px solid var(--line)', cursor: 'pointer' }}
          >
            {m.label}
          </button>
        ))}
      </div>

      <Suspense fallback={<div className="flex items-center justify-center py-10"><span className="flame-spinner" /></div>}>
        <TabBody tab={tab} inst={inst} kind={kind} center={center} base={base} setTab={setTab} />
      </Suspense>
    </div>
  );
}

function Header({ inst, center, list = [], currentId, onSwitch }) {
  const classes = inst.classes || [];
  const people = inst.people || [];
  const studentCount = classes.reduce((n, cls) => n + (cls.studentCount || 0), 0);
  const location = [inst.city, inst.region, inst.countryRef?.name].filter(Boolean).join(', ');
  const stats = [
    { label: center ? 'Courses' : 'Classes', value: classes.length },
    { label: center ? 'Learners' : 'Students', value: studentCount },
    { label: 'Teachers', value: inst.staffCounts?.teachers ?? 0 },
  ];
  return (
    <div className="glass-card p-5" style={{ borderRadius: 20 }}>
      <div className="flex items-start gap-3 flex-wrap">
        <div className="flex items-center justify-center shrink-0"
          style={{ width: 46, height: 46, borderRadius: 12, background: center ? '#eaf3fb' : '#fff2ec', border: `1px solid ${center ? '#c9e0f3' : 'var(--flame)'}`, fontSize: '1.3rem' }}>
          {center ? '🎓' : '🏫'}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="font-serif text-ink" style={{ fontSize: 'clamp(1.2rem, 3vw, 1.7rem)' }}>{inst.name}</h2>
          <div className="flex items-center gap-2 flex-wrap mt-0.5">
            {location && <p className="text-sm" style={{ color: 'var(--muted)' }}>{location}</p>}
            {list.length > 1 && <InstitutionSwitcher list={list} currentId={currentId} onSwitch={onSwitch} />}
          </div>
        </div>
      </div>
      <div className="mt-4 flex gap-2 flex-wrap">
        {stats.map((s) => (
          <div key={s.label} className="px-4 py-2 rounded-xl" style={{ background: 'rgba(31,45,61,0.04)', border: '1px solid var(--line)', flex: '1 1 auto', minWidth: 90 }}>
            <div className="font-bold text-ink" style={{ fontSize: '1.2rem', lineHeight: 1 }}>{s.value}</div>
            <div className="text-xs" style={{ color: 'var(--muted)' }}>{s.label}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// 🔀 Switch chip + grouped dropdown to hop between the user's institutions
// without returning to the picker. Keeps the active tab (passed via onSwitch).
function InstitutionSwitcher({ list, currentId, onSwitch }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const schools = list.filter((s) => !s.isCenter);
  const centers = list.filter((s) => s.isCenter);
  const renderGroup = (label, items) => items.length ? (
    <>
      <div className="px-2.5 pt-2 pb-1 text-xs font-black uppercase" style={{ color: 'var(--muted)', letterSpacing: '0.06em' }}>{label}</div>
      {items.map((s) => (
        <button key={s.id} onClick={() => { setOpen(false); if (s.id !== currentId) onSwitch(s.id); }}
          className="flex w-full items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm text-left"
          style={{ border: 'none', cursor: 'pointer', background: s.id === currentId ? '#fff2ec' : 'transparent', color: 'var(--ink)' }}>
          <span className="flex items-center justify-center shrink-0" style={{ width: 24, height: 24, borderRadius: 7, fontSize: '.9rem', background: s.isCenter ? '#eaf3fb' : '#fff2ec', border: `1px solid ${s.isCenter ? '#c9e0f3' : '#f3d6c9'}` }}>{s.isCenter ? '🎓' : '🏫'}</span>
          <span className="flex-1 min-w-0 truncate">{s.name}</span>
          {s.id === currentId && <span style={{ color: 'var(--flame-deep)', fontWeight: 900 }}>✓</span>}
        </button>
      ))}
    </>
  ) : null;

  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className="inline-flex items-center gap-1.5 font-bold"
        style={{ fontSize: '.78rem', padding: '4px 10px', borderRadius: 999, background: '#fff2ec', border: '1px solid #f3d6c9', color: 'var(--flame-deep)', cursor: 'pointer' }}>
        🔀 Switch <span style={{ fontSize: '.7em' }}>▾</span>
      </button>
      {open && (
        <div className="absolute z-30 p-2" style={{ top: 'calc(100% + 8px)', left: 0, minWidth: 250, background: '#fff', border: '1px solid var(--line)', borderRadius: 14, boxShadow: '0 16px 40px rgba(31,45,61,.18)' }}>
          {renderGroup('🏫 Schools', schools)}
          {renderGroup('🎓 Education Centers', centers)}
        </div>
      )}
    </div>
  );
}

function Card({ title, children }) {
  return (
    <div className="glass-card p-5" style={{ borderRadius: 18 }}>
      {title && <h3 className="font-serif text-ink text-lg mb-3">{title}</h3>}
      {children}
    </div>
  );
}

function Empty({ children }) {
  return <p className="text-sm" style={{ color: 'var(--muted)' }}>{children}</p>;
}

// Router for the active tab. Operational screens are mounted pre-scoped to this
// school; they enforce their own permissions so view-only roles simply can't
// save (role-based-views Req 10.1/10.2).
function TabBody({ tab, inst, kind, center, base, setTab }) {
  const classes = inst.classes || [];
  const people = inst.people || [];

  switch (tab) {
    case 'overview': {
      const rows = [
        ['Kind', center ? 'Education Center' : 'School'],
        ['City', inst.city],
        ['Region', inst.region],
        ['Country', inst.countryRef?.name],
        ['Phone', inst.phone],
        ['Email', inst.email],
        ['Status', inst.active ? 'Active' : 'Inactive'],
      ].filter(([, v]) => v !== null && v !== undefined && v !== '');
      return (
        <Card title="Details">
          <dl className="grid gap-2" style={{ gridTemplateColumns: 'minmax(90px, max-content) 1fr' }}>
            {rows.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-xs font-bold" style={{ color: 'var(--muted)', alignSelf: 'center' }}>{label}</dt>
                <dd className="text-sm text-ink">{value}</dd>
              </div>
            ))}
          </dl>
        </Card>
      );
    }

    case 'classes':
      return (
        <Card title={center ? 'Courses' : 'Classes'}>
          {!classes.length ? <Empty>{`No ${center ? 'courses' : 'classes'} yet.`}</Empty> : (
            <ul className="flex flex-col gap-2">
              {classes.map((cls) => (
                <li key={cls.id} className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl"
                  style={{ background: 'rgba(31,45,61,0.04)', border: '1px solid var(--line)' }}>
                  <a href={`/class/${cls.id}`} className="text-ink font-semibold" style={{ textDecoration: 'none' }}>{cls.name}</a>
                  <span className="text-xs" style={{ color: 'var(--muted)' }}>{cls.studentCount || 0} {center ? 'learners' : 'students'}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      );

    case 'students': {
      const hasAny = classes.some((c) => (c.studentCount || 0) > 0);
      return (
        <Card title={center ? 'Learners' : 'Students'}>
          {!hasAny && <Empty>{`No ${center ? 'learners' : 'students'} enrolled yet.`}</Empty>}
          {hasAny && <StudentBrowser schoolId={inst.id} center={center} />}
        </Card>
      );
    }

    case 'teachers': {
      // Teachers = people positioned as Teacher OR assigned to one of this
      // school's classes. Principal/priest view read-only; resident/priest/dual
      // may manage via the admin People screen (server enforces own-school scope).
      return (
        <Card title="Teachers">
          <StaffBrowser schoolId={inst.id} kind="teacher" empty="No teachers linked to this school yet." />
        </Card>
      );
    }

    case 'timetable':
      return <div className="glass-card p-4" style={{ borderRadius: 18 }}><Timetables schoolId={inst.id} institutionType={kind} /></div>;

    case 'attendance':
      return <div className="glass-card p-4" style={{ borderRadius: 18 }}><AttendanceAdmin schoolId={inst.id} institutionType={kind} onGotoTimetable={() => setTab('timetable')} /></div>;

    case 'grades':
      return (
        <div className="glass-card p-4" style={{ borderRadius: 18 }}>
          {center ? <CenterGrades schoolId={inst.id} institutionType={kind} /> : <GradeEntry schoolId={inst.id} institutionType={kind} />}
        </div>
      );

    case 'curriculum':
      // role-based-views Req 3.8: teachers get a subject-filtered curriculum;
      // residents/priests get the full academics/curriculum view. AcademicsAdmin
      // is pre-scoped; the subject filter applies for teachers via subjectScope.
      return (
        <div className="glass-card p-4" style={{ borderRadius: 18 }}>
          <AcademicsAdmin schoolId={inst.id} institutionType={kind} subjectScope={base === 'teacher' ? 'own' : 'all'} />
        </div>
      );

    case 'missing':
      return <MissingGrades schoolId={inst.id} />;

    case 'subjects':
      return <ClassOverview schoolId={inst.id} />;

    case 'promotion':
      return <Promotion schoolId={inst.id} />;

    case 'reports':
      return (
        <div className="space-y-4">
          <div className="glass-card p-4" style={{ borderRadius: 18 }}>
            <h3 className="font-serif text-ink text-lg mb-2">📈 Grades report</h3>
            <GradesReport schoolId={inst.id} institutionType={kind} />
          </div>
          <div className="glass-card p-4" style={{ borderRadius: 18 }}>
            <h3 className="font-serif text-ink text-lg mb-2">📊 Attendance report</h3>
            <AttendanceReport schoolId={inst.id} schoolName={inst.name} />
          </div>
        </div>
      );

    case 'visitation':
      // Classroom Visitation — principal (and dual-principal) fill the form here.
      return <div className="glass-card p-4" style={{ borderRadius: 18 }}><LogForms schoolId={inst.id} only="classroom_visitation" /></div>;

    default:
      return null;
  }
}
