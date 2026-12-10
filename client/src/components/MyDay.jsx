import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { hasRole } from '../lib/permissions.js';
import { todayLocal } from '../lib/today.js';

// Home → "Today" for school staff (teacher, principal, resident, priest):
// today's periods (teachers/principals who teach) and one-click shortcuts into
// their school workspace. Admins / viewers / team members don't get it.
const DOW = [7, 1, 2, 3, 4, 5, 6]; // JS getDay() → timetable day (Mon=1 … Sun=7)

export default function MyDay({ roles }) {
  const navigate = useNavigate();
  const staff = !hasRole(roles, 'admin') && ['teacher', 'principal', 'resident', 'priest', 'team_member'].some((r) => hasRole(roles, r));
  const teaches = hasRole(roles, 'teacher') || hasRole(roles, 'principal');
  // Residents / priests / principals look after schools → a per-school overview.
  const overseer = ['resident', 'priest', 'principal', 'team_member'].some((r) => hasRole(roles, r));
  // Team members follow schools read-only: links go to the school page and the report tabs.
  const viewOnly = hasRole(roles, 'team_member') && !['resident', 'priest', 'principal'].some((r) => hasRole(roles, r));
  const [schools, setSchools] = useState(null);
  const [rows, setRows] = useState([]);

  useEffect(() => {
    if (!staff) return;
    if (overseer) api.get('/my/overview', { __noLoader: true, params: { date: todayLocal() } }).then((r) => setSchools(r.data?.schools || [])).catch(() => setSchools([]));
    else api.get('/my/schools', { __noLoader: true }).then((r) => setSchools(r.data?.schools || [])).catch(() => setSchools([]));
    if (teaches) api.get('/my/timetable', { __noLoader: true }).then((r) => setRows(r.data?.rows || [])).catch(() => setRows([]));
  }, [staff, teaches, overseer]);

  const today = DOW[new Date().getDay()];
  const todays = useMemo(() => rows.filter((r) => Number(r.day) === today).sort((a, b) => Number(a.period) - Number(b.period)), [rows, today]);
  if (!staff || !schools) return null;

  const isTeacherOnly = hasRole(roles, 'teacher') && !['principal', 'resident', 'priest'].some((r) => hasRole(roles, r));
  const actions = (s) => {
    const school = (s.kind || 'school') !== 'education_center';
    // A teacher with no subjects/courses here yet has nothing to grade.
    if (isTeacherOnly && s.teachCount === 0) return [];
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
      ) : overseer ? (
        <SchoolsOverview schools={schools} navigate={navigate} viewOnly={viewOnly} />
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
              {isTeacherOnly && s.teachCount === 0 && <span className="text-xs" style={{ color: 'var(--muted)' }}>No subjects assigned to you here yet.</span>}
            </div>
          ))}
          {schools.length > 6 && <button type="button" onClick={() => navigate('/my-schools')} className="pill-btn text-xs justify-self-start">{`All my schools (${schools.length}) →`}</button>}
        </div>
      )}
    </section>
  );
}

// One row per school: students · attendance today · current semester · missing grades.
function SchoolsOverview({ schools, navigate, viewOnly = false }) {
  const schoolLink = (s) => (viewOnly ? `/school/${s.id}` : `/my-school/${s.id}`);
  const missingLink = (s) => (viewOnly ? `/admin?tab=missinggrades&school=${s.id}${s.missingSemesterId ? `&semester=${s.missingSemesterId}` : ''}` : `/my-school/${s.id}?tab=missing${s.missingSemesterId ? `&semester=${s.missingSemesterId}` : ''}`);
  const needs = schools.filter((s) => s.missingGrades || (!s.holiday && s.attendance.total && s.attendance.taken < s.attendance.total)).length;
  const chip = (bg, fg) => ({ background: bg, color: fg, borderRadius: 999, padding: '2px 8px', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' });
  return (
    <div>
      <p className="text-xs font-black uppercase mb-2" style={{ color: 'var(--muted)' }}>
        {`Your schools (${schools.length})${needs ? ` · ${needs} need attention` : ' · all good'}`}
      </p>
      <div className="grid gap-2">
        {schools.map((s) => {
          const att = s.attendance || { taken: 0, total: 0 };
          const attDone = att.total && att.taken >= att.total;
          return (
            <div key={s.id} className="rounded-xl px-3 py-2.5 flex items-center gap-x-3 gap-y-1.5 flex-wrap" style={{ border: '1px solid var(--line)', background: s.missingGrades ? '#fffaf0' : '#fff' }}>
              <button type="button" onClick={() => navigate(schoolLink(s))} className="font-bold text-sm text-ink" style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, textAlign: 'left', minWidth: 160 }}>
                {`${s.isCenter ? '🎓' : '🏫'} ${s.name}`}
                <span className="block text-xs font-normal" style={{ color: 'var(--muted)' }}>{`${s.studentCount} ${s.isCenter ? 'learners' : 'students'}`}</span>
              </button>
              {s.holiday ? <span style={chip('#eef4fb', '#1d5fa8')}>{`🎉 Holiday · ${s.holiday}`}</span>
                : !att.total ? <span style={chip('#f1f1f1', '#777')}>No classes with students</span>
                : <span style={chip(attDone ? '#e8f4ec' : '#fff4e0', attDone ? '#1a7f4b' : '#9a5a00')} title="Classes with attendance taken today">{`🧮 Attendance ${att.taken}/${att.total} classes`}</span>}
              {!s.isCenter && (s.semester
                ? <span style={chip('#f6f1ea', 'var(--ink)')}>{`📅 ${s.semester.name} · ${s.semester.daysLeft} day(s) left`}</span>
                : <span style={chip('#f1f1f1', '#777')}>No current semester</span>)}
              {s.missingGrades > 0 && (
                <button type="button" onClick={() => navigate(missingLink(s))} style={{ ...chip('#fdecec', '#b42318'), border: 'none', cursor: 'pointer' }}>
                  {`⚠️ ${s.missingGrades} missing grade(s)`}
                </button>
              )}
              {viewOnly ? (
              <span className="ml-auto flex gap-1.5 flex-wrap">
                <button type="button" onClick={() => navigate('/admin?tab=attreport')} className="pill-btn text-xs">📊 Attendance report</button>
                <button type="button" onClick={() => navigate('/admin?tab=gradereport')} className="pill-btn text-xs">📈 Grades report</button>
              </span>
              ) : (
              <span className="ml-auto flex gap-1.5 flex-wrap">
                <button type="button" onClick={() => navigate(`/my-school/${s.id}?tab=attendance`)} className="pill-btn text-xs">🧮 Attendance</button>
                <button type="button" onClick={() => navigate(`/my-school/${s.id}?tab=grades`)} className="pill-btn text-xs">✏️ Grades</button>
                <button type="button" onClick={() => navigate(`/my-school/${s.id}?tab=reports`)} className="pill-btn text-xs">📈 Reports</button>
              </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
