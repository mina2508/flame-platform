import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { hasRole } from '../lib/permissions.js';

// Home → "Today" for school staff (teacher, principal, resident, priest):
// today's periods (teachers/principals who teach) and one-click shortcuts into
// their school workspace. Admins / viewers / team members don't get it.
const DOW = [7, 1, 2, 3, 4, 5, 6]; // JS getDay() → timetable day (Mon=1 … Sun=7)

export default function MyDay({ roles }) {
  const navigate = useNavigate();
  const staff = !hasRole(roles, 'admin') && ['teacher', 'principal', 'resident', 'priest'].some((r) => hasRole(roles, r));
  const teaches = hasRole(roles, 'teacher') || hasRole(roles, 'principal');
  const [schools, setSchools] = useState(null);
  const [rows, setRows] = useState([]);

  useEffect(() => {
    if (!staff) return;
    api.get('/my/schools', { __noLoader: true }).then((r) => setSchools(r.data?.schools || [])).catch(() => setSchools([]));
    if (teaches) api.get('/my/timetable', { __noLoader: true }).then((r) => setRows(r.data?.rows || [])).catch(() => setRows([]));
  }, [staff, teaches]);

  const today = DOW[new Date().getDay()];
  const todays = useMemo(() => rows.filter((r) => Number(r.day) === today).sort((a, b) => Number(a.period) - Number(b.period)), [rows, today]);
  if (!staff || !schools) return null;

  const isTeacherOnly = hasRole(roles, 'teacher') && !['principal', 'resident', 'priest'].some((r) => hasRole(roles, r));
  const actions = (s) => {
    const school = (s.kind || 'school') !== 'education_center';
    return [
      ['attendance', '🧮 Take attendance'],
      ['grades', '✏️ Enter grades'],
      ...(school ? [['missing', '⚠️ Missing grades']] : []),
      ...(school ? [[isTeacherOnly ? 'subjects' : 'classes', isTeacherOnly ? '🗂️ My subjects' : '🏫 Classes']] : []),
    ];
  };

  return (
    <section className="glass-card p-5 fade-up" style={{ borderRadius: 20 }}>
      <div className="flex items-center gap-2 mb-3">
        <span style={{ fontSize: 20 }}>☀️</span>
        <h2 className="font-serif text-ink text-xl">Today</h2>
        <span className="text-xs" style={{ color: 'var(--muted)' }}>{new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
      </div>

      {teaches && (
        <div className="mb-4">
          <p className="text-xs font-black uppercase mb-1.5" style={{ color: 'var(--muted)' }}>Your classes today</p>
          {!todays.length ? (
            <p className="text-sm" style={{ color: 'var(--muted)' }}>No classes on your timetable today.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {todays.map((r) => (
                <span key={r.id} className="rounded-xl px-3 py-1.5 text-sm" style={{ background: '#f6f1ea', border: '1px solid var(--line)' }}>
                  <strong>{`P${r.period}`}</strong>{` · ${r.className || ''} · ${r.subject || ''}`}
                  {r.schoolName && <span className="text-xs" style={{ color: 'var(--muted)' }}>{` · ${r.schoolName}`}</span>}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {!schools.length ? (
        <p className="text-sm" style={{ color: 'var(--muted)' }}>You're not linked to a school yet — ask an admin.</p>
      ) : (
        <div className="grid gap-2">
          {schools.slice(0, 6).map((s) => (
            <div key={s.id} className="flex items-center gap-2 flex-wrap">
              <button type="button" onClick={() => navigate(`/my-school/${s.id}`)} className="font-bold text-sm text-ink" style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, minWidth: 140, textAlign: 'left' }}>
                {`${(s.kind || 'school') === 'education_center' ? '🎓' : '🏫'} ${s.name}`}
              </button>
              {actions(s).map(([tab, label]) => (
                <button key={tab} type="button" onClick={() => navigate(`/my-school/${s.id}?tab=${tab}`)} className="pill-btn text-xs">{label}</button>
              ))}
            </div>
          ))}
          {schools.length > 6 && <button type="button" onClick={() => navigate('/my-schools')} className="pill-btn text-xs justify-self-start">{`All my schools (${schools.length}) →`}</button>}
        </div>
      )}
    </section>
  );
}
