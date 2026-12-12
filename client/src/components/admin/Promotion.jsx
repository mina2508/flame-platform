import { useEffect, useState } from 'react';
import { api, cachedGet } from '../../api/client.js';
import { toast, confirmDialog } from '../Notify.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { hasRole } from '../../lib/permissions.js';
import { CountrySelect, FilterPill } from './EntityList.jsx';
import MakeupList from '../MakeupList.jsx';

// Year-end promotion (SCHOOLS). Country + school + year. Every class lists its
// students and their outcome. Passing every "Required to pass" subject moves a
// student to the next level automatically (on the year's end date once all
// semesters are finalized, or with "Run promotion now"). Held students get an
// ADMIN decision: promote anyway, repeat the level, promote with subjects to
// pass next year, or summer make-up exams (dates + teacher per subject).

const STATUS = {
  will_promote: ['Will be promoted', '#eef3f7', 'var(--ink)'],
  will_hold: ['Will be held', '#fff3e0', '#9a5a00'],
  promoted: ['✓ Promoted', '#e8f4ec', '#1a7f4b'],
  promoted_manual: ['✓ Promoted by admin', '#e8f4ec', '#1a7f4b'],
  passed: ['🎓 Completed last level', '#e8f4ec', '#1a7f4b'],
  failed: ['⚠ Held — decision needed', '#fdeee6', '#b4231e'],
  repeating: ['↺ Repeats the level', '#f1f1f1', '#444'],
  conditional: ['➡️ Promoted with conditions', '#eef6ff', '#1d5fa8'],
  summer: ['☀️ Summer make-up', '#fff8e1', '#8a6400'],
};

