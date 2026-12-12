import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, cachedGet } from '../../api/client.js';
import { toast, confirmDialog } from '../Notify.jsx';
import { FilterPill, SchoolPick } from './EntityList.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { useSchoolSemesters, SemesterPill, semesterRange } from './SemesterPicker.jsx';
import DialogCard from '../ui/DialogCard.jsx';

// School Academics admin (SCHOOLS ONLY). Three sections:
//   1. Subjects catalog (scale + pass + weight + Required-to-pass)
//   2. School Year + Semesters
//   3. Attach subjects to a class grade (with per-class overrides)
// Education centers are excluded — the school picker only lists real schools.

const SCALES = [
  { v: 'percent', label: 'Percent (/100)' },
  { v: 'points', label: 'Points (custom max)' },
  { v: 'letter', label: 'Letter (A–F bands)' },
];
const DEFAULT_BANDS = [
  { label: 'A', min: 90 }, { label: 'B', min: 75 }, { label: 'C', min: 60 }, { label: 'D', min: 40 }, { label: 'F', min: 0 },
];

// `institutionType` comes from the Schools ⇄ Centers switch when used standalone
// (Requirement 3.3). Subjects/years/class-subjects are a school concept, so this
// defaults to 'school'; the switch drives which institution kind the `/schools`
// fetch targets.
//
// `schoolId` (optional) pre-scopes the screen to a single institution when it is
// hosted inside the InstitutionHub (Requirement 2.5). When supplied, the screen
// fixes on that institution and hides its own institution picker.
export default function AcademicsAdmin({ institutionType = 'school', schoolId: scopedSchoolId = '' }) {
  const isCenter = institutionType === 'education_center';
  const preScoped = !!scopedSchoolId;
  const [schools, setSchools] = useState([]);
  const [schoolId, setSchoolId] = useState(scopedSchoolId || '');
  const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  useEffect(() => {
    // Pre-scoped inside the hub: lock onto the given institution and skip the
    // list fetch that only feeds the (now hidden) picker.
    if (preScoped) { setSchoolId(scopedSchoolId); return; }
    // Target the kind set by the switch; re-fetch when it flips (Req 3.3).
    api.get('/schools', { params: { kind: institutionType, paged: 0, scoped: '1' } }).then((r) => {
      const items = Array.isArray(r.data) ? r.data : (r.data?.items || []);
      setSchools(items);
      if (items[0]) setSchoolId(items[0].id);
      else setSchoolId('');
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [institutionType, preScoped, scopedSchoolId]);

  return (
    <div className="space-y-5">
      {!preScoped && (
        <div className="glass-card p-4 fade-up" style={{ borderRadius: 18 }}>
          <div className="flex items-center gap-2 flex-wrap">
            <SchoolPick icon={isCenter ? '🎓' : '🏫'} label={isCenter ? 'Center' : 'School'} schools={schools} value={schoolId} onChange={setSchoolId} searchPlaceholder="Type to search…" emptyLabel={isCenter ? 'No education centers' : 'No schools'} />
            <span className="text-xs" style={{ color: 'var(--muted)' }}>{isCenter ? 'Monthly grading per course.' : 'Subjects, years & semesters, and per-class subject setup.'}</span>
          </div>
        </div>
      )}

      {/* Centers use simple monthly grades per course — the school model
          (levels, years & semesters, subjects per class) doesn't apply. */}
      {isCenter && schoolId && <CourseGradingSection schoolId={schoolId} />}
      {!isCenter && (
        <div className="glass-card p-4 fade-up flex items-center justify-between gap-2 flex-wrap" style={{ borderRadius: 18 }}>
          <span className="text-sm" style={{ color: 'var(--muted)' }}>🌐 Class levels (KG1, Grade 1, …) are one list shared by all schools, managed in Administration.</span>
          <a href="/admin?tab=levels" className="pill-btn text-sm">Manage levels →</a>
        </div>
      )}
      {!isCenter && schoolId && <YearsSection schoolId={schoolId} />}
      {!isCenter && schoolId && <ClassSubjectsSection schoolId={schoolId} />}
    </div>
  );
}

// ───────────── Monthly-grade scale per course (education centers) ─────────────
// Each course sets its own "out of" (grade max) and pass mark; the pass mark
// can never be higher than the grade max. Empty = default 20 / 10.
function CourseGradingSection({ schoolId }) {
  const [courses, setCourses] = useState(null);
  const [edits, setEdits] = useState({}); // courseId -> { max, pass }
  const [saving, setSaving] = useState(null);
  function load() {
    // A center's courses are its class rows (Courses tab → "Add course").
    api.get('/classes', { params: { schoolId } })
      .then((r) => setCourses(Array.isArray(r.data) ? r.data : (r.data?.items || [])))
      .catch(() => setCourses([]));
  }
  useEffect(() => { load(); setEdits({}); /* eslint-disable-next-line */ }, [schoolId]);
  const val = (co, k) => (edits[co.id]?.[k] ?? (k === 'max' ? co.gradeScaleMax : co.gradePassMark) ?? '');
  function set(co, k, v) { setEdits((e) => ({ ...e, [co.id]: { max: val(co, 'max'), pass: val(co, 'pass'), ...e[co.id], [k]: v } })); }
  function problem(co) {
    const max = val(co, 'max'); const pass = val(co, 'pass');
    if (max !== '' && !(Number(max) > 0)) return 'Grade max must be more than 0.';
    if (pass !== '' && Number(pass) < 0) return 'Pass mark can’t be negative.';
    const effMax = max === '' ? 20 : Number(max);
    if (pass !== '' && Number(pass) > effMax) return `Pass mark can’t be more than the grade max (${effMax}).`;
    return '';
  }
  async function save(co) {
    const err = problem(co); if (err) { toast.error(err); return; }
    setSaving(co.id);
    try {
      const n = (v) => (v === '' || v == null ? null : Number(v));
      await api.patch(`/classes/${co.id}`, { gradeScaleMax: n(val(co, 'max')), gradePassMark: n(val(co, 'pass')) });
      toast.success('Grading saved');
      setEdits((e) => { const n = { ...e }; delete n[co.id]; return n; });
      load();
    } catch (e) { toast.error(e?.response?.data?.error || 'Could not save.'); }
    finally { setSaving(null); }
  }
  const inp = 'px-2 py-1.5 rounded-lg border text-sm outline-none w-24';
  const st = { borderColor: 'var(--line)' };
  return (
    <div className="glass-card p-4 fade-up" style={{ borderRadius: 18 }}>
      <h3 className="font-serif text-ink text-lg">🎯 Monthly grading per course</h3>
      <p className="text-xs mb-3" style={{ color: 'var(--muted)' }}>
        Set what each course is marked out of and the pass mark. Scores at or above the pass mark show gold, below show red. Empty = out of 20, pass 10.
      </p>
      {courses === null ? <p className="text-sm" style={{ color: 'var(--muted)' }}>Loading…</p>
        : courses.length === 0 ? <p className="text-sm" style={{ color: 'var(--muted)' }}>No courses yet. Add courses in the center’s Courses tab first.</p>
        : (
          <div className="space-y-2">
            {courses.map((co) => {
              const err = problem(co); const dirty = !!edits[co.id];
              return (
                <div key={co.id} className="flex items-center gap-2 flex-wrap p-2 rounded-xl" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
                  <strong className="text-sm text-ink flex-1 min-w-[140px]">{co.name}</strong>
                  <label className="text-xs" style={{ color: 'var(--muted)' }}>Out of</label>
                  <input type="number" min="1" step="any" className={inp} style={st} placeholder="20" value={val(co, 'max')} onChange={(e) => set(co, 'max', e.target.value)} />
                  <label className="text-xs" style={{ color: 'var(--muted)' }}>Pass mark</label>
                  <input type="number" min="0" step="any" className={inp} style={{ ...st, borderColor: err ? 'var(--danger)' : 'var(--line)' }} placeholder="10" value={val(co, 'pass')} onChange={(e) => set(co, 'pass', e.target.value)} />
                  <button type="button" disabled={!dirty || !!err || saving === co.id} onClick={() => save(co)} className="pill-btn pill-btn-primary text-xs" style={{ opacity: !dirty || err ? 0.5 : 1 }}>
                    {saving === co.id ? 'Saving…' : 'Save'}
                  </button>
                  {err && <p className="w-full text-xs" style={{ color: 'var(--danger)' }}>{err}</p>}
                </div>
              );
            })}
          </div>
        )}
    </div>
  );
}

// ───────────── Global Level catalog (shared across all schools) ─────────────
export function LevelsSection({ defaultOpen = false } = {}) {
  const [levels, setLevels] = useState([]);
  const [f, setF] = useState({ label: '', ordinal: '' });
  const [open, setOpen] = useState(defaultOpen);
  const inp = 'px-2 py-1.5 rounded-lg border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };
  // Serve the shared level catalog from the client cache (Requirement 17.3);
  // writes below clear the cache (via the client's write interceptor), so the
  // subsequent load() re-fetches fresh data.
  function load() { cachedGet('/levels').then((d) => setLevels(Array.isArray(d) ? d : (d?.items || []))).catch(() => setLevels([])); }
  useEffect(() => { load(); }, []);
  async function add(e) {
    e.preventDefault();
    if (f.ordinal === '' || f.ordinal === null) { toast.error('Order is required.'); return; }
    try { await api.post('/levels', { label: f.label.trim() || null, ordinal: Number(f.ordinal) }); setF({ label: '', ordinal: '' }); load(); toast.success('Level added'); }
    catch (err) { toast.error(err?.response?.data?.error || 'Could not add level.'); }
  }
  async function rename(l) {
    const label = prompt('Level label (optional):', l.label || '');
    if (label === null) return;
    try { await api.patch(`/levels/${l.id}`, { label: label.trim() || null }); load(); } catch { toast.error('Could not rename.'); }
  }
  async function remove(l) {
    if (await confirmDialog({ message: `Remove level "${l.label || l.ordinal}"? Classes already using it keep working.` })) { await api.delete(`/levels/${l.id}`); load(); }
  }
  return (
    <div className="glass-card p-4 fade-up" style={{ borderRadius: 18 }}>
      <button onClick={() => setOpen((o) => !o)} className="w-full text-left font-serif text-ink text-lg flex items-center justify-between" style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
        <span><span>🌐 Global Levels</span> <span>({levels.length})</span></span>
        <span className="text-sm" style={{ color: 'var(--muted)' }}>{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div className="mt-3">
          <p className="text-xs mb-2" style={{ color: 'var(--muted)' }}>
            One shared catalog for every school (KG1, Grade 1, …). Each class picks a level; a school can’t repeat a level.
            “Order” sets the sequence (lower = earlier) and must be unique.
          </p>
          <form onSubmit={add} className="flex gap-2 flex-wrap items-end p-2 rounded-xl mb-2" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
            <label className="flex flex-col gap-1"><span className="text-xs font-bold text-ink">Label (optional)</span>
              <input className={inp} style={{ ...st, minWidth: 140 }} placeholder="e.g. Grade 7 / JHS 1" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></label>
            <label className="flex flex-col gap-1"><span className="text-xs font-bold text-ink">Order *</span>
              <input type="number" className={inp} style={{ ...st, width: 90 }} value={f.ordinal} onChange={(e) => setF({ ...f, ordinal: e.target.value })} /></label>
            <button className="pill-btn pill-btn-primary text-sm">+ Add level</button>
          </form>
          <div className="flex flex-wrap gap-2">
            {levels.map((l) => (
              <span key={l.id} className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm bg-white" style={{ borderColor: 'var(--line)' }}>
                <span style={{ color: 'var(--muted)', fontSize: 11 }}>{l.ordinal}</span>
                <strong>{l.label || `Level ${l.ordinal}`}</strong>
                <button aria-label="Rename" onClick={() => rename(l)} className="text-xs font-bold" style={{ color: 'var(--sky)', border: 'none', background: 'none', cursor: 'pointer' }} title="Rename">✎</button>
                <button aria-label="Remove" onClick={() => remove(l)} className="text-xs font-bold" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }} title="Remove">✕</button>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ───────────── Subjects catalog ─────────────
function SubjectsSection({ schoolId }) {
  const [subjects, setSubjects] = useState([]);
  const [f, setF] = useState(newSubject());
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null);
  const inp = 'px-2 py-1.5 rounded-lg border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  function newSubject() {
    return { name: '', scaleType: 'percent', maxScore: 100, passThreshold: 50, affectsPromotion: true, weight: 1, letterBands: DEFAULT_BANDS };
  }
  function load() {
    api.get('/subjects', { params: { schoolId } }).then((r) => setSubjects(r.data || [])).catch(() => setSubjects([]));
  }
  useEffect(() => { load(); setF(newSubject()); setEditing(null); }, [schoolId]);

  function defaultsFor(scaleType) {
    if (scaleType === 'percent') return { maxScore: 100, passThreshold: 50 };
    if (scaleType === 'points') return { maxScore: 20, passThreshold: 10 };
    return { maxScore: 100, passThreshold: 60 }; // letter: threshold is a %
  }

  async function save(e) {
    e.preventDefault();
    if (!f.name.trim()) { toast.error('Subject name is required.'); return; }
    setBusy(true);
    try {
      const body = {
        schoolId, name: f.name.trim(), scaleType: f.scaleType,
        maxScore: Number(f.maxScore), passThreshold: Number(f.passThreshold),
        affectsPromotion: !!f.affectsPromotion, weight: Number(f.weight),
        letterBands: f.scaleType === 'letter' ? f.letterBands : null,
      };
      if (editing) await api.patch(`/subjects/${editing}`, body);
      else await api.post('/subjects', body);
      setF(newSubject()); setEditing(null); load();
      toast.success(editing ? 'Subject updated' : 'Subject created');
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not save subject.');
    } finally { setBusy(false); }
  }
  async function remove(id) {
    if (await confirmDialog({ message: 'Remove this subject? Existing marks are kept.' })) { await api.delete(`/subjects/${id}`); load(); toast.success('Removed'); }
  }
  function editSubject(s) {
    setEditing(s.id);
    setF({ name: s.name, scaleType: s.scaleType, maxScore: s.maxScore ?? 100, passThreshold: s.passThreshold ?? 50, affectsPromotion: !!s.affectsPromotion, weight: s.weight ?? 1, letterBands: s.letterBands ? safeParse(s.letterBands) : DEFAULT_BANDS });
  }

  return (
    <div className="glass-card p-4 fade-up" style={{ borderRadius: 18 }}>
      <h3 className="font-serif text-ink text-lg mb-1">📚 Subjects ({subjects.length})</h3>
      <p className="text-xs mb-3" style={{ color: 'var(--muted)' }}>
        This is just the subject <strong>name list</strong>. Scale, pass mark, weight, <strong>Required to pass</strong>,
        grade components and curriculum are all set <strong>per class/level</strong> below, when you attach a subject to a class.
      </p>
      <form onSubmit={save} className="flex gap-2 flex-wrap items-end p-3 rounded-xl mb-3" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
        <label className="flex flex-col gap-1 flex-1">
          <span className="text-xs font-bold text-ink">Subject name *</span>
          <input className={`${inp} flex-1`} style={{ ...st, minWidth: 180 }} placeholder="e.g. Mathematics" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </label>
        <button disabled={busy} className="pill-btn pill-btn-primary text-sm">{busy ? 'Saving…' : (editing ? 'Rename subject' : '+ Add subject')}</button>
        {editing && <button type="button" onClick={() => { setEditing(null); setF(newSubject()); }} className="pill-btn text-sm">Cancel</button>}
      </form>

      {subjects.length === 0 ? (
        <p className="text-sm" style={{ color: 'var(--muted)' }}>No subjects yet. Add the subjects your school teaches, then configure each one per class/level below.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {subjects.map((s) => (
            <span key={s.id} className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm bg-white" style={{ borderColor: 'var(--line)' }}>
              <strong>{s.name}</strong>
              <button aria-label="Rename" onClick={() => editSubject(s)} className="text-xs font-bold" style={{ color: 'var(--sky)', border: 'none', background: 'none', cursor: 'pointer' }} title="Rename">✎</button>
              <button aria-label="Remove" onClick={() => remove(s.id)} className="text-xs font-bold" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }} title="Remove">✕</button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// ───────────── School Year + Semesters ─────────────
const SEM_STATUS = {
  current: { label: '● Current', bg: '#e8f4ec', fg: '#1a7f4b' },
  upcoming: { label: 'Upcoming', bg: '#eef3f7', fg: 'var(--ink)' },
  ended: { label: 'Ended — not finalized', bg: '#fff3e0', fg: '#9a5a00' },
  finalized: { label: '🔒 Finalized', bg: '#f1f1f1', fg: '#555' },
  undated: { label: '⚠ No dates', bg: '#fdeee6', fg: '#b4231e' },
};
const semStatus = (sm) => {
  const t = new Date().toISOString().slice(0, 10);
  if (sm.finalizedAt) return 'finalized';
  if (!sm.startDate || !sm.endDate) return 'undated';
  if (t < sm.startDate) return 'upcoming';
  if (t > sm.endDate) return 'ended';
  return 'current';
};
// Split [start, end] into n consecutive date ranges (inclusive).
function splitRange(start, end, n) {
  const d0 = new Date(`${start}T00:00:00Z`); const d1 = new Date(`${end}T00:00:00Z`);
  const days = Math.round((d1 - d0) / 86400000) + 1;
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = new Date(d0.getTime() + Math.floor((days * i) / n) * 86400000);
    const b = new Date(d0.getTime() + (Math.floor((days * (i + 1)) / n) - 1) * 86400000);
    out.push({ startDate: a.toISOString().slice(0, 10), endDate: b.toISOString().slice(0, 10) });
  }
  return out;
}

function SemesterRow({ sm, onChanged, isAdmin, schoolId }) {
  const [f, setF] = useState({ name: sm.name, startDate: sm.startDate || '', endDate: sm.endDate || '' });
  const [busy, setBusy] = useState(false);
  const status = semStatus(sm);
  const meta = SEM_STATUS[status];
  const locked = !!sm.finalizedAt;
  const dirty = f.name !== sm.name || f.startDate !== (sm.startDate || '') || f.endDate !== (sm.endDate || '');
  const inp = 'px-2 py-1 rounded-lg border text-xs outline-none';
  const st = { borderColor: 'var(--line)' };
  async function save() {
    setBusy(true);
    try { await api.patch(`/semesters/${sm.id}`, f); toast.success('Semester saved'); onChanged(); }
    catch (e) { toast.error(e?.response?.data?.error || 'Could not save.'); } finally { setBusy(false); }
  }
  const [check, setCheck] = useState(null); // { total, classes } when grades are missing
  async function finalize() {
    // Check missing grades first: block (admin may override).
    let miss = null;
    try { const r = await api.get(`/semesters/${sm.id}/missing-grades`); miss = r.data; } catch { /* server re-checks */ }
    if (miss && miss.total > 0) { setCheck({ total: miss.total, classes: miss.classes.length }); return; }
    if (!(await confirmDialog({ title: `Finalize ${sm.name}?`, message: 'All grades are entered. Attendance and grades of this semester will be locked.', confirmLabel: 'Finalize' }))) return;
    await doFinalize(false);
  }
  async function doFinalize(force) {
    try { await api.post(`/semesters/${sm.id}/finalize`, force ? { force: true } : {}); toast.success(`${sm.name} finalized`); setCheck(null); onChanged(); }
    catch (e) { toast.error(e?.response?.data?.error || 'Could not finalize.'); }
  }
  async function reopen() {
    if (!(await confirmDialog({ title: `Reopen ${sm.name}?`, message: 'Attendance and grades of this semester can be changed again.', confirmLabel: 'Reopen' }))) return;
    try { await api.post(`/semesters/${sm.id}/reopen`); toast.success(`${sm.name} reopened`); onChanged(); }
    catch (e) { toast.error(e?.response?.data?.error || 'Could not reopen.'); }
  }
  async function remove() {
    if (!(await confirmDialog({ title: `Delete ${sm.name}?`, message: 'Attendance stays, but it will no longer be attached to this semester.', confirmLabel: 'Delete' }))) return;
    await api.delete(`/semesters/${sm.id}`); onChanged();
  }
  return (
    <>
    {/* Portal: an animated (transformed) parent would otherwise pin this "fixed"
        pop-up to the card, far below the button the user clicked. */}
    {check && createPortal(
      <div onClick={() => setCheck(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 1000, display: 'grid', placeItems: 'center', padding: 16 }}>
        <DialogCard onClose={() => setCheck(null)} label={`Finalize ${sm.name}?`} onClick={(e) => e.stopPropagation()} className="glass-card p-6" style={{ borderRadius: 20, background: '#fff', maxWidth: 480, width: '100%' }}>
          <h3 className="font-serif text-ink text-xl mb-2">Finalize {sm.name}?</h3>
          <div className="rounded-xl px-3 py-2 mb-3 text-sm" style={{ background: '#fff3e0', color: '#9a5a00', border: '1px solid #f1c784' }}>
            <strong>⚠ {check.total} grade(s) are still missing</strong> in {check.classes} class(es).
          </div>
          <a href={`/admin?tab=missinggrades&school=${schoolId}&semester=${sm.id}`} className="pill-btn text-sm inline-block mb-3">⚠️ View missing grades →</a>
          <p className="text-sm mb-4" style={{ color: 'var(--muted)' }}>
            {isAdmin ? 'Enter the missing grades first, or as an admin you can finalize anyway — the missing grades stay empty and are locked.' : 'Enter the missing grades first. Only an admin can finalize a semester with missing grades.'}
          </p>
          <div className="flex justify-end gap-2">
            <button onClick={() => setCheck(null)} className="pill-btn text-sm">Cancel</button>
            {isAdmin && <button onClick={() => doFinalize(true)} className="pill-btn text-sm" style={{ background: 'var(--danger)', color: '#fff', borderColor: 'transparent' }}>Finalize anyway</button>}
          </div>
        </DialogCard>
      </div>, document.body,
    )}
    <div className="flex items-center gap-2 flex-wrap rounded-lg px-2 py-1.5" style={{ background: status === 'current' ? '#f4fbf6' : 'transparent' }}>
      <input className={inp} style={{ ...st, width: 110 }} value={f.name} disabled={locked} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <input type="date" className={inp} style={st} value={f.startDate} disabled={locked} onChange={(e) => setF({ ...f, startDate: e.target.value })} />
      <span className="text-xs" style={{ color: 'var(--muted)' }}>→</span>
      <input type="date" className={inp} style={st} value={f.endDate} disabled={locked} onChange={(e) => setF({ ...f, endDate: e.target.value })} />
      <span className="badge" style={{ background: meta.bg, color: meta.fg }}>{meta.label}</span>
      {dirty && !locked && <button onClick={save} disabled={busy} className="pill-btn pill-btn-primary text-xs">{busy ? 'Saving…' : 'Save'}</button>}
      <span className="ml-auto flex items-center gap-2">
        {!locked && (status === 'ended' || status === 'current') && <button onClick={finalize} className="pill-btn text-xs">🔒 Finalize</button>}
        {locked && isAdmin && <button onClick={reopen} className="text-xs font-bold" style={{ color: 'var(--sky)', border: 'none', background: 'none', cursor: 'pointer' }}>Reopen</button>}
        {!locked && <button aria-label="Remove" onClick={remove} className="text-xs font-bold" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }}>✕</button>}
      </span>
    </div>
    </>
  );
}

function YearsSection({ schoolId }) {
  const { user } = useAuth();
  const isAdmin = (user?.roles || []).includes('admin');
  const [years, setYears] = useState([]);
  const [f, setF] = useState({ name: '', startDate: '', endDate: '', count: 2 });
  const [busy, setBusy] = useState(false);
  const inp = 'px-2 py-1.5 rounded-lg border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  // changed=true after any add/edit/finalize/delete → tell semester pickers elsewhere on the page to refresh.
  function load(changed = true) {
    api.get('/school-years', { params: { schoolId } }).then((r) => {
      setYears(r.data || []);
      if (changed) window.dispatchEvent(new CustomEvent('flame:semesters-changed', { detail: { schoolId } }));
    }).catch(() => setYears([]));
  }
  useEffect(() => { load(false); }, [schoolId]);

  // Live checks shown under the form (no toasts): which field is wrong + why.
  const [tried, setTried] = useState(false);
  const nameDup = f.name.trim() && years.some((y) => String(y.name).trim().toLowerCase() === f.name.trim().toLowerCase());
  const badOrder = f.startDate && f.endDate && f.startDate > f.endDate;
  const overlap = !badOrder && f.startDate && f.endDate
    ? years.find((y) => y.startDate && y.endDate && String(y.startDate).slice(0, 10) <= f.endDate && String(y.endDate).slice(0, 10) >= f.startDate) : null;
  const formIssue = nameDup ? `This school already has a year named "${f.name.trim()}" — pick another name.`
    : badOrder ? 'The end date must be after the start date.'
    : overlap ? `These dates overlap ${overlap.name} (${String(overlap.startDate).slice(0, 10)} → ${String(overlap.endDate).slice(0, 10)}) — a new year must start after it ends.`
    : '';
  const missing = !f.name.trim() ? 'Enter the year name.' : (!f.startDate || !f.endDate) ? 'Set the year start and end dates — semesters are split from them.' : '';
  const shownIssue = formIssue || (tried ? missing : '');
  const errBorder = { borderColor: '#d64545', boxShadow: '0 0 0 2px rgba(214,69,69,.15)' };

  async function save(e) {
    e.preventDefault();
    setTried(true);
    if (formIssue || missing) return;
    setBusy(true);
    try {
      const n = Math.max(1, Math.min(6, Number(f.count) || 1));
      const semesters = splitRange(f.startDate, f.endDate, n).map((r, i) => ({ name: `Semester ${i + 1}`, order: i + 1, ...r }));
      await api.post('/school-years', { schoolId, name: f.name.trim(), startDate: f.startDate, endDate: f.endDate, semesters });
      setF({ name: '', startDate: '', endDate: '', count: 2 }); setTried(false); load();
      toast.success('School year created — check each semester\'s dates');
    } catch (err) { toast.error(err?.response?.data?.error || 'Could not create year.'); } finally { setBusy(false); }
  }
  async function addSemester(y) {
    const n = (y.semesters || []).length + 1;
    const last = (y.semesters || []).filter((x) => x.endDate).map((x) => x.endDate).sort().pop();
    const start = last ? new Date(new Date(`${last}T00:00:00Z`).getTime() + 86400000).toISOString().slice(0, 10) : (y.startDate || '');
    const end = y.endDate || '';
    if (!start || !end || start > end) { toast.error('No free dates left in this year — adjust the other semesters or the year dates first.'); return; }
    try { await api.post('/semesters', { schoolYearId: y.id, name: `Semester ${n}`, order: n, startDate: start, endDate: end }); load(); }
    catch (e) { toast.error(e?.response?.data?.error || 'Could not add semester.'); }
  }
  async function removeYear(id) { if (await confirmDialog({ message: 'Delete this school year and its semesters?' })) { await api.delete(`/school-years/${id}`); load(); toast.success('Deleted'); } }

  return (
    <div className="glass-card p-4 fade-up" style={{ borderRadius: 18 }}>
      <h3 className="font-serif text-ink text-lg mb-1"><span>🗓️ School Years &amp; Semesters</span> <span>({years.length})</span></h3>
      <p className="text-xs mb-3" style={{ color: 'var(--muted)' }}>
        Each semester has its own dates. Attendance, grades and timetables belong to the semester whose dates cover them.
        When a semester ends, <strong>Finalize</strong> it to lock its attendance and grades — the next semester then takes over.
      </p>
      <form onSubmit={save} className="flex gap-2 flex-wrap items-end p-3 rounded-xl mb-3" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
        <label className="flex flex-col gap-1"><span className="text-xs font-bold text-ink">Year name *</span>
          <input className={inp} style={{ ...st, minWidth: 130, ...((nameDup || (tried && !f.name.trim())) ? errBorder : {}) }} placeholder="2026/2027" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="flex flex-col gap-1"><span className="text-xs font-bold text-ink">Start *</span>
          <input type="date" className={inp} style={{ ...st, ...((badOrder || overlap || (tried && !f.startDate)) ? errBorder : {}) }} value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></label>
        <label className="flex flex-col gap-1"><span className="text-xs font-bold text-ink">End *</span>
          <input type="date" className={inp} style={{ ...st, ...((badOrder || overlap || (tried && !f.endDate)) ? errBorder : {}) }} value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></label>
        <label className="flex flex-col gap-1"><span className="text-xs font-bold text-ink"># Semesters</span>
          <input type="number" min="1" max="6" className={inp} style={{ ...st, width: 70 }} value={f.count} onChange={(e) => setF({ ...f, count: e.target.value })} /></label>
        <button disabled={busy || !!formIssue} className="pill-btn pill-btn-primary text-sm" style={{ opacity: (busy || formIssue) ? 0.5 : 1, cursor: formIssue ? 'not-allowed' : 'pointer' }}>{busy ? 'Saving…' : '+ Add year'}</button>
        {shownIssue && <div className="w-full text-xs font-bold rounded-lg px-2 py-1.5" style={{ color: '#b42318', background: '#fdecec', border: '1px solid #f5c2c2' }}>{`⚠️ ${shownIssue}`}</div>}
      </form>
      {years.length === 0 ? <p className="text-sm" style={{ color: 'var(--muted)' }}>No school years yet.</p> : (
        <div className="grid gap-2">
          {years.map((y) => (
            <div key={y.id} className="rounded-xl border p-2 bg-white text-sm" style={{ borderColor: 'var(--line)' }}>
              <div className="flex items-center justify-between gap-2 px-1">
                <span><strong>{y.name}</strong>
                  {y.createdAt && y.endDate && String(y.createdAt).slice(0, 10) > String(y.endDate).slice(0, 10) && (
                    <span className="badge ml-2" style={{ background: '#f3eefb', color: '#5b3a99' }} title="Added after it ended: teachers can still fill attendance, grades and timetables; promotion only records results (nobody changes class); only students who had joined by then are listed.">📜 Past year</span>
                  )}
                  <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>{y.startDate ? `${String(y.startDate).slice(0, 10)} → ${String(y.endDate || '').slice(0, 10)}` : 'no year dates'}</span>
                </span>
                <span className="flex items-center gap-3">
                  <button onClick={() => addSemester(y)} className="text-xs font-bold" style={{ color: 'var(--sky)', border: 'none', background: 'none', cursor: 'pointer' }}>+ Semester</button>
                  <button aria-label="Remove" onClick={() => removeYear(y.id)} className="text-xs font-bold" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }}>✕</button>
                </span>
              </div>
              <div className="mt-1">
                {(y.semesters || []).map((sm) => <SemesterRow key={`${sm.id}-${sm.startDate}-${sm.endDate}-${sm.finalizedAt}`} sm={sm} onChanged={load} isAdmin={isAdmin} schoolId={schoolId} />)}
                {(y.semesters || []).length === 0 && <p className="text-xs px-1" style={{ color: 'var(--muted)' }}>No semesters.</p>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ───────────── Attach subjects to a class (per-class overrides) ─────────────
function ClassSubjectsSection({ schoolId }) {
  const [classes, setClasses] = useState([]);
  const [classId, setClassId] = useState('');
  const [subjects, setSubjects] = useState([]);
  const [attached, setAttached] = useState([]);
  const [pick, setPick] = useState('');
  const [newName, setNewName] = useState(''); // inline "create a new subject" name
  const [busy, setBusy] = useState(false);
  const [teachers, setTeachers] = useState([]);
  const [curricula, setCurricula] = useState([]); // curriculum library (documents)
  const inp = 'px-2 py-1.5 rounded-lg border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };
  // Subjects are set per SEMESTER (defaults to the current one).
  const { semesters, semesterId, setSemesterId, semester } = useSchoolSemesters(schoolId, true);
  const semLocked = semester?.status === 'finalized';
  const [copyFrom, setCopyFrom] = useState('');
  const [wholeYear, setWholeYear] = useState(true); // new subjects: shared by every semester of the year

  function loadSubjects() { return api.get('/subjects', { params: { schoolId } }).then((r) => { setSubjects(r.data || []); return r.data || []; }).catch(() => []); }
  useEffect(() => {
    setClassId(''); setAttached([]);
    api.get(`/classes?schoolId=${schoolId}`).then((r) => setClasses(Array.isArray(r.data) ? r.data : (r.data?.items || []))).catch(() => setClasses([]));
    loadSubjects();
    api.get(`/schools/${schoolId}/eligible-teachers`).then((r) => setTeachers(Array.isArray(r.data) ? r.data : (r.data?.items || []))).catch(() => setTeachers([]));
    // Curriculum library (shared document list) for the per-subject link dropdown.
    api.get('/curriculum-docs').then((r) => setCurricula(Array.isArray(r.data) ? r.data : [])).catch(() => setCurricula([]));
  }, [schoolId]);

  function loadAttached() { if (classId) api.get('/class-subjects', { params: { classId, semesterId: semesterId || undefined } }).then((r) => setAttached(r.data || [])).catch(() => setAttached([])); }
  useEffect(() => { loadAttached(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [classId, semesterId]);
  // Suggest copying from the previous semester that has subjects set up.
  useEffect(() => {
    const idx = semesters.findIndex((x) => x.id === semesterId);
    setCopyFrom(idx > 0 ? semesters[idx - 1].id : (semesters.find((x) => x.id !== semesterId)?.id || ''));
  }, [semesters, semesterId]);
  async function copySubjects() {
    if (!copyFrom) return;
    const from = semesters.find((x) => x.id === copyFrom);
    if (!(await confirmDialog({ title: 'Copy subjects?', message: `Copy this class's subjects from ${from?.name} (settings, curriculum, teacher and grade components — no grades) into ${semester?.name}? Subjects already here are kept.`, confirmLabel: 'Copy' }))) return;
    try { const { data } = await api.post('/class-subjects/copy', { classId, fromSemesterId: copyFrom, toSemesterId: semesterId }); toast.success(`Copied ${data.copied} subject(s)${data.skipped ? `, ${data.skipped} already here` : ''}`); loadAttached(); }
    catch (e) { toast.error(e?.response?.data?.error || 'Could not copy.'); }
  }

  // Attach an EXISTING subject (by id from the dropdown) to this class.
  async function attach() {
    if (!pick) return;
    try { await api.post('/class-subjects', { classId, subjectId: pick, semesterId: semesterId || undefined, wholeYear }); setPick(''); loadAttached(); toast.success('Subject attached'); }
    catch (err) { toast.error(err?.response?.data?.error || 'Could not attach.'); }
  }
  // Create a NEW subject name AND attach it to this class in one step, so a
  // subject can never exist without being tied to a class here.
  async function addNewAndAttach() {
    const name = newName.trim();
    if (!name) return;
    if (busy) return;
    setBusy(true);
    try {
      // Reuse an existing same-name subject if present (avoid duplicates).
      const list = await loadSubjects();
      let subj = (list || []).find((s) => String(s.name).trim().toLowerCase() === name.toLowerCase());
      if (!subj) {
        const { data } = await api.post('/subjects', { schoolId, name });
        subj = data;
        await loadSubjects();
      }
      if (attached.some((a) => a.subjectId === subj.id)) { toast.error('That subject is already on this class.'); }
      else { await api.post('/class-subjects', { classId, subjectId: subj.id, semesterId: semesterId || undefined, wholeYear }); loadAttached(); toast.success('Subject added to class'); }
      setNewName('');
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not add subject.');
    } finally { setBusy(false); }
  }
  async function setScope(cs, toWhole) {
    try { await api.post(`/class-subjects/${cs.id}/scope`, { wholeYear: toWhole, semesterId }); toast.success(toWhole ? `${cs.subjectName} is now shared by the whole year` : `${cs.subjectName} is now for ${semester?.name} only`); loadAttached(); }
    catch (e) { toast.error(e?.response?.data?.error || 'Could not change.'); }
  }
  async function shareAll() {
    if (!(await confirmDialog({ title: 'Share all subjects with the whole year?', message: `Every subject set only for ${semester?.name} becomes the same for all semesters of the year (one setup — teacher, components, weight). Grades stay per semester.`, confirmLabel: 'Share all' }))) return;
    try { const { data } = await api.post('/class-subjects/share-year', { classId, semesterId }); toast.success(`${data.shared} subject(s) now whole-year`); if (data.skipped?.length) toast.error(data.skipped.join(' · ')); loadAttached(); }
    catch (e) { toast.error(e?.response?.data?.error || 'Could not share.'); }
  }
  async function detach(id) { if (await confirmDialog({ message: 'Remove this subject from the class?' })) { await api.delete(`/class-subjects/${id}`); loadAttached(); } }
  async function override(cs, patch) {
    try { await api.patch(`/class-subjects/${cs.id}`, patch); loadAttached(); }
    catch { toast.error('Could not update override.'); }
  }

  const available = subjects.filter((s) => !attached.some((a) => a.subjectId === s.id));

  return (
    <div className="glass-card p-4 fade-up" style={{ borderRadius: 18 }}>
      <h3 className="font-serif text-ink text-lg mb-1">📚 Subjects &amp; Grading — by Class / Level</h3>
      <p className="text-xs mb-3" style={{ color: 'var(--muted)' }}>
        <strong>Step 1:</strong> pick a class/level. <strong>Step 2:</strong> add its subjects.
        <strong> Step 3:</strong> set each subject's <strong>scale, pass mark, weight, Required to pass,
        grade components</strong> and link a <strong>📘 curriculum</strong> — everything is specific to the chosen class.
        A subject marked <strong>Required to pass</strong> blocks promotion when a student fails it.
      </p>

      {/* No classes at this school → the picker would be empty, so guide the user. */}
      {classes.length === 0 ? (
        <div className="p-3 rounded-xl text-sm" style={{ background: 'rgba(210,150,20,0.1)', color: '#9a6a00' }}>
          This school has no class/levels yet. Add one in <strong>Database → Schools</strong> (open the school, add a level),
          then come back here to configure its subjects.
        </div>
      ) : (
      <>
      {/* Semester — every semester has its own subjects, teachers and components. */}
      {semesters.length > 0 && (
        <div className="flex gap-2 flex-wrap items-center mb-2">
          <SemesterPill semesters={semesters} value={semesterId} onChange={setSemesterId} />
          <span className="text-xs" style={{ color: semLocked ? 'var(--danger)' : 'var(--muted)' }}>
            {semester ? `Subjects for ${semester.name} (${semesterRange(semester)})${semLocked ? ' — finalized, read-only' : ''}` : 'Pick a semester'}
          </span>
        </div>
      )}
      {/* STEP 1 — pick the class/level. */}
      <div className="flex gap-2 flex-wrap items-center mb-1">
        <span className="text-xs font-black uppercase" style={{ color: 'var(--muted)' }}>Class / Level</span>
        <select className={inp} style={{ ...st, minWidth: 180 }} value={classId} onChange={(e) => { setClassId(e.target.value); setPick(''); setNewName(''); }}>
          <option value="">Select class / level…</option>
          {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>

      {!classId && <p className="text-sm mt-2" style={{ color: 'var(--muted)' }}>👆 Select a class / level above to add and configure its subjects.</p>}

      {/* Copy from another semester (handy at the start of a new semester). */}
      {classId && !semLocked && semesters.length > 1 && (
        <div className="flex gap-2 flex-wrap items-center mt-2 p-2 rounded-xl text-xs" style={{ background: '#f4f8fc', border: '1px solid #d6e6f3' }}>
          <span>{attached.length ? 'Copy more subjects from' : 'No subjects yet for this semester — copy them from'}</span>
          {semesters.filter((x) => x.id !== semesterId).length === 1 ? (
            <strong>{(() => { const x = semesters.find((y) => y.id !== semesterId); return `${x.yearName} · ${x.name}`; })()}</strong>
          ) : (
            <select className={inp} style={st} value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)} title="Pick the semester to copy from (earlier years are listed too)">
              {semesters.filter((x) => x.id !== semesterId).map((x) => <option key={x.id} value={x.id}>{x.yearName} · {x.name}</option>)}
            </select>
          )}
          <button onClick={copySubjects} className="pill-btn text-xs">⧉ Copy subjects</button>
        </div>
      )}
      {semLocked && classId && <p className="text-xs mt-2" style={{ color: '#555' }}>🔒 This semester is finalized — its subjects are read-only.</p>}

      {/* STEP 2 — add subjects to the chosen class (existing OR a new name). */}
      {classId && !semLocked && semesters.length > 0 && (
        <div className="flex gap-3 flex-wrap items-center mt-2 text-xs">
          <span className="font-bold text-ink">New subjects are:</span>
          <label className="flex items-center gap-1 cursor-pointer"><input type="radio" checked={wholeYear} onChange={() => setWholeYear(true)} /> 📅 Shared by the whole year (all semesters)</label>
          <label className="flex items-center gap-1 cursor-pointer"><input type="radio" checked={!wholeYear} onChange={() => setWholeYear(false)} /> Only for {semester?.name || 'this semester'}</label>
          {attached.some((x) => x.semesterId) && <button onClick={shareAll} className="pill-btn text-xs ml-auto">📅 Share all with the whole year</button>}
        </div>
      )}
      {classId && semesters.length > 1 && <ScopeHelp />}
      {classId && !semLocked && (
        <div className="flex gap-2 flex-wrap items-end mt-2 mb-3 p-2 rounded-xl" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">Add existing subject</span>
            <span className="flex gap-1">
              <select className={inp} style={st} value={pick} onChange={(e) => setPick(e.target.value)}>
                <option value="">Choose…</option>
                {available.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <button onClick={attach} disabled={!pick} className="pill-btn text-sm" style={{ opacity: pick ? 1 : 0.5 }}>Attach</button>
            </span>
          </label>
          <span className="text-xs self-center pb-2" style={{ color: 'var(--muted)' }}>or</span>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">Add a new subject</span>
            <span className="flex gap-1">
              <input className={inp} style={{ ...st, minWidth: 150 }} placeholder="e.g. Mathematics" value={newName}
                onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addNewAndAttach(); } }} />
              <button onClick={addNewAndAttach} disabled={busy || !newName.trim()} className="pill-btn pill-btn-primary text-sm" style={{ opacity: (busy || !newName.trim()) ? 0.5 : 1 }}>+ Add</button>
            </span>
          </label>
        </div>
      )}

      {classId && (attached.length === 0 ? (
        <p className="text-sm" style={{ color: 'var(--muted)' }}>No subjects on this class/level yet — add one above.</p>
      ) : (
        <div className="grid gap-1.5">
          <WeightHelp attached={attached} />
          <div className="flex gap-2 text-xs font-bold px-2" style={{ color: 'var(--muted)' }}>
            <span className="flex-1">Subject</span><span style={{ width: 90 }} title="Minimum score to pass this subject">Pass</span><span style={{ width: 80 }} title="How much this subject counts in the year average compared with the other subjects">Weight ⓘ</span><span style={{ width: 130 }}>Required to pass</span><span style={{ width: 24 }}></span>
          </div>
          {attached.map((cs) => (
            <div key={cs.id} className="rounded-lg border p-2 bg-white text-sm" style={{ borderColor: 'var(--line)' }}>
              <div className="flex items-center gap-2">
                <span className="flex-1"><strong>{cs.subjectName}</strong>
                  {semesters.length > 0 && (
                    <span className="ml-2 text-xs">
                      <span className="badge" style={{ background: cs.semesterId ? '#fff8e1' : '#e8f4ec', color: cs.semesterId ? '#8a6400' : '#1a7f4b' }}>
                        {cs.semesterId ? `${semester?.name || 'This semester'} only` : '📅 Whole year'}
                      </span>
                      {!semLocked && <button onClick={() => setScope(cs, !!cs.semesterId)} className="ml-1 font-bold" style={{ color: 'var(--sky)', border: 'none', background: 'none', cursor: 'pointer' }}>{cs.semesterId ? 'Share with whole year' : 'Make this semester only'}</button>}
                    </span>
                  )}
                </span>
                <input type="number" className={inp} style={{ ...st, width: 90 }} defaultValue={cs.effective.passThreshold}
                  title="Per-class pass (blank override = subject default)"
                  onBlur={(e) => override(cs, { passThreshold: e.target.value === '' ? null : Number(e.target.value) })} />
                <span className="flex flex-col" style={{ width: 80 }}>
                  <input type="number" step="0.5" min="0" className={inp} style={{ ...st, width: 80 }} defaultValue={cs.effective.weight}
                    title="How much this subject counts in the year average compared with the other subjects"
                    onBlur={(e) => override(cs, { weight: e.target.value === '' ? null : Number(e.target.value) })} />
                  <span className="text-[11px] mt-0.5 text-center" style={{ color: 'var(--muted)' }}>{weightShare(cs, attached)}% of avg</span>
                </span>
                <label className="flex items-center gap-1 text-xs" style={{ width: 130 }} title="When checked, failing this subject blocks the student's promotion.">
                  <input type="checkbox" checked={cs.effective.affectsPromotion} onChange={(e) => override(cs, { affectsPromotion: e.target.checked })} />
                  Required to pass
                </label>
                <button aria-label="Remove" onClick={() => detach(cs.id)} className="text-xs font-bold" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer', width: 24 }}>✕</button>
              </div>
              {/* Per-class SCALE + MAX (Option A: grading decided per class/level). */}
              <div className="flex items-center gap-2 flex-wrap mt-1.5 pl-1">
                <span className="text-xs" style={{ color: 'var(--muted)' }}>Scale:</span>
                <select className={inp} style={st} value={cs.effective.scaleType}
                  onChange={(e) => override(cs, { scaleType: e.target.value })}>
                  {SCALES.map((s) => <option key={s.v} value={s.v}>{s.label}</option>)}
                </select>
                {cs.effective.scaleType === 'points' && (
                  <>
                    <span className="text-xs" style={{ color: 'var(--muted)' }}>Max:</span>
                    <input type="number" min="1" className={inp} style={{ ...st, width: 80 }} defaultValue={cs.effective.maxScore}
                      title="Max points for this class"
                      onBlur={(e) => override(cs, { maxScore: e.target.value === '' ? null : Number(e.target.value) })} />
                  </>
                )}
              </div>
              {/* Curriculum link: pick a document from the library. Assigned
                  teachers then see it on their timetable slot for this subject. */}
              <div className="flex items-center gap-2 flex-wrap mt-1.5 pl-1">
                <span className="text-xs" style={{ color: 'var(--muted)' }}>📘 Curriculum:</span>
                <select className={inp} style={{ ...st, maxWidth: 240 }} value={cs.curriculumId || ''}
                  onChange={(e) => override(cs, { curriculumId: e.target.value || null })}>
                  <option value="">None</option>
                  {curricula.map((cu) => <option key={cu.id} value={cu.id}>{cu.title}</option>)}
                </select>
                {cs.curriculum?.fileUrl && (
                  <a href={cs.curriculum.fileUrl} target="_blank" rel="noreferrer" className="text-xs font-bold" style={{ color: 'var(--flame-deep)' }}>open ↗</a>
                )}
              </div>
              <TeacherAssign classSubjectId={cs.id} teachers={teachers} inp={inp} st={st} />
              <GradeComponents classSubjectId={cs.id} inp={inp} st={st} />
            </div>
          ))}
          <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>Values shown are the effective per-class settings (inherited from the subject unless overridden here).</p>
        </div>
      ))}
      </>
      )}
    </div>
  );
}

// Teachers assigned to teach a class-subject. These are the only non-staff
// users who may enter marks for that subject (server-enforced).
function TeacherAssign({ classSubjectId, teachers, inp, st }) {
  // Schools: one teacher per subject per class. Picking another replaces them.
  const [current, setCurrent] = useState(null);
  const [busy, setBusy] = useState(false);
  function load() {
    api.get('/class-subject-teachers', { params: { classSubjectId } })
      .then((r) => setCurrent((r.data || [])[0] || null)).catch(() => setCurrent(null));
  }
  useEffect(() => { load(); }, [classSubjectId]);
  async function change(teacherId) {
    if (busy) return;
    setBusy(true);
    try {
      if (!teacherId) { if (current) await api.delete(`/class-subject-teachers/${current.id}`); toast.success('Teacher removed'); }
      else { await api.post('/class-subject-teachers', { classSubjectId, teacherId }); toast.success('Teacher assigned'); }
      load();
    } catch (e) { toast.error(e?.response?.data?.error || 'Could not assign.'); }
    finally { setBusy(false); }
  }
  const tName = (t) => t.fullName || t.name;
  const inList = current && teachers.some((t) => t.id === current.teacherId);
  const currentName = current ? (current.teacherName || tName(teachers.find((t) => t.id === current.teacherId) || {}) || 'Teacher') : '';
  const [editing, setEditing] = useState(false);
  if (current && !editing) {
    return (
      <div className="flex items-center gap-2 flex-wrap mt-1.5 pl-1">
        <span className="text-xs" style={{ color: 'var(--muted)' }}>Teacher:</span>
        <span className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold" style={{ background: '#e8f4ec', color: '#1a7f4b', border: '1px solid #b7dcc4' }}>
          ✓ Assigned to {currentName}
          {(() => { const jd = teachers.find((t) => t.id === current?.teacherId)?.joinDate; return jd ? <span className="font-normal" style={{ color: 'var(--muted)' }}>{` · teaching here since ${String(jd).slice(0, 10)}`}</span> : null; })()}
        </span>
        <button type="button" onClick={() => setEditing(true)} className="text-xs font-bold" style={{ color: 'var(--sky)', border: 'none', background: 'none', cursor: 'pointer' }}>Change</button>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2 flex-wrap mt-1.5 pl-1">
      <span className="text-xs" style={{ color: 'var(--muted)' }}>Teacher:</span>
      <select className={inp} style={{ ...st, maxWidth: 220, borderColor: current ? undefined : '#f1c784' }} value={current?.teacherId || ''} disabled={busy}
        onChange={async (e) => { await change(e.target.value); setEditing(false); }}>
        <option value="">— Not assigned —</option>
        {current && !inList && <option value={current.teacherId}>{currentName}</option>}
        {teachers.map((t) => <option key={t.id} value={t.id}>{tName(t)}{t.joinDate ? ` · joined ${String(t.joinDate).slice(0, 10)}` : ''}</option>)}
      </select>
      {current && <button type="button" onClick={() => setEditing(false)} className="text-xs font-bold" style={{ color: 'var(--muted)', border: 'none', background: 'none', cursor: 'pointer' }}>Cancel</button>}
      {!current && <span className="text-xs" style={{ color: '#9a5a00' }}>⚠ needs a teacher</span>}
    </div>
  );
}

// Grade components for a class-subject (exam / quizzes / homework ...). The
// subject's semester score becomes the weighted roll-up of these.
function GradeComponents({ classSubjectId, inp, st }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState('percent');
  const [comps, setComps] = useState([]);
  const [f, setF] = useState({ name: '', weight: '', maxScore: 100, entryMode: 'single', bestN: 3 });
  function load() {
    api.get('/grade-components', { params: { classSubjectId } })
      .then((r) => { setMode(r.data?.weightMode || 'percent'); setComps(r.data?.components || []); })
      .catch(() => { setComps([]); });
  }
  useEffect(() => { if (open) load(); }, [open, classSubjectId]);

  const totalWeight = comps.reduce((a, c) => a + Number(c.weight || 0), 0);
  const weightOk = mode === 'points' ? true : Math.round(totalWeight) === 100;
  const remaining = Math.max(0, Math.round((100 - totalWeight) * 100) / 100);
  const full = mode === 'percent' && remaining <= 0;

  async function setWeightMode(m) {
    setMode(m);
    try { await api.patch(`/class-subjects/${classSubjectId}/weight-mode`, { weightMode: m }); } catch { toast.error('Could not change mode.'); }
  }
  async function add(e) {
    e.preventDefault();
    if (!f.name.trim()) { toast.error('Component name required.'); return; }
    if (mode === 'percent') {
      const w = Number(f.weight);
      if (!(w > 0)) { toast.error('Enter a weight above 0%.'); return; }
      if (w > remaining) { toast.error(`Only ${remaining}% left — the weights can't go over 100%.`); return; }
    }
    try {
      await api.post('/grade-components', { classSubjectId, name: f.name.trim(), weight: Number(f.weight) || 0, maxScore: Number(f.maxScore) || 100, entryMode: f.entryMode, bestN: f.entryMode === 'best' ? Number(f.bestN) || 1 : null, order: comps.length + 1 });
      setF({ name: '', weight: '', maxScore: 100, entryMode: 'single', bestN: 3 }); load();
    } catch (err) { toast.error(err?.response?.data?.error || 'Could not add component.'); }
  }
  async function remove(id) { await api.delete(`/grade-components/${id}`); load(); }

  return (
    <div className="mt-1.5 pl-1">
      <button onClick={() => setOpen((o) => !o)} className="text-xs font-bold" style={{ color: 'var(--sky)', border: 'none', background: 'none', cursor: 'pointer' }}>
        {open ? '▾' : '▸'} Grade components ({comps.length || 'single score'})
      </button>
      {open && (
        <div className="mt-1.5 p-2 rounded-lg" style={{ background: '#fbfdff', border: '1px solid var(--line)' }}>
          <div className="flex items-center gap-2 flex-wrap mb-2">
            <span className="text-xs font-bold text-ink">Weighting</span>
            <select className={inp} style={{ ...st, maxWidth: 170 }} value={mode} onChange={(e) => setWeightMode(e.target.value)}>
              <option value="percent">Percent (weights total 100)</option>
              <option value="points">Points (weights = max points)</option>
            </select>
            {mode === 'percent' && (
              <span className="text-xs" style={{ color: weightOk ? 'var(--good,#1a7f4b)' : 'var(--danger)' }}>
                total {Math.round(totalWeight)}%{weightOk ? ' ✓' : ' (must be 100)'}
              </span>
            )}
            {mode === 'points' && <span className="text-xs" style={{ color: 'var(--muted)' }}>subject total = {Math.round(totalWeight)} pts</span>}
          </div>
          {comps.map((c) => (
            <div key={c.id} className="flex items-center gap-2 text-xs py-0.5">
              <span className="flex-1"><strong>{c.name}</strong> · {mode === 'points' ? `${c.weight} pts` : `${c.weight}%`} · /{c.maxScore}</span>
              <select className="rounded-lg border px-1 py-0.5 text-xs" style={{ borderColor: 'var(--line)' }} value={c.entryMode || 'average'} title="How many values a student gets for this component"
                onChange={async (e) => { try { await api.patch(`/grade-components/${c.id}`, { entryMode: e.target.value, bestN: e.target.value === 'best' ? (c.bestN || 3) : c.bestN }); load(); } catch (err) { toast.error(err?.response?.data?.error || 'Could not save.'); } }}>
                {ENTRY_MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              <button aria-label="Remove" onClick={() => remove(c.id)} style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer', fontWeight: 900 }}>✕</button>
            </div>
          ))}
          {full ? (
            <p className="text-xs mt-1.5 rounded-lg px-2 py-1.5" style={{ background: '#e8f4ec', color: '#1a7f4b' }}>
              Weights reach 100% — no more components can be added. Remove a component (✕) to make room.
            </p>
          ) : (
          <form onSubmit={add} className="flex items-end gap-2 flex-wrap mt-1.5">
            <input className={inp} style={{ ...st, width: 120 }} placeholder="e.g. Final Exam" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
            <input type="number" className={inp} style={{ ...st, width: 70 }} placeholder={mode === 'points' ? 'pts' : `≤ ${remaining}%`} max={mode === 'percent' ? remaining : undefined} min="0" value={f.weight} onChange={(e) => setF({ ...f, weight: e.target.value })} />
            <input type="number" className={inp} style={{ ...st, width: 70 }} placeholder="max" value={f.maxScore} onChange={(e) => setF({ ...f, maxScore: e.target.value })} title="Scale each entry is marked on" />
            <select className={inp} style={st} value={f.entryMode} onChange={(e) => setF({ ...f, entryMode: e.target.value })} title="One value per student, or several entries (e.g. quizzes)">
              {ENTRY_MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            {f.entryMode === 'best' && <input type="number" min="1" className={inp} style={{ ...st, width: 56 }} value={f.bestN} onChange={(e) => setF({ ...f, bestN: e.target.value })} title="How many best entries to average" />}
            <button className="pill-btn pill-btn-primary text-xs">+ Add</button>
          </form>
          )}
          <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>With components, the subject score = weighted roll-up; enter the actual marks in Mark Entry.</p>
        </div>
      )}
    </div>
  );
}

// Grade component entry modes: one value (default) or several entries.
const ENTRY_MODES = [
  ['single', 'One value'],
  ['average', 'Several — average'],
  ['best', 'Several — best N'],
  ['latest', 'Several — latest counts'],
];

function scaleLabel(s) {
  if (!s) return '';
  if (s.scaleType === 'points') return `/${s.maxScore}`;
  if (s.scaleType === 'letter') return 'letter';
  return 'percent';
}
function safeParse(s) { try { return JSON.parse(s); } catch { return DEFAULT_BANDS; } }


// Share of the year average carried by one subject = its weight / total weight.
function weightShare(cs, attached) {
  const total = attached.reduce((n, x) => n + Number(x.effective?.weight ?? 1), 0);
  if (!total) return 0;
  return Math.round((Number(cs.effective?.weight ?? 1) / total) * 100);
}

// Plain-language explainer for subject weights, using this class's subjects.
// Explains "Copy subjects" vs "Whole year" vs "This semester only".
function ScopeHelp() {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-lg px-3 py-2 text-xs mt-2" style={{ background: '#f4f8fc', border: '1px solid #d6e6f3', color: 'var(--ink)' }}>
      <button type="button" onClick={() => setOpen((o) => !o)} className="font-bold" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--sky)', padding: 0 }}>
        {open ? '▾ ' : '▸ '}{"Copy subjects or Whole year — what's the difference?"}
      </button>
      {!open && <span style={{ color: 'var(--muted)' }}>{' — whole year = one shared setup; copy = a separate setup you can change.'}</span>}
      {open && (
        <div className="mt-1.5 grid gap-1.5" style={{ lineHeight: 1.5 }}>
          <div className="rounded-md p-2" style={{ background: '#e8f4ec' }}>
            <div className="font-bold" style={{ color: '#1a7f4b' }}>📅 Whole year</div>
            <div>One setup used by every semester of the year: same teacher, same grade components and weights.</div>
            <div>Change it once and every semester sees the change.</div>
            <div>Grades are still entered and finalized separately in each semester.</div>
            <div style={{ color: 'var(--muted)' }}>Best for subjects that stay the same all year.</div>
          </div>
          <div className="rounded-md p-2" style={{ background: '#eef4fb' }}>
            <div className="font-bold" style={{ color: 'var(--sky)' }}>⧉ Copy subjects</div>
            <div>{"Makes a separate copy in this semester of the other semester's subjects (settings, teacher, grade components — no grades)."}</div>
            <div>Each copy can then be changed on its own without touching the original.</div>
            <div style={{ color: 'var(--muted)' }}>Best when this semester starts like the last one but may change (new teacher, other components).</div>
          </div>
          <div className="rounded-md p-2" style={{ background: '#fff8e1' }}>
            <div className="font-bold" style={{ color: '#8a6400' }}>This semester only</div>
            <div>The subject exists only in the selected semester.</div>
            <div>{'"Share with whole year" on one subject turns it into a whole-year subject (it does not copy it). "Make this semester only" turns it back — not possible once it has grades in another semester.'}</div>
          </div>
          <div style={{ color: 'var(--muted)' }}>{"A subject can't be both: if it already exists separately in another semester, keep the separate copies or remove the other one before sharing it with the whole year."}</div>
        </div>
      )}
    </div>
  );
}

function WeightHelp({ attached }) {
  const [open, setOpen] = useState(false);
  const total = attached.reduce((n, x) => n + Number(x.effective?.weight ?? 1), 0);
  const allEqual = attached.every((x) => Number(x.effective?.weight ?? 1) === Number(attached[0]?.effective?.weight ?? 1));
  return (
    <div className="rounded-lg px-3 py-2 text-xs" style={{ background: '#f4f8fc', border: '1px solid #d6e6f3', color: 'var(--ink)' }}>
      <button type="button" onClick={() => setOpen((o) => !o)} className="font-bold" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--sky)', padding: 0 }}>
        {open ? '▾' : '▸'} What does Weight mean?
      </button>
      {!open && (
        <span style={{ color: 'var(--muted)' }}> — {allEqual ? 'all subjects count equally in the year average.' : 'subjects with a higher weight count more in the year average.'}</span>
      )}
      {open && (
        <div className="mt-1.5 space-y-1.5" style={{ lineHeight: 1.5 }}>
          <p><strong>Weight</strong> decides how much each subject counts in the student's <strong>year average</strong> (used in reports and for promotion). It is not a percentage — only how big it is compared with the other subjects matters (2 and 1 = same as 4 and 2).</p>
          <p>Year average = (each subject % × its weight) ÷ total of the weights. Example: English 60% with weight 2 and Art 100% with weight 1 → (60×2 + 100×1) ÷ 3 = <strong>73%</strong>. With equal weights it would be 80%.</p>
          <p>In this class the weights add up to <strong>{Math.round(total * 100) / 100}</strong>:{' '}
            {attached.map((x, i) => (
              <span key={x.id}>{i ? ' · ' : ''}{x.subjectName} {weightShare(x, attached)}%</span>
            ))} of the average.</p>
          <p style={{ color: 'var(--muted)' }}>Separate from weight: <strong>Required to pass</strong> blocks promotion if the student fails that subject, whatever their average.</p>
        </div>
      )}
    </div>
  );
}
