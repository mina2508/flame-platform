import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';

const DAYS = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// For a center course: pick WHICH teacher's sessions the learner joins.
// Teachers come from the course timetable (each teacher's own sessions).
// One teacher → chosen automatically; several → the user must pick; the
// chosen teacher's days/periods are shown underneath.
export default function CourseTeacherPicker({ classId, value, onChange, className = '', style }) {
  const [slots, setSlots] = useState(null);
  useEffect(() => {
    setSlots(null);
    if (!classId) return;
    api.get(`/classes/${classId}/schedule`).then((r) => setSlots(Array.isArray(r.data) ? r.data : [])).catch(() => setSlots([]));
  }, [classId]);

  const teachers = [];
  for (const s of slots || []) if (s.teacherId && !teachers.some((t) => t.id === s.teacherId)) teachers.push({ id: s.teacherId, name: s.teacherName || 'Teacher' });

  // Auto-pick the only teacher; clear a teacher that isn't on this course.
  useEffect(() => {
    if (slots === null) return;
    if (teachers.length === 1 && value !== teachers[0].id) onChange(teachers[0].id);
    else if (value && !teachers.some((t) => t.id === value)) onChange('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slots]);

  if (!classId || slots === null) return null;
  if (!teachers.length) {
    return <p className="text-xs w-full" style={{ color: '#9a5a00' }}>⚠ This course has no timetable sessions yet — the learner will join it without a teacher.</p>;
  }
  const mine = (slots || []).filter((s) => s.teacherId === value);
  return (
    <div className="flex flex-col gap-1 w-full">
      {teachers.length > 1 ? (
        <select value={value || ''} onChange={(e) => onChange(e.target.value)} className={className} style={style}>
          <option value="">Teacher * (this course has {teachers.length})</option>
          {teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      ) : (
        <span className="text-xs" style={{ color: 'var(--muted)' }}>Teacher: <strong style={{ color: 'var(--ink)' }}>{teachers[0].name}</strong></span>
      )}
      {mine.length > 0 && (
        <span className="text-xs" style={{ color: 'var(--muted)' }}>
          🗓️ Sessions: {mine.map((s) => `${DAYS[s.day]} · period ${s.period}${s.startTime ? ` (${s.startTime}${s.endTime ? `–${s.endTime}` : ''})` : ''}`).join(', ')}
        </span>
      )}
    </div>
  );
}

// True when the course needs a teacher choice (several teachers) and none is picked.
export async function needsTeacherChoice(classId, teacherId) {
  if (!classId || teacherId) return false;
  try {
    const { data } = await api.get(`/classes/${classId}/schedule`);
    return new Set((data || []).map((s) => s.teacherId).filter(Boolean)).size > 1;
  } catch { return false; }
}
