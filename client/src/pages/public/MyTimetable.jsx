import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client.js';

// "My calendar" — the logged-in teacher's own assigned classes/periods across
// all active class timetables at their school(s). Read-only, grouped by day.
const DAY_NAMES = { 1: 'Monday', 2: 'Tuesday', 3: 'Wednesday', 4: 'Thursday', 5: 'Friday', 6: 'Saturday', 7: 'Sunday' };

export default function MyTimetable() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/my/timetable')
      .then((r) => setData(r.data))
      .catch(() => setData({ rows: [], person: null }))
      .finally(() => setLoading(false));
  }, []);

  const byDay = useMemo(() => {
    const m = {};
    for (const r of (data?.rows || [])) { (m[r.day] ||= []).push(r); }
    for (const k of Object.keys(m)) m[k].sort((a, b) => Number(a.period) - Number(b.period));
    return m;
  }, [data]);
  const days = Object.keys(byDay).map(Number).sort((a, b) => a - b);

  const th = { padding: '8px 12px', fontSize: '0.72rem', textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--muted)', fontWeight: 800, textAlign: 'left' };
  const td = { padding: '8px 12px', fontSize: '0.9rem', color: 'var(--ink)', borderTop: '1px solid var(--line)' };

  if (loading) return <div className="flex items-center justify-center py-16"><span className="flame-spinner" /></div>;

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
        <p className="eyebrow">My Calendar</p>
        <h1 className="font-serif text-ink text-2xl mb-1">My timetable</h1>
        <p className="text-sm" style={{ color: 'var(--muted)' }}>
          {data?.person?.fullName ? `${data.person.fullName} — ` : ''}your assigned classes and periods.
        </p>
      </div>

      {!data?.rows?.length ? (
        <div className="glass-card p-6 text-center fade-up" style={{ borderRadius: 20, color: 'var(--muted)' }}>
          You have no timetable slots assigned yet.
        </div>
      ) : (
        days.map((d) => (
          <div key={d} className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
            <h3 className="font-serif text-ink text-lg mb-3">{DAY_NAMES[d] || `Day ${d}`}</h3>
            <div className="overflow-x-auto">
              <table style={{ borderCollapse: 'collapse', width: '100%' }}>
                <thead>
                  <tr>
                    <th style={th}>Period</th>
                    <th style={th}>Class</th>
                    <th style={th}>Subject</th>
                    <th style={th}>School</th>
                  </tr>
                </thead>
                <tbody>
                  {byDay[d].map((r) => (
                    <tr key={r.id}>
                      <td style={td}>P{r.period}</td>
                      <td style={td}>{r.classId ? <a href={`/class/${r.classId}`} style={{ color: 'var(--sky)', fontWeight: 600 }}>{r.className}</a> : (r.className || '—')}</td>
                      <td style={td}>{r.subject}</td>
                      <td style={td}>{r.schoolName || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}
    </div>
  );
}
