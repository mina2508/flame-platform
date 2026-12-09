// Semester picker for SCHOOL screens (timetables, reports). Loads the school's
// semesters (with status) and defaults to the current one.
import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { FilterPill } from './EntityList.jsx';

const TAG = { current: ' · current', finalized: ' · 🔒 finalized', upcoming: ' · upcoming', ended: ' · ended', undated: ' · no dates' };

export function useSchoolSemesters(schoolId, enabled = true, { allowAll = false } = {}) {
  const [semesters, setSemesters] = useState([]);
  const [semesterId, setSemesterId] = useState('');
  useEffect(() => {
    setSemesters([]); setSemesterId('');
    if (!schoolId || !enabled) return;
    api.get(`/schools/${schoolId}/semesters`).then((r) => {
      const list = r.data?.semesters || [];
      setSemesters(list);
      if (!allowAll) setSemesterId(r.data?.currentId || list.filter((s) => s.status !== 'finalized').slice(-1)[0]?.id || '');
    }).catch(() => setSemesters([]));
  }, [schoolId, enabled, allowAll]);
  const semester = semesters.find((s) => s.id === semesterId) || null;
  return { semesters, semesterId, setSemesterId, semester };
}

export function SemesterPill({ semesters, value, onChange, allLabel }) {
  if (!semesters.length) return null;
  const items = [...semesters].reverse().map((s) => ({ id: s.id, name: `${s.yearName} · ${s.name}${TAG[s.status] || ''}` }));
  return <FilterPill icon="🗓️" label="Semester" items={items} value={value} onChange={onChange} allLabel={allLabel} searchPlaceholder="Type a semester…" emptyLabel="Select…" />;
}

export function semesterRange(s) {
  return s?.startDate ? `${s.startDate} → ${s.endDate}` : '';
}
