// Make-up exams (summer make-up / subjects carried to next year) with inline
// score entry. Used on Promotion, My Subjects, My Students and student pages.
import { useState } from 'react';
import { api } from '../api/client.js';
import { toast } from './Notify.jsx';

const KIND = { summer: '☀️ Summer make-up', carry: '➡️ Carried to next year' };
const STATUS = {
  open: ['Open', '#eef3f7', 'var(--ink)'],
  passed: ['✓ Passed', '#e8f4ec', '#1a7f4b'],
  failed: ['✗ Failed', '#fdeee6', '#b4231e'],
};

function Row({ r, canEdit, onSaved, showStudent }) {
  const [score, setScore] = useState(r.score ?? '');
  const [busy, setBusy] = useState(false);
  const today = new Date().toISOString().slice(0, 10);
  const notYet = r.kind === 'summer' && r.startDate && today < r.startDate;
  const [label, bg, fg] = STATUS[r.status] || STATUS.open;
  async function save() {
    if (score === '' || score == null) { toast.error('Enter a score.'); return; }
    if (Number(score) < 0 || Number(score) > Number(r.maxScore)) { toast.error(`Score must be between 0 and ${r.maxScore}.`); return; }
    setBusy(true);
    try { const { data } = await api.patch(`/remediations/${r.id}`, { score }); toast.success(data.status === 'passed' ? 'Passed ✓' : 'Saved'); onSaved?.(data); }
    catch (e) { toast.error(e?.response?.data?.error || 'Could not save.'); } finally { setBusy(false); }
  }
  return (
    <div className="flex items-center gap-2 flex-wrap rounded-lg border px-2.5 py-2 bg-white text-xs" style={{ borderColor: r.status === 'open' ? '#f1c784' : 'var(--line)' }}>
      {showStudent && <a href={`/student/${r.studentId}`} className="font-bold" style={{ color: 'var(--ink)' }}>{r.studentName}</a>}
      <strong className="text-ink">{r.subjectName}</strong>
      <span style={{ color: 'var(--muted)' }}>{r.fromClassName} · {r.yearName}</span>
      <span className="badge" style={{ background: '#f4f8fc', color: 'var(--ink)' }}>{KIND[r.kind] || r.kind}</span>
      {r.startDate && <span style={{ color: 'var(--muted)' }}>{r.startDate} → {r.endDate}</span>}
      <span style={{ color: 'var(--muted)' }}>👩‍🏫 {r.teacherName || 'no teacher'}</span>
      <span style={{ color: 'var(--muted)' }}>pass {r.passMark}/{r.maxScore}</span>
      <span className="badge" style={{ background: bg, color: fg }}>{label}{r.score != null ? ` · ${r.score}/${r.maxScore}` : ''}</span>
      {canEdit && (
        <span className="ml-auto flex items-center gap-1.5">
          {notYet ? <span style={{ color: 'var(--muted)' }}>opens {r.startDate}</span> : (
            <>
              <input type="number" min="0" max={r.maxScore} value={score} onChange={(e) => setScore(e.target.value)}
                className="px-2 py-1 rounded-lg border text-xs outline-none" style={{ borderColor: 'var(--line)', width: 80 }} placeholder={`out of ${r.maxScore}`} />
              <button onClick={save} disabled={busy} className="pill-btn pill-btn-primary text-xs">{busy ? '…' : 'Save'}</button>
            </>
          )}
        </span>
      )}
    </div>
  );
}

export default function MakeupList({ items = [], canEdit = false, onChanged, showStudent = true, empty = 'No make-up exams.' }) {
  if (!items.length) return <p className="text-xs" style={{ color: 'var(--muted)' }}>{empty}</p>;
  return (
    <div className="grid gap-1.5">
      {items.map((r) => <Row key={r.id} r={r} canEdit={typeof canEdit === 'function' ? canEdit(r) : canEdit} onSaved={onChanged} showStudent={showStudent} />)}
    </div>
  );
}
