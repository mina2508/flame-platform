// InstitutionHub — the single management surface for one institution
// (school or education center). Mounted by AdminHome via ?manage=<kind>:<id>.
//
// Load the institution summary via GET /api/schools/:id and render the summary
// header + module tabs. The shared operational screens (Academics, Grades,
// Timetable, Attendance) are hosted pre-scoped to this institution (task 11.2):
// each is fixed to the hub's schoolId + kind and hides its own institution
// picker. Class/course creation lands in 11.3 and principal/priest assignment
// entry points land in 11.4; this file leaves clearly marked mount points for
// those follow-ups so no later task has to restructure the shell.
//
// props:
//   kind: 'school' | 'education_center'   — the institution kind (from AdminHome)
//   id:   string                          — School.id
//
// Requirement 2.8: a hub targets exactly one institution of a fixed kind, so it
// never renders the InstitutionSwitch — the Schools ⇄ Centers toggle is only for
// the standalone (top-nav) shared screens.
import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import PastJoinNotice from '../../components/ui/PastJoinNotice.jsx';
import { todayLocal } from '../../lib/today.js';
import { api, cachedGet } from '../../api/client.js';
import { toast } from '../../components/Notify.jsx';
import { validatePhone, dialCodeOf } from '../../lib/validate.js';
import CourseTeacherPicker, { needsTeacherChoice } from '../../components/admin/CourseTeacherPicker.jsx';
import { EntityLink } from '../detail/DetailShared.jsx';
import BackButton from '../../components/ui/BackButton.jsx';
import BrowseList from '../../components/ui/BrowseList.jsx';
import StudentBrowser from '../../components/ui/StudentBrowser.jsx';
import StaffBrowser from '../../components/ui/StaffBrowser.jsx';

// Shared operational screens hosted pre-scoped inside the hub (Requirement 2.5).
// They are lazy-loaded so the hub shell stays light and only pulls a screen's
// bundle when its tab is opened. Each accepts `schoolId` (pre-scope) and
// `institutionType` (the hub's fixed kind) and hides its own institution picker.
const CenterGrades = lazy(() => import('../../components/admin/CenterGrades.jsx'));
const Timetables = lazy(() => import('../../components/admin/Timetables.jsx'));
const AcademicsAdmin = lazy(() => import('../../components/admin/AcademicsAdmin.jsx'));
const AttendanceAdmin = lazy(() => import('../../components/admin/AttendanceAdmin.jsx'));

const isCenterKind = (k) => k === 'education_center';

// Module tabs available in every hub. The principal module is appended only for
// schools (Requirement 2.3) and hidden for centers (Requirement 2.4). Labels
// adapt the people wording to the institution kind where it reads better.
function modulesFor(kind) {
  const center = isCenterKind(kind);
  // People tabs are merged into one "People" view (grouped by role) so you
  // manage everyone from one place. Priests/Residents are country-level — the
  // People view only ASSIGNS them a school role, never creates them here.
  const mods = [
    { id: 'overview',   label: '📋 Overview' },
    { id: 'people',     label: '👥 People' },
    { id: 'classes',    label: center ? '📘 Courses' : '🏫 Classes' },
    // Centers: grading lives on each course (Courses tab), so no Academics tab.
    ...(center ? [] : [{ id: 'academics',  label: '📚 Academics' }]),
    { id: 'grades',     label: '🏅 Grades' },
    { id: 'timetable',  label: '📅 Timetable' },
    { id: 'attendance', label: '🧮 Attendance' },
  ];
  return mods;
}

