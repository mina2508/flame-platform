import { useMemo } from 'react';

// TimetableView (platform-enhancements-v2 §14). A read-only presentation of a
// timetable as a day×period grid: columns are the days present in the data and
// rows are the periods. Each assigned slot shows its subject and teacher
// (Req 14.1, 14.2). When there are no slots at all, an empty-state message is
// shown instead of a blank grid (Req 14.3).
//
// `rows` is an array of timetable slots shaped like the API/detail rows:
//   { id?, day, period, subject, teacherName?, teacherId?, dayName? }
// The component derives the set of days and periods from the data, so it works
// for any school/center timetable regardless of how many periods exist.

const DAY_NAMES = {
  1: 'Monday', 2: 'Tuesday', 3: 'Wednesday', 4: 'Thursday',
  5: 'Friday', 6: 'Saturday', 7: 'Sunday',
};

// Build a lookup keyed by `${day}|${period}` → slot, plus the sorted sets of
// days and periods that actually appear in the data.
function buildGrid(rows) {
  const slots = (rows || []).filter((r) => r && r.day != null);
  const byCell = new Map();
  const daySet = new Set();
  const periodSet = new Set();
  for (const r of slots) {
    const day = Number(r.day);
    // A slot without a period is treated as period 1 so it still lands in the grid.
    const period = r.period == null || r.period === '' ? 1 : Number(r.period);
    daySet.add(day);
    periodSet.add(period);
    byCell.set(`${day}|${period}`, r);
  }
  const days = [...daySet].sort((a, b) => a - b);
  const periods = [...periodSet].sort((a, b) => a - b);
  return { byCell, days, periods, count: slots.length };
}

export default function TimetableView({ rows = [], title, emptyMessage }) {
  const { byCell, days, periods, count } = useMemo(() => buildGrid(rows), [rows]);

  const th = {
    padding: '8px 10px', fontSize: '0.72rem', textTransform: 'uppercase',
    letterSpacing: '0.04em', color: 'var(--muted)', fontWeight: 800, textAlign: 'left',
    borderBottom: '1px solid var(--line)',
  };
  const td = {
    padding: '8px 10px', fontSize: '0.88rem', color: 'var(--ink)',
    borderTop: '1px solid var(--line)', verticalAlign: 'top',
  };

  // Empty state (Req 14.3): no assigned slots at all.
  if (!count) {
    return (
      <div className="glass-card p-6 fade-up" style={{ borderRadius: 18 }}>
        {title && <h3 className="font-serif text-ink text-lg mb-2">{title}</h3>}
        <p
          className="text-sm text-center py-6"
          style={{ color: 'var(--muted)' }}
          data-testid="timetable-empty"
        >
          {emptyMessage || 'No timetable slots scheduled yet.'}
        </p>
      </div>
    );
  }

  return (
    <div className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
      {title && <h3 className="font-serif text-ink text-lg mb-3">{title}</h3>}
      <div className="overflow-x-auto">
        <table style={{ borderCollapse: 'collapse', width: '100%' }}>
          <thead>
            <tr>
              <th style={{ ...th, minWidth: 72 }}>Period</th>
              {days.map((d) => (
                <th key={d} style={{ ...th, minWidth: 140 }}>{DAY_NAMES[d] || `Day ${d}`}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {periods.map((p) => (
              <tr key={p}>
                <td style={{ ...td, fontWeight: 700, color: 'var(--muted)' }}>P{p}</td>
                {days.map((d) => {
                  const slot = byCell.get(`${d}|${p}`);
                  return (
                    <td key={`${d}-${p}`} style={td}>
                      {slot ? (
                        <div className="flex flex-col gap-0.5" data-testid="timetable-slot">
                          <span className="font-bold text-ink">{slot.subject || '—'}</span>
                          <span className="text-xs" style={{ color: 'var(--muted)' }}>
                            {slot.teacherName || (slot.teacherId ? 'Assigned teacher' : '—')}
                          </span>
                        </div>
                      ) : (
                        <span className="text-xs" style={{ color: 'var(--line)' }}>·</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
