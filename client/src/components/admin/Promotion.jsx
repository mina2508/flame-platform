import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client.js';
import { toast, confirmDialog } from '../Notify.jsx';

// Year-end promotion (SCHOOLS). Pick school → class grade → school year, then
// preview each student's weighted accumulative % and decision (promote / hold).
// A failed promotion-stopper subject blocks auto-promotion; non-stoppers don't.
// "Run" writes the outcomes; held students get a manual decision (promote/repeat).

export default function Promotion() {
  const [schools, setSchools] = useState([]);
  const [schoolId, setSchoolId] = useState('');
  const [classes, setClasses] = useState([]);
  const [classId, setClassId] = useState('');
  const [years, setYears] = useState([]);
  const [schoolYearId, setYearId] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);

  const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  useEffect(() => {
    api.get('/schools', { params: { paged: 0 } }).then((r) => {
      const items = Array.isArray(r.data) ? r.data : (r.data?.items || []);
      setSchools(items); if (items[0] && !schoolId) setSchoolId(items[0].id);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    setClasses([]); setClassId(''); setYears([]); setYearId(''); setData(null);
    if (!schoolId) return;
    api.get(`/classes?schoolId=${schoolId}`).then((r) => setClasses(Array.isArray(r.data) ? r.data : (r.data?.items || []))).catch(() => setClasses([]));
    api.get('/school-years', { params: { schoolId } }).then((r) => setYears(r.data || [])).catch(() => setYears([]));
  }, [schoolId]);

  useEffect(() => { if (classId && schoolYearId) preview(); else setData(null); /* eslint-disable-next-line */ }, [classId, schoolYearId]);

  async function preview() {
    setLoading(true); setData(null);
    try {
      const { data } = await api.get('/promotion/preview', { params: { classId, schoolYearId } });
      setData(data);
    } catch (e) { toast.error(e.response?.data?.error || 'Could not load preview.'); }
    finally { setLoading(false); }
  }

  async function run(apply) {
    const msg = apply
      ? 'Apply promotions now? Passing students move to the next grade; failing students are held for a manual decision. This updates records.'
      : 'Record outcomes without moving students yet?';
    if (!(await confirmDialog({ title: apply ? 'Run & apply promotion' : 'Record outcomes', message: msg, confirmLabel: apply ? 'Apply' : 'Record', danger: apply }))) return;
    setRunning(true);
    try {
      const { data } = await api.post('/promotion/run', { classId, schoolYearId, apply });
      toast.success(`${data.promoted} promoted · ${data.held} held`);
      preview();
    } catch (e) { toast.error(e.response?.data?.error || 'Could not run promotion.'); }
    finally { setRunning(false); }
  }

  async function decide(studentId, decision) {
    let toClassId = null;
    if (decision === 'promote') {
      if (!data?.nextClass) { toast.error('No next grade defined (set class level numbers).'); return; }
      toClassId = data.nextClass.id;
    }
    try {
      await api.post('/promotion/decide', { studentId, schoolYearId, decision, toClassId });
      toast.success(decision === 'promote' ? 'Promoted' : 'Kept to repeat');
      preview();
    } catch (e) { toast.error(e.response?.data?.error || 'Could not save decision.'); }
  }

  const held = useMemo(() => (data?.students || []).filter((s) => s.decision === 'hold'), [data]);

  return (
    <div className="space-y-4">
      <div className="glass-card p-5 fade-up space-y-4" style={{ borderRadius: 20 }}>
        <div>
          <h3 className="font-serif text-ink text-lg">Year-end promotion</h3>
          <p className="text-sm" style={{ color: 'var(--muted)' }}>A student is promoted only if they pass every <strong>Required to pass</strong> subject. Failing one blocks promotion; failing other subjects is shown but doesn't block. Held students get a manual decision.</p>
        </div>
        <div className="flex items-end gap-3 flex-wrap">
          <label className="flex flex-col gap-1"><span className="text-xs font-bold text-ink">School</span>
            <select className={inp} style={st} value={schoolId} onChange={(e) => setSchoolId(e.target.value)}>
              {schools.length === 0 && <option value="">No schools</option>}
              {schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></label>
          <label className="flex flex-col gap-1"><span className="text-xs font-bold text-ink">Class Grade</span>
            <select className={inp} style={st} value={classId} onChange={(e) => setClassId(e.target.value)} disabled={!classes.length}>
              <option value="">{classes.length ? 'Select…' : 'No classes'}</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></label>
          <label className="flex flex-col gap-1"><span className="text-xs font-bold text-ink">School Year</span>
            <select className={inp} style={st} value={schoolYearId} onChange={(e) => setYearId(e.target.value)} disabled={!years.length}>
              <option value="">{years.length ? 'Select…' : 'No years'}</option>
              {years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
            </select></label>
        </div>
      </div>

      {loading && <div className="glass-card p-5" style={{ borderRadius: 20, color: 'var(--muted)' }}>Loading…</div>}

      {data && !loading && (
        <div className="glass-card p-5 fade-up space-y-3" style={{ borderRadius: 20 }}>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="font-serif text-ink text-lg">
              Preview — next grade: <span style={{ color: 'var(--sky)' }}>{data.nextClass?.name || 'none (highest level → graduate)'}</span>
            </h3>
            <div className="flex gap-2">
              <button disabled={running} onClick={() => run(false)} className="pill-btn text-sm">Record outcomes</button>
              <button disabled={running} onClick={() => run(true)} className="pill-btn pill-btn-primary text-sm">Run &amp; apply</button>
            </div>
          </div>
          {data.students.length === 0 ? <p className="text-sm" style={{ color: 'var(--muted)' }}>No students in this class grade.</p> : (
            <div className="grid gap-1.5">
              {data.students.map((s) => (
                <div key={s.studentId} className="rounded-lg border p-2 bg-white text-sm" style={{ borderColor: s.decision === 'hold' ? 'var(--danger)' : 'var(--line)' }}>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="flex-1"><strong>{s.fullName}</strong>
                      <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>accumulative {s.accumulativePct != null ? `${s.accumulativePct}%` : '—'}</span>
                    </span>
                    {s.decision === 'promote'
                      ? <span className="badge badge-good" style={{ background: '#1a7f4b', color: '#fff' }}>✓ Promote</span>
                      : <span className="badge" style={{ background: 'var(--danger)', color: '#fff' }}>Hold</span>}
                  </div>
                  {s.blockers.length > 0 && (
                    <div className="text-xs mt-1" style={{ color: 'var(--danger)' }}>
                      Blocked by (required-to-pass fails): <strong>{s.blockers.join(', ')}</strong>
                    </div>
                  )}
                  {s.decision === 'hold' && (
                    <div className="flex gap-2 mt-1.5">
                      <button onClick={() => decide(s.studentId, 'promote')} className="text-xs font-bold" style={{ color: 'var(--sky)', border: 'none', background: 'none', cursor: 'pointer' }}>Promote anyway</button>
                      <button onClick={() => decide(s.studentId, 'repeat')} className="text-xs font-bold" style={{ color: 'var(--muted)', border: 'none', background: 'none', cursor: 'pointer' }}>Keep to repeat</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          {held.length > 0 && <p className="text-xs" style={{ color: 'var(--muted)' }}>{held.length} student(s) held — use the per-student actions, or "Run &amp; apply" then decide.</p>}
        </div>
      )}
    </div>
  );
}
