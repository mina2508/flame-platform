import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { toast } from '../Notify.jsx';
import RemovedName from '../RemovedName.jsx';

// Center grades report — monthly grades (no school years / semesters).
// Drill down: All → Country → Center → Course → Learner. Averages are shown
// as % so courses with different grade scales compare fairly.
const LEVELS = ['all', 'country', 'school', 'class', 'student'];
const NEXT = { all: 'country', country: 'school', school: 'class', class: 'student' };
const LABEL = { all: 'All', country: 'Country', school: 'Center', class: 'Course', student: 'Learner' };
const ym = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const thisMonth = () => ym(new Date());
const yearStart = () => `${new Date().getFullYear()}-01`;
const pct = (v) => (v == null ? '—' : `${Math.round(v * 10) / 10}%`);

export default function CenterGradesReport() {
  const [crumbs, setCrumbs] = useState([{ level: 'all', id: null, name: 'All' }]);
  const [from, setFrom] = useState(yearStart());
  const [to, setTo] = useState(thisMonth());
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const cur = crumbs[crumbs.length - 1];
  const learnerDetail = cur.level === 'student' && !!cur.id;
  const canDrill = !!NEXT[cur.level] || (cur.level === 'student' && !cur.id);

  useEffect(() => {
    setLoading(true);
    api.get('/grades/report', { params: { level: cur.level, id: cur.id || undefined, from, to } })
      .then((r) => setData(r.data))
      .catch((e) => { toast.error(e.response?.data?.error || 'Could not load the grades report.'); setData(null); })
      .finally(() => setLoading(false));
  }, [crumbs, from, to]); // eslint-disable-line react-hooks/exhaustive-deps

  function drill(row) {
    const next = cur.level === 'student' && !cur.id ? 'student' : NEXT[cur.level];
    if (next) setCrumbs((c) => [...c, { level: next, id: row.id, name: row.name || 'Removed learner' }]);
  }
  const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };
  const btn = (on) => (on
    ? { background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff', border: 'none', cursor: 'pointer' }
    : { background: 'transparent', color: 'var(--ink)', border: '1px solid var(--line)', cursor: 'pointer' });

  return (
    <div className="space-y-4">
      <div className="glass-card p-5 fade-up space-y-4" style={{ borderRadius: 20 }}>
        <div>
          <h3 className="font-serif text-ink text-lg">Center grades report</h3>
          <p className="text-sm" style={{ color: 'var(--muted)' }}>Monthly grades from all countries down to one learner. Averages are % of each course’s grade max.</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          {LEVELS.map((lv) => (
            <button key={lv} type="button" onClick={() => setCrumbs([{ level: lv, id: null, name: LABEL[lv] }])}
              className="px-4 py-2 rounded-xl text-sm font-bold" style={btn(crumbs.length === 1 && cur.level === lv)}>{LABEL[lv]}</button>
          ))}
        </div>
        <div className="flex items-end gap-3 flex-wrap">
          <label className="flex flex-col gap-1"><span className="text-xs font-bold text-ink">From month</span>
            <input type="month" className={inp} style={st} value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="flex flex-col gap-1"><span className="text-xs font-bold text-ink">To month</span>
            <input type="month" className={inp} style={st} value={to} min={from} max={thisMonth()} onChange={(e) => setTo(e.target.value)} /></label>
          <button type="button" className="px-3 py-2 rounded-xl text-sm font-bold" style={btn(from === thisMonth() && to === thisMonth())} onClick={() => { setFrom(thisMonth()); setTo(thisMonth()); }}>This month</button>
          <button type="button" className="px-3 py-2 rounded-xl text-sm font-bold" style={btn(from === yearStart() && to === thisMonth())} onClick={() => { setFrom(yearStart()); setTo(thisMonth()); }}>This year</button>
        </div>
        {crumbs.length > 1 && (
          <div className="flex items-center gap-1 flex-wrap text-sm">
            {crumbs.map((c, i) => (
              <span key={i}>
                {i > 0 && <span style={{ color: 'var(--muted)' }}> › </span>}
                <button type="button" onClick={() => setCrumbs((cc) => cc.slice(0, i + 1))} className="font-bold" style={{ color: i === crumbs.length - 1 ? 'var(--ink)' : 'var(--sky)', background: 'none', border: 'none', cursor: 'pointer' }}>{c.name}</button>
              </span>
            ))}
          </div>
        )}
        {data && (
          <div className="flex gap-2 flex-wrap">
            <span className="badge" style={{ background: 'rgba(31,45,61,0.08)', color: 'var(--ink)' }}>Average {pct(data.averagePct)}</span>
            <span className="badge" style={{ background: '#caa63b', color: '#3a2d00' }}>Gold {data.gold}</span>
            <span className="badge" style={{ background: 'var(--danger)', color: '#fff' }}>Red {data.red}</span>
            <span className="badge" style={{ background: 'rgba(31,45,61,0.08)', color: 'var(--ink)' }}>Graded {data.scored}</span>
          </div>
        )}
      </div>

      <div className="glass-card p-5 fade-up" style={{ borderRadius: 20 }}>
        <h3 className="font-serif text-ink text-lg mb-2">
          {learnerDetail ? 'Monthly grades' : cur.level === 'student' ? 'Learners — pick one to see their months' : `Breakdown by ${LABEL[NEXT[cur.level]] || ''}`}
        </h3>
        {loading ? <p className="text-sm" style={{ color: 'var(--muted)' }}>Loading…</p>
          : !data || !(data.breakdown || []).length ? <p className="text-sm" style={{ color: 'var(--muted)' }}>No grades for this range.</p>
          : learnerDetail ? (
            <div className="overflow-x-auto"><table className="text-sm w-full" style={{ borderCollapse: 'collapse' }}>
              <thead><tr style={{ textAlign: 'left', color: 'var(--muted)' }}><th className="p-2">Month</th><th className="p-2">Course</th><th className="p-2">Score</th><th className="p-2">Result</th></tr></thead>
              <tbody>
                {data.breakdown.map((r, i) => (
                  <tr key={i} style={{ borderTop: '1px solid var(--line)' }}>
                    <td className="p-2">{r.period}</td>
                    <td className="p-2">{r.className || ''}</td>
                    <td className="p-2 font-bold">{r.score ?? '—'}{r.score != null ? ` / ${r.scaleMax}` : ''}</td>
                    <td className="p-2">{r.passed == null ? '' : r.passed ? <span className="badge" style={{ background: '#caa63b', color: '#3a2d00' }}>Gold</span> : <span className="badge" style={{ background: 'var(--danger)', color: '#fff' }}>Red</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          ) : (
            <div className="overflow-x-auto"><table className="text-sm w-full" style={{ borderCollapse: 'collapse' }}>
              <thead><tr style={{ textAlign: 'left', color: 'var(--muted)' }}><th className="p-2">Name</th><th className="p-2">Average</th><th className="p-2">Gold</th><th className="p-2">Red</th>{canDrill && <th />}</tr></thead>
              <tbody>
                {data.breakdown.map((r) => (
                  <tr key={r.id || r.name} onClick={() => canDrill && drill(r)} style={{ borderTop: '1px solid var(--line)', cursor: canDrill ? 'pointer' : 'default' }}>
                    <td className="p-2 font-bold" style={{ color: 'var(--ink)' }}>
                      {(cur.level === 'class' || cur.level === 'student') && (r.removed || !r.name) ? <RemovedName name={r.name} removed /> : (r.name || '—')}
                      {r.teacher && <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>{r.teacher}</span>}
                    </td>
                    <td className="p-2">{pct(r.avgPct)}</td>
                    <td className="p-2" style={{ color: '#8a6d00' }}>{r.gold}</td>
                    <td className="p-2" style={{ color: 'var(--danger)' }}>{r.red}</td>
                    {canDrill && <td className="p-2" style={{ color: 'var(--flame)' }}>›</td>}
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
      </div>
    </div>
  );
}
