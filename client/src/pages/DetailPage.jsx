import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api, fileUrl } from '../api/client.js';
import { useAuth } from '../lib/auth.jsx';
import { can, hasRole, capScope } from '../lib/permissions.js';
import { toast, confirmDialog } from '../components/Notify.jsx';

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
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [lightbox, setLightbox] = useState(null);

  // Map the route to the backend endpoint.
  const endpoint = (() => {
    if (type === 'person') return `/details/person/${params.id}`;
    if (type === 'student') return `/details/student/${params.id}`;
    if (type === 'school') return `/details/school/${params.id}`;
    if (type === 'country') return `/details/country/${params.id}`;
    if (type === 'class') return `/details/class/${params.id}`;
    if (type === 'timetable') return `/timetables/${params.id}`;
    if (type === 'news') return `/details/news/${params.id}`;
    if (type === 'activity') return `/details/activity/${params.kind}/${params.id}`;
    return null;
  })();

  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setData(null);
    api.get(endpoint)
      .then((r) => { if (active) setData(r.data); })
      .catch((e) => { if (active) setError(e.response?.status === 403 ? "You don't have access to this item." : 'Could not load this item.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [endpoint]);

  if (loading) return <Center><Spinner /></Center>;
  if (error) return <Center><div className="glass-card p-6 text-center" style={{ borderRadius: 20, color: 'var(--danger)' }}>{error}</div></Center>;
  if (!data) return null;

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <button onClick={() => navigate(-1)} className="text-sm" style={{ color: 'var(--muted)', background: 'none', border: 'none', cursor: 'pointer' }}>← Back</button>

      {type === 'person' && <PersonView d={data} />}
      {type === 'student' && <StudentView d={data} />}
      {type === 'school' && <SchoolView d={data} />}
      {type === 'country' && <CountryView d={data} />}
      {type === 'class' && <ClassView d={data} />}
      {type === 'timetable' && <TimetableView d={data} />}

      {/* Inline, permission-gated actions right here on the detail page (no more
          dead "Manage in Database" link). */}
      {(type === 'person' || type === 'student' || type === 'school') && (
        <EntityActions type={type} data={data} roles={roles}
          onSaved={(fresh) => setData((d) => ({ ...d, ...fresh }))}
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

function PersonView({ d }) {
  return (
    <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
      <p className="eyebrow">{d.isPriest ? 'Priest' : (d.position || 'Person')}</p>
      <h1 className="font-serif text-ink text-2xl mb-3">{d.fullName}</h1>
      <Rows rows={[
        ['School', d.school ? <EntityLink to={`/school/${d.school.id}`} label={d.school.name} /> : null],
        ['Country', d.countryId ? <EntityLink to={`/country/${d.countryId}`} label={d.country || d.priestCountry} /> : (d.country || d.priestCountry)],
        ['Position', d.position],
        ['Classes taught', (d.classesTaught || []).length
          ? d.classesTaught.map((c, i) => <span key={c.id}>{i ? ', ' : ''}<EntityLink to={`/class/${c.id}`} label={c.name} /></span>)
          : null],
        ['Form flags', (d.teacherFlags || []).length ? d.teacherFlags.join(', ') : null],
        ['Birthday', d.birthdate ? String(d.birthdate).slice(0, 10) : null],
        ['Contact', d.contact],
        ['Email', d.email],
      ]} />
      {d.contactHidden && <p className="text-xs mt-3" style={{ color: 'var(--muted)' }}>Contact details are hidden for your role.</p>}
    </div>
  );
}

function StudentView({ d }) {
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
          ['Father', d.fatherName],
          ['Father contact', d.fatherContact],
          ['Mother', d.motherName],
          ['Mother contact', d.motherContact],
        ]} />
        {d.contactHidden && <p className="text-xs mt-3" style={{ color: 'var(--muted)' }}>Parent contact details are hidden for your role.</p>}
      </div>
      <AcademicHistory studentId={d.id} />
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
                Failed promotion-stopper subject(s): <strong>{e.blockers.join(', ')}</strong>
              </div>
            )}
            {e.note && <div className="text-xs mt-1" style={{ color: 'var(--muted)' }}>Note: {e.note}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}

function SchoolView({ d }) {
  const c = d.counts || {};
  const isCenter = d.kind === 'education_center';
  const [addKind, setAddKind] = useState(null); // 'student' | 'teacher' | null
  // Refresh the detail page after a successful add so the new person appears.
  const refresh = () => window.location.reload();
  return (
    <div className="space-y-4">
      {/* Summary card */}
      <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
        <p className="eyebrow">{isCenter ? 'Education Center' : 'School'}</p>
        <h1 className="font-serif text-ink text-2xl mb-3">{d.name}</h1>
        <Rows rows={[
          ['Country', d.countryId ? <EntityLink to={`/country/${d.countryId}`} label={d.country} /> : d.country],
          ['City / Region', [d.city, d.region].filter(Boolean).join(', ')],
          ['Address', d.address],
          ['Phone', d.phone],
          ['Email', d.email],
          ['Status', d.active ? 'Active' : 'Inactive'],
        ]} />
        {/* Quick counts */}
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 mt-4">
          {[[isCenter ? 'Learners' : 'Students', c.students], ['Teachers', c.teachers], [isCenter ? 'Courses' : 'Classes', c.classes],
            ['Country staff', c.countryStaff], ['Missions', c.missions], ['Logs', c.logs]].map(([label, n]) => (
            <div key={label} className="rounded-xl border p-3 text-center" style={{ borderColor: 'var(--line)', background: '#fffaf4' }}>
              <span className="block font-black text-xl" style={{ color: 'var(--flame-deep)' }}>{n ?? '—'}</span>
              <span className="block text-xs" style={{ color: 'var(--muted)' }}>{label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Related sections */}
      <RelatedList title={isCenter ? '🎒 Learners' : '🎒 Students'} items={d.students} to={(x) => `/student/${x.id}`}
        onAdd={d.canManage ? () => setAddKind('student') : null} addLabel={isCenter ? '+ Add learner' : '+ Add student'} empty={isCenter ? 'No learners yet.' : 'No students yet.'} />
      <RelatedList title="👩‍🏫 Teachers & staff" items={d.teachers} to={(x) => `/person/${x.id}`} sub={(x) => x.position}
        badges={(x) => <FlagBadges flags={x.teacherFlags} />}
        onAdd={d.canManage ? () => setAddKind('teacher') : null} addLabel="+ Add teacher" empty="No teachers yet." />
      {!isCenter && Array.isArray(d.teachers) && d.teachers.some((t) => (t.teacherFlags || []).length) && (
        <p className="text-xs -mt-3 px-1" style={{ color: 'var(--muted)' }}>
          Form flags: <span style={{ color: FORM_FLAG_META.morning_assembly.color }}>🌅 Morning Assembly</span> ·{' '}
          <span style={{ color: FORM_FLAG_META.values.color }}>💛 Values</span> ·{' '}
          <span style={{ color: FORM_FLAG_META.activities.color }}>🎯 Activities</span>
        </p>
      )}
      <RelatedList title="⛪ Priests & residents (country)" items={d.countryStaff} to={(x) => `/person/${x.id}`} sub={(x) => x.position} empty="None for this country." />
      <RelatedList title="🚩 Missions" items={d.missions} to={() => '/missions'} sub={(x) => x.status} empty="No missions touch this school." />

      {/* Classes + timetable row. Centers have Courses/Levels and NO timetable. */}
      <div className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
        <h3 className="font-serif text-ink text-lg mb-2">📚 {isCenter ? 'Courses / Levels' : 'Classes'}</h3>
        <div className="flex flex-wrap gap-2">
          {(d.classes || []).map((cl) => (
            <a key={cl.id} href={`/class/${cl.id}`} className="rounded-full border px-3 py-1 text-sm transition-colors hover:bg-black/5" style={{ borderColor: 'var(--line)', color: 'var(--ink)' }}>{cl.name}</a>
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
        <AddStudentModal school={d} classes={d.classes || []} onClose={() => setAddKind(null)} onSaved={refresh} />
      )}
      {addKind === 'teacher' && (
        <AddTeacherModal school={d} onClose={() => setAddKind(null)} onSaved={refresh} />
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
  const [f, setF] = useState({ fullName: '', classId: classes[0]?.id || '', birthday: '', phone: '', fatherName: '', fatherContact: '', motherName: '', motherContact: '' });
  const [busy, setBusy] = useState(false);
  const inp = 'w-full px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };
  async function submit(e) {
    e.preventDefault();
    if (!f.fullName.trim()) return toast.error('Student name is required');
    if (!f.classId) return toast.error('Pick a class (this school has none — add one first)');
    setBusy(true);
    try {
      await api.post('/students', { ...f, birthday: f.birthday || null });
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
          <select className={inp} style={st} value={f.classId} onChange={(e) => setF({ ...f, classId: e.target.value })}>
            <option value="">Select a class…</option>
            {classes.map((cl) => <option key={cl.id} value={cl.id}>{cl.name}</option>)}
          </select>
          {!classes.length && <p className="text-xs mt-1" style={{ color: 'var(--danger)' }}>This school has no classes yet — add one in Database → Schools first.</p>}
        </div>
        <input className={inp} style={st} placeholder="Student name *" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} />
        <div className="flex gap-2">
          <div className="flex-1">
            <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Birthday</label>
            <input type="date" className={inp} style={st} max={new Date().toISOString().slice(0, 10)} value={f.birthday} onChange={(e) => setF({ ...f, birthday: e.target.value })} />
          </div>
          <div className="flex-1">
            <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Phone</label>
            <input className={inp} style={st} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
          </div>
        </div>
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

function AddTeacherModal({ school, onClose, onSaved }) {
  const [f, setF] = useState({ fullName: '', birthdate: '', nationality: '', contact: '', email: '', teacherFlags: [] });
  const [busy, setBusy] = useState(false);
  // Education centers have no morning assembly / values / activities, so the
  // form-flags that gate those FLAME log forms don't apply to center teachers.
  const isCenter = school?.kind === 'education_center';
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
    if (!f.fullName.trim()) return toast.error('Teacher name is required');
    setBusy(true);
    try {
      await api.post('/people', {
        fullName: f.fullName.trim(), position: 'Teacher', schoolId: school.id,
        birthdate: f.birthdate || null, nationality: f.nationality || null,
        contact: f.contact || null, email: f.email || null, teacherFlags: f.teacherFlags,
      });
      toast.success('Teacher added'); onSaved?.();
    } catch (err) { toast.error(err.response?.data?.error || 'Could not add teacher.'); setBusy(false); }
  }
  return (
    <ModalShell title={`Add teacher · ${school.name}`}>
      <form onSubmit={submit} className="space-y-3">
        <div>
          <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>School</label>
          <input className={inp} style={{ ...st, background: '#f7efe5' }} value={school.name} disabled />
        </div>
        <input className={inp} style={st} placeholder="Teacher name *" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} />
        <div className="flex gap-2">
          <div className="flex-1">
            <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Birthdate</label>
            <input type="date" className={inp} style={st} max={new Date().toISOString().slice(0, 10)} value={f.birthdate} onChange={(e) => setF({ ...f, birthdate: e.target.value })} />
          </div>
          <input className={`${inp} flex-1 self-end`} style={st} placeholder="Nationality" value={f.nationality} onChange={(e) => setF({ ...f, nationality: e.target.value })} />
        </div>
        <div className="flex gap-2">
          <input className={inp} style={st} placeholder="Contact" value={f.contact} onChange={(e) => setF({ ...f, contact: e.target.value })} />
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
          <button type="submit" disabled={busy} className="pill-btn pill-btn-primary text-sm">{busy ? 'Saving…' : 'Add teacher'}</button>
        </div>
      </form>
    </ModalShell>
  );
}

// A drill-down list card with optional "+ Add related" action. Prefer `onAdd`
// (opens an inline modal) over `addTo` (a link) when provided.
function RelatedList({ title, items, to, sub, addTo, addLabel, onAdd, empty, badges }) {
  return (
    <div className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
      <div className="flex items-center justify-between gap-2 mb-2">
        <h3 className="font-serif text-ink text-lg">{title} <span className="text-sm" style={{ color: 'var(--muted)' }}>({(items || []).length})</span></h3>
        {onAdd ? <button onClick={onAdd} className="pill-btn text-xs">{addLabel}</button>
          : addTo && <a href={addTo} className="pill-btn text-xs">{addLabel}</a>}
      </div>
      {(items || []).length ? (
        <div className="flex flex-wrap gap-2">
          {items.map((x) => (
            <a key={x.id} href={to(x)} className="rounded-full border px-3 py-1 text-sm transition-colors hover:bg-black/5 inline-flex items-center gap-1.5"
              style={{ borderColor: 'var(--line)', color: 'var(--ink)' }}>
              <span>{x.fullName || x.title || x.name}{sub && sub(x) ? <span style={{ color: 'var(--muted)' }}> · {sub(x)}</span> : null}</span>
              {badges ? badges(x) : null}
            </a>
          ))}
        </div>
      ) : <p className="text-sm" style={{ color: 'var(--muted)' }}>{empty}</p>}
    </div>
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

function EntityLink({ to, label }) {
  return <a href={to} style={{ color: 'var(--sky)', fontWeight: 600 }}>{label}</a>;
}

function CountryView({ d }) {
  const c = d.counts || {};
  // Inline add modals (country is pre-filled from context), mirroring SchoolView.
  const [addKind, setAddKind] = useState(null); // 'school' | 'center' | 'person' | null
  const refresh = () => window.location.reload();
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
          onClose={() => setAddKind(null)} onSaved={refresh} />
      )}
      {addKind === 'person' && (
        <AddCountryPersonModal country={d} onClose={() => setAddKind(null)} onSaved={refresh} />
      )}
    </div>
  );
}

// ── Inline "add to this country" modals (country is pre-filled from context) ──
function AddInstitutionModal({ country, kind, onClose, onSaved }) {
  const isCenter = kind === 'education_center';
  const [f, setF] = useState({ name: '', city: '', address: '', phone: '', email: '' });
  const [busy, setBusy] = useState(false);
  const inp = 'w-full px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };
  async function submit(e) {
    e.preventDefault();
    if (!f.name.trim()) return toast.error(isCenter ? 'Education center name is required' : 'School name is required');
    setBusy(true);
    try {
      await api.post('/schools', {
        name: f.name.trim(), city: f.city || null, address: f.address || null,
        phone: f.phone || null, email: f.email || null, countryId: country.id, kind,
      });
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
          <input className={inp} style={st} placeholder="Phone" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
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
  const inp = 'w-full px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };
  async function submit(e) {
    e.preventDefault();
    if (!f.fullName.trim()) return toast.error('Name is required');
    setBusy(true);
    try {
      await api.post('/people', {
        fullName: f.fullName.trim(), position: f.position, priestCountryId: country.id,
        isPriest: f.position === 'Priest',
        birthdate: f.birthdate || null, nationality: f.nationality || null,
        contact: f.contact || null, email: f.email || null,
      });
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
          <input className={inp} style={st} placeholder="Contact" value={f.contact} onChange={(e) => setF({ ...f, contact: e.target.value })} />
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

function ClassView({ d }) {
  const scaleText = (s) => s.scaleType === 'points' ? `/${s.maxScore}` : (s.scaleType === 'letter' ? 'letter' : 'percent');
  // Group grades by student for a compact summary table.
  const gradesByStudent = {};
  for (const g of (d.grades || [])) {
    (gradesByStudent[g.studentName] ||= []).push(g);
  }
  return (
    <div className="space-y-4">
      <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
        <p className="eyebrow">{d.isCenter ? 'Course / Level' : 'Level'}</p>
        <h1 className="font-serif text-ink text-2xl mb-3">
          {d.name}
          {d.level?.label && <span className="badge text-sm ml-2" style={{ background: 'rgba(240,74,24,0.12)', color: 'var(--flame-deep)' }}>{d.level.label}</span>}
        </h1>
        <Rows rows={[
          ['Level', d.level?.label || d.stage || '—'],
          ['School', d.school ? <EntityLink to={`/school/${d.school.id}`} label={d.school.name} /> : null],
          ['Country', d.country ? <EntityLink to={`/country/${d.country.id}`} label={d.country.name} /> : null],
          ['Teacher', d.teacher ? <EntityLink to={`/person/${d.teacher.id}`} label={d.teacher.fullName} /> : null],
          ['Students', d.counts?.students],
          ['Subjects', d.counts?.subjects],
        ]} />
      </div>

      <RelatedList title={d.isCenter ? '🎒 Learners' : '🎒 Students'} items={d.students} to={(x) => `/student/${x.id}`}
        addTo="/admin?tab=people" addLabel={d.isCenter ? '+ Add learner' : '+ Add student'} empty={d.isCenter ? 'No learners in this course.' : 'No students in this class.'} />

      {/* Subjects attached to this class with their per-class config + curriculum. */}
      {!d.isCenter && (
        <div className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
          <h3 className="font-serif text-ink text-lg mb-2">📚 Subjects <span className="text-sm" style={{ color: 'var(--muted)' }}>({(d.subjects || []).length})</span></h3>
          {(d.subjects || []).length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--muted)' }}>No subjects attached yet. Add them in School Academics → Subjects per Class Grade.</p>
          ) : (
            <div className="overflow-x-auto">
              <table style={{ borderCollapse: 'collapse', width: '100%' }}>
                <thead><tr>
                  {['Subject', 'Scale', 'Pass', 'Weight', 'Stopper', 'Curriculum'].map((h) => (
                    <th key={h} style={{ padding: '6px 8px', fontSize: '.72rem', textTransform: 'uppercase', color: 'var(--muted)', textAlign: 'left', fontWeight: 800 }}>{h}</th>
                  ))}
                </tr></thead>
                <tbody>
                  {d.subjects.map((s) => (
                    <tr key={s.id}>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)', fontWeight: 700 }}>{s.subjectName}</td>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)' }}>{scaleText(s)}</td>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)' }}>{s.passThreshold}{s.scaleType === 'letter' ? '%' : ''}</td>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)' }}>{s.weight}</td>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)' }}>{s.affectsPromotion ? '🚫 stopper' : '—'}</td>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)' }}>
                        {s.curriculum ? <a href={fileUrl(s.curriculum.fileUrl)} target="_blank" rel="noreferrer" style={{ color: 'var(--flame-deep)', fontWeight: 700 }}>📘 {s.curriculum.title}</a> : <span style={{ color: 'var(--muted)' }}>—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Timetable slots for this class (schools). */}
      {!d.isCenter && (
        <div className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
          <h3 className="font-serif text-ink text-lg mb-2">🗓️ Timetable <span className="text-sm" style={{ color: 'var(--muted)' }}>({(d.timetable || []).length})</span></h3>
          {(d.timetable || []).length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--muted)' }}>No timetable yet. Build it in the Timetables tab.</p>
          ) : (
            <div className="overflow-x-auto">
              <table style={{ borderCollapse: 'collapse', width: '100%' }}>
                <thead><tr>
                  {['Day', 'Period', 'Subject', 'Teacher', 'Curriculum'].map((h) => (
                    <th key={h} style={{ padding: '6px 8px', fontSize: '.72rem', textTransform: 'uppercase', color: 'var(--muted)', textAlign: 'left', fontWeight: 800 }}>{h}</th>
                  ))}
                </tr></thead>
                <tbody>
                  {d.timetable.map((r) => (
                    <tr key={r.id}>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)' }}>{r.dayName}</td>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)' }}>{r.period}</td>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)', fontWeight: 700 }}>{r.subject}</td>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)' }}>{r.teacherId ? <EntityLink to={`/person/${r.teacherId}`} label={r.teacherName} /> : (r.teacherName || '—')}</td>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)' }}>
                        {r.curriculum ? <a href={fileUrl(r.curriculum.fileUrl)} target="_blank" rel="noreferrer" style={{ color: 'var(--flame-deep)', fontWeight: 700 }}>📘 {r.curriculum.title}</a> : <span style={{ color: 'var(--muted)' }}>—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Grades summary (schools). */}
      {!d.isCenter && (
        <div className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
          <h3 className="font-serif text-ink text-lg mb-2">📊 Grades <span className="text-sm" style={{ color: 'var(--muted)' }}>({Object.keys(gradesByStudent).length} students)</span></h3>
          {Object.keys(gradesByStudent).length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--muted)' }}>No marks recorded yet. Enter them in the Mark Entry tab.</p>
          ) : (
            <div className="overflow-x-auto">
              <table style={{ borderCollapse: 'collapse', width: '100%' }}>
                <thead><tr>
                  <th style={{ padding: '6px 8px', fontSize: '.72rem', textTransform: 'uppercase', color: 'var(--muted)', textAlign: 'left', fontWeight: 800 }}>Student</th>
                  <th style={{ padding: '6px 8px', fontSize: '.72rem', textTransform: 'uppercase', color: 'var(--muted)', textAlign: 'left', fontWeight: 800 }}>Subject marks (%)</th>
                </tr></thead>
                <tbody>
                  {Object.entries(gradesByStudent).map(([name, gs]) => (
                    <tr key={name}>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)', fontWeight: 700 }}>{name}</td>
                      <td style={{ padding: '6px 8px', borderTop: '1px solid var(--line)' }}>
                        {gs.map((g, i) => (
                          <span key={i} className="badge text-xs mr-1" style={{ background: g.passed ? 'rgba(26,127,75,0.12)' : 'rgba(199,53,53,0.12)', color: g.passed ? 'var(--leaf)' : 'var(--danger)' }}>
                            {g.subjectName}: {g.letter || (g.pct != null ? `${Math.round(g.pct)}%` : '—')}
                          </span>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const TT_DAYS = [
  { v: 1, label: 'Monday' }, { v: 2, label: 'Tuesday' }, { v: 3, label: 'Wednesday' },
  { v: 4, label: 'Thursday' }, { v: 5, label: 'Friday' }, { v: 6, label: 'Saturday' }, { v: 7, label: 'Sunday' },
];
const DAY_OF = { 0: 'Sun', 1: 'Mon', 2: 'Tue', 3: 'Wed', 4: 'Thu', 5: 'Fri', 6: 'Sat' };
// Format an "added" timestamp as "2026-11-08 (Sun)".
function fmtAdded(iso) {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (isNaN(dt)) return String(iso).slice(0, 10);
  return `${String(iso).slice(0, 10)} (${DAY_OF[dt.getUTCDay()]})`;
}

function TimetableView({ d }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const roles = user?.roles || [];
  const scope = capScope(roles, 'uploadTimetable');
  const canManage = scope === true || scope === 'own' || scope === 'all';
  const schoolId = d.school?.id || d.schoolId;

  const [rows, setRows] = useState(d.rows || []);
  const [teachers, setTeachers] = useState([]);
  const [subjects, setSubjects] = useState(null); // null=loading, []=none attached, [{name}]=choices
  const [recent, setRecent] = useState(new Set()); // row ids just added/updated (highlight)
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ day: 1, period: '', subject: '', teacherId: '' });
  const [editId, setEditId] = useState(null);
  const [editF, setEditF] = useState({});
  const [history, setHistory] = useState(null); // null=not loaded, []=loaded empty

  // Eligible teachers for this school (teacher/worker here, or priest/resident of its country).
  useEffect(() => {
    if (!schoolId) return;
    api.get(`/schools/${schoolId}/eligible-teachers`)
      .then((r) => setTeachers(Array.isArray(r.data) ? r.data : (r.data?.items || [])))
      .catch(() => setTeachers([]));
  }, [schoolId]);

  // Subjects attached to THIS timetable's class — the subject picker is limited
  // to these (server also enforces it). A class with none → free-text fallback.
  useEffect(() => {
    const cid = d.class?.id;
    if (!cid) { setSubjects([]); return; }
    api.get('/class-subjects', { params: { classId: cid } })
      .then((r) => setSubjects((r.data || []).map((cs) => ({ id: cs.subjectId, name: cs.subjectName }))))
      .catch(() => setSubjects([]));
  }, [d.class?.id]);

  // Render the subject field as a dropdown of the class's subjects (or a hint
  // when none are attached). Shared by the add-row and edit-row forms.
  function SubjectField({ value, onChange }) {
    if (subjects === null) return <select className={cell} style={{ ...cst, minWidth: 140 }} disabled value=""><option>Loading…</option></select>;
    if (subjects.length) {
      return (
        <select className={cell} style={{ ...cst, minWidth: 140 }} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Select subject…</option>
          {subjects.map((s) => <option key={s.id} value={s.name}>{s.name}</option>)}
        </select>
      );
    }
    return <input className={cell} style={{ ...cst, minWidth: 140 }} placeholder="e.g. Mathematics" value={value} onChange={(e) => onChange(e.target.value)} />;
  }

  async function reload() {
    try { const { data } = await api.get(`/timetables/${d.id}`); setRows(data.rows || []); }
    catch { /* keep current */ }
    if (history != null) loadHistory();
  }
  async function loadHistory() {
    try { const { data } = await api.get(`/timetables/${d.id}/history`); setHistory(Array.isArray(data) ? data : []); }
    catch { setHistory([]); }
  }
  const flash = (id) => { setRecent((s) => new Set([...s, id])); setTimeout(() => setRecent((s) => { const n = new Set(s); n.delete(id); return n; }), 4000); };

  // Post a row; on a 409 conflict, alert the user and (if they confirm) retry
  // with confirm:true. Replaced rows are archived to history server-side.
  async function postRow(payload, confirm = false) {
    return api.post(`/timetables/${d.id}/rows`, { ...payload, confirm });
  }
  async function addRow(e) {
    e?.preventDefault?.();
    if (!draft.subject || !draft.teacherId) { toast.error('Subject and teacher are required.'); return; }
    const payload = { ...draft, period: draft.period === '' ? null : Number(draft.period) };
    try {
      const { data } = await postRow(payload, false);
      toast.success(data.updated ? 'Slot updated' : 'Row added');
      setDraft({ day: draft.day, period: '', subject: '', teacherId: '' });
      await reload(); if (data.id) flash(data.id); setAdding(false);
    } catch (err) {
      if (err.response?.status === 409 && err.response.data?.conflict) {
        const msg = err.response.data.message || 'This teacher or class is already booked at that day and period.';
        if (await confirmDialog({ title: 'Scheduling conflict', message: `${msg}\n\nDo you want to proceed anyway? The previous entry is kept as history.`, confirmLabel: 'Proceed', danger: true })) {
          try {
            const { data } = await postRow(payload, true);
            toast.success(data.updated ? 'Slot updated' : 'Row added');
            setDraft({ day: draft.day, period: '', subject: '', teacherId: '' });
            await reload(); if (data.id) flash(data.id); setAdding(false);
          } catch (e2) { toast.error(e2.response?.data?.error || 'Could not add row.'); }
        }
      } else { toast.error(err.response?.data?.error || 'Could not add row.'); }
    }
  }
  function startEdit(r) { setEditId(r.id); setEditF({ day: r.day, period: r.period ?? '', subject: r.subject || '', teacherId: r.teacherId || '' }); }
  async function saveEdit(id) {
    const payload = { ...editF, period: editF.period === '' ? '' : Number(editF.period) };
    try {
      await api.patch(`/timetables/rows/${id}`, payload);
      toast.success('Row updated'); setEditId(null); await reload(); flash(id);
    } catch (err) {
      if (err.response?.status === 409 && err.response.data?.conflict) {
        const msg = err.response.data.message || 'This teacher or class is already booked at that day and period.';
        if (await confirmDialog({ title: 'Scheduling conflict', message: `${msg}\n\nProceed anyway? The previous entry is kept as history.`, confirmLabel: 'Proceed', danger: true })) {
          try { await api.patch(`/timetables/rows/${id}`, { ...payload, confirm: true }); toast.success('Row updated'); setEditId(null); await reload(); flash(id); }
          catch (e2) { toast.error(e2.response?.data?.error || 'Could not update row.'); }
        }
      } else { toast.error(err.response?.data?.error || 'Could not update row.'); }
    }
  }
  async function removeRow(id) {
    if (!(await confirmDialog({ title: 'Delete row?', message: 'Remove this timetable row?', confirmLabel: 'Delete', danger: true }))) return;
    try { await api.delete(`/timetables/rows/${id}`); setRows((rs) => rs.filter((r) => r.id !== id)); toast.success('Row deleted'); }
    catch (err) { toast.error(err.response?.data?.error || 'Could not delete row.'); }
  }
  async function removeTimetable() {
    if (!(await confirmDialog({ title: 'Delete timetable?', message: `Delete this timetable (${d.class?.name || d.school?.name})? This can\u2019t be undone.`, confirmLabel: 'Delete', danger: true }))) return;
    try { await api.delete(`/timetables/${d.id}`); toast.success('Timetable deleted'); navigate(-1); }
    catch (e) { toast.error(e.response?.data?.error || 'Could not delete timetable.'); }
  }

  const th = { padding: '8px 10px', fontSize: '0.72rem', textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--muted)', fontWeight: 800, textAlign: 'left' };
  const td = { padding: '8px 10px', fontSize: '0.88rem', color: 'var(--ink)', borderTop: '1px solid var(--line)', verticalAlign: 'middle' };
  const cell = 'px-2 py-1 rounded-lg border text-sm outline-none';
  const cst = { borderColor: 'var(--line)' };
  const teacherName = (t) => `${t.fullName || t.name}${t.position ? ` (${t.position})` : ''}`;

  return (
    <div className="space-y-4">
      <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
        <p className="eyebrow">Timetable</p>
        <h1 className="font-serif text-ink text-2xl mb-3">
          {d.school?.name || 'School'}{d.class?.name ? ` · ${d.class.name}` : ''}
          {d.active ? <span className="badge badge-good text-xs ml-2">Active</span> : <span className="badge text-xs ml-2">Inactive</span>}
        </h1>
        <Rows rows={[
          ['School', d.school ? <EntityLink to={`/school/${d.school.id}`} label={d.school.name} /> : null],
          ['Class', d.class ? <EntityLink to={`/class/${d.class.id}`} label={d.class.name} /> : 'Unassigned'],
          ['Status', d.active ? 'Active' : 'Inactive'],
          ['Periods', rows.length],
          ['Created', d.createdAt ? String(d.createdAt).slice(0, 10) : null],
        ]} />
        {canManage && (
          <div className="flex gap-2 mt-4 flex-wrap">
            <button onClick={() => setAdding((v) => !v)} className="pill-btn pill-btn-primary text-sm">{adding ? 'Close' : '+ Add row'}</button>
            <button onClick={removeTimetable} className="pill-btn text-sm" style={{ color: 'var(--danger)', borderColor: 'var(--danger)' }}>🗑 Delete timetable</button>
          </div>
        )}
      </div>

      {/* Inline add-row form */}
      {canManage && adding && (
        <form onSubmit={addRow} className="glass-card p-4 fade-up flex items-end gap-2 flex-wrap" style={{ borderRadius: 18, background: '#fffaf4' }}>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">Day</span>
            <select className={cell} style={cst} value={draft.day} onChange={(e) => setDraft({ ...draft, day: Number(e.target.value) })}>
              {TT_DAYS.map((x) => <option key={x.v} value={x.v}>{x.label}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">Period</span>
            <input type="number" min={1} className={cell} style={{ ...cst, width: 80 }} value={draft.period} onChange={(e) => setDraft({ ...draft, period: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">Subject</span>
            <SubjectField value={draft.subject} onChange={(v) => setDraft({ ...draft, subject: v })} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">Teacher</span>
            <select className={cell} style={cst} value={draft.teacherId} onChange={(e) => setDraft({ ...draft, teacherId: e.target.value })}>
              <option value="">Select…</option>
              {teachers.map((t) => <option key={t.id} value={t.id}>{teacherName(t)}</option>)}
            </select>
          </label>
          <button type="submit" className="pill-btn pill-btn-primary text-sm">Save row</button>
          <p className="text-xs w-full" style={{ color: 'var(--muted)' }}>Same day + period updates the existing slot instead of duplicating it.</p>
        </form>
      )}

      <div className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
        <h3 className="font-serif text-ink text-lg mb-3">🗓️ Schedule</h3>
        {rows.length ? (
          <div className="overflow-x-auto">
            <table style={{ borderCollapse: 'collapse', width: '100%' }}>
              <thead>
                <tr>
                  <th style={th}>Day</th>
                  <th style={th}>Period</th>
                  <th style={th}>Subject</th>
                  <th style={th}>Curriculum</th>
                  <th style={th}>Teacher</th>
                  <th style={th}>Added</th>
                  {canManage && <th style={th}></th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const hot = recent.has(r.id);
                  const rowStyle = hot ? { background: 'rgba(240,74,24,0.10)', transition: 'background 0.6s' } : undefined;
                  if (editId === r.id) {
                    return (
                      <tr key={r.id} style={rowStyle}>
                        <td style={td}>
                          <select className={cell} style={cst} value={editF.day} onChange={(e) => setEditF({ ...editF, day: Number(e.target.value) })}>
                            {TT_DAYS.map((x) => <option key={x.v} value={x.v}>{x.label}</option>)}
                          </select>
                        </td>
                        <td style={td}><input type="number" min={1} className={cell} style={{ ...cst, width: 64 }} value={editF.period} onChange={(e) => setEditF({ ...editF, period: e.target.value })} /></td>
                        <td style={td}><SubjectField value={editF.subject} onChange={(v) => setEditF({ ...editF, subject: v })} /></td>
                        <td style={td}><span className="text-xs" style={{ color: 'var(--muted)' }}>—</span></td>
                        <td style={td}>
                          <select className={cell} style={cst} value={editF.teacherId} onChange={(e) => setEditF({ ...editF, teacherId: e.target.value })}>
                            <option value="">Select…</option>
                            {teachers.map((t) => <option key={t.id} value={t.id}>{teacherName(t)}</option>)}
                          </select>
                        </td>
                        <td style={td}>{fmtAdded(r.addedAt)}</td>
                        <td style={td}>
                          <button onClick={() => saveEdit(r.id)} className="text-xs font-bold mr-2" style={{ color: 'var(--good)', border: 'none', background: 'none', cursor: 'pointer' }}>Save</button>
                          <button onClick={() => setEditId(null)} className="text-xs font-bold" style={{ color: 'var(--muted)', border: 'none', background: 'none', cursor: 'pointer' }}>Cancel</button>
                        </td>
                      </tr>
                    );
                  }
                  return (
                    <tr key={r.id} style={rowStyle}>
                      <td style={td}>{r.dayName || r.day}{hot && <span className="badge badge-good text-xs ml-2">new</span>}</td>
                      <td style={td}>{r.period}</td>
                      <td style={td}>{r.subject}</td>
                      <td style={td}>
                        {r.curriculum
                          ? <a href={fileUrl(r.curriculum.fileUrl)} target="_blank" rel="noreferrer" className="text-xs font-bold" style={{ color: 'var(--flame-deep)' }} title={r.curriculum.title}>📘 {r.curriculum.title}</a>
                          : <span className="text-xs" style={{ color: 'var(--muted)' }}>—</span>}
                      </td>
                      <td style={td}>
                        {r.teacherMissing
                          ? <span style={{ color: 'var(--danger)' }}>{r.teacherName || '—'} <span className="badge text-xs" style={{ background: 'rgba(199,53,53,0.12)', color: 'var(--danger)' }}>deleted</span></span>
                          : (r.teacherId ? <EntityLink to={`/person/${r.teacherId}`} label={r.teacherName} /> : (r.teacherName || '—'))}
                      </td>
                      <td style={td}>{fmtAdded(r.addedAt)}</td>
                      {canManage && (
                        <td style={td}>
                          <button onClick={() => startEdit(r)} className="text-xs font-bold mr-2" style={{ color: 'var(--sky)', border: 'none', background: 'none', cursor: 'pointer' }}>Edit</button>
                          <button onClick={() => removeRow(r.id)} className="text-xs font-bold" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }}>✕</button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <p className="text-sm" style={{ color: 'var(--muted)' }}>No periods yet. {canManage ? 'Use "+ Add row" above.' : ''}</p>}
      </div>

      {/* History — previous slot values kept when overwritten/replaced/deleted. */}
      <div className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-serif text-ink text-lg">🕓 Change history</h3>
          <button onClick={() => (history == null ? loadHistory() : setHistory(null))} className="pill-btn text-xs">
            {history == null ? 'Show history' : 'Hide'}
          </button>
        </div>
        {history != null && (
          history.length ? (
            <div className="overflow-x-auto mt-3">
              <table style={{ borderCollapse: 'collapse', width: '100%' }}>
                <thead>
                  <tr>
                    <th style={th}>Day</th><th style={th}>Period</th><th style={th}>Subject</th>
                    <th style={th}>Teacher</th><th style={th}>Reason</th><th style={th}>Archived</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((h) => (
                    <tr key={h.id}>
                      <td style={td}>{h.dayName || h.day}</td>
                      <td style={td}>{h.period}</td>
                      <td style={td}>{h.subject}</td>
                      <td style={td}>{h.teacherName || '—'}</td>
                      <td style={td}><span className="badge text-xs" style={{ background: 'rgba(31,45,61,0.06)', color: 'var(--muted)' }}>{h.reason || 'overwrite'}</span></td>
                      <td style={td}>{fmtAdded(h.archivedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="text-sm mt-3" style={{ color: 'var(--muted)' }}>No history yet.</p>
        )}
      </div>
    </div>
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
      {(d.school?.name || d.country) && <p className="text-sm mb-3" style={{ color: 'var(--muted)' }}>{[d.school?.name, d.country].filter(Boolean).join(' · ')}{d.loggedBy ? ` · logged by ${d.loggedBy}` : ''}</p>}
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

function Rows({ rows }) {
  const shown = rows.filter(([, v]) => v !== null && v !== undefined && v !== '');
  return (
    <table style={{ borderCollapse: 'collapse', width: '100%' }}>
      <tbody>
        {shown.map(([k, v]) => (
          <tr key={k}>
            <td style={{ padding: '6px 16px 6px 0', color: 'var(--muted)', fontSize: '0.85rem', verticalAlign: 'top', whiteSpace: 'nowrap' }}>{k}</td>
            <td style={{ padding: '6px 0', fontSize: '0.9rem', color: 'var(--ink)' }}>{v}</td>
          </tr>
        ))}
      </tbody>
    </table>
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
  const fields = type === 'person'
    ? [['fullName', 'Full name'], ['position', 'Position'], ['contact', 'Contact'], ['email', 'Email'], ['birthdate', 'Birthdate (YYYY-MM-DD)']]
    : type === 'student'
      ? [['fullName', 'Full name'], ['fatherName', 'Father'], ['fatherContact', 'Father contact'], ['motherName', 'Mother'], ['motherContact', 'Mother contact']]
      : [['name', 'School name'], ['city', 'City'], ['region', 'Region'], ['address', 'Address'], ['phone', 'Phone'], ['email', 'Email']];

  function startEdit() {
    const seed = {};
    for (const [k] of fields) seed[k] = (data[k] ?? (k === 'birthdate' ? (data.birthdate || '').slice(0, 10) : '')) || '';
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
        {fields.map(([k, label]) => (
          <div key={k}>
            <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>{label}</label>
            <input className={inp} style={st} value={form[k] ?? ''} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} />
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
const Spinner = () => <div className="flex justify-center"><div className="w-8 h-8 border-3 border-flame border-t-transparent rounded-full animate-spin" /></div>;
