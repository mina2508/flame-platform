import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client.js';
import { toast, confirmDialog } from '../Notify.jsx';

// PromotionsFlow (platform-enhancements-v2 §13). Compute → review → confirm →
// apply. Compute derives exactly one outcome per enrolled student from recorded
// marks (pass / fail / flagged) with NO side effects; the reviewer confirms,
// then apply records one Enrollment result per student. Flagged students are
// shown in a distinct, highlighted group separate from pass/fail (Req 13.6),
// since they need attention before a decision.
export default function PromotionsFlow() {
  const [schools, setSchools] = useState([]);
  const [schoolId, setSchoolId] = useState('');
  const [classes, setClasses] = useState([]);
  const [classId, setClassId] = useState('');
  const [years, setYears] = useState([]);
  const [period, setPeriod] = useState('');
  const [result, setResult] = useState(null); // { outcomes, counts, nextClass }
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  useEffect(() => {
    api.get('/schools', { params: { paged: 0 } }).then((r) => {
      const items = Array.isArray(r.data) ? r.data : (r.data?.items || []);
      setSchools(items); if (items[0]) setSchoolId(items[0].id);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    setClasses([]); setClassId(''); setYears([]); setPeriod(''); setResult(null); setConfirmed(false);
    if (!schoolId) return;
    api.get(`/classes?schoolId=${schoolId}`).then((r) => setClasses(Array.isArray(r.data) ? r.data : (r.data?.items || []))).catch(() => setClasses([]));
    api.get('/school-years', { params: { schoolId } }).then((r) => setYears(r.data || [])).catch(() => setYears([]));
  }, [schoolId]);

  // Any change to the selection invalidates a prior computation.
  useEffect(() => { setResult(null); setConfirmed(false); }, [classId, period]);

  async function compute() {
    if (!classId || !period) { toast.error('Pick a class and a school year.'); return; }
    setLoading(true); setResult(null); setConfirmed(false);
    try {
      const { data } = await api.post('/promotions/compute', { classId, period });
      setResult(data);
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not compute outcomes.');
    } finally {
      setLoading(false);
    }
  }

  async function apply() {
    if (!result) return;
    if (!(await confirmDialog({
      title: 'Apply promotion outcomes',
      message: 'Record the confirmed outcome for every student? This writes one Enrollment result per student and is the final step.',
      confirmLabel: 'Apply',
      danger: true,
    }))) return;
    setApplying(true);
    try {
      const outcomes = result.outcomes.map((o) => ({ studentId: o.studentId, outcome: o.outcome }));
      const { data } = await api.post('/promotions/apply', { classId, period, outcomes });
      toast.success(`Recorded ${data.recorded} result${data.recorded === 1 ? '' : 's'}`);
      // Re-compute so the view reflects the now-applied state.
      compute();
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not apply outcomes.');
    } finally {
      setApplying(false);
    }
  }

  const groups = useMemo(() => {
    const o = result?.outcomes || [];
    return {
      pass: o.filter((x) => x.outcome === 'pass'),
      fail: o.filter((x) => x.outcome === 'fail'),
      flagged: o.filter((x) => x.outcome === 'flagged'),
    };
  }, [result]);

  return (
    <div className="space-y-4">
      <div className="glass-card p-5 fade-up space-y-4" style={{ borderRadius: 20 }}>
        <div>
          <h3 className="font-serif text-ink text-lg">Promotions</h3>
          <p className="text-sm" style={{ color: 'var(--muted)' }}>
            Compute each student's outcome from recorded grades, review (flagged students need attention), confirm, then apply. Computing never changes records.
          </p>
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
            <select className={inp} style={st} value={period} onChange={(e) => setPeriod(e.target.value)} disabled={!years.length}>
              <option value="">{years.length ? 'Select…' : 'No years'}</option>
              {years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
            </select></label>
          <button disabled={loading || !classId || !period} onClick={compute} className="pill-btn pill-btn-primary text-sm" style={{ opacity: loading || !classId || !period ? 0.6 : 1 }}>
            {loading ? 'Computing…' : 'Compute outcomes'}
          </button>
        </div>
      </div>

      {result && (
        <>
          <div className="glass-card p-5 fade-up" style={{ borderRadius: 20 }}>
            <div className="flex items-center gap-6 flex-wrap">
              <span className="badge" style={{ background: '#1a7f4b', color: '#fff' }}>Pass {result.counts?.pass ?? groups.pass.length}</span>
              <span className="badge" style={{ background: 'var(--danger)', color: '#fff' }}>Fail {result.counts?.fail ?? groups.fail.length}</span>
              <span className="badge" style={{ background: '#caa63b', color: '#3a2d00' }}>Flagged {result.counts?.flagged ?? groups.flagged.length}</span>
              <span className="text-sm ml-auto" style={{ color: 'var(--muted)' }}>
                Next grade: <strong>{result.nextClass?.name || 'none (graduates)'}</strong>
              </span>
            </div>
          </div>

          {/* Flagged — shown FIRST and highlighted, separate from pass/fail (Req 13.6). */}
          {groups.flagged.length > 0 && (
            <OutcomeGroup title="⚠️ Flagged — needs attention" color="#caa63b" bg="#fff8e6"
              rows={groups.flagged} note="Incomplete grades. Record missing marks, then re-compute." />
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <OutcomeGroup title="✓ Pass" color="#1a7f4b" rows={groups.pass} />
            <OutcomeGroup title="✗ Fail" color="var(--danger)" rows={groups.fail} note="Blocked by a required-to-pass subject." />
          </div>

          <div className="glass-card p-5 fade-up" style={{ borderRadius: 20 }}>
            <label className="flex items-center gap-2 text-sm mb-3" style={{ color: 'var(--ink)' }}>
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              I've reviewed the computed outcomes (including flagged students) and confirm them.
            </label>
            <button disabled={!confirmed || applying} onClick={apply} className="pill-btn pill-btn-primary" style={{ opacity: !confirmed || applying ? 0.6 : 1 }}>
              {applying ? 'Applying…' : 'Apply confirmed outcomes'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function OutcomeGroup({ title, color, bg, rows, note }) {
  return (
    <div className="glass-card p-4 fade-up" style={{ borderRadius: 18, background: bg || undefined, borderLeft: `4px solid ${color}` }}>
      <div className="flex items-center justify-between mb-2">
        <strong className="text-ink">{title}</strong>
        <span className="text-xs" style={{ color: 'var(--muted)' }}>{rows.length}</span>
      </div>
      {note && <p className="text-xs mb-2" style={{ color: 'var(--muted)' }}>{note}</p>}
      {rows.length === 0 ? (
        <p className="text-xs" style={{ color: 'var(--muted)' }}>None.</p>
      ) : (
        <div className="space-y-1">
          {rows.map((s) => (
            <div key={s.studentId} className="flex items-center justify-between gap-2 p-2 rounded-lg" style={{ background: 'rgba(31,45,61,0.03)' }}>
              <span className="text-sm text-ink">{s.fullName}</span>
              <span className="text-xs" style={{ color: 'var(--muted)' }}>
                {s.accumulativePct != null ? `${s.accumulativePct}%` : '—'}
                {s.blockers?.length ? ` · blocked: ${s.blockers.join(', ')}` : ''}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