export default function InstitutionHub({ kind, id, onBack }) {
  const [inst, setInst] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('overview');
  // Bumping this re-runs the summary fetch so creation/assignment actions can
  // refresh the hub in place (Requirement 2.6/2.7) without a full page reload.
  const [reloadKey, setReloadKey] = useState(0);
  const reload = () => setReloadKey((k) => k + 1);

  // The kind is authoritative from the route, but the loaded row may carry its
  // own `kind`; prefer the row once loaded so labels/modules match reality.
  const effectiveKind = inst?.kind || kind || 'school';
  const center = isCenterKind(effectiveKind);
  const modules = useMemo(() => modulesFor(effectiveKind), [effectiveKind]);

  // Requirement 2.1: load the institution summary via GET /api/schools/:id.
  // AdminHome's HubBoundary catches render throws, but a failed fetch is handled
  // locally so the hub can show a tidy inline error without unmounting.
  useEffect(() => {
    let active = true;
    // On the first load show the full-screen spinner; on an in-place reload
    // (reloadKey bumped by a creation action) keep the current view mounted.
    setError('');
    // Full-screen spinner only when we have nothing to show yet; an in-place
    // reload (creation action) keeps the current view mounted.
    if (!inst) setLoading(true);
    api.get(`/schools/${id}`)
      .then((r) => { if (active) setInst(r.data); })
      .catch((e) => {
        if (!active) return;
        setError(e.response?.status === 404
          ? 'This institution no longer exists.'
          : "Couldn't load this institution. Please try again.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [id, reloadKey]);

  // Switching institutions clears the current summary so the full-screen
  // spinner shows while the new one loads.
  useEffect(() => { setInst(null); }, [id]);

  // If the module list changes (kind resolved) and the active tab is no longer
  // valid (e.g. principal hidden for a center), fall back to overview.
  useEffect(() => {
    if (!modules.some((m) => m.id === tab)) setTab('overview');
    /* eslint-disable-next-line */
  }, [modules]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <div className="w-7 h-7 border-[3px] border-flame border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="glass-card p-6 text-center fade-up" style={{ borderRadius: 20, color: 'var(--danger)' }}>
        {error}
      </div>
    );
  }

  if (!inst) return null;

  return (
    <div className="space-y-5 fade-up">
      {onBack && <BackButton onClick={onBack} label={center ? 'Back to centers' : 'Back to schools'} />}
      <HubHeader inst={inst} center={center} />

      {/* Module tabs (Requirement 2.2–2.4). */}
      <div className="glass-card p-2 flex gap-2 flex-wrap" style={{ borderRadius: 16 }}>
        {modules.map((m) => (
          <button
            key={m.id}
            onClick={() => setTab(m.id)}
            className="px-4 py-2 rounded-xl text-sm font-bold transition-all"
            style={tab === m.id
              ? { background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff', border: 'none', cursor: 'pointer' }
              : { background: 'transparent', color: 'var(--ink)', border: 'none', cursor: 'pointer' }}
          >
            {m.label}
          </button>
        ))}
      </div>

      <HubModule tab={tab} inst={inst} kind={effectiveKind} center={center} onChanged={reload} setTab={setTab} />
    </div>
  );
}

// Summary header: name, kind badge, location, and at-a-glance counts derived
// from the GET /api/schools/:id payload (classes[], people[], students).
function HubHeader({ inst, center }) {
  const classes = inst.classes || [];
  const people = inst.people || [];
  const studentCount = classes.reduce((n, cls) => n + (cls.studentCount || 0), 0);
  const location = [inst.city, inst.region, inst.countryRef?.name].filter(Boolean).join(', ');

  const stats = [
    { label: center ? 'Courses' : 'Classes', value: classes.length },
    { label: center ? 'Learners' : 'Students', value: studentCount },
    { label: 'Teachers', value: inst.staffCounts?.teachers ?? 0 },
    { label: 'Workers', value: inst.staffCounts?.workers ?? 0 },
  ];

  return (
    <div className="glass-card p-5" style={{ borderRadius: 20 }}>
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="font-serif text-ink" style={{ fontSize: 'clamp(1.3rem, 3vw, 1.8rem)' }}>{inst.name}</h2>
            <span
              className="badge text-xs"
              style={{ background: center ? 'rgba(42,122,180,0.12)' : 'rgba(216,91,45,0.12)', color: center ? 'var(--sky)' : 'var(--flame-deep)', fontWeight: 800 }}
            >
              {center ? 'Education Center' : 'School'}
            </span>
            {!inst.active && (
              <span className="badge text-xs" style={{ background: 'rgba(31,45,61,0.08)', color: 'var(--muted)' }}>Inactive</span>
            )}
          </div>
          {location && <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>{location}</p>}
        </div>
      </div>

      <div className="mt-4 flex gap-2 flex-wrap">
        {stats.map((s) => (
          <div key={s.label} className="px-4 py-2 rounded-xl" style={{ background: 'rgba(31,45,61,0.04)', border: '1px solid var(--line)' }}>
            <div className="font-bold text-ink" style={{ fontSize: '1.2rem', lineHeight: 1 }}>{s.value}</div>
            <div className="text-xs" style={{ color: 'var(--muted)' }}>{s.label}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// Router for the active module. Overview + people listings render here from the
// already-loaded summary. The shared operational screens and the
// creation/assignment actions are mounted at the marked points by later tasks.
function HubModule({ tab, inst, kind, center, onChanged, setTab }) {
  const classes = inst.classes || [];
  const people = inst.people || [];

  // People categorization from the summary payload. Position/`isPriest` drive
  // the buckets; teachers also include anyone assigned to a class.
  const teacherIds = new Set(classes.map((c) => c.teacherId).filter(Boolean));
  const isTeacher = (p) => p.position === 'Teacher' || p.assignedRole === 'Teacher' || !!p.teachesHere || teacherIds.has(p.id);
  const isPrincipal = (p) => (p.position === 'Principal' || p.assignedRole === 'Principal') && !p.alsoHere;
  const isWorker = (p) => p.position === 'Worker' || p.position === 'Servant';
  const isPriest = (p) => !!p.isPriest || p.position === 'Priest';

  switch (tab) {
    case 'overview':
      return <OverviewModule inst={inst} center={center} />;

    case 'people':
      return (
        <PeopleModule
          inst={inst}
          classes={classes}
          people={people}
          center={center}
          isTeacher={isTeacher}
          isPrincipal={isPrincipal}
          isWorker={isWorker}
          isPriest={isPriest}
          onChanged={onChanged}
        />
      );

    case 'classes':
      return (
        <ModuleCard title={center ? 'Courses' : 'Classes'}>
          {center
            ? <CenterCourseList schoolId={inst.id} classes={classes} onChanged={onChanged} />
            : <ClassList classes={classes} center={center} />}
          {/* Class/course creation (Requirements 2.6, 2.7). Schools pick a
              level from the global catalog; centers capture a free-text course
              name with schedule + time slot. On success the hub re-fetches in
              place via onChanged so the new row appears immediately. */}
          <ClassCreateForm
            schoolId={inst.id}
            center={center}
            classes={classes}
            onChanged={onChanged}
          />
        </ModuleCard>
      );

    // Shared operational screens — hosted pre-scoped to this institution
    // (Requirement 2.5). Each is fixed to the hub's `schoolId` (inst.id) and
    // `institutionType` (kind), so none renders its own institution picker.
    case 'academics':
      return (
        <SharedScreen>
          <AcademicsAdmin schoolId={inst.id} institutionType={kind} />
        </SharedScreen>
      );
    case 'grades':
      return (
        <SharedScreen>
          <CenterGrades schoolId={inst.id} institutionType={kind} />
        </SharedScreen>
      );
    case 'timetable':
      return (
        <SharedScreen>
          <Timetables schoolId={inst.id} institutionType={kind} />
        </SharedScreen>
      );
    case 'attendance':
      return (
        <SharedScreen>
          <AttendanceAdmin schoolId={inst.id} institutionType={kind} onGotoTimetable={() => setTab('timetable')} />
        </SharedScreen>
      );

    default:
      return null;
  }
}

// Unified People view: everyone linked to the institution grouped by role, with
// the role-assignment actions in one place. Principal/Teacher assignment uses
// the eligible pool (school people + country priests/residents). Priests and
// residents are COUNTRY-LEVEL — here we only give them a school role, we never
// create them on the school.
function PeopleModule({ inst, classes, people, center, isTeacher, isPrincipal, isWorker, isPriest, onChanged }) {
  const principal = people.find(isPrincipal) || null;
  const teachers = people.filter(isTeacher);
  const workers = people.filter(isWorker);
  const priests = people.filter(isPriest);
  const studentClasses = classes.filter((c) => (c.studentCount || 0) > 0);

  return (
    <div className="space-y-4">
      {/* Principal (schools only) */}
      {!center && (
        <ModuleCard title="🎓 Principal">
          {principal ? <PersonRow p={principal} /> : <Empty>No principal assigned yet.</Empty>}
          <PrincipalAssign schoolId={inst.id} hasPrincipal={!!principal} onChanged={onChanged} />
        </ModuleCard>
      )}

      {/* Teachers */}
      <ModuleCard title="👩‍🏫 Teachers">
        <StaffBrowser schoolId={inst.id} kind="teacher" refreshKey={inst.staffCounts?.teachers} empty="No teachers linked yet." />
        <RoleAssign
          schoolId={inst.id}
          role="Teacher"
          eligiblePath={`/schools/${inst.id}/eligible-teachers`}
          createLabel="+ Assign teacher"
          emptyEligible="No eligible people in this country yet. Use + Add teacher to create one."
          onChanged={onChanged}
        />
        <AddPersonInline inst={inst} position="Teacher" onChanged={onChanged} />
      </ModuleCard>

      {/* Workers */}
      <ModuleCard title="🙏 Workers">
        <StaffBrowser schoolId={inst.id} kind="worker" refreshKey={inst.staffCounts?.workers} empty="No workers linked yet." />
        <AddPersonInline inst={inst} position="Worker" onChanged={onChanged} />
      </ModuleCard>

      {/* Priests — country-level people. Assign an existing country priest a
          school role (Principal or Teacher); we do NOT create priests here. */}
      <ModuleCard title="⛪ Priests">
        <PeopleRows people={priests} empty="No priests linked to this institution yet." />
        <PriestRoleAssign schoolId={inst.id} center={center} onChanged={onChanged} />
      </ModuleCard>

      {/* Students / Learners grouped by class */}
      <ModuleCard title={center ? '🎒 Learners' : '🎒 Students'}>
        {!studentClasses.length && <Empty>No {center ? 'learners' : 'students'} enrolled yet.</Empty>}
        <AddStudentInline inst={inst} classes={classes} center={center} onChanged={onChanged} />
        {studentClasses.length > 0 && <StudentBrowser schoolId={inst.id} center={center} refreshKey={classes.reduce((n, c) => n + (c.studentCount || 0), 0)} />}
      </ModuleCard>
    </div>
  );
}

// Create a NEW teacher or worker directly on this institution (name, phone
// with the country's dial code, email; workers also need a job description).
function AddPersonInline({ inst, position, onChanged }) {
  const isWorker = position === 'Worker';
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ fullName: '', contact: '', email: '', jobDescription: '' });
  const [busy, setBusy] = useState(false);
  const [dial, setDial] = useState('');
  useEffect(() => {
    if (!open || !inst.countryId) return;
    cachedGet('/countries').then((d) => {
      const list = Array.isArray(d) ? d : (d?.items || []);
      setDial(dialCodeOf(list.find((c) => c.id === inst.countryId)));
    }).catch(() => {});
  }, [open, inst.countryId]);
  async function submit(e) {
    e.preventDefault();
    if (!f.fullName.trim()) { toast.error(`${position} name is required.`); return; }
    if (isWorker && !f.jobDescription.trim()) { toast.error('Job description is required for workers.'); return; }
    const raw = f.contact.trim();
    const ph = validatePhone(raw && dial && !raw.startsWith('+') ? dial + raw.replace(/^0+/, '') : raw, dial, false);
    if (!ph.ok) { toast.error(ph.error); return; }
    setBusy(true);
    try {
      await api.post('/people', {
        fullName: f.fullName.trim(), position, schoolId: inst.id,
        contact: ph.value || null, email: f.email.trim() || null,
        ...(isWorker ? { jobDescription: f.jobDescription.trim() } : {}),
      });
      toast.success(`${position} added`);
      setF({ fullName: '', contact: '', email: '', jobDescription: '' }); setOpen(false);
      onChanged?.();
    } catch (err) { toast.error(err?.response?.data?.error || `Could not add ${position.toLowerCase()}.`); }
    finally { setBusy(false); }
  }
  const inp = 'border rounded-lg px-3 py-2 text-sm outline-none';
  const st = { borderColor: 'var(--line)' };
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="pill-btn text-sm mt-3 ml-2">
        + Add {position.toLowerCase()}
      </button>
    );
  }
  return (
    <form onSubmit={submit} className="grid gap-2 mt-3 p-3 rounded-xl" style={{ background: 'rgba(31,45,61,0.04)', border: '1px solid var(--line)' }}>
      <p className="text-xs font-bold" style={{ color: 'var(--muted)' }}>New {position.toLowerCase()} · {inst.name}</p>
      <input placeholder={`${position} name *`} value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} className={inp} style={st} autoFocus />
      {isWorker && <input placeholder="Job description *" value={f.jobDescription} onChange={(e) => setF({ ...f, jobDescription: e.target.value })} className={inp} style={st} />}
      <div className="flex gap-2 flex-wrap">
        <div className="flex items-stretch flex-1 min-w-[180px] rounded-lg border overflow-hidden" style={st}>
          {dial && <span className="px-3 py-2 text-sm font-bold flex items-center" style={{ background: '#f7efe5', borderRight: '1px solid var(--line)' }}>{dial}</span>}
          <input placeholder="Phone" inputMode="tel" value={f.contact} onChange={(e) => setF({ ...f, contact: e.target.value })} className="flex-1 min-w-0 px-3 py-2 text-sm outline-none" />
        </div>
        <input type="email" placeholder="Email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} className={`${inp} flex-1 min-w-[180px]`} style={st} />
      </div>
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className="pill-btn pill-btn-primary text-sm">{busy ? 'Saving…' : `Add ${position.toLowerCase()}`}</button>
        <button type="button" onClick={() => setOpen(false)} className="pill-btn text-sm">Cancel</button>
      </div>
    </form>
  );
}

// Add a learner (center) / student (school) right here: name, its course or
// class (required), gender, birthday, phone with the country's dial code.
function AddStudentInline({ inst, classes, center, onChanged }) {
  const noun = center ? 'learner' : 'student';
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ fullName: '', classId: '', gender: '', birthday: '', enrolledDate: todayLocal(), phone: '', courseTeacherId: '' });
  const [busy, setBusy] = useState(false);
  const [dial, setDial] = useState('');
  useEffect(() => {
    if (!open || !inst.countryId) return;
    cachedGet('/countries').then((d) => {
      const list = Array.isArray(d) ? d : (d?.items || []);
      setDial(dialCodeOf(list.find((c) => c.id === inst.countryId)));
    }).catch(() => {});
  }, [open, inst.countryId]);
  async function submit(e) {
    e.preventDefault();
    if (!f.fullName.trim()) { toast.error(`The ${noun}'s name is required.`); return; }
    if (!f.classId) { toast.error(center ? 'Pick a course.' : 'Pick a class.'); return; }
    if (center && await needsTeacherChoice(f.classId, f.courseTeacherId)) { toast.error('This course has several teachers — pick the learner’s teacher.'); return; }
    const raw = f.phone.trim();
    const ph = validatePhone(raw && dial && !raw.startsWith('+') ? dial + raw.replace(/^0+/, '') : raw, dial, false);
    if (!ph.ok) { toast.error(ph.error); return; }
    setBusy(true);
    try {
      await api.post('/students', {
        fullName: f.fullName.trim(), classId: f.classId, gender: f.gender || null,
        birthday: f.birthday || null, phone: ph.value || null, enrolledDate: f.enrolledDate || null,
        ...(center ? { courseTeacherId: f.courseTeacherId || null } : {}),
      });
      toast.success(center ? 'Learner added' : 'Student added');
      setF({ fullName: '', classId: f.classId, gender: '', birthday: '', enrolledDate: todayLocal(), phone: '', courseTeacherId: f.courseTeacherId }); setOpen(false);
      onChanged?.();
    } catch (err) { toast.error(err?.response?.data?.error || `Could not add the ${noun}.`); }
    finally { setBusy(false); }
  }
  const inp = 'border rounded-lg px-3 py-2 text-sm outline-none';
  const st = { borderColor: 'var(--line)' };
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} disabled={!classes.length} className="pill-btn text-sm mt-3"
        title={!classes.length ? (center ? 'Add a course first' : 'Add a class first') : undefined}
        style={!classes.length ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}>
        + Add {noun}
      </button>
    );
  }
  return (
    <form onSubmit={submit} className="grid gap-2 mt-3 p-3 rounded-xl" style={{ background: 'rgba(31,45,61,0.04)', border: '1px solid var(--line)' }}>
      <p className="text-xs font-bold" style={{ color: 'var(--muted)' }}>New {noun} · {inst.name}</p>
      <div className="flex gap-2 flex-wrap">
        <input placeholder={center ? 'Learner name *' : 'Student name *'} value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} className={`${inp} flex-1 min-w-[180px]`} style={st} autoFocus />
        <select value={f.classId} onChange={(e) => setF({ ...f, classId: e.target.value, courseTeacherId: '' })} className={`${inp} flex-1 min-w-[160px]`} style={st}>
          <option value="">{center ? 'Course *' : 'Class *'}</option>
          {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      {center && f.classId && (
        <CourseTeacherPicker classId={f.classId} value={f.courseTeacherId} onChange={(v) => setF((x) => ({ ...x, courseTeacherId: v }))} className={inp} style={st} />
      )}
      <div className="flex gap-2 flex-wrap">
        <select value={f.gender} onChange={(e) => setF({ ...f, gender: e.target.value })} className={inp} style={st}>
          <option value="">Gender…</option><option value="M">Male</option><option value="F">Female</option>
        </select>
        <input type="date" value={f.birthday} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setF({ ...f, birthday: e.target.value })} className={inp} style={st} title="Birthday" />
        <label className="flex items-center gap-1 text-xs font-bold" style={{ color: 'var(--muted)' }} title="When the student joined — attendance and grades count from this date">Joined
          <input type="date" value={f.enrolledDate} onChange={(e) => setF({ ...f, enrolledDate: e.target.value })} className={inp} style={st} /></label>
        {!center && <PastJoinNotice classId={f.classId} schoolId={inst?.id} date={f.enrolledDate} />}
        <div className="flex items-stretch flex-1 min-w-[180px] rounded-lg border overflow-hidden" style={st}>
          {dial && <span className="px-3 py-2 text-sm font-bold flex items-center" style={{ background: '#f7efe5', borderRight: '1px solid var(--line)' }}>{dial}</span>}
          <input placeholder="Phone" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} className="flex-1 min-w-0 px-3 py-2 text-sm outline-none" />
        </div>
      </div>
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className="pill-btn pill-btn-primary text-sm">{busy ? 'Saving…' : `Add ${noun}`}</button>
        <button type="button" onClick={() => setOpen(false)} className="pill-btn text-sm">Cancel</button>
      </div>
    </form>
  );
}