function DecideModal({ student, cls, year, schoolId, onClose, onDone }) {
  const [decision, setDecision] = useState(year?.history ? 'promote' : 'summer');
  const [teachers, setTeachers] = useState([]);
  const [subjects, setSubjects] = useState(() => (student.failed || []).filter((f) => f.classSubjectId).map((f) => ({ ...f, teacherId: '' })));
  const [f, setF] = useState({ startDate: '', endDate: '', maxScore: 100, note: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get(`/schools/${schoolId}/eligible-teachers`).then((r) => setTeachers(Array.isArray(r.data) ? r.data : (r.data?.items || []))).catch(() => setTeachers([]));
  }, [schoolId]);
  const ALL_OPTIONS = [
    ['summer', '☀️ Summer make-up', 'Stays in this level until the make-up exams are passed; passing all of them promotes automatically.'],
    ['conditional', '➡️ Promote with conditions', `Moves to ${cls.nextClass?.name || 'the next level'} now and must pass the failed subjects during next year.`],
    ['repeat', '↺ Repeat the level', 'Stays in this level for the next year.'],
    ['promote', '✓ Promote anyway', `Moves to ${cls.nextClass?.name || 'the next level'} without conditions.`],
  ];
  // Past year: record the outcome only (promote / repeat); make-ups are for the current year.
  const OPTIONS = year?.history
    ? [['promote', '✓ Record as promoted', 'Saved in the student history; the student stays in their current class.'], ['repeat', '↺ Record as repeated', 'Saved in the student history; the student stays in their current class.']]
    : ALL_OPTIONS;
  const needsMakeups = decision === 'summer' || decision === 'conditional';
  async function submit() {
    if (decision === 'summer' && (!f.startDate || !f.endDate)) { toast.error('Set the summer make-up dates.'); return; }
    if (f.startDate && f.endDate && f.startDate > f.endDate) { toast.error('The end date must be after the start date.'); return; }
    if ((decision === 'promote' || decision === 'conditional') && !cls.nextClass) { toast.error('There is no next level at this school.'); return; }
    setBusy(true);
    try {
      await api.post('/promotion/decide-v2', {
        studentId: student.studentId, schoolYearId: year.id, decision, note: f.note || undefined,
        ...(needsMakeups ? { startDate: f.startDate || null, endDate: f.endDate || null, maxScore: Number(f.maxScore) || 100, subjects: subjects.map((s) => ({ classSubjectId: s.classSubjectId, teacherId: s.teacherId || null })) } : {}),
      });
      toast.success('Decision saved'); onDone();
    } catch (e) { toast.error(e?.response?.data?.error || 'Could not save.'); } finally { setBusy(false); }
  }
  const inp = 'px-2 py-1.5 rounded-lg border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 1000, display: 'grid', placeItems: 'center', padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} className="glass-card p-5" style={{ borderRadius: 20, background: '#fff', maxWidth: 620, width: '100%', maxHeight: '90vh', overflowY: 'auto' }}>
        <h3 className="font-serif text-ink text-xl mb-1">{student.fullName}</h3>
        <p className="text-sm mb-3" style={{ color: 'var(--muted)' }}>{cls.className} · {year.name} · failed: {(student.failed || []).map((x) => x.subject).join(', ') || '—'}</p>
        <div className="grid gap-2 mb-3">
          {OPTIONS.map(([v, label, hint]) => (
            <label key={v} className="flex items-start gap-2 rounded-xl border p-2.5 cursor-pointer" style={{ borderColor: decision === v ? 'var(--flame)' : 'var(--line)', background: decision === v ? '#fff6ef' : '#fff' }}>
              <input type="radio" name="dec" checked={decision === v} onChange={() => setDecision(v)} className="mt-1" />
              <span><strong className="text-sm">{label}</strong><span className="block text-xs" style={{ color: 'var(--muted)' }}>{hint}</span></span>
            </label>
          ))}
        </div>
        {needsMakeups && (
          <div className="rounded-xl p-3 mb-3" style={{ background: '#faf7f3', border: '1px solid var(--line)' }}>
            <p className="text-xs font-bold mb-2">Make-up exams {decision === 'summer' ? '(summer dates required)' : '(dates optional)'}</p>
            <div className="flex gap-2 flex-wrap items-end mb-2">
              <label className="flex flex-col gap-1 text-xs">From<input type="date" className={inp} style={st} value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></label>
              <label className="flex flex-col gap-1 text-xs">To<input type="date" className={inp} style={st} value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></label>
              <label className="flex flex-col gap-1 text-xs">Out of<input type="number" min="1" className={inp} style={{ ...st, width: 80 }} value={f.maxScore} onChange={(e) => setF({ ...f, maxScore: e.target.value })} /></label>
            </div>
            {subjects.map((s, i) => (
              <div key={s.classSubjectId} className="flex items-center gap-2 flex-wrap mb-1.5 text-sm">
                <strong style={{ minWidth: 110 }}>{s.subject}</strong>
                <span className="text-xs" style={{ color: 'var(--muted)' }}>{s.pct != null ? `${s.pct}% (pass ${s.passPct}%)` : ''}</span>
                <select className={inp} style={{ ...st, marginLeft: 'auto' }} value={s.teacherId} onChange={(e) => setSubjects((arr) => arr.map((x, j) => (j === i ? { ...x, teacherId: e.target.value } : x)))}>
                  <option value="">Keep the subject teacher</option>
                  {teachers.map((t) => <option key={t.id} value={t.id}>{t.fullName}{t.position ? ` (${t.position})` : ''}</option>)}
                </select>
              </div>
            ))}
            <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>The pass mark is the subject's pass mark. The teacher enters the grade in My Subjects / My Students.</p>
          </div>
        )}
        <input className={`${inp} w-full mb-3`} style={st} placeholder="Note (optional)" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="pill-btn text-sm">Cancel</button>
          <button onClick={submit} disabled={busy} className="pill-btn pill-btn-primary text-sm">{busy ? 'Saving…' : 'Save decision'}</button>
        </div>
      </div>
    </div>
  );
}

