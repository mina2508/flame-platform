import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { todayLocal } from '../../lib/today.js';

// Warns, while adding a student, when the joining date falls BEFORE the
// current school year: the student then belongs to past years too, so their
// attendance and grades for those years show up as missing history.
// Schools only — centers have no school years, so nothing is shown.
const cache = new Map();
function loadYears(key, params) {
  if (!cache.has(key)) {
    cache.set(key, api.get('/school-years', { params }).then((r) => (Array.isArray(r.data) ? r.data : [])).catch(() => { cache.delete(key); return []; }));
  }
  return cache.get(key);
}

export default function PastJoinNotice({ schoolId, classId, date }) {
  const [years, setYears] = useState([]);
  useEffect(() => {
    setYears([]);
    if (!schoolId && !classId) return;
    let alive = true;
    const key = schoolId ? `s:${schoolId}` : `c:${classId}`;
    loadYears(key, schoolId ? { schoolId } : { classId }).then((y) => { if (alive) setYears(y); });
    return () => { alive = false; };
  }, [schoolId, classId]);

  const today = todayLocal();
  if (!date || !years.length) return null;
  const d = (v) => String(v || '').slice(0, 10);
  const dated = years.filter((y) => y.startDate && y.endDate);
  const current = dated.find((y) => d(y.startDate) <= today && d(y.endDate) >= today)
    || [...dated].filter((y) => d(y.startDate) <= today).sort((a, b) => d(b.startDate).localeCompare(d(a.startDate)))[0];

  if (date > today) {
    return (
      <div className="w-full rounded-lg px-3 py-2 text-xs" style={{ background: '#eef4fb', border: '1px solid #cfe0f3', color: '#1d5fa8' }}>
        {`📅 Joins on ${date} — they won't be listed in attendance or grades before that day.`}
      </div>
    );
  }
  if (!current || date >= d(current.startDate)) return null;

  const past = dated
    .filter((y) => d(y.startDate) < d(current.startDate) && d(y.endDate) >= date)
    .sort((a, b) => d(a.startDate).localeCompare(d(b.startDate)));
  return (
    <div className="w-full rounded-lg px-3 py-2 text-xs" style={{ background: '#fff4e0', border: '1px solid #f3d29a', color: '#7a4a00', lineHeight: 1.5 }}>
      <div className="font-bold">{`⚠️ Joining date is before the current school year (${current.name}, from ${d(current.startDate)}).`}</div>
      {past.length ? (
        <>
          <div>{`This student will also be part of ${past.map((y) => y.name).join(', ')} — their attendance and grades there will show as ⚠️ Missing history until they are filled in.`}</div>
          <div style={{ color: '#9a6a20' }}>For a past year they are placed one level below their class per year by default; you can change it on the student's page (Semester history).</div>
        </>
      ) : (
        <div>No earlier school year is set up for that time, so no history will be asked for. Add that year in Academics if you want to record it.</div>
      )}
    </div>
  );
}