function OverviewModule({ inst, center }) {
  const rows = [
    ['Kind', center ? 'Education Center' : 'School'],
    ['City', inst.city],
    ['Region', inst.region],
    ['Country', inst.countryRef ? <EntityLink to={`/country/${inst.countryRef.id}`} label={inst.countryRef.name} /> : null],
    ['Phone', inst.phone],
    ['Email', inst.email],
    ['Status', inst.active ? 'Active' : 'Inactive'],
  ].filter(([, v]) => v !== null && v !== undefined && v !== '');

  return (
    <ModuleCard title="Overview">
      <dl className="grid gap-2" style={{ gridTemplateColumns: 'minmax(90px, max-content) 1fr' }}>
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-xs font-bold" style={{ color: 'var(--muted)', alignSelf: 'center' }}>{label}</dt>
            <dd className="text-sm text-ink">{value}</dd>
          </div>
        ))}
      </dl>
    </ModuleCard>
  );
}

// Students grouped by their class/course so the hub reads like the institution.
function ClassStudentList({ classes, center }) {
  const hasAny = classes.some((c) => (c.studentCount || 0) > 0);
  return (
    <ModuleCard title={center ? 'Learners' : 'Students'}>
      {!hasAny && <Empty>No {center ? 'learners' : 'students'} enrolled yet.</Empty>}
      {hasAny && <StudentBrowser schoolId={classes[0]?.schoolId} center={center} refreshKey={classes.reduce((n, c) => n + (c.studentCount || 0), 0)} />}
      {/* Mount point — task 15.2 wires inline add-student scoped to a class. */}
    </ModuleCard>
  );
}

