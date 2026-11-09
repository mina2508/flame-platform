import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client.js';
import DateField from '../DateField.jsx';
import { toast } from '../Notify.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { enqueue } from '../../lib/offlineQueue.js';

// Student Attendance — marking checklist (spec: student-attendance).
// Flow: School → Date → Class → Period (from the active timetable for that
// weekday) → roster. A roster is a per-student checklist; submitting creates a
// single LOCKED AttendanceSession (one per class+period+date). Once locked the
// roster is read-only. Works offline: submissions queue and sync on reconnect.

const STATUS_OPTS = [
  { v: 'present', label: 'Present', color: 'var(--good, #1a7f4b)' },
  { v: 'absent', label: 'Absent', color: 'var(--danger)' },
  { v: 'late', label: 'Late', color: 'var(--flame)' },
  { v: 'excused', label: 'Excused', color: 'var(--sky)' },
];
const REASON_OPTS = [
  { v: 'sick', label: 'Sick' },
  { v: 'unknown', label: 'Unknown' },
  { v: 'other', label: 'Other' },
];

const todayISO = () => new Date().toISOString().slice(0, 10);
// weekday 1..7 (Mon..Sun) for a 'YYYY-MM-DD' date (UTC-safe, matches server).
function weekday(dateStr) {
  const d = new Date(dateStr + 'T00:00:00Z');
  const js = d.getUTCDay();
  return js === 0 ? 7 : js;
}

