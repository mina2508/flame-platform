// Shared "academics" view of one class: subject cards (teacher, scale, pass,
// weight, required to pass, curriculum, grade components, periods per week)
// and a weekly timetable grid. Used on the class details page and in the
// School → Class Overview screen. Input: the /api/details/class/:id payload.
import { fileUrl } from '../../api/client.js';

const DAY_SHORT = { 1: 'Mon', 2: 'Tue', 3: 'Wed', 4: 'Thu', 5: 'Fri', 6: 'Sat', 7: 'Sun' };
const scaleText = (s) => (s.scaleType === 'points' ? `Points /${s.maxScore}` : s.scaleType === 'letter' ? 'Letter' : 'Percent /100');
const norm = (x) => String(x || '').trim().toLowerCase();

export function SubjectCards({ d }) {
  const subjects = d.subjects || [];
  const tt = d.timetable || [];
  const totalW = subjects.reduce((n, s) => n + Number(s.weight ?? 1), 0) || 1;
  if (!subjects.length) {
    return <p className="text-sm" style={{ color: 'var(--muted)' }}>No subjects attached yet. Add them in School → Academics.</p>;
  }
  return (
    <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
      {subjects.map((s) => {
        const periods = tt.filter((r) => norm(r.subject) === norm(s.subjectName)).length;
        const comps = s.components || [];
        return (
          <div key={s.id} className="rounded-xl border p-3 bg-white text-sm" style={{ borderColor: s.teacher ? 'var(--line)' : '#f1c784' }}>
            <div className="flex items-start justify-between gap-2">
              <strong className="text-ink">{s.subjectName}</strong>
              {s.affectsPromotion && <span className="badge" style={{ background: '#fdeee6', color: '#b4231e' }} title="Failing this subject blocks promotion">Required</span>}
            </div>
            <div className="mt-1.5 text-xs">
              {s.teacher
                ? <a href={`/person/${s.teacher.id}`} className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-bold" style={{ background: '#e8f4ec', color: '#1a7f4b' }}>👩‍🏫 {s.teacher.fullName}</a>
                : <span className="inline-flex rounded-full px-2 py-0.5 font-bold" style={{ background: '#fff3e0', color: '#9a5a00' }}>⚠ No teacher</span>}
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 mt-2 text-xs" style={{ color: 'var(--muted)' }}>
              <span>Scale</span><span className="text-ink">{scaleText(s)}</span>
              <span>Pass mark</span><span className="text-ink">{s.passThreshold}</span>
              <span>Weight</span><span className="text-ink">{s.weight} · {Math.round((Number(s.weight ?? 1) / totalW) * 100)}% of avg</span>
              <span>Periods / week</span><span className="text-ink" style={{ color: periods ? undefined : '#9a5a00' }}>{periods || 'none'}</span>
            </div>
            {s.curriculum && (
              <a href={fileUrl(s.curriculum.fileUrl)} target="_blank" rel="noreferrer" className="block mt-2 text-xs font-bold truncate" style={{ color: 'var(--flame-deep)' }}>📘 {s.curriculum.title}</a>
            )}
            {comps.length > 0 && (
              <div className="mt-2 text-xs">
                <span style={{ color: 'var(--muted)' }}>Grade components:</span>{' '}
                {comps.map((cp, i) => (
                  <span key={cp.id}>{i ? ' · ' : ''}{cp.name} {s.weightMode === 'points' ? `${cp.weight} pts` : `${cp.weight}%`}</span>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function TimetableGrid({ d }) {
  const tt = d.timetable || [];
  if (!tt.length) return <p className="text-sm" style={{ color: 'var(--muted)' }}>No timetable yet. Build it in the Timetables tab.</p>;
  const days = [...new Set(tt.map((r) => Number(r.day)))].sort((a, b) => a - b);
  const periods = [...new Set(tt.map((r) => Number(r.period)))].sort((a, b) => a - b);
  const cell = (day, p) => tt.filter((r) => Number(r.day) === day && Number(r.period) === p);
  const timeOf = (p) => { const r = tt.find((x) => Number(x.period) === p && x.startTime); return r ? `${r.startTime}${r.endTime ? `–${r.endTime}` : ''}` : ''; };
  const th = { padding: '6px 8px', fontSize: '.72rem', textTransform: 'uppercase', color: 'var(--muted)', textAlign: 'left', fontWeight: 800 };
  const td = { padding: 4, borderTop: '1px solid var(--line)', verticalAlign: 'top', minWidth: 110 };
  return (
    <div className="overflow-x-auto">
      <table style={{ borderCollapse: 'collapse', width: '100%' }}>
        <thead><tr><th style={th}>Period</th>{days.map((dd) => <th key={dd} style={th}>{DAY_SHORT[dd] || dd}</th>)}</tr></thead>
        <tbody>
          {periods.map((p) => (
            <tr key={p}>
              <td style={{ ...td, padding: '6px 8px', minWidth: 70 }}><strong>P{p}</strong>{timeOf(p) && <div className="text-[11px]" style={{ color: 'var(--muted)' }}>{timeOf(p)}</div>}</td>
              {days.map((dd) => (
                <td key={dd} style={td}>
                  {cell(dd, p).map((r) => (
                    <div key={r.id} className="rounded-lg px-2 py-1 mb-1 text-xs" style={{ background: '#f4f8fc', border: '1px solid #d6e6f3' }}>
                      <div className="font-bold text-ink">{r.subject || '—'}</div>
                      {r.teacherName && (r.teacherId
                        ? <a href={`/person/${r.teacherId}`} style={{ color: 'var(--sky)' }}>{r.teacherName}</a>
                        : <span style={{ color: 'var(--muted)' }}>{r.teacherName}</span>)}
                    </div>
                  ))}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