// ── Centers: course = name + one teacher + one curriculum + its own grade scale.
// Times are NOT set here — they come from the Timetable tab.
function useCurricula(enabled) {
  const [list, setList] = useState([]);
  useEffect(() => {
    if (!enabled) return;
    cachedGet('/curriculum-docs').then((d) => setList(Array.isArray(d) ? d : (d?.items || []))).catch(() => setList([]));
  }, [enabled]);
  return list;
}

// Pass mark can never be more than the grade max (empty max = 20).
function gradeError(max, pass) {
  if (max !== '' && max != null && !(Number(max) > 0)) return 'Grade max must be more than 0.';
  if (pass !== '' && pass != null && Number(pass) < 0) return 'Pass mark can’t be negative.';
  const effMax = max === '' || max == null ? 20 : Number(max);
  if (pass !== '' && pass != null && Number(pass) > effMax) return `Pass mark can’t be more than the grade max (${effMax}).`;
  return '';
}

// Tap-to-toggle chips for picking several items (teachers / curricula).
function MultiPick({ label, items, selected, onChange, getLabel, empty }) {
  const sel = new Set(selected || []);
  return (
    <div>
      <p className="text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>{label}</p>
      {items.length === 0 ? <p className="text-xs" style={{ color: 'var(--muted)' }}>{empty}</p> : (
        <div className="flex flex-wrap gap-1.5">
          {items.map((it) => {
            const on = sel.has(it.id);
            return (
              <button key={it.id} type="button"
                onClick={() => { const n = new Set(sel); on ? n.delete(it.id) : n.add(it.id); onChange([...n]); }}
                className="text-xs font-bold px-3 py-1 rounded-full border"
                style={on ? { background: 'var(--ink)', color: '#fff', borderColor: 'var(--ink)', cursor: 'pointer' } : { background: '#fff', color: 'var(--ink)', borderColor: 'var(--line)', cursor: 'pointer' }}>
                {on ? '✓ ' : ''}{getLabel(it)}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function CourseFields({ form, setForm, teachers, curricula, inp, st }) {
  const err = gradeError(form.gradeScaleMax, form.gradePassMark);
  return (
    <>
      <MultiPick label="Teachers (one or more)" items={teachers} selected={form.teacherIds} getLabel={(p) => p.fullName}
        empty="No teachers at this center yet — add one in the People tab."
        onChange={(ids) => setForm({ ...form, teacherIds: ids })} />
      <MultiPick label="Curricula (one or more)" items={curricula} selected={form.curriculumIds} getLabel={(c) => c.title}
        empty="No curricula in the Library yet."
        onChange={(ids) => setForm({ ...form, curriculumIds: ids })} />
      <div className="flex gap-2 flex-wrap items-center">
        <span className="text-xs" style={{ color: 'var(--muted)' }}>Grade: out of</span>
        <input type="number" min="1" step="any" placeholder="20" value={form.gradeScaleMax ?? ''} onChange={(e) => setForm({ ...form, gradeScaleMax: e.target.value })} className={`${inp} w-24`} style={st} />
        <span className="text-xs" style={{ color: 'var(--muted)' }}>pass mark</span>
        <input type="number" min="0" step="any" placeholder="10" value={form.gradePassMark ?? ''} onChange={(e) => setForm({ ...form, gradePassMark: e.target.value })} className={`${inp} w-24`} style={{ ...st, borderColor: err ? 'var(--danger)' : 'var(--line)' }} />
        {err && <span className="text-xs" style={{ color: 'var(--danger)' }}>{err}</span>}
      </div>
    </>
  );
}

export function CenterCourseList({ schoolId, classes, onChanged }) {
  const [teachers, setTeachers] = useState([]);
  const curricula = useCurricula(true);
  const [editId, setEditId] = useState(null);
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    api.get(`/schools/${schoolId}/eligible-teachers`)
      .then((r) => setTeachers(Array.isArray(r.data) ? r.data : (r.data?.items || [])))
      .catch(() => setTeachers([]));
  }, [schoolId]);
  const tNames = (ids) => (ids || []).map((id) => teachers.find((t) => t.id === id)?.fullName).filter(Boolean).join(', ');
  const cTitles = (ids) => (ids || []).map((id) => curricula.find((c) => c.id === id)?.title).filter(Boolean).join(', ');
  const tIds = (cls) => cls.teacherIds || (cls.teacherId ? [cls.teacherId] : []);
  const cIds = (cls) => cls.curriculumIds || (cls.curriculumId ? [cls.curriculumId] : []);
  function startEdit(cls) {
    setEditId(cls.id);
    setForm({ name: cls.name || '', teacherIds: tIds(cls), curriculumIds: cIds(cls), gradeScaleMax: cls.gradeScaleMax ?? '', gradePassMark: cls.gradePassMark ?? '' });
  }
  async function save(cls) {
    if (!form.name.trim()) { toast.error('Course name is required.'); return; }
    const err = gradeError(form.gradeScaleMax, form.gradePassMark); if (err) { toast.error(err); return; }
    setSaving(true);
    try {
      await api.patch(`/classes/${cls.id}`, {
        name: form.name.trim(), teacherIds: form.teacherIds || [], curriculumIds: form.curriculumIds || [],
        gradeScaleMax: form.gradeScaleMax === '' ? null : Number(form.gradeScaleMax),
        gradePassMark: form.gradePassMark === '' ? null : Number(form.gradePassMark),
      });
      toast.success('Course saved'); setEditId(null); onChanged?.();
    } catch (e) { toast.error(e?.response?.data?.error || 'Could not save the course.'); }
    finally { setSaving(false); }
  }
  if (!classes.length) return <Empty>No courses yet.</Empty>;
  const inp = 'border rounded-lg px-3 py-2 text-sm outline-none';
  const st = { borderColor: 'var(--line)' };
  const missing = classes.filter((c) => !tIds(c).length || !cIds(c).length).length;
  return (
    <>
    {missing > 0 && (
      <div className="mb-2 rounded-xl px-3 py-2 text-sm" style={{ background: '#fff3e0', color: '#9a5a00', border: '1px solid #f1c784' }}>
        ⚠ {missing} course{missing === 1 ? '' : 's'} missing a teacher or a curriculum — use Edit to fix.
      </div>
    )}
    <ul className="flex flex-col gap-2">
      {classes.map((cls) => (
        <li key={cls.id} className="px-3 py-2 rounded-xl" style={(!tIds(cls).length || !cIds(cls).length)
          ? { background: 'linear-gradient(180deg,#fff8ef,#fff)', border: '1px solid #f3c7a0' }
          : { background: 'rgba(31,45,61,0.04)', border: '1px solid var(--line)' }}>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="min-w-0">
              <EntityLink to={`/class/${cls.id}`} label={cls.name} />
              <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>
                {tIds(cls).length ? <>👩‍🏫 {tNames(tIds(cls)) || 'Teachers'}</> : <span className="font-bold" style={{ background: '#fff3e0', color: '#9a5a00', border: '1px solid #f1c784', borderRadius: 999, padding: '1px 8px' }}>⚠ No teacher</span>}
                {' · '}
                {cIds(cls).length ? <>📚 {cTitles(cIds(cls)) || 'Curricula'}</> : <span className="font-bold" style={{ background: '#fff3e0', color: '#9a5a00', border: '1px solid #f1c784', borderRadius: 999, padding: '1px 8px' }}>⚠ No curriculum</span>}
                {' · '}🎯 out of {cls.gradeScaleMax ?? 20}, pass {cls.gradePassMark ?? 10}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-xs" style={{ color: 'var(--muted)' }}>{cls.studentCount || 0} learners</span>
              <button type="button" onClick={() => (editId === cls.id ? setEditId(null) : startEdit(cls))} className="text-xs font-bold" style={{ color: 'var(--sky)', background: 'none', border: 'none', cursor: 'pointer' }}>
                {editId === cls.id ? 'Close' : 'Edit'}
              </button>
            </div>
          </div>
          {editId === cls.id && (
            <div className="grid gap-2 mt-2 pt-2" style={{ borderTop: '1px solid var(--line)' }}>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Course name *" className={inp} style={st} />
              <CourseFields form={form} setForm={setForm} teachers={teachers} curricula={curricula} inp={inp} st={st} />
              <button type="button" disabled={saving} onClick={() => save(cls)} className="pill-btn pill-btn-primary text-xs justify-self-start">{saving ? 'Saving…' : 'Save course'}</button>
            </div>
          )}
        </li>
      ))}
    </ul>
    </>
  );
}

function ClassList({ classes, center }) {
  if (!classes.length) return <Empty>No {center ? 'courses' : 'classes'} yet.</Empty>;
  return (
    <ul className="flex flex-col gap-2">
      {classes.map((cls) => (
        <li key={cls.id} className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl" style={{ background: 'rgba(31,45,61,0.04)', border: '1px solid var(--line)' }}>
          <div>
            <EntityLink to={`/class/${cls.id}`} label={cls.name} />
            {center && cls.schedule && <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>{cls.schedule}{cls.timeSlot ? ` · ${cls.timeSlot}` : ''}</span>}
          </div>
          <span className="text-xs" style={{ color: 'var(--muted)' }}>{cls.studentCount || 0} {center ? 'learners' : 'students'}</span>
        </li>
      ))}
    </ul>
  );
}

// Class/course creation action (Requirements 2.6, 2.7).
//   • Schools  — a level-backed class: pick a required level from the GLOBAL
//                catalog (each level unique per school; already-used levels are
//                disabled). The display name defaults to the level label.
//   • Centers  — a free-text course that captures a schedule (weekday/weekend)
//                and a time slot, plus an optional teacher.
// The payload matches the existing /api/classes contract (see SchoolManager):
// schools send { schoolId, levelId, name, order }; centers send
// { schoolId, name, schedule, timeSlot, teacherId, order }. On success we toast
// and call onChanged() so the hub re-fetches in place (no full page reload).
const EMPTY_CLASS = { name: '', levelId: '', teacherIds: [], curriculumIds: [], gradeScaleMax: '', gradePassMark: '' };

export function ClassCreateForm({ schoolId, center, classes, onChanged }) {
  const [form, setForm] = useState(EMPTY_CLASS);
  const [levels, setLevels] = useState([]);       // global level catalog (schools)
  const [teachers, setTeachers] = useState([]);   // eligible teachers (centers)
  const curricula = useCurricula(center);
  const [saving, setSaving] = useState(false);

  // Reference data: schools need the global level catalog; centers offer the
  // school's eligible teachers for the (optional) course teacher pick. Both are
  // cached reference lists, so a failure just leaves the control empty.
  useEffect(() => {
    if (center) {
      api.get(`/schools/${schoolId}/eligible-teachers`)
        .then((r) => setTeachers(Array.isArray(r.data) ? r.data : (r.data?.items || [])))
        .catch(() => setTeachers([]));
    } else {
      cachedGet('/levels')
        .then((d) => setLevels(Array.isArray(d) ? d : (d?.items || [])))
        .catch(() => setLevels([]));
    }
  }, [schoolId, center]);

  async function submit(e) {
    e.preventDefault();
    if (saving) return;
    if (center) {
      if (!form.name.trim()) { toast.error('Course name is required.'); return; }
      const gErr = gradeError(form.gradeScaleMax, form.gradePassMark);
      if (gErr) { toast.error(gErr); return; }
    } else if (!form.levelId) {
      toast.error('Please pick a level.'); return;
    }
    setSaving(true);
    try {
      const payload = center
        ? {
            schoolId,
            name: form.name.trim(),
            teacherIds: form.teacherIds || [],
            curriculumIds: form.curriculumIds || [],
            gradeScaleMax: form.gradeScaleMax === '' ? null : Number(form.gradeScaleMax),
            gradePassMark: form.gradePassMark === '' ? null : Number(form.gradePassMark),
            order: classes.length + 1,
          }
        : {
            schoolId,
            levelId: form.levelId,
            name: form.name.trim() || null,
            order: classes.length + 1,
          };
      await api.post('/classes', payload);
      setForm(EMPTY_CLASS);
      toast.success(center ? 'Course created' : 'Class grade created');
      onChanged?.();
    } catch (err) {
      toast.error(err?.response?.data?.error || `Could not add ${center ? 'course' : 'class'}.`);
    } finally {
      setSaving(false);
    }
  }

  const inp = 'border rounded-lg px-3 py-2 text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  return (
    <form onSubmit={submit} className="grid gap-2 mt-4 p-3 rounded-xl" style={{ background: 'rgba(31,45,61,0.04)', border: '1px solid var(--line)' }}>
      <p className="text-xs font-bold" style={{ color: 'var(--muted)' }}>
        {center ? 'Add course' : 'Add class'}
      </p>

      <div className="flex gap-2 flex-wrap">
        {center ? (
          <input
            placeholder="Course name *"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className={`${inp} flex-1`} style={st} required
          />
        ) : (
          <>
            {/* Required pick from the GLOBAL level catalog; levels already used
                at this school are disabled (unique per school). */}
            <select
              value={form.levelId}
              onChange={(e) => {
                const lv = levels.find((l) => l.id === e.target.value);
                setForm({ ...form, levelId: e.target.value, name: form.name || (lv?.label || '') });
              }}
              className={`${inp} flex-1`} style={st} required
            >
              <option value="">Level * (required)…</option>
              {levels.map((l) => {
                const used = classes.some((c) => c.levelId === l.id);
                return (
                  <option key={l.id} value={l.id} disabled={used}>
                    {(l.label || `Level ${l.ordinal}`)}{used ? ' — already added' : ''}
                  </option>
                );
              })}
            </select>
            <input
              placeholder="Display name (optional — defaults to level)"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className={`${inp} flex-1`} style={st}
            />
          </>
        )}
      </div>

      {center && (
        <CourseFields form={form} setForm={setForm} teachers={teachers} curricula={curricula} inp={inp} st={st} />
      )}

      <p className="text-xs" style={{ color: 'var(--muted)' }}>
        {center
          ? 'Each course has one teacher, one curriculum and its own grade scale. Its times are set in the Timetable tab.'
          : 'Each level is a global grade (KG1, Grade 1, …), unique per school.'}
      </p>

      <button
        type="submit"
        disabled={saving}
        className="pill-btn pill-btn-primary text-sm justify-self-start"
        style={saving ? { opacity: 0.6, cursor: 'not-allowed' } : undefined}
      >
        {saving ? 'Adding…' : `+ Add ${center ? 'course' : 'class'}`}
      </button>
    </form>
  );
}

// Shared assignment form (Requirement 11): assign an existing person or create
// a new one for a school role. Two modes toggle between a picker of eligible
// people and a minimal new-person form (full name + phone). The server owns the
// role/country rules; on success we toast and call onChanged() so the hub
// re-fetches in place (no full page reload).
//   endpoint     — POST target (e.g. `/schools/:id/principal`)
//   eligiblePath — GET source of assignable existing people, or null to hide
//                  the "assign existing" mode
const EMPTY_ASSIGN = { fullName: '', contact: '' };

function AssignPersonForm({ endpoint, eligiblePath, emptyEligible, createLabel, disabled, disabledNote, onChanged }) {
  // 'existing' picks from the eligible pool; 'new' creates a fresh person.
  const [mode, setMode] = useState(eligiblePath ? 'existing' : 'new');
  const [eligible, setEligible] = useState([]);
  const [personId, setPersonId] = useState('');
  const [form, setForm] = useState(EMPTY_ASSIGN);
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);

  // Load the eligible pool for the "assign existing" mode. A failure just leaves
  // the picker empty (the form still allows creating a new person).
  useEffect(() => {
    if (!open || !eligiblePath) return;
    api.get(eligiblePath)
      .then((r) => setEligible(Array.isArray(r.data) ? r.data : (r.data?.items || [])))
      .catch(() => setEligible([]));
  }, [open, eligiblePath]);

  async function submit(e) {
    e.preventDefault();
    if (saving) return;
    let payload;
    if (mode === 'existing') {
      if (!personId) { toast.error('Please pick a person.'); return; }
      payload = { personId };
    } else {
      if (!form.fullName.trim()) { toast.error('Full name is required.'); return; }
      if (!form.contact.trim()) { toast.error('Phone is required.'); return; }
      payload = { newPerson: { fullName: form.fullName.trim(), contact: form.contact.trim() } };
    }
    setSaving(true);
    try {
      await api.post(endpoint, payload);
      setForm(EMPTY_ASSIGN);
      setPersonId('');
      setOpen(false);
      toast.success('Assigned');
      onChanged?.();
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not assign.');
    } finally {
      setSaving(false);
    }
  }

  const inp = 'border rounded-lg px-3 py-2 text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  if (disabled) {
    return <p className="text-xs mt-3" style={{ color: 'var(--muted)' }}>{disabledNote}</p>;
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="pill-btn pill-btn-primary text-sm mt-3"
      >
        {createLabel}
      </button>
    );
  }

  return (
    <form onSubmit={submit} className="grid gap-2 mt-3 p-3 rounded-xl" style={{ background: 'rgba(31,45,61,0.04)', border: '1px solid var(--line)' }}>
      {eligiblePath && (
        <div className="flex gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setMode('existing')}
            className="pill-btn text-sm"
            style={mode === 'existing' ? { background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff' } : undefined}
          >
            Assign existing
          </button>
          <button
            type="button"
            onClick={() => setMode('new')}
            className="pill-btn text-sm"
            style={mode === 'new' ? { background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff' } : undefined}
          >
            Create new
          </button>
        </div>
      )}

      {mode === 'existing' && eligiblePath ? (
        <select
          value={personId}
          onChange={(e) => setPersonId(e.target.value)}
          className={`${inp} flex-1`} style={st} required
        >
          <option value="">Pick a person…</option>
          {eligible.map((p) => (
            <option key={p.id} value={p.id}>
              {p.fullName}{p.position ? ` · ${p.position}` : ''}
            </option>
          ))}
        </select>
      ) : (
        <div className="flex gap-2 flex-wrap">
          <input
            placeholder="Full name *"
            value={form.fullName}
            onChange={(e) => setForm({ ...form, fullName: e.target.value })}
            className={`${inp} flex-1`} style={st} required
          />
          <input
            placeholder="Phone *"
            value={form.contact}
            onChange={(e) => setForm({ ...form, contact: e.target.value })}
            className={`${inp} flex-1`} style={st} required
          />
        </div>
      )}

      {mode === 'existing' && eligiblePath && !eligible.length && (
        <p className="text-xs" style={{ color: 'var(--muted)' }}>{emptyEligible}</p>
      )}

      <div className="flex gap-2">
        <button
          type="submit"
          disabled={saving}
          className="pill-btn pill-btn-primary text-sm"
          style={saving ? { opacity: 0.6, cursor: 'not-allowed' } : undefined}
        >
          {saving ? 'Assigning…' : 'Assign'}
        </button>
        <button
          type="button"
          onClick={() => { setOpen(false); setForm(EMPTY_ASSIGN); setPersonId(''); }}
          className="pill-btn text-sm"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

// Principal assignment (Requirements 11.1–11.3). Schools only. The existing
// pool is the school's eligible people (teachers/workers of the school, priests/
// residents of its country) — all share the school's country so the server's
// same-country guard passes. A school allows at most one principal, so once one
// is assigned the entry point hints to remove the current principal first.
function PrincipalAssign({ schoolId, hasPrincipal, onChanged }) {
  return (
    <AssignPersonForm
      endpoint={`/schools/${schoolId}/principal`}
      eligiblePath={`/schools/${schoolId}/eligible-teachers`}
      emptyEligible="No eligible people in this school's country yet — create a new one instead."
      createLabel="+ Assign principal"
      disabled={hasPrincipal}
      disabledNote="A school has at most one principal. Remove the current principal to assign another."
      onChanged={onChanged}
    />
  );
}

// Assign an EXISTING country priest a school role (Principal or Teacher).
// Priests are country-level — we never create them here, we only layer a school
// role onto them. Picks from the school's eligible-priests pool (same country)
// and PATCHes the person with the chosen role (dual-role: keeps priest identity
// in `position`, stores the school role in `assignedRole`).
function PriestRoleAssign({ schoolId, center, onChanged }) {
  // Centers have no principal, so a center only offers the Teacher role.
  const roles = center ? ['Teacher'] : ['Principal', 'Teacher'];
  return (
    <RoleAssign
      schoolId={schoolId}
      roles={roles}
      eligiblePath={`/schools/${schoolId}/eligible-priests`}
      createLabel="+ Give a priest a role here"
      emptyEligible="No priests in this institution's country yet. Add a priest in the People directory (country level) first."
      onChanged={onChanged}
    />
  );
}

// Generic "assign an existing country/school person a school role" action.
// No create — the person must already exist (country level for priests/
// residents, or anywhere in the country). Layers the role via PATCH /people/:id;
// the server keeps a priest/resident's base identity and stores the school role
// in `assignedRole`, or sets `position` for a plain person.
function RoleAssign({ schoolId, roles = ['Teacher'], eligiblePath, createLabel, emptyEligible, onChanged }) {
  const [open, setOpen] = useState(false);
  const [eligible, setEligible] = useState([]);
  const [personId, setPersonId] = useState('');
  const [role, setRole] = useState(roles[0]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    api.get(eligiblePath)
      .then((r) => setEligible(Array.isArray(r.data) ? r.data : (r.data?.items || [])))
      .catch(() => setEligible([]));
  }, [open, eligiblePath]);

  async function submit(e) {
    e.preventDefault();
    if (saving) return;
    if (!personId) { toast.error('Please pick a person.'); return; }
    setSaving(true);
    try {
      // Principal has a dedicated endpoint (enforces one-per-school). Teacher
      // and other roles layer via the person PATCH.
      if (role === 'Principal') {
        await api.post(`/schools/${schoolId}/principal`, { personId });
      } else {
        await api.patch(`/people/${personId}`, { schoolId, assignedRole: role });
      }
      setPersonId(''); setOpen(false);
      toast.success(`Assigned as ${role}`);
      onChanged?.();
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not assign.');
    } finally {
      setSaving(false);
    }
  }

  const inp = 'border rounded-lg px-3 py-2 text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="pill-btn pill-btn-primary text-sm mt-3">
        {createLabel}
      </button>
    );
  }
  return (
    <form onSubmit={submit} className="grid gap-2 mt-3 p-3 rounded-xl" style={{ background: 'rgba(31,45,61,0.04)', border: '1px solid var(--line)' }}>
      <div className="flex gap-2 flex-wrap">
        <select value={personId} onChange={(e) => setPersonId(e.target.value)} className={`${inp} flex-1`} style={st} required>
          <option value="">Pick a person…</option>
          {eligible.map((p) => (
            <option key={p.id} value={p.id}>{p.fullName}{p.position ? ` · ${p.position}` : ''}</option>
          ))}
        </select>
        {roles.length > 1 && (
          <select value={role} onChange={(e) => setRole(e.target.value)} className={inp} style={st}>
            {roles.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        )}
      </div>
      {!eligible.length && <p className="text-xs" style={{ color: 'var(--muted)' }}>{emptyEligible}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={saving} className="pill-btn pill-btn-primary text-sm" style={saving ? { opacity: 0.6, cursor: 'not-allowed' } : undefined}>
          {saving ? 'Assigning…' : `Assign as ${role}`}
        </button>
        <button type="button" onClick={() => { setOpen(false); setPersonId(''); }} className="pill-btn text-sm">Cancel</button>
      </div>
    </form>
  );
}

function PeopleList({ title, people, empty }) {
  return (
    <ModuleCard title={title}>
      <PeopleRows people={people} empty={empty} />
    </ModuleCard>
  );
}

function PeopleRows({ people, empty }) {
  if (!people.length) return <Empty>{empty}</Empty>;
  if (people.length <= 1) {
    return <ul className="flex flex-col gap-1">{people.map((p) => <PersonRow key={p.id} p={p} />)}</ul>;
  }
  return (
    <BrowseList
      items={people.map((p) => ({
        id: p.id, label: p.fullName || p.name, to: `/person/${p.id}`,
        sub: [p.position, p.assignedRole && p.assignedRole !== p.position ? `as ${p.assignedRole}` : null, p.alsoHere ? 'also at another school' : null].filter(Boolean).join(' · '),
      }))}
    />
  );
}

function PersonRow({ p }) {
  return (
    <li className="text-sm text-ink flex items-center gap-2">
      <EntityLink to={`/person/${p.id}`} label={p.fullName || p.name} />
      {p.position && <span className="text-xs" style={{ color: 'var(--muted)' }}>· {p.position}</span>}
    </li>
  );
}

// Wrapper for a lazy-loaded shared operational screen: provides the Suspense
// fallback while the screen's bundle loads. The screens render their own cards,
// so no ModuleCard chrome is added here.
function SharedScreen({ children }) {
  return (
    <Suspense
      fallback={(
        <div className="flex items-center justify-center py-12">
          <div className="w-6 h-6 border-[3px] border-flame border-t-transparent rounded-full animate-spin" />
        </div>
      )}
    >
      {children}
    </Suspense>
  );
}

function ModuleCard({ title, children }) {
  return (
    <div className="glass-card p-5 fade-up" style={{ borderRadius: 20 }}>
      <p className="eyebrow mb-2" style={{ color: 'var(--muted)' }}>{title}</p>
      {children}
    </div>
  );
}

function Empty({ children }) {
  return <p className="text-sm" style={{ color: 'var(--muted)' }}>{children}</p>;
}
