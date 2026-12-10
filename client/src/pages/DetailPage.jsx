import { useEffect, useState, lazy, Suspense, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import BeforeJoining from './detail/BeforeJoining.jsx';
import PastJoinNotice from '../components/ui/PastJoinNotice.jsx';
import { todayLocal } from '../lib/today.js';
import { api, cachedGet, fileUrl, emitDataChanged } from '../api/client.js';
import { validatePhone, dialCodeOf } from '../lib/validate.js';
import CourseTeacherPicker, { needsTeacherChoice } from '../components/admin/CourseTeacherPicker.jsx';
import { useAuth } from '../lib/auth.jsx';
import { StudentsCard } from '../components/ui/StudentBrowser.jsx';
import { StaffCard } from '../components/ui/StaffBrowser.jsx';
import MakeupList from '../components/MakeupList.jsx';
import { can, hasRole } from '../lib/permissions.js';
import { toast, confirmDialog } from '../components/Notify.jsx';
import { Rows, EntityLink, RelatedList } from './detail/DetailShared.jsx';
import { useListRefresh } from '../lib/useListRefresh.js';
import BackButton from '../components/ui/BackButton.jsx';
import DateField from '../components/DateField.jsx';

// Heaviest detail sub-views are code-split into their own chunks so they load
// on demand (under the <Suspense> boundary below) instead of bloating the
// shared DetailPage bundle. The lighter views stay inline.
const ClassView = lazy(() => import('./detail/ClassView.jsx'));
const TimetableView = lazy(() => import('./detail/TimetableView.jsx'));

// One detail screen for all searchable/clickable entities:
//   /person/:id  /school/:id  /news/:id
//   /activity/content/:id   /activity/log/:id
// The backend enforces scope/role; this just renders what it returns.
export default function DetailPage({ type }) {
  const params = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const roles = user?.roles || [];
  const [data, setData] = useState(null);
  // Which endpoint `data` belongs to: moving between detail pages inside the app
  // (e.g. student → teacher) reuses this component, so never draw the previous
  // page's data with the new page's layout (that crashed / loaded wrong ids).
  const [dataFor, setDataFor] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [lightbox, setLightbox] = useState(null);

  // Map the route to the backend endpoint.
  const endpoint = (() => {
    if (type === 'person') return `/details/person/${params.id}`;
    if (type === 'student') return `/details/student/${params.id}`;
    if (type === 'school') return `/details/school/${params.id}`;
    if (type === 'country') return `/details/country/${params.id}`;
    if (type === 'class') {
      // ?semester=<id> shows that semester's timetable (school history links).
      const sem = new URLSearchParams(window.location.search).get('semester');
      return `/details/class/${params.id}${sem ? `?semesterId=${encodeURIComponent(sem)}` : ''}`;
    }
    if (type === 'mission') return `/missions/${params.id}`;
    if (type === 'timetable') return `/timetables/${params.id}`;
    if (type === 'news') return `/details/news/${params.id}`;
    if (type === 'activity') return `/details/activity/${params.kind}/${params.id}`;
    return null;
  })();

  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setData(null);
    api.get(endpoint)
      .then((r) => { if (active) { setData(r.data); setDataFor(endpoint); } })
      .catch((e) => { if (active) setError(e.response?.status === 403 ? "You don't have access to this item." : 'Could not load this item.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [endpoint]);

  // Targeted re-fetch of the current detail payload (no full page reload) so
  // inline adds/edits reflect in place. Does not clear the view while fetching.
  const reload = useCallback(() => {
    if (!endpoint) return;
    api.get(endpoint)
      .then((r) => setData(r.data))
      .catch(() => { /* keep the current view on a transient refresh failure */ });
  }, [endpoint]);

  if (loading || (data && dataFor !== endpoint && !error)) return <Center><Spinner /></Center>;
  if (error) return <Center><div className="glass-card p-6 text-center" style={{ borderRadius: 20, color: 'var(--danger)' }}>{error}</div></Center>;
  if (!data) return null;

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <BackButton onClick={() => navigate(-1)} />

      <Suspense fallback={<Center><Spinner /></Center>}>
        {type === 'person' && <PersonView d={data} canEdit={['admin', 'resident', 'priest'].some((r) => hasRole(roles, r))} />}
        {type === 'student' && <StudentView d={data} canEdit={['admin', 'resident', 'priest'].some((r) => hasRole(roles, r))} />}
        {type === 'school' && <SchoolView d={data} reload={reload} />}
        {type === 'country' && <CountryView d={data} reload={reload} />}
        {type === 'class' && <ClassView d={data} />}
        {type === 'mission' && <MissionView d={data} />}
        {type === 'timetable' && <TimetableView d={data} />}
      </Suspense>

      {/* Inline, permission-gated actions right here on the detail page (no more
          dead "Manage in Database" link). */}
      {(type === 'person' || type === 'student' || type === 'school') && (
        <EntityActions type={type} data={data} roles={roles}
          onSaved={(fresh) => setData((d) => ({ ...d, ...fresh, ...(fresh?.enrolledDate ? { joinedDate: String(fresh.enrolledDate).slice(0, 10) } : {}), ...(fresh?.birthday ? { birthday: String(fresh.birthday).slice(0, 10) } : {}) }))}
          onDeleted={() => navigate(-1)} />
      )}

      {type === 'news' && <NewsView d={data} onImg={setLightbox} />}
      {type === 'activity' && <ActivityView d={data} onImg={setLightbox} />}

      {/* Edit a news post / logged activity-content from its detail page
          (content roles only). Opens the editor modal on the list page. */}
      {((type === 'news') || (type === 'activity' && params.kind === 'content')) && can(roles, 'postNews') && (
        <div className="flex gap-2">
          <button
            onClick={() => navigate(type === 'news' ? `/news?edit=${params.id}` : `/activities?edit=${params.id}`)}
            className="pill-btn text-sm">✎ Edit</button>
        </div>
      )}

      {lightbox && (
        <div onClick={() => setLightbox(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.85)', zIndex: 1000, display: 'grid', placeItems: 'center', cursor: 'zoom-out' }}>
          <img src={lightbox} alt="" style={{ maxWidth: '92vw', maxHeight: '92vh', borderRadius: 12 }} />
        </div>
      )}
    </div>
  );
}

function MissionView({ d }) {
  const day = (v) => (v ? String(v).slice(0, 10) : null);
  const statusColor = { expected: 'badge-info', pending: 'badge-watch', completed: 'badge-good' }[d.status] || 'badge-info';
  return (
    <div className="space-y-4">
      <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
        <p className="eyebrow">Mission</p>
        <h1 className="font-serif text-ink text-2xl mb-2">{d.title}</h1>
        <div className="mb-3">
          {d.type && <span className={`badge text-xs ${d.type === 'Medical' ? 'badge-danger' : 'badge-info'}`}>{d.type}</span>}
          <span className={`badge ml-1 text-xs ${statusColor}`}>{d.status || 'expected'}</span>
        </div>
        <Rows rows={[
          ['Dates', [day(d.startDate), day(d.endDate)].filter(Boolean).join(' → ') || null],
          ['Summary', d.summary],
          ['People', d.peopleCount ?? (d.people || []).length],
        ]} />
      </div>
      <RelatedList title="🌍 Countries" items={(d.countries || []).map((x) => x.country).filter(Boolean)} to={(x) => `/country/${x.id}`} empty="No countries." />
      <RelatedList title="🏫 Schools" items={(d.schools || []).map((x) => x.school).filter(Boolean)} to={(x) => `/school/${x.id}`} empty="No schools." />
      <RelatedList title="👥 People" items={(d.people || []).map((x) => x.person).filter(Boolean)} to={(x) => `/person/${x.id}`} empty="No people selected." />
      <RelatedList title="🩺 Medical team" items={(d.medicalTeam || []).map((x) => x.member).filter(Boolean)} to={() => '/missions'} empty="No medical team." />
      <a href="/missions" className="pill-btn text-sm inline-block">Manage missions →</a>
    </div>
  );
}

function PersonView({ d: d0, canEdit }) {
  const [d, setD] = useState(d0);
  useEffect(() => { setD(d0); }, [d0]);
  const base = d.isPriest ? 'Priest' : (d.position || 'Person');
  const teachesToo = d.isTeacher && base !== 'Teacher';
  const principalToo = d.isPrincipal && base !== 'Principal';
  const DAY = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  // A subject set per semester has one row per semester: list it once per class.
  const subjects = [];
  for (const x of d.subjectsTaught || []) if (!subjects.some((y) => y.classId === x.classId && y.subject === x.subject)) subjects.push(x);
  // Classes = homeroom/course classes + every class they teach a subject in.
  const classes = [...(d.classesTaught || [])];
  for (const x of subjects) if (x.classId && !classes.some((y) => y.id === x.classId)) classes.push({ id: x.classId, name: x.className, schoolId: x.schoolId, schoolName: x.schoolName });
  const slots = d.timetable || [];
  // Schools they teach at: main school + extra schools + schools of anything they teach.
  const teachSchools = [];
  const addSchool = (id, name) => { if (id && !teachSchools.some((x) => x.id === id)) teachSchools.push({ id, name }); };
  if (d.isTeacher && d.school) addSchool(d.school.id, d.school.name);
  (d.extraSchools || []).forEach((x) => addSchool(x.id, x.name));
  subjects.forEach((x) => addSchool(x.schoolId, x.schoolName));
  classes.forEach((x) => addSchool(x.schoolId, x.schoolName));
  return (
    <div className="space-y-4">
      <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
        <div className="flex items-center gap-2 flex-wrap">
          <p className="eyebrow" style={{ margin: 0 }}>{base}</p>
          {principalToo && <span className="badge" style={{ background: '#fdeee6', color: '#b4231e', fontWeight: 800 }}>🎓 Also the principal</span>}
          {teachesToo && <span className="badge" style={{ background: '#e8f4ec', color: '#1a7f4b', fontWeight: 800 }}>👩‍🏫 Also a teacher</span>}
          {d.teacherLeftAt && <span className="badge" style={{ background: '#fdecec', color: '#b42318', fontWeight: 800 }}>{`⛔ No longer teaching · since ${String(d.teacherLeftAt).slice(0, 10)}`}</span>}
          {d.principalLeftAt && !d.isPrincipal && <span className="badge" style={{ background: '#f1f1f1', color: '#555', fontWeight: 800 }}>{`Former principal · until ${String(d.principalLeftAt).slice(0, 10)}`}</span>}
        </div>
        <h1 className="font-serif text-ink text-2xl mb-3 mt-1">{d.fullName}</h1>
        <Rows rows={[
          ['School', d.school ? <EntityLink to={`/school/${d.school.id}`} label={d.school.name} /> : null],
          ['Country', d.countryId ? <EntityLink to={`/country/${d.countryId}`} label={d.country || d.priestCountry} /> : (d.country || d.priestCountry)],
          ['Position', d.position],
          ['Countries', (d.countries || []).length > 1 ? d.countries.map((x, i) => <span key={x.id}>{i ? ', ' : ''}<EntityLink to={`/country/${x.id}`} label={x.name} /></span>) : null],
          ['Principal of', d.principalOf ? <EntityLink to={`/school/${d.principalOf.id}`} label={d.principalOf.name} /> : null],
          ['Also assigned as', d.assignedRole && d.assignedRole !== d.position && d.assignedRole !== 'Principal' ? d.assignedRole : null],
          ['Form flags', (d.teacherFlags || []).length ? d.teacherFlags.join(', ') : null],
          ['Birthday', d.birthdate ? String(d.birthdate).slice(0, 10) : null],
          ['Joined our school', (d.joinDate || canEdit) ? <JoinedDate key={d.id} value={d.joinDate ? String(d.joinDate).slice(0, 10) : ''} canEdit={canEdit} save={(v) => api.patch(`/people/${d.id}`, { joinDate: v })} onSaved={(v) => setD({ ...d, joinDate: v })} /> : null],
          ['Contact', d.contact],
          ['Email', d.email],
        ]} />
        {d.contactHidden && <p className="text-xs mt-3" style={{ color: 'var(--muted)' }}>Contact details are hidden for your role.</p>}
      </div>

      {d.isTeacher && (
        <div className="glass-card p-6 fade-up" style={{ borderRadius: 20, borderLeft: '4px solid #1a7f4b' }}>
          <h2 className="font-serif text-ink text-lg mb-3">👩‍🏫 Teaching</h2>
          <div className="grid gap-2 mb-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))' }}>
            {[['Schools', teachSchools.length], ['Classes', classes.length], ['Subjects', subjects.length], ['Periods / week', slots.length]].map(([k, v]) => (
              <div key={k} className="rounded-xl p-3 text-center" style={{ background: '#f4f8f5', border: '1px solid var(--line)' }}>
                <div className="text-2xl font-black text-ink">{v}</div>
                <div className="text-xs" style={{ color: 'var(--muted)' }}>{k}</div>
              </div>
            ))}
          </div>
          <Rows rows={[
            ['Teaches at', teachSchools.length ? teachSchools.map((x, i) => <span key={x.id}>{i ? ', ' : ''}<EntityLink to={`/school/${x.id}`} label={x.name} /></span>) : null],
            ['Classes', classes.length ? classes.map((x, i) => <span key={x.id}>{i ? ', ' : ''}<EntityLink to={`/class/${x.id}`} label={x.name} /></span>) : null],
            ['Subjects', subjects.length ? subjects.map((x, i) => <span key={x.id}>{i ? ', ' : ''}{x.subject || 'Subject'}{x.className ? <> (<EntityLink to={`/class/${x.classId}`} label={x.className} />)</> : null}</span>) : null],
          ]} />
          {slots.length > 0 && (
            <div className="mt-3">
              <p className="text-xs font-black uppercase mb-2" style={{ color: 'var(--muted)' }}>Weekly timetable</p>
              <div className="grid gap-1.5">
                {slots.map((x, i) => (
                  <div key={i} className="flex items-center gap-2 flex-wrap rounded-lg border p-2 bg-white text-xs" style={{ borderColor: 'var(--line)' }}>
                    <strong style={{ minWidth: 36 }}>{DAY[x.day] || x.day}</strong>
                    <span>Period {x.period}{x.startTime ? ` · ${x.startTime}${x.endTime ? `–${x.endTime}` : ''}` : ''}</span>
                    {x.subject && <span className="badge" style={{ background: '#eef3f7', color: 'var(--ink)' }}>{x.subject}</span>}
                    {x.className && <EntityLink to={`/class/${x.classId}`} label={x.className} />}
                    {x.schoolName && <span style={{ color: 'var(--muted)' }}>· {x.schoolName}</span>}
                  </div>
                ))}
              </div>
            </div>
          )}
          {!classes.length && !subjects.length && !slots.length && (
            <p className="text-xs" style={{ color: 'var(--muted)' }}>No classes, subjects or timetable periods assigned yet.</p>
          )}
        </div>
      )}
    </div>
  );
}

// Joining date with an inline editor (staff who can edit). `save(v)` persists it.
function JoinedDate({ value, canEdit, save, onSaved }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(value || '');
  const [busy, setBusy] = useState(false);
  if (!editing) {
    if (!value && !canEdit) return null;
    return (
      <span>{value || '—'}
        {canEdit && <button type="button" onClick={() => { setV(value || ''); setEditing(true); }} className="ml-2 text-xs font-bold" style={{ color: 'var(--sky)', background: 'none', border: 'none', cursor: 'pointer' }}>{value ? '✎ Change' : '+ Set'}</button>}
      </span>
    );
  }
  async function doSave() {
    if (!v) return;
    setBusy(true);
    try { await save(v); toast.success('Joining date saved'); setEditing(false); onSaved(v); }
    catch (e) { toast.error(e?.response?.data?.error || 'Could not save.'); } finally { setBusy(false); }
  }
  return (
    <span className="inline-flex items-center gap-1.5 flex-wrap">
      <input type="date" value={v} onChange={(e) => setV(e.target.value)} className="rounded-lg border px-2 py-1 text-sm" style={{ borderColor: 'var(--line)' }} />
      <button type="button" onClick={doSave} disabled={busy || !v} className="pill-btn pill-btn-primary text-xs">{busy ? 'Saving…' : 'Save'}</button>
      <button type="button" onClick={() => setEditing(false)} className="pill-btn text-xs">Cancel</button>
    </span>
  );
}

function StudentView({ d: d0, canEdit }) {
  const [d, setD] = useState(d0);
  const [histKey, setHistKey] = useState(0);
  useEffect(() => { setD(d0); }, [d0]);
  return (
    <div className="space-y-4">
      <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
        <p className="eyebrow">Student</p>
        <h1 className="font-serif text-ink text-2xl mb-3">{d.fullName}</h1>
        <Rows rows={[
          ['Class', d.classId ? <EntityLink to={`/class/${d.classId}`} label={d.class} /> : d.class],
          ['School', d.school ? <EntityLink to={`/school/${d.school.id}`} label={d.school.name} /> : null],
          ['Country', d.country ? <EntityLink to={`/country/${d.country.id}`} label={d.country.name} /> : null],
          ['Birthday', d.birthday],
          ['Joined', <JoinedDate key={d.id} value={d.joinedDate} canEdit={canEdit} save={(v) => api.patch(`/students/${d.id}`, { enrolledDate: v })} onSaved={(v) => { setD({ ...d, joinedDate: v }); setHistKey((k) => k + 1); }} />],
          ['Father', d.fatherName],
          ['Father contact', d.fatherContact],
          ['Mother', d.motherName],
          ['Mother contact', d.motherContact],
        ]} />
        {d.contactHidden && <p className="text-xs mt-3" style={{ color: 'var(--muted)' }}>Parent contact details are hidden for your role.</p>}
      </div>
      <BeforeJoining key={`bj-${histKey}`} studentId={d.id} studentName={d.fullName} />
      <SemesterHistory key={histKey} studentId={d.id} canEdit={canEdit} />
      <StudentMakeups studentId={d.id} />
      <AcademicHistory studentId={d.id} />
    </div>
  );
}

// Make-up exams of this student (summer / carried subjects).
function StudentMakeups({ studentId }) {
  const [items, setItems] = useState([]);
  function load() { api.get('/remediations', { params: { studentId } }).then((r) => setItems(Array.isArray(r.data) ? r.data : [])).catch(() => setItems([])); }
  useEffect(() => { if (studentId) load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [studentId]);
  if (!items.length) return null;
  return (
    <div className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
      <h3 className="font-serif text-ink text-lg mb-2">☀️ Make-up exams</h3>
      <MakeupList items={items} showStudent={false} onChanged={load} />
    </div>
  );
}

// Schools: the student's history semester by semester — dates/status,
// attendance, grades per subject and the class timetable of that semester.
function SemesterHistory({ studentId, canEdit }) {
  const [h, setH] = useState(null);
  const [open, setOpen] = useState({});
  const [reload, setReload] = useState(0);
  async function setYearClass(y, classId) {
    try {
      await api.post('/history/student-class', { studentId, schoolYearId: y.id, classId: classId || null });
      toast.success('Class for that year saved'); setReload((n) => n + 1);
    } catch (e) { toast.error(e?.response?.data?.error || 'Could not save.'); }
  }
  useEffect(() => {
    if (!studentId) return;
    api.get(`/details/student/${studentId}/history`, { params: { _: reload } }).then((r) => {
      setH(r.data);
      const cur = (r.data?.years || []).flatMap((y) => y.semesters).find((s) => s.status === 'current');
      if (cur) setOpen({ [cur.id]: true });
    }).catch(() => setH(null));
  }, [studentId, reload]);
  if (!h || !h.applicable) return null;
  const STATUS = { current: ['● Current', '#e8f4ec', '#1a7f4b'], upcoming: ['Upcoming', '#eef3f7', 'var(--ink)'], ended: ['Ended', '#fff3e0', '#9a5a00'], finalized: ['🔒 Finalized', '#f1f1f1', '#555'], undated: ['No dates', '#fdeee6', '#b4231e'] };
  return (
    <div className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
      <h3 className="font-serif text-ink text-lg mb-1">🗓️ Semester history</h3>
      <p className="text-xs mb-3" style={{ color: 'var(--muted)' }}>Attendance, grades and timetable for each semester.</p>
      {(h.years || []).length === 0 && <p className="text-sm" style={{ color: 'var(--muted)' }}>No school years / semesters set up for this school yet.</p>}
      {(h.years || []).map((y) => (
        <div key={y.id} className="mb-3">
          <div className="flex items-center gap-2 flex-wrap mb-1.5">
            <p className="text-xs font-black uppercase" style={{ color: 'var(--muted)' }}>{y.name}</p>
            {y.history && <span className="badge" style={{ background: '#f3eefb', color: '#5b3a99' }}>📜 Past year</span>}
            {y.notJoined ? (
              <span className="text-xs" style={{ color: 'var(--muted)' }}>{`Before joining (joined ${h.joinedDate}) — nothing required for this year. Use 🎒 Before joining above for any earlier history.`}</span>
            ) : y.classEditable && canEdit ? (
              <span className="text-xs flex items-center gap-1">
                <span style={{ color: 'var(--muted)' }}>Class that year:</span>
                <select value={y.classId || ''} onChange={(e) => setYearClass(y, e.target.value)} className="rounded-lg border px-1.5 py-0.5 text-xs" style={{ borderColor: 'var(--line)' }} title="By default: the level below the current class">
                  <option value="">— not at the school —</option>
                  {(h.classes || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </span>
            ) : y.className ? <span className="text-xs" style={{ color: 'var(--muted)' }}>Class: <strong>{y.className}</strong></span> : null}
          </div>
          {/* A year before the student joined: just the one-line note above, no semester cards. */}
          <div className="grid gap-2">
            {(y.notJoined ? [] : y.semesters.filter((sm) => !sm.beforeJoining)).map((sm) => {
              const [label, bg, fg] = STATUS[sm.status] || STATUS.undated;
              const a = sm.attendance;
              const isOpen = !!open[sm.id];
              return (
                <div key={sm.id} className="rounded-xl border bg-white" style={{ borderColor: sm.status === 'current' ? '#b7dcc4' : 'var(--line)' }}>
                  <button type="button" onClick={() => setOpen((o) => ({ ...o, [sm.id]: !o[sm.id] }))} className="w-full flex items-center gap-2 flex-wrap p-3 text-left" style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
                    <span style={{ color: 'var(--muted)' }}>{isOpen ? '▾' : '▸'}</span>
                    <strong className="text-ink">{sm.name}</strong>
                    <span className="text-xs" style={{ color: 'var(--muted)' }}>{sm.startDate ? `${sm.startDate} → ${sm.endDate}` : 'no dates'}</span>
                    <span className="badge" style={{ background: bg, color: fg }}>{label}</span>
                    {sm.beforeJoining && <span className="badge" style={{ background: '#f1f1f1', color: '#777' }}>Before joining</span>}
                    {sm.missingHistory && <span className="badge" style={{ background: '#fff3e0', color: '#9a5a00' }}>⚠️ Missing history</span>}
                    <span className="ml-auto flex gap-2 text-xs">
                      <span className="badge" style={{ background: '#eef3f7', color: 'var(--ink)' }}>🧮 {a ? `${a.rate ?? '—'}%` : 'no attendance'}</span>
                      <span className="badge" style={{ background: '#eef3f7', color: 'var(--ink)' }}>📊 {sm.average != null ? `avg ${sm.average}%` : 'no grades'}</span>
                    </span>
                  </button>
                  {isOpen && (
                    <div className="px-3 pb-3 grid gap-3 text-sm">
                      <div>
                        <p className="text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Attendance</p>
                        {a ? (
                          <p className="text-xs">{a.present} present · {a.absent} absent · {a.late} late · {a.excused} excused <span style={{ color: 'var(--muted)' }}>(of {a.total})</span></p>
                        ) : <p className="text-xs" style={{ color: 'var(--muted)' }}>No attendance recorded in this semester.</p>}
                      </div>
                      <div>
                        <p className="text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Grades{sm.className ? ` · ${sm.className}` : ''}</p>
                        {sm.marks.length ? (
                          <div className="flex flex-wrap gap-1.5">
                            {sm.marks.map((m, i) => (
                              <span key={i} className="badge" style={{ background: m.passed === false ? '#fdeee6' : '#e8f4ec', color: m.passed === false ? '#b4231e' : '#1a7f4b' }}>
                                {m.subject}: {m.letter || (m.pct != null ? `${Math.round(m.pct)}%` : '—')}{m.passed === false ? ' ✗' : ''}
                              </span>
                            ))}
                          </div>
                        ) : <p className="text-xs" style={{ color: 'var(--muted)' }}>No grades entered in this semester.</p>}
                      </div>
                      <div>
                        <p className="text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Timetable</p>
                        {sm.timetable
                          ? <a href={`/class/${sm.timetable.classId}?semester=${sm.id}`} className="text-xs font-bold" style={{ color: 'var(--sky)' }}>{sm.className || h.currentClassName || 'Class'} — {sm.timetable.periods} periods / week ↗</a>
                          : <p className="text-xs" style={{ color: 'var(--muted)' }}>No timetable saved for this semester.</p>}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

// Student academic history: per-year enrollment outcomes with weighted
// accumulative % and failed promotion-stopper subjects highlighted.
function AcademicHistory({ studentId }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    if (!studentId) return;
    api.get(`/students/${studentId}/academic-history`)
      .then((r) => setRows(r.data?.enrollments || []))
      .catch(() => setRows([]));
  }, [studentId]);
  if (rows === null) return null;
  if (!rows.length) return null; // nothing academic yet → hide quietly
  const badge = (s) => {
    const map = { promoted: ['#1a7f4b', 'Promoted'], passed: ['#1a7f4b', 'Passed'], failed: ['#b4231e', 'Failed'], repeating: ['#b26a00', 'Repeating'], graduated: ['#2a7dc4', 'Graduated'], in_progress: ['#6b7480', 'In progress'] };
    const [bg, label] = map[s] || ['#6b7480', s];
    return <span className="badge" style={{ background: bg, color: '#fff' }}>{label}</span>;
  };
  return (
    <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
      <h2 className="font-serif text-ink text-lg mb-3">🎓 Academic history</h2>
      <div className="grid gap-2">
        {rows.map((e) => (
          <div key={e.id} className="rounded-xl border p-3 bg-white text-sm" style={{ borderColor: e.blockers?.length ? 'var(--danger)' : 'var(--line)' }}>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span><strong>{e.yearName || 'Year'}</strong>
                <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>{e.className || ''}{e.accumulativePct != null ? ` · ${e.accumulativePct}%` : ''}</span>
              </span>
              {badge(e.status)}
            </div>
            {e.blockers?.length > 0 && (
              <div className="text-xs mt-1" style={{ color: 'var(--danger)' }}>
                Failed required-to-pass subject(s): <strong>{e.blockers.join(', ')}</strong>
              </div>
            )}
            {e.note && <div className="text-xs mt-1" style={{ color: 'var(--muted)' }}>Note: {e.note}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}

function SchoolView({ d, reload }) {
  const c = d.counts || {};
  const isCenter = d.kind === 'education_center';
  const [addKind, setAddKind] = useState(null); // 'student' | 'teacher' | null
  // Refresh the detail payload in place after a successful add (and on any
  // data-changed event elsewhere) so the new person appears without a full
  // page reload.
  const refresh = () => reload?.();
  useListRefresh(() => reload?.());
  return (
    <div className="space-y-4">
      {/* Summary card */}
      <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
        <p className="eyebrow">{isCenter ? 'Education Center' : 'School'}</p>
        <h1 className="font-serif text-ink text-2xl mb-3">{d.name}</h1>
        <Rows rows={[
          ['Country', d.countryId ? <EntityLink to={`/country/${d.countryId}`} label={d.country} /> : d.country],
          ['Principal', d.principal ? <span><EntityLink to={`/person/${d.principal.id}`} label={d.principal.fullName} />{d.principal.position && d.principal.position !== 'Principal' ? <span style={{ color: 'var(--muted)' }}> ({d.principal.position})</span> : null}</span> : null],
          ['City / Region', [d.city, d.region].filter(Boolean).join(', ')],
          ['Address', d.address],
          ['Phone', d.phone],
          ['Email', d.email],
          ['Status', d.active ? 'Active' : 'Inactive'],
        ]} />
        {/* Quick counts */}
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 mt-4">
          {[[isCenter ? 'Learners' : 'Students', c.students, d.canListStudents !== false ? 'sec-students' : null], ['Teachers', d.canListStaff !== false ? c.teachers : null, d.canListStaff !== false ? 'sec-teachers' : null], ['Workers', d.canListStaff !== false ? c.workers : null, d.canListStaff !== false ? 'sec-workers' : null], [isCenter ? 'Courses' : 'Classes', c.classes, 'sec-classes'],
            ['Missions', c.missions, 'sec-missions'], ['Logs', c.logs, null]].map(([label, n, target]) => {
            const cls = 'rounded-xl border p-3 text-center';
            const st = { borderColor: 'var(--line)', background: '#fffaf4' };
            const inner = (<>
              <span className="block font-black text-xl" style={{ color: 'var(--flame-deep)' }}>{n ?? '\u2014'}</span>
              <span className="block text-xs" style={{ color: 'var(--muted)' }}>{label}</span>
            </>);
            return target
              ? <button key={label} type="button" className={`${cls} transition-colors hover:bg-black/5`} style={{ ...st, cursor: 'pointer' }}
                  onClick={() => document.getElementById(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>{inner}</button>
              : <div key={label} className={cls} style={st}>{inner}</div>;
          })}
        </div>
      </div>

      {/* Related sections */}
      {d.canListStudents !== false && (
        <StudentsCard id="sec-students" title={isCenter ? '🎒 Learners' : '🎒 Students'} count={d.counts?.students} schoolId={d.id} center={isCenter}
          onAdd={d.canManage ? () => setAddKind('student') : null} addLabel={isCenter ? '+ Add learner' : '+ Add student'} empty={isCenter ? 'No learners yet.' : 'No students yet.'} />
      )}
      {d.canListStaff !== false && (
        <>
          <StaffCard id="sec-teachers" title="👩‍🏫 Teachers" kind="teacher" count={c.teachers} schoolId={d.id}
            badge={(x) => <FlagBadges flags={x.teacherFlags} />}
            onAdd={d.canManage ? () => setAddKind('teacher') : null} addLabel="+ Add teacher" empty="No teachers yet." />
          <StaffCard id="sec-workers" title="🧰 Workers & staff" kind="worker" count={c.workers} schoolId={d.id}
            onAdd={d.canManage ? () => setAddKind('worker') : null} addLabel="+ Add worker" empty="No workers yet." />
        </>
      )}
      {!isCenter && (c.teachers || 0) > 0 && (
        <p className="text-xs -mt-3 px-1" style={{ color: 'var(--muted)' }}>
          Form flags: <span style={{ color: FORM_FLAG_META.morning_assembly.color }}>🌅 Morning Assembly</span> ·{' '}
          <span style={{ color: FORM_FLAG_META.values.color }}>💛 Values</span> ·{' '}
          <span style={{ color: FORM_FLAG_META.activities.color }}>🎯 Activities</span>
        </p>
      )}
      <RelatedList id="sec-missions" title="🚩 Missions" items={d.missions} to={(x) => `/mission/${x.id}`} sub={(x) => x.status} empty="No missions touch this school." />

      {/* Classes + timetable row. Centers have Courses/Levels and NO timetable. */}
      <div id="sec-classes" className="glass-card p-5 fade-up" style={{ borderRadius: 18, scrollMarginTop: 80 }}>
        <div className="flex items-center justify-between gap-2 mb-2">
          <h3 className="font-serif text-ink text-lg">📚 {isCenter ? 'Courses' : 'Classes'} <span className="text-sm" style={{ color: 'var(--muted)' }}>({(d.classes || []).length})</span></h3>
          {d.canManage && <button onClick={() => setAddKind('class')} className="pill-btn text-xs">{isCenter ? '+ Add course' : '+ Add class'}</button>}
        </div>
        <div className="flex flex-wrap gap-2">
          {(d.classes || []).map((cl) => (
            (() => {
              const warn = isCenter ? [!cl.teacherId && 'no teacher', !cl.curriculumId && 'no curriculum'].filter(Boolean) : [];
              return (
                <a key={cl.id} href={`/class/${cl.id}`} title={warn.length ? `⚠ ${warn.join(', ')}` : undefined}
                  className="rounded-full border px-3 py-1 text-sm transition-colors hover:bg-black/5"
                  style={warn.length ? { borderColor: '#f1c784', background: '#fff3e0', color: '#9a5a00' } : { borderColor: 'var(--line)', color: 'var(--ink)' }}>
                  {warn.length ? '⚠ ' : ''}{cl.name}{warn.length ? <span className="text-xs"> · {warn.join(', ')}</span> : null}
                </a>
              );
            })()
          ))}
          {!(d.classes || []).length && <span className="text-sm" style={{ color: 'var(--muted)' }}>{isCenter ? 'No courses.' : 'No classes.'}</span>}
        </div>
        {!isCenter && (
          <div className="mt-3 text-sm">
            <strong style={{ color: 'var(--ink)' }}>📅 Timetables (per class):</strong>{' '}
            {(d.timetables && d.timetables.length)
              ? (
                <span className="inline-flex flex-wrap gap-2 align-middle">
                  {d.timetables.map((t) => (
                    <a key={t.id} href={`/timetable/${t.id}`} className="rounded-full border px-3 py-1 text-xs transition-colors hover:bg-black/5" style={{ borderColor: 'var(--line)', color: 'var(--sky)', fontWeight: 600 }}>
                      {t.className} · {t.rowCount} slots
                    </a>
                  ))}
                </span>
              )
              : d.timetable
                ? <EntityLink to={`/timetable/${d.timetable.id}`} label={`Open timetable`} />
                : <span style={{ color: 'var(--muted)' }}>none yet</span>}
          </div>
        )}
      </div>

      {addKind === 'student' && (
        <AddStudentModal school={d} classes={d.classes || []} onClose={() => setAddKind(null)} onSaved={() => { setAddKind(null); refresh(); }} />
      )}
      {addKind === 'teacher' && (
        <AddTeacherModal school={d} onClose={() => setAddKind(null)} onSaved={() => { setAddKind(null); refresh(); }} />
      )}
      {addKind === 'worker' && (
        <AddTeacherModal school={d} position="Worker" onClose={() => setAddKind(null)} onSaved={() => { setAddKind(null); refresh(); }} />
      )}
      {addKind === 'class' && (
        <AddClassModal school={d} onClose={() => setAddKind(null)} onSaved={() => { setAddKind(null); refresh(); }} />
      )}
    </div>
  );
}

// ── Inline "add to this school" modals (school is pre-filled from context) ──
function ModalShell({ title, children }) {
  return (
    <div className="fixed inset-0 z-[60] grid place-items-center p-4" style={{ background: 'rgba(0,0,0,0.35)' }}>
      <div className="glass-card p-6 w-full max-w-md space-y-3" style={{ borderRadius: 20, maxHeight: '90vh', overflowY: 'auto' }}>
        <h3 className="font-serif text-ink text-lg">{title}</h3>
        {children}
      </div>
    </div>
  );
}

function AddStudentModal({ school, classes, onClose, onSaved }) {
  const isCenter = school?.kind === 'education_center';
  const [f, setF] = useState({ fullName: '', classId: classes[0]?.id || '', birthday: '', enrolledDate: todayLocal(), phone: '', fatherName: '', fatherContact: '', motherName: '', motherContact: '', courseTeacherId: '' });
  const [busy, setBusy] = useState(false);
  const inp = 'w-full px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };
  async function submit(e) {
    e.preventDefault();
    if (!f.fullName.trim()) return toast.error('Student name is required');
    if (!f.classId) return toast.error('Pick a class (this school has none — add one first)');
    if (isCenter && await needsTeacherChoice(f.classId, f.courseTeacherId)) return toast.error('This course has several teachers — pick the learner’s teacher.');
    setBusy(true);
    try {
      const { courseTeacherId, ...rest } = f;
      await api.post('/students', { ...rest, birthday: f.birthday || null, ...(isCenter ? { courseTeacherId: courseTeacherId || null } : {}) });
      // Signal open lists/hubs to re-fetch in place (no full page reload).
      emitDataChanged({ url: '/students', method: 'post' });
      toast.success('Student added'); onSaved?.();
    } catch (err) { toast.error(err.response?.data?.error || 'Could not add student.'); setBusy(false); }
  }
  return (
    <ModalShell title={`Add student · ${school.name}`}>
      <form onSubmit={submit} className="space-y-3">
        <div>
          <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>School</label>
          <input className={inp} style={{ ...st, background: '#f7efe5' }} value={school.name} disabled />
        </div>
        <div>
          <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Class *</label>
          <select className={inp} style={st} value={f.classId} onChange={(e) => setF({ ...f, classId: e.target.value, courseTeacherId: '' })}>
            <option value="">{isCenter ? 'Select a course…' : 'Select a class…'}</option>
            {classes.map((cl) => <option key={cl.id} value={cl.id}>{cl.name}</option>)}
          </select>
          {isCenter && f.classId && (
            <div className="mt-2"><CourseTeacherPicker classId={f.classId} value={f.courseTeacherId} onChange={(v) => setF((x) => ({ ...x, courseTeacherId: v }))} className={inp} style={st} /></div>
          )}
          {!classes.length && <p className="text-xs mt-1" style={{ color: 'var(--danger)' }}>This school has no classes yet — add one in Database → Schools first.</p>}
        </div>
        <input className={inp} style={st} placeholder="Student name *" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} />
        <div className="flex gap-2">
          <div className="flex-1">
            <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Birthday</label>
            <input type="date" className={inp} style={st} max={new Date().toISOString().slice(0, 10)} value={f.birthday} onChange={(e) => setF({ ...f, birthday: e.target.value })} />
          </div>
          <div className="flex-1">
            <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }} title="Attendance and grades count from this date">Joining date</label>
            <input type="date" className={inp} style={st} value={f.enrolledDate} onChange={(e) => setF({ ...f, enrolledDate: e.target.value })} />
          </div>
          <div className="flex-1">
            <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Phone</label>
            <input className={inp} style={st} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
          </div>
        </div>
        <PastJoinNotice schoolId={school?.id} date={f.enrolledDate} />
        <div className="flex gap-2">
          <input className={inp} style={st} placeholder="Father name" value={f.fatherName} onChange={(e) => setF({ ...f, fatherName: e.target.value })} />
          <input className={inp} style={st} placeholder="Father contact" value={f.fatherContact} onChange={(e) => setF({ ...f, fatherContact: e.target.value })} />
        </div>
        <div className="flex gap-2">
          <input className={inp} style={st} placeholder="Mother name" value={f.motherName} onChange={(e) => setF({ ...f, motherName: e.target.value })} />
          <input className={inp} style={st} placeholder="Mother contact" value={f.motherContact} onChange={(e) => setF({ ...f, motherContact: e.target.value })} />
        </div>
        <div className="flex gap-2 justify-end pt-2">
          <button type="button" onClick={onClose} className="pill-btn text-sm">Cancel</button>
          <button type="submit" disabled={busy} className="pill-btn pill-btn-primary text-sm">{busy ? 'Saving…' : 'Add student'}</button>
        </div>
      </form>
    </ModalShell>
  );
}

// Dial code (e.g. "+233") of a country, so phone numbers are validated per country.
function useDialCode(countryId) {
  const [code, setCode] = useState('');
  useEffect(() => {
    if (!countryId) { setCode(''); return; }
    let on = true;
    cachedGet('/countries').then((r) => {
      const list = Array.isArray(r) ? r : (r?.items || []);
      if (on) setCode(dialCodeOf(list.find((c) => c.id === countryId)));
    }).catch(() => {});
    return () => { on = false; };
  }, [countryId]);
  return code;
}

// Phone input with the country's dial code shown as a fixed prefix. The user
// types only the local number (a typed "+…" or leading 0 is also understood).
function withDial(raw, dial) {
  const v = String(raw || '').trim();
  if (!v) return '';
  if (v.startsWith('+') || !dial) return v;
  return dial + v.replace(/^0+/, '');
}
function PhoneField({ dial, value, onChange, placeholder, inp, st }) {
  if (!dial) return <input className={inp} style={st} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />;
  return (
    <div className="flex items-stretch w-full rounded-xl border overflow-hidden" style={st}>
      <span className="px-3 py-2 text-sm font-bold flex items-center" style={{ background: '#f7efe5', color: 'var(--ink)', borderRight: '1px solid var(--line)' }}>{dial}</span>
      <input className="flex-1 min-w-0 px-3 py-2 text-sm outline-none" placeholder={placeholder} inputMode="tel" value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function AddTeacherModal({ school, onClose, onSaved, position = 'Teacher' }) {
  const noun = position === 'Worker' ? 'worker' : 'teacher';
  const dial = useDialCode(school?.countryId);
  const [f, setF] = useState({ fullName: '', birthdate: '', nationality: '', contact: '', email: '', teacherFlags: [] });
  const [busy, setBusy] = useState(false);
  // Education centers have no morning assembly / values / activities, so the
  // form-flags that gate those FLAME log forms don't apply to center teachers.
  const isCenter = school?.kind === 'education_center' || position !== 'Teacher';
  const inp = 'w-full px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };
  const TFLAGS = [
    { id: 'morning_assembly', label: 'Morning Assembly' },
    { id: 'values', label: 'Values' },
    { id: 'activities', label: 'Activities' },
  ];
  const tChip = (on) => on
    ? { background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff', border: 'none', cursor: 'pointer' }
    : { background: '#fff', color: 'var(--muted)', border: '1px solid var(--line)', cursor: 'pointer' };
  async function submit(e) {
    e.preventDefault();
    if (!f.fullName.trim()) return toast.error(`${position} name is required`);
    const ph = validatePhone(withDial(f.contact, dial), dial, false);
    if (!ph.ok) return toast.error(ph.error);
    setBusy(true);
    try {
      await api.post('/people', {
        fullName: f.fullName.trim(), position, schoolId: school.id,
        birthdate: f.birthdate || null, nationality: f.nationality || null,
        contact: ph.value || null, email: f.email || null, teacherFlags: f.teacherFlags,
      });
      toast.success(`${position} added`); onSaved?.();
    } catch (err) { toast.error(err.response?.data?.error || `Could not add ${noun}.`); setBusy(false); }
  }
  return (
    <ModalShell title={`Add ${noun} · ${school.name}`}>
      <form onSubmit={submit} className="space-y-3">
        <div>
          <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>School</label>
          <input className={inp} style={{ ...st, background: '#f7efe5' }} value={school.name} disabled />
        </div>
        <input className={inp} style={st} placeholder={`${position} name *`} value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} />
        <div className="flex gap-2">
          <div className="flex-1">
            <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Birthdate</label>
            <input type="date" className={inp} style={st} max={new Date().toISOString().slice(0, 10)} value={f.birthdate} onChange={(e) => setF({ ...f, birthdate: e.target.value })} />
          </div>
          <input className={`${inp} flex-1 self-end`} style={st} placeholder="Nationality" value={f.nationality} onChange={(e) => setF({ ...f, nationality: e.target.value })} />
        </div>
        <div className="flex gap-2">
          <PhoneField dial={dial} inp={inp} st={st} placeholder="Contact" value={f.contact} onChange={(v) => setF({ ...f, contact: v })} />
          <input className={inp} style={st} type="email" placeholder="Email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </div>
        {!isCenter && (
          <div>
            <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Form flags (which forms this teacher may fill)</label>
            <div className="flex gap-2 flex-wrap">
              {TFLAGS.map((fl) => {
                const on = f.teacherFlags.includes(fl.id);
                return (
                  <button key={fl.id} type="button"
                    onClick={() => setF({ ...f, teacherFlags: on ? f.teacherFlags.filter((x) => x !== fl.id) : [...f.teacherFlags, fl.id] })}
                    className="px-2.5 py-1 rounded-full text-xs font-bold" style={tChip(on)}>{on ? '✓ ' : ''}{fl.label}</button>
                );
              })}
            </div>
            <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>No flags = list record only (can't fill forms).</p>
          </div>
        )}
        <div className="flex gap-2 justify-end pt-2">
          <button type="button" onClick={onClose} className="pill-btn text-sm">Cancel</button>
          <button type="submit" disabled={busy} className="pill-btn pill-btn-primary text-sm">{busy ? 'Saving…' : `Add ${noun}`}</button>
        </div>
      </form>
    </ModalShell>
  );
}

function AddClassModal({ school, onClose, onSaved }) {
  const isCenter = school?.kind === 'education_center';
  const [levels, setLevels] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [curricula, setCurricula] = useState([]);
  const [f, setF] = useState({ name: '', levelId: '', teacherIds: [], curriculumIds: [], gradeScaleMax: '', gradePassMark: '' });
  const [busy, setBusy] = useState(false);
  const inp = 'w-full px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };
  useEffect(() => {
    if (isCenter) {
      // A center course has one teacher, one curriculum and its own grade scale.
      api.get(`/schools/${school.id}/eligible-teachers`).then((r) => setTeachers(Array.isArray(r.data) ? r.data : (r.data?.items || []))).catch(() => {});
      cachedGet('/curriculum-docs').then((d) => setCurricula(Array.isArray(d) ? d : (d?.items || []))).catch(() => {});
      return;
    }
    api.get('/levels').then((r) => setLevels(Array.isArray(r.data) ? r.data : (r.data?.items || []))).catch(() => {});
  }, [isCenter, school.id]);
  const max = f.gradeScaleMax, pass = f.gradePassMark;
  const gradeErr = !isCenter ? ''
    : (max !== '' && !(Number(max) > 0)) ? 'Grade max must be more than 0.'
    : (pass !== '' && Number(pass) < 0) ? 'Pass mark can’t be negative.'
    : (pass !== '' && Number(pass) > (max === '' ? 20 : Number(max))) ? `Pass mark can’t be more than the grade max (${max === '' ? 20 : Number(max)}).`
    : '';
  async function submit(e) {
    e.preventDefault();
    if (isCenter && !f.name.trim()) return toast.error('Name is required');
    if (!isCenter && !f.levelId) return toast.error('Pick a level');
    if (gradeErr) return toast.error(gradeErr);
    setBusy(true);
    try {
      await api.post('/classes', {
        schoolId: school.id, name: f.name.trim() || undefined, levelId: f.levelId || undefined, order: (school.classes || []).length + 1,
        ...(isCenter ? {
          teacherIds: f.teacherIds, curriculumIds: f.curriculumIds,
          gradeScaleMax: max === '' ? null : Number(max), gradePassMark: pass === '' ? null : Number(pass),
        } : {}),
      });
      toast.success(isCenter ? 'Course added' : 'Class added'); onSaved?.();
    } catch (err) { toast.error(err.response?.data?.error || 'Could not add class.'); setBusy(false); }
  }
  return (
    <ModalShell title={`Add ${isCenter ? 'course' : 'class'} · ${school.name}`}>
      <form onSubmit={submit} className="space-y-3">
        {!isCenter && (
          <select className={inp} style={st} value={f.levelId} onChange={(e) => setF({ ...f, levelId: e.target.value })}>
            <option value="">Level * (required)…</option>
            {levels.map((l) => <option key={l.id} value={l.id}>{l.label || `Level ${l.ordinal}`}</option>)}
          </select>
        )}
        <input className={inp} style={st} placeholder={isCenter ? 'Course name *' : 'Display name (optional)'} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        {isCenter && (
          <>
            {[['Teachers (one or more)', teachers, 'teacherIds', (p) => p.fullName, 'No teachers at this center yet.'],
              ['Curricula (one or more)', curricula, 'curriculumIds', (cu) => cu.title, 'No curricula in the Library yet.']].map(([label, items, key, lbl, empty]) => (
              <div key={key}>
                <p className="text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>{label}</p>
                {items.length === 0 ? <p className="text-xs" style={{ color: 'var(--muted)' }}>{empty}</p> : (
                  <div className="flex flex-wrap gap-1.5">
                    {items.map((it) => {
                      const on = f[key].includes(it.id);
                      return (
                        <button key={it.id} type="button" onClick={() => setF({ ...f, [key]: on ? f[key].filter((x) => x !== it.id) : [...f[key], it.id] })}
                          className="text-xs font-bold px-3 py-1 rounded-full border"
                          style={on ? { background: 'var(--ink)', color: '#fff', borderColor: 'var(--ink)', cursor: 'pointer' } : { background: '#fff', color: 'var(--ink)', borderColor: 'var(--line)', cursor: 'pointer' }}>
                          {on ? '✓ ' : ''}{lbl(it)}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs" style={{ color: 'var(--muted)' }}>Grade: out of</span>
              <input type="number" min="1" step="any" placeholder="20" value={max} onChange={(e) => setF({ ...f, gradeScaleMax: e.target.value })} className="w-24 px-3 py-2 rounded-xl border text-sm outline-none" style={st} />
              <span className="text-xs" style={{ color: 'var(--muted)' }}>pass mark</span>
              <input type="number" min="0" step="any" placeholder="10" value={pass} onChange={(e) => setF({ ...f, gradePassMark: e.target.value })} className="w-24 px-3 py-2 rounded-xl border text-sm outline-none" style={{ ...st, borderColor: gradeErr ? 'var(--danger)' : 'var(--line)' }} />
            </div>
            {gradeErr && <p className="text-xs" style={{ color: 'var(--danger)' }}>{gradeErr}</p>}
            <p className="text-xs" style={{ color: 'var(--muted)' }}>Times are set in the Timetable.</p>
          </>
        )}
        <div className="flex gap-2 justify-end pt-2">
          <button type="button" onClick={onClose} className="pill-btn text-sm">Cancel</button>
          <button type="submit" disabled={busy || !!gradeErr} className="pill-btn pill-btn-primary text-sm">{busy ? 'Saving…' : (isCenter ? 'Add course' : 'Add class')}</button>
        </div>
      </form>
    </ModalShell>
  );
}

// Small coloured chips for a teacher's form flags, shown on the school detail
// page so you can see at a glance who is assigned to Morning Assembly / Values
// / Activities. Each flag has its own icon + colour.
const FORM_FLAG_META = {
  morning_assembly: { label: 'Morning Assembly', short: 'MA', icon: '🌅', color: '#b26a00', bg: 'rgba(178,106,0,0.12)' },
  values: { label: 'Values', short: 'VAL', icon: '💛', color: '#8a6d00', bg: 'rgba(214,176,0,0.14)' },
  activities: { label: 'Activities', short: 'ACT', icon: '🎯', color: '#2563eb', bg: 'rgba(37,99,235,0.12)' },
};
function FlagBadges({ flags }) {
  if (!Array.isArray(flags) || !flags.length) return null;
  return (
    <>
      {flags.map((f) => {
        const m = FORM_FLAG_META[f];
        if (!m) return null;
        return (
          <span key={f} title={m.label} className="rounded-full text-[10px] font-bold px-1.5 py-0.5 leading-none"
            style={{ background: m.bg, color: m.color }}>
            {m.icon} {m.short}
          </span>
        );
      })}
    </>
  );
}

function CountryView({ d, reload }) {
  const c = d.counts || {};
  // Inline add modals (country is pre-filled from context), mirroring SchoolView.
  const [addKind, setAddKind] = useState(null); // 'school' | 'center' | 'person' | null
  // Re-fetch the country detail payload in place after a successful inline add
  // (school/center/person) and on any data-changed event elsewhere, instead of
  // a full page reload.
  const refresh = () => reload?.();
  useListRefresh(() => reload?.());
  return (
    <div className="space-y-4">
      <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
        <p className="eyebrow">Country</p>
        <h1 className="font-serif text-ink text-2xl mb-3">{d.name}</h1>
        <Rows rows={[
          ['Code', d.code],
          ['Default language', d.defaultLanguage === 'fr' ? 'French' : 'English'],
          ['Phone code', d.phoneCode],
        ]} />
        <div className="grid grid-cols-3 gap-2 mt-4 max-w-md">
          {[['Schools', c.schools], ['Centers', c.centers], ['Priests/Residents', c.staff]].map(([label, n]) => (
            <div key={label} className="rounded-xl border p-3 text-center" style={{ borderColor: 'var(--line)', background: '#fffaf4' }}>
              <span className="block font-black text-xl" style={{ color: 'var(--flame-deep)' }}>{n ?? '—'}</span>
              <span className="block text-xs" style={{ color: 'var(--muted)' }}>{label}</span>
            </div>
          ))}
        </div>
      </div>
      <RelatedList title="🏫 Schools" items={d.schools} to={(x) => `/school/${x.id}`} sub={(x) => [x.city, x.region].filter(Boolean).join(', ')}
        onAdd={d.canManage ? () => setAddKind('school') : null} addLabel="+ Add school" empty="No schools yet." />
      <RelatedList title="🎓 Education centers" items={d.centers} to={(x) => `/school/${x.id}`} sub={(x) => [x.city, x.region].filter(Boolean).join(', ')}
        onAdd={d.canManage ? () => setAddKind('center') : null} addLabel="+ Add center" empty="No education centers yet." />
      <RelatedList title="⛪ Priests & residents" items={d.staff} to={(x) => `/person/${x.id}`} sub={(x) => x.position}
        onAdd={d.canManage ? () => setAddKind('person') : null} addLabel="+ Add person" empty="None yet." />

      {(addKind === 'school' || addKind === 'center') && (
        <AddInstitutionModal country={d} kind={addKind === 'center' ? 'education_center' : 'school'}
          onClose={() => setAddKind(null)} onSaved={() => { setAddKind(null); refresh(); }} />
      )}
      {addKind === 'person' && (
        <AddCountryPersonModal country={d} onClose={() => setAddKind(null)} onSaved={() => { setAddKind(null); refresh(); }} />
      )}
    </div>
  );
}

// ── Inline "add to this country" modals (country is pre-filled from context) ──
function AddInstitutionModal({ country, kind, onClose, onSaved }) {
  const dial = useDialCode(country?.id);
  const isCenter = kind === 'education_center';
  const [f, setF] = useState({ name: '', city: '', address: '', phone: '', email: '' });
  const [busy, setBusy] = useState(false);
  const inp = 'w-full px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };
  async function submit(e) {
    e.preventDefault();
    if (!f.name.trim()) return toast.error(isCenter ? 'Education center name is required' : 'School name is required');
    setBusy(true);
    const ph = validatePhone(withDial(f.phone, dial), dial, false);
    if (!ph.ok) return toast.error(ph.error);
    try {
      await api.post('/schools', {
        name: f.name.trim(), city: f.city || null, address: f.address || null,
        phone: ph.value || null, email: f.email || null, countryId: country.id, kind,
      });
      // Signal open lists/hubs to re-fetch in place (no full page reload).
      emitDataChanged({ url: '/schools', method: 'post' });
      toast.success(isCenter ? 'Education center created' : 'School created'); onSaved?.();
    } catch (err) { toast.error(err.response?.data?.error || 'Could not create.'); setBusy(false); }
  }
  return (
    <ModalShell title={`Add ${isCenter ? 'education center' : 'school'} · ${country.name}`}>
      <form onSubmit={submit} className="space-y-3">
        <div>
          <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Country</label>
          <input className={inp} style={{ ...st, background: '#f7efe5' }} value={country.name} disabled />
        </div>
        <input className={inp} style={st} placeholder={isCenter ? 'Education center name *' : 'School name *'} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <div className="flex gap-2">
          <input className={inp} style={st} placeholder="City" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} />
          <input className={inp} style={st} placeholder="Address" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
        </div>
        <div className="flex gap-2">
          <PhoneField dial={dial} inp={inp} st={st} placeholder="Phone" value={f.phone} onChange={(v) => setF({ ...f, phone: v })} />
          <input className={inp} style={st} type="email" placeholder="Email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </div>
        <div className="flex gap-2 justify-end pt-2">
          <button type="button" onClick={onClose} className="pill-btn text-sm">Cancel</button>
          <button type="submit" disabled={busy} className="pill-btn pill-btn-primary text-sm">{busy ? 'Saving…' : (isCenter ? 'Add center' : 'Add school')}</button>
        </div>
      </form>
    </ModalShell>
  );
}

function AddCountryPersonModal({ country, onClose, onSaved }) {
  // Country-level person = a Priest or a Resident bound to this country.
  const [f, setF] = useState({ fullName: '', position: 'Priest', birthdate: '', nationality: '', contact: '', email: '' });
  const [busy, setBusy] = useState(false);
  const dial = useDialCode(country?.id);
  const inp = 'w-full px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };
  async function submit(e) {
    e.preventDefault();
    if (!f.fullName.trim()) return toast.error('Name is required');
    const ph = validatePhone(withDial(f.contact, dial), dial, true); // priests/residents must have a phone
    if (!ph.ok) return toast.error(ph.error.replace('residents', f.position === 'Priest' ? 'priests' : 'residents'));
    setBusy(true);
    try {
      await api.post('/people', {
        fullName: f.fullName.trim(), position: f.position, priestCountryId: country.id,
        isPriest: f.position === 'Priest',
        birthdate: f.birthdate || null, nationality: f.nationality || null,
        contact: ph.value || null, email: f.email || null,
      });
      // Signal open lists/hubs to re-fetch in place (no full page reload).
      emitDataChanged({ url: '/people', method: 'post' });
      toast.success(`${f.position} added`); onSaved?.();
    } catch (err) { toast.error(err.response?.data?.error || 'Could not add person.'); setBusy(false); }
  }
  return (
    <ModalShell title={`Add priest / resident · ${country.name}`}>
      <form onSubmit={submit} className="space-y-3">
        <div>
          <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Country</label>
          <input className={inp} style={{ ...st, background: '#f7efe5' }} value={country.name} disabled />
        </div>
        <div>
          <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Role *</label>
          <select className={inp} style={st} value={f.position} onChange={(e) => setF({ ...f, position: e.target.value })}>
            <option value="Priest">Priest</option>
            <option value="Resident">Resident</option>
          </select>
        </div>
        <input className={inp} style={st} placeholder="Full name *" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} />
        <div className="flex gap-2">
          <div className="flex-1">
            <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Birthdate</label>
            <input type="date" className={inp} style={st} max={new Date().toISOString().slice(0, 10)} value={f.birthdate} onChange={(e) => setF({ ...f, birthdate: e.target.value })} />
          </div>
          <input className={`${inp} flex-1 self-end`} style={st} placeholder="Nationality" value={f.nationality} onChange={(e) => setF({ ...f, nationality: e.target.value })} />
        </div>
        <div className="flex gap-2">
          <PhoneField dial={dial} inp={inp} st={st} placeholder="Phone *" value={f.contact} onChange={(v) => setF({ ...f, contact: v })} />
          <input className={inp} style={st} type="email" placeholder="Email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </div>
        <div className="flex gap-2 justify-end pt-2">
          <button type="button" onClick={onClose} className="pill-btn text-sm">Cancel</button>
          <button type="submit" disabled={busy} className="pill-btn pill-btn-primary text-sm">{busy ? 'Saving…' : 'Add person'}</button>
        </div>
      </form>
    </ModalShell>
  );
}

function NewsView({ d, onImg }) {
  return (
    <div className="glass-card overflow-hidden fade-up" style={{ borderRadius: 20 }}>
      {d.images?.[0] && <img src={fileUrl(d.images[0])} alt="" onClick={() => onImg(fileUrl(d.images[0]))} className="w-full object-cover" style={{ maxHeight: 360, cursor: 'zoom-in' }} />}
      <div className="p-6">
        <p className="eyebrow">News{d.postDate ? ` · ${String(d.postDate).slice(0, 10)}` : ''}</p>
        <h1 className="font-serif text-ink text-2xl mb-3">{d.title}</h1>
        <p style={{ whiteSpace: 'pre-wrap', color: 'var(--ink)', lineHeight: 1.6 }}>{d.body}</p>
      </div>
    </div>
  );
}

function ActivityView({ d, onImg }) {
  const imgs = (d.images || []).filter(Boolean);
  return (
    <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
      <p className="eyebrow">Activity{d.kind === 'log' ? ' (logged)' : ''}{d.date ? ` · ${String(d.date).slice(0, 10)}` : ''}</p>
      <h1 className="font-serif text-ink text-2xl mb-2">{d.title}</h1>
      {(d.school?.name || d.country) && (
        <p className="text-sm mb-3" style={{ color: 'var(--muted)' }}>
          {d.school?.name && (d.canViewSchool && d.school.id
            ? <EntityLink to={`/school/${d.school.id}`} label={d.school.name} />
            : d.school.name)}
          {d.school?.name && d.country ? ' · ' : ''}{d.country}{d.loggedBy ? ` · logged by ${d.loggedBy}` : ''}
        </p>
      )}
      {d.description && <p className="mb-4" style={{ whiteSpace: 'pre-wrap', color: 'var(--ink)', lineHeight: 1.6 }}>{d.description}</p>}
      {imgs.length > 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {imgs.map((u, i) => (
            <img key={i} src={fileUrl(u)} alt="" onClick={() => onImg(fileUrl(u))} className="w-full object-cover rounded-xl" style={{ aspectRatio: '1 / 1', cursor: 'zoom-in' }} />
          ))}
        </div>
      ) : (
        <p className="text-xs" style={{ color: 'var(--muted)' }}>No photos.</p>
      )}
    </div>
  );
}

// Inline Edit + Delete for a person / student / school, shown on the detail
// page itself (permission-gated). The backend enforces the real rules; this UI
// only appears when the role is allowed to manage the entity.
function EntityActions({ type, data, roles, onSaved, onDeleted }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({});

  // Who may edit/delete here:
  //   person/student → admin, or resident/priest (scope enforced server-side)
  //   school         → admin only
  const canManage = type === 'school'
    ? hasRole(roles, 'admin')
    : (hasRole(roles, 'admin') || can(roles, 'manageTeachers') || can(roles, 'manageStudents'));
  if (!canManage) return null;

  const endpoint = type === 'person' ? '/people' : type === 'student' ? '/students' : '/schools';
  const titleField = type === 'school' ? 'name' : 'fullName';

  // Editable fields per entity (kept minimal + safe).
  // Third item 'date' = a date picker (no future birthdates).
  const fields = type === 'person'
    ? [['fullName', 'Full name'], ['position', 'Position'], ['contact', 'Contact'], ['email', 'Email'], ['birthdate', 'Birthdate', 'date'], ['joinDate', 'Joined our school', 'date']]
    : type === 'student'
      ? [['fullName', 'Full name'], ['birthday', 'Birthdate', 'date'], ['enrolledDate', 'Joined school', 'date'], ['phone', 'Student phone (optional)'], ['fatherName', 'Father'], ['fatherContact', 'Father contact'], ['motherName', 'Mother'], ['motherContact', 'Mother contact']]
      : [['name', 'School name'], ['city', 'City'], ['region', 'Region'], ['address', 'Address'], ['phone', 'Phone'], ['email', 'Email']];

  function startEdit() {
    const seed = {};
    for (const [k, , kind] of fields) {
      const v = k === 'enrolledDate' ? (data.enrolledDate || data.joinedDate) : data[k];
      seed[k] = kind === 'date' ? String(v || '').slice(0, 10) : (v ?? '');
    }
    setForm(seed);
    setEditing(true);
  }

  async function save() {
    setBusy(true);
    try {
      const { data: fresh } = await api.patch(`${endpoint}/${data.id}`, form);
      toast.success('Changes saved');
      setEditing(false);
      onSaved?.(fresh || form);
    } catch (e) { toast.error(e.response?.data?.error || 'Could not save changes.'); }
    finally { setBusy(false); }
  }

  async function remove() {
    const name = data[titleField] || 'this record';
    if (!(await confirmDialog({ title: 'Delete?', message: `Delete ${name}? This can\u2019t be undone.`, confirmLabel: 'Delete', danger: true }))) return;
    setBusy(true);
    try { await api.delete(`${endpoint}/${data.id}`); toast.success('Deleted'); onDeleted?.(); }
    catch (e) { toast.error(e.response?.data?.error || 'Could not delete.'); setBusy(false); }
  }

  const inp = 'w-full px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  if (!editing) {
    return (
      <div className="flex gap-2">
        <button onClick={startEdit} className="pill-btn text-sm">✎ Edit</button>
        <button onClick={remove} disabled={busy} className="pill-btn text-sm" style={{ color: 'var(--danger)', borderColor: 'var(--danger)' }}>🗑 Delete</button>
      </div>
    );
  }

  return (
    <div className="glass-card p-5 fade-up space-y-3" style={{ borderRadius: 18 }}>
      <h3 className="font-serif text-ink text-lg">Edit {type}</h3>
      <div className="grid sm:grid-cols-2 gap-3">
        {fields.map(([k, label, kind]) => (
          <div key={k}>
            <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>{label}</label>
            {kind === 'date'
              ? <DateField value={form[k] || ''} onChange={(v) => setForm((f) => ({ ...f, [k]: v }))} max={k === 'birthday' || k === 'birthdate' ? todayLocal() : undefined} placeholder="Pick a date" style={{ width: '100%', minHeight: 42 }} />
              : <input className={inp} style={st} value={form[k] ?? ''} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} />}
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <button onClick={save} disabled={busy} className="pill-btn pill-btn-primary text-sm">{busy ? 'Saving…' : 'Save changes'}</button>
        <button onClick={() => setEditing(false)} className="pill-btn text-sm">Cancel</button>
      </div>
    </div>
  );
}

const Center = ({ children }) => <div className="max-w-3xl mx-auto py-10">{children}</div>;
const Spinner = () => <div className="flex justify-center"><div className="w-8 h-8 border-[3px] border-flame border-t-transparent rounded-full animate-spin" /></div>;