export default function AttendanceAdmin() {
  const { user } = useAuth();

  const [schools, setSchools] = useState([]);
  const [schoolId, setSchoolId] = useState('');
  const [date, setDate] = useState(todayISO());
  const [classes, setClasses] = useState([]);
  const [classId, setClassId] = useState('');

  const [ttRows, setTtRows] = useState(null); // rows for this class+day, or null (not loaded), [] (none)
  const [ttLoading, setTtLoading] = useState(false);
  const [period, setPeriod] = useState('');

  const [roster, setRoster] = useState(null); // { locked, session, timetableRow, students }
  const [marks, setMarks] = useState({}); // studentId -> { status, reason, reasonText }
  const [loadingRoster, setLoadingRoster] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  // ── Load schools AND education centers (both take attendance) ──
  useEffect(() => {
    api.get('/schools', { params: { kind: 'all' } }).then((r) => {
      const items = Array.isArray(r.data) ? r.data : (r.data?.items || []);
      setSchools(items);
      if (items[0] && !schoolId) setSchoolId(items[0].id);
    }).catch(() => {});
  }, []);

  // Is the currently selected school an education center? Centers take daily
  // attendance (one session per class per day) with no timetable/period.
  const isCenter = useMemo(
    () => (schools.find((s) => s.id === schoolId)?.kind === 'education_center'),
    [schools, schoolId]
  );

  // ── Load classes when school changes ──
  useEffect(() => {
    setClasses([]); setClassId('');
    if (!schoolId) return;
    api.get(`/classes?schoolId=${schoolId}`)
      .then((r) => setClasses(Array.isArray(r.data) ? r.data : (r.data?.items || [])))
      .catch(() => setClasses([]));
  }, [schoolId]);

  // ── Load the active timetable's rows for this class on this weekday ──
  // Education centers have NO timetable: the class itself is the daily session,
  // so we skip this entirely and load the roster directly.
  useEffect(() => {
    setTtRows(null); setPeriod(''); setRoster(null);
    if (isCenter) return; // centers: no timetable/period step
    if (!schoolId || !classId || !date) return;
    const day = weekday(date);
    setTtLoading(true);
    (async () => {
      try {
        const list = await api.get(`/timetables?schoolId=${schoolId}`).then((r) => r.data || []);
        // Timetables are per (school, class). Pick the active timetable for THIS
        // class; fall back to a legacy school-wide one (classId null/absent).
        const active = list.find((t) => t.active && String(t.classId) === String(classId))
          || list.find((t) => t.active && !t.classId)
          || list.find((t) => t.active)
          || list[0];
        if (!active) { setTtRows([]); return; }
        const full = await api.get(`/timetables/${active.id}`).then((r) => r.data);
        const rows = (full?.rows || [])
          .filter((row) => String(row.classId) === String(classId) && Number(row.day) === day)
          .sort((a, b) => Number(a.period) - Number(b.period));
        setTtRows(rows);
      } catch {
        setTtRows([]);
      } finally {
        setTtLoading(false);
      }
    })();
  }, [schoolId, classId, date, isCenter]);

  // Center flow: once a class + date are picked, load the roster directly
  // (no period). Keyed on classId+date+center.
  useEffect(() => {
    if (!isCenter) return;
    if (classId && date) loadCenterRoster();
    else setRoster(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classId, date, isCenter]);

  const selectedRow = useMemo(
    () => (ttRows || []).find((r) => String(r.period) === String(period)) || null,
    [ttRows, period]
  );

  // ── Load roster once a period is chosen ──
  async function loadRoster() {
    if (!classId || !period || !date) return;
    setLoadingRoster(true); setRoster(null);
    try {
      const { data } = await api.get('/attendance/roster', { params: { classId, period, date } });
      setRoster(data);
      const seed = {};
      for (const s of (data.students || [])) {
        seed[s.studentId] = {
          status: s.status || 'present',
          reason: s.reason || 'sick',
          reasonText: s.reasonText || '',
        };
      }
      setMarks(seed);
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not load the roster.');
      setRoster(null);
    } finally {
      setLoadingRoster(false);
    }
  }

  useEffect(() => {
    if (period) loadRoster();
    else if (!isCenter) setRoster(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period]);

  // Center roster: no period — just class + date.
  async function loadCenterRoster() {
    if (!classId || !date) return;
    setLoadingRoster(true); setRoster(null);
    try {
      const { data } = await api.get('/attendance/roster', { params: { classId, date } });
      setRoster(data);
      const seed = {};
      for (const s of (data.students || [])) {
        seed[s.studentId] = { status: s.status || 'present', reason: s.reason || 'sick', reasonText: s.reasonText || '' };
      }
      setMarks(seed);
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not load the roster.');
      setRoster(null);
    } finally {
      setLoadingRoster(false);
    }
  }

  function setMark(studentId, patch) {
    setMarks((m) => ({ ...m, [studentId]: { ...m[studentId], ...patch } }));
  }

  async function submit() {
    if (!roster || roster.locked) return;
    const row = selectedRow;
    const records = (roster.students || []).map((s) => {
      const m = marks[s.studentId] || { status: 'present' };
      const rec = { studentId: s.studentId, status: m.status };
      if (m.status !== 'present') {
        rec.reason = m.reason || 'sick';
        if (rec.reason === 'other') rec.reasonText = m.reasonText || '';
      }
      return rec;
    });
    const payload = {
      schoolId,
      classId,
      timetableRowId: isCenter ? null : (row?.id || null),
      period: isCenter ? null : Number(period),
      subject: isCenter ? null : (row?.subject || null),
      teacherId: isCenter ? null : (row?.teacherId || null),
      sessionDate: date,
      records,
    };

    // Offline → queue and sync later.
    if (!navigator.onLine) {
      const token = localStorage.getItem('flame_token');
      await enqueue('attendance_session', payload, token, '/attendance/session');
      toast.success('Saved offline — will sync when back online');
      return;
    }

    setSubmitting(true);
    try {
      await api.post('/attendance/session', payload);
      toast.success('Attendance submitted');
      await (isCenter ? loadCenterRoster() : loadRoster()); // reload → now locked
    } catch (e) {
      const status = e.response?.status;
      const serverMsg = e.response?.data?.error;
      if (status === 409) toast.error(serverMsg || 'Attendance already submitted.');
      else toast.error(serverMsg || 'Could not submit attendance.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="glass-card p-5 fade-up space-y-4" style={{ borderRadius: 20 }}>
        <div>
          <h3 className="font-serif text-ink text-lg">Mark attendance</h3>
          <p className="text-sm" style={{ color: 'var(--muted)' }}>
            Pick a school or center, date and class. Schools also pick a period; centers take attendance once per day. Once submitted the roster locks.
          </p>
        </div>

        <div className="flex items-end gap-3 flex-wrap">
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">School</span>
            <select className={inp} style={st} value={schoolId} onChange={(e) => setSchoolId(e.target.value)}>
              {schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">Date</span>
            <DateField value={date} onChange={setDate} max={todayISO()} />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">{isCenter ? 'Course / Level' : 'Class Grade'}</span>
            <select className={inp} style={st} value={classId} onChange={(e) => setClassId(e.target.value)} disabled={!classes.length}>
              <option value="">{classes.length ? (isCenter ? 'Select course…' : 'Select class grade…') : (isCenter ? 'No courses' : 'No class grades')}</option>
              {classes.map((cl) => <option key={cl.id} value={cl.id}>{cl.name}{isCenter && cl.timeSlot ? ` · ${cl.timeSlot}` : ''}</option>)}
            </select>
          </label>

          {!isCenter && (
            <label className="flex flex-col gap-1">
              <span className="text-xs font-bold text-ink">Period</span>
              <select className={inp} style={st} value={period} onChange={(e) => setPeriod(e.target.value)}
                disabled={!classId || !(ttRows && ttRows.length)}>
                <option value="">Select period…</option>
                {(ttRows || []).map((r) => (
                  <option key={`${r.period}-${r.subject}`} value={r.period}>
                    P{r.period} · {r.subject}{r.startTime ? ` (${r.startTime}–${r.endTime})` : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {/* Timetable empty-state messaging (schools only) */}
        {!isCenter && classId && ttLoading && (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>Loading timetable…</p>
        )}
        {!isCenter && classId && !ttLoading && ttRows && ttRows.length === 0 && (
          <div className="p-3 rounded-xl text-sm" style={{ background: 'rgba(210,150,20,0.1)', color: '#9a6a00' }}>
            No timetable periods for this class grade on that weekday. Set up the school timetable first (Timetables tab).
          </div>
        )}
        {isCenter && (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>Education center: attendance is taken once per day for the course — no period needed. Holidays are skipped automatically.</p>
        )}
      </div>

      {/* Roster */}
      {loadingRoster && (
        <div className="glass-card p-5 fade-up" style={{ borderRadius: 20, color: 'var(--muted)' }}>Loading roster…</div>
      )}

      {roster && !loadingRoster && (
        <div className="glass-card p-5 fade-up space-y-3" style={{ borderRadius: 20 }}>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="font-serif text-ink text-lg">
              Roster {selectedRow?.subject ? `· ${selectedRow.subject}` : ''}
            </h3>
            {roster.locked && (
              <span className="badge badge-info" style={{ background: 'var(--sky)', color: '#fff' }}>
                🔒 Locked — submitted{roster.session?.submittedAt ? ` ${String(roster.session.submittedAt).slice(0, 16).replace('T', ' ')}` : ''}
              </span>
            )}
          </div>

          {(roster.students || []).length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--muted)' }}>No students in this class grade.</p>
          ) : roster.locked ? (
            <LockedList students={roster.students} />
          ) : (
            <div className="space-y-2">
              {roster.students.map((s) => {
                const m = marks[s.studentId] || { status: 'present' };
                return (
                  <div key={s.studentId} className="p-3 rounded-xl" style={{ background: 'rgba(31,45,61,0.03)' }}>
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-sm font-bold text-ink">{s.fullName}</span>
                      <div className="flex gap-1 flex-wrap">
                        {STATUS_OPTS.map((o) => {
                          const on = m.status === o.v;
                          return (
                            <button key={o.v} type="button" onClick={() => setMark(s.studentId, { status: o.v })}
                              className="px-3 py-1 rounded-full text-xs font-bold"
                              style={{
                                cursor: 'pointer', border: `1px solid ${on ? o.color : 'var(--line)'}`,
                                background: on ? o.color : 'transparent', color: on ? '#fff' : 'var(--ink)',
                              }}>
                              {o.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    {m.status !== 'present' && (
                      <div className="flex items-center gap-2 flex-wrap mt-2">
                        <select className={inp} style={st} value={m.reason || 'sick'}
                          onChange={(e) => setMark(s.studentId, { reason: e.target.value })}>
                          {REASON_OPTS.map((r) => <option key={r.v} value={r.v}>{r.label}</option>)}
                        </select>
                        {m.reason === 'other' && (
                          <input className={inp} style={{ ...st, minWidth: 180 }} placeholder="Reason details"
                            value={m.reasonText || ''} onChange={(e) => setMark(s.studentId, { reasonText: e.target.value })} />
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              <div className="pt-2">
                <button disabled={submitting} onClick={submit}
                  className="pill-btn pill-btn-primary"
                  style={{ opacity: submitting ? 0.6 : 1 }}>
                  {submitting ? 'Submitting…' : 'Submit attendance'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function LockedList({ students }) {
  const label = (s) => {
    const parts = [s.status || '—'];
    if (s.status && s.status !== 'present' && s.reason) {
      parts.push(s.reason === 'other' && s.reasonText ? `other: ${s.reasonText}` : s.reason);
    }
    return parts.join(' · ');
  };
  return (
    <ul className="text-sm space-y-2">
      {students.map((s) => (
        <li key={s.studentId} className="flex items-center justify-between gap-2 p-2 rounded-xl" style={{ background: 'rgba(31,45,61,0.03)' }}>
          <span style={{ color: 'var(--ink)' }}>{s.fullName}</span>
          <span style={{ color: 'var(--muted)', textTransform: 'capitalize' }}>{label(s)}</span>
        </li>
      ))}
    </ul>
  );
}