export default function Promotion({ schoolId: fixedSchool = '' } = {}) {
  const { user } = useAuth();
  const isAdmin = hasRole(user?.roles || [], 'admin');
  const qs = new URLSearchParams(window.location.search);
  const [countries, setCountries] = useState([]);
  const [countryId, setCountryId] = useState('');
  const [schools, setSchools] = useState([]);
  const [schoolId, setSchoolId] = useState(fixedSchool || qs.get('school') || '');
  const [yearId, setYearId] = useState('');
  const [data, setData] = useState(null);
  const [filter, setFilter] = useState('');
  const [deciding, setDeciding] = useState(null);
  const [running, setRunning] = useState(false);

  useEffect(() => { cachedGet('/countries').then((c) => setCountries(Array.isArray(c) ? c : [])).catch(() => {}); }, []);
  useEffect(() => {
    if (fixedSchool) return;
    const params = { kind: 'school', paged: 0, scoped: '1' };
    if (countryId) params.countryId = countryId;
    api.get('/schools', { params }).then((r) => {
      const items = Array.isArray(r.data) ? r.data : (r.data?.items || []);
      setSchools(items);
      setSchoolId((cur) => (cur && items.some((x) => x.id === cur) ? cur : (items[0]?.id || '')));
    }).catch(() => setSchools([]));
  }, [countryId]);

  function load() {
    if (!schoolId) { setData(null); return; }
    api.get('/promotion/overview', { params: { schoolId, schoolYearId: yearId || undefined }, latest: 'promotion-overview' })
      .then((r) => { setData(r.data); if (!yearId && r.data?.year) setYearId(r.data.year.id); })
      .catch((e) => { setData(null); toast.error(e?.response?.data?.error || 'Could not load promotion.'); });
  }
  useEffect(() => { setYearId(''); setData(null); }, [schoolId]);
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [schoolId, yearId]);

  async function runNow(force = false) {
    const past = data?.year?.history;
    if (!force && !(await confirmDialog({ title: past ? 'Record results for this past year?' : 'Run promotion now?', message: past ? 'This is a past year: each student\'s result (passed / held) is saved in their history. Nobody changes class — students stay where they are now.' : 'Students who passed every required subject move to the next level. Students who failed are held for your decision.', confirmLabel: past ? 'Record results' : 'Run promotion' }))) return;
    setRunning(true);
    try {
      const { data: res } = await api.post('/promotion/run-school', { schoolId, schoolYearId: data.year.id, force });
      toast.success(res.recordOnly ? `Recorded: ${res.promoted} passed · ${res.held} held · ${res.graduated} completed (nobody moved)` : `Promoted ${res.promoted} · held ${res.held} · completed ${res.graduated}`);
      load();
    } catch (e) {
      if (e?.response?.status === 409 && e.response.data?.canForce) {
        if (await confirmDialog({ title: 'Semesters not finalized', message: `${e.response.data.error} Run promotion anyway?`, confirmLabel: 'Run anyway' })) await runNow(true);
      } else toast.error(e?.response?.data?.error || 'Could not run promotion.');
    } finally { setRunning(false); }
  }

  const y = data?.year;
  const sm = data?.summary || {};
  const CHIPS = [['', 'All'], ['pending', 'Will be promoted'], ['promoted', 'Promoted'], ['held', 'Held'], ['summer', 'Summer make-up'], ['conditional', 'With conditions'], ['repeating', 'Repeating'], ['graduated', 'Completed']];
  const keyOf = (s) => (s.status === 'failed' || s.status === 'will_hold' ? 'held' : s.status === 'promoted' || s.status === 'promoted_manual' ? 'promoted' : s.status === 'passed' ? 'graduated' : s.status === 'will_promote' ? 'pending' : s.status);
  const pill = (active) => ({ borderColor: active ? 'var(--flame, #d8431b)' : 'var(--line)', background: active ? 'rgba(216,67,27,0.08)' : '#fff', color: active ? 'var(--flame, #d8431b)' : 'var(--ink)' });

  return (
    <div className="space-y-4">
      <div className="glass-card p-4 fade-up" style={{ borderRadius: 18 }}>
        <div className="flex items-center gap-2 flex-wrap">
          {!fixedSchool && (<><CountrySelect countries={countries} value={countryId} onChange={setCountryId} />
          <FilterPill icon="🏫" label="School" items={schools} value={schoolId} onChange={setSchoolId} searchPlaceholder="Type a school…" emptyLabel="No schools" /></>)}
          {data?.years?.length > 0 && (
            <FilterPill icon="🗓️" label="Year" items={data.years.map((x) => ({ id: x.id, name: `${x.name}${x.promotedAt ? ' · done' : ''}` }))} value={y?.id || ''} onChange={setYearId} emptyLabel="Select…" />
          )}
          {isAdmin && y && <button onClick={() => runNow(false)} disabled={running} className="pill-btn pill-btn-primary text-sm ml-auto">{running ? 'Running…' : y.history ? '📜 Record results' : '⬆️ Run promotion now'}</button>}
        </div>
        {y && (
          <p className="text-xs mt-2" style={{ color: 'var(--muted)' }}>
            {y.name}: {y.startDate || '?'} → {y.endDate || '?'} ·{' '}
            {y.promotedAt ? `promotion ran ${String(y.promotedAt).slice(0, 10)}` : y.history ? 'past year — results are recorded by hand, nobody changes class' : 'runs automatically after the end date once every semester is finalized'} ·{' '}
            {(data.semesters || []).map((s) => `${s.name}${s.finalizedAt ? ' 🔒' : ''}`).join(', ')}
          </p>
        )}
      </div>

      {schoolId && data && !y && <p className="text-sm" style={{ color: 'var(--muted)' }}>This school has no school years yet — add them in Academics.</p>}

      {y && (
        <div className="flex flex-wrap gap-1.5">
          {CHIPS.map(([k, label]) => {
            const n = k ? (sm[k] || 0) : Object.values(sm).reduce((a, b) => a + b, 0);
            if (k && !n) return null;
            return <button key={k} onClick={() => setFilter(k)} className="rounded-full border px-2.5 py-1 text-xs font-bold" style={pill(filter === k)}>{label} <span style={{ opacity: 0.7 }}>{n}</span></button>;
          })}
        </div>
      )}

      {(data?.classes || []).map((cls) => {
        const list = cls.students.filter((s) => !filter || keyOf(s) === filter);
        if (!list.length) return null;
        return (
          <div key={cls.classId} className="glass-card p-4 fade-up" style={{ borderRadius: 18 }}>
            <h3 className="font-serif text-ink text-lg mb-2">{cls.className} <span className="text-sm" style={{ color: 'var(--muted)' }}>→ {cls.nextClass ? cls.nextClass.name : 'last level'}</span></h3>
            <div className="grid gap-1.5">
              {list.map((s) => {
                const [label, bg, fg] = STATUS[s.status] || [s.status, '#eef3f7', 'var(--ink)'];
                const decidable = isAdmin && ['failed', 'will_hold', 'summer', 'conditional', 'repeating'].includes(s.status) && s.status !== 'will_hold';
                return (
                  <div key={s.studentId} className="rounded-xl border p-2.5 bg-white text-sm" style={{ borderColor: s.status === 'failed' ? '#f3b9a7' : 'var(--line)' }}>
                    <div className="flex items-center gap-2 flex-wrap">
                      <a href={`/student/${s.studentId}`} className="font-bold text-ink">{s.fullName}</a>
                      <span className="text-xs" style={{ color: 'var(--muted)' }}>{s.pct != null ? `${Math.round(s.pct)}%` : 'no grades'}</span>
                      <span className="badge" style={{ background: bg, color: fg }}>{label}</span>
                      {(s.failed || []).length > 0 && <span className="text-xs" style={{ color: '#b4231e' }}>failed: {s.failed.map((f) => f.subject).join(', ')}</span>}
                      {decidable && <button onClick={() => setDeciding({ s, cls })} className="pill-btn text-xs ml-auto">{s.status === 'failed' ? 'Decide…' : 'Change…'}</button>}
                    </div>
                    {(s.makeups || []).length > 0 && (
                      <div className="mt-2"><MakeupList items={s.makeups} canEdit={isAdmin} showStudent={false} onChanged={load} /></div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      {deciding && y && (
        <DecideModal student={deciding.s} cls={deciding.cls} year={y} schoolId={schoolId}
          onClose={() => setDeciding(null)} onDone={() => { setDeciding(null); load(); }} />
      )}
    </div>
  );
}
