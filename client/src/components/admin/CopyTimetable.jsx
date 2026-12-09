// Schools: copy class timetables from the previous semester into the chosen
// one — only for classes whose subjects are the same in both semesters.
import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { toast, confirmDialog } from '../Notify.jsx';

export default function CopyTimetable({ schoolId, semesters, semesterId, onCopied }) {
  const idx = semesters.findIndex((s) => s.id === semesterId);
  const from = idx > 0 ? semesters[idx - 1] : null;
  const to = idx >= 0 ? semesters[idx] : null;
  const [plan, setPlan] = useState(null);
  const [picked, setPicked] = useState({});
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  function load() {
    if (!schoolId || !from || !to) { setPlan(null); return; }
    api.get('/timetables/copy-check', { params: { schoolId, fromSemesterId: from.id, toSemesterId: to.id } })
      .then((r) => { const cls = r.data?.classes || []; setPlan(cls); setPicked(Object.fromEntries(cls.filter((x) => x.canCopy).map((x) => [x.classId, true]))); })
      .catch(() => setPlan(null));
  }
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [schoolId, from?.id, to?.id]);

  if (!from || !to || to.status === 'finalized' || !plan) return null;
  const relevant = plan.filter((x) => x.periods > 0);
  if (!relevant.length) return null;
  const ready = relevant.filter((x) => x.canCopy);
  const chosen = ready.filter((x) => picked[x.classId]).map((x) => x.classId);

  async function copy() {
    if (!chosen.length) return;
    if (!(await confirmDialog({ title: `Copy timetables into ${to.name}?`, message: `${chosen.length} class(es) get the same weekly slots as in ${from.name}. You can still change any slot afterwards.`, confirmLabel: 'Copy' }))) return;
    setBusy(true);
    try {
      const { data } = await api.post('/timetables/copy-semester', { schoolId, fromSemesterId: from.id, toSemesterId: to.id, classIds: chosen });
      const done = (data.results || []).filter((r) => r.copied);
      toast.success(`Copied ${done.length} timetable(s)`);
      load(); onCopied?.();
    } catch (e) { toast.error(e?.response?.data?.error || 'Could not copy.'); } finally { setBusy(false); }
  }

  return (
    <div className="rounded-xl p-3 text-sm" style={{ background: '#f4f8fc', border: '1px solid #d6e6f3' }}>
      <button type="button" onClick={() => setOpen((o) => !o)} className="font-bold" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--sky)', padding: 0 }}>
        {open ? '▾' : '▸'} ⧉ Copy timetables from {from.name}
      </button>
      <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>{ready.length} of {relevant.length} class(es) can be copied</span>
      {open && (
        <div className="mt-2 grid gap-1">
          <p className="text-xs" style={{ color: 'var(--muted)' }}>Only classes with the same subjects in both semesters (e.g. whole-year subjects) can be copied. Each slot keeps its day, period and time; the teacher is the subject's teacher in {to.name}.</p>
          {relevant.map((x) => (
            <label key={x.classId} className="flex items-center gap-2 text-xs" style={{ opacity: x.canCopy ? 1 : 0.65 }}>
              <input type="checkbox" disabled={!x.canCopy} checked={!!picked[x.classId]} onChange={(e) => setPicked((m) => ({ ...m, [x.classId]: e.target.checked }))} />
              <strong>{x.className}</strong> <span style={{ color: 'var(--muted)' }}>{x.periods} periods</span>
              {!x.canCopy && <span style={{ color: '#9a5a00' }}>— {x.reason}</span>}
            </label>
          ))}
          <div><button onClick={copy} disabled={busy || !chosen.length} className="pill-btn pill-btn-primary text-xs mt-1">{busy ? 'Copying…' : `Copy ${chosen.length} timetable(s)`}</button></div>
        </div>
      )}
    </div>
  );
}
