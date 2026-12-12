import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client.js';
import DateField from '../DateField.jsx';
import { toast } from '../Notify.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { hasRole } from '../../lib/permissions.js';
import { enqueue } from '../../lib/offlineQueue.js';
import HolidayBanner from './HolidayBanner';
import { FilterPill, SchoolPick } from './EntityList.jsx';

// Student Attendance — marking checklist (spec: school-center-management).
// Inverted attendance model:
//   • Schools  → ONE session per class per DAY (no period). Pick school → date →
//     class → roster. Submitting creates a single LOCKED AttendanceSession with
//     period = NULL (one per class+date).
//   • Centers  → ONE session per course per PERIOD. Pick center → date → course →
//     period (from the active center timetable for that weekday) → roster.
//     Submitting creates a LOCKED session for that period. A center period must
//     be a scheduled timetable slot; when none exists the user is pointed at the
//     Timetable tab to build it first.
// Once locked the roster is read-only. Only an admin may unlock/correct it via
// the audited unlock → correct path. Works offline: submissions queue and sync
// on reconnect.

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

// `schoolId` and `institutionType` (both optional) pre-scope the screen to a
// single institution when it is hosted inside the InstitutionHub (Requirement
// 2.5). When supplied, the screen fixes on that institution, derives its
// center/school mode from `institutionType`, and hides its own institution
// picker — the hub already fixes one institution of one kind.
//
// `onGotoTimetable` (optional) lets the host (the hub) switch to its Timetable
// tab so a center with no scheduled period can build one. When absent we fall
// back to a plain hint.
export default function AttendanceAdmin({ schoolId: scopedSchoolId = '', institutionType = '', onGotoTimetable = null }) {
  const { user } = useAuth();
  const roles = user?.roles || [];
  const isAdmin = hasRole(roles, 'admin');
  const preScoped = !!scopedSchoolId;

  const [schools, setSchools] = useState([]);
  const [schoolId, setSchoolId] = useState(scopedSchoolId || '');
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
  // Pre-scoped inside the hub: lock onto the given institution and skip the
  // list fetch that only feeds the (now hidden) picker.
  useEffect(() => {
    if (preScoped) { setSchoolId(scopedSchoolId); return; }
    // Filter the picker by the institution kind this screen is for. The School
    // Attendance tab passes institutionType="school" so centers don't leak in
    // (centers use the separate Center Attendance screen); only fall back to
    // 'all' when no kind is specified.
    const kind = institutionType === 'education_center' ? 'education_center'
      : institutionType === 'school' ? 'school'
      : 'all';
    api.get('/schools', { params: { kind, paged: 0, scoped: '1' } }).then((r) => {
      const items = Array.isArray(r.data) ? r.data : (r.data?.items || []);
      setSchools(items);
      if (items[0] && !schoolId) setSchoolId(items[0].id);
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preScoped, scopedSchoolId, institutionType]);

  // Is the currently selected institution an education center? Inverted model:
  // CENTERS record per period (need a timetable/period); SCHOOLS record once per
  // day (no period). When pre-scoped, the hub's `institutionType` is
  // authoritative.
  const isCenter = useMemo(
    () => (preScoped
      ? institutionType === 'education_center'
      : schools.find((s) => s.id === schoolId)?.kind === 'education_center'),
    [preScoped, institutionType, schools, schoolId]
  );

  // ── Load classes when school changes ──
  useEffect(() => {
    setClasses([]); setClassId('');
    if (!schoolId) return;
    // A teacher only sees the classes they teach.
    Promise.all([api.get(`/classes?schoolId=${schoolId}`, { latest: 'att-classes' }), api.get('/attendance/my-classes', { __noLoader: true }).catch(() => ({ data: { all: true } }))])
      .then(([r, m]) => {
        const list = Array.isArray(r.data) ? r.data : (r.data?.items || []);
        const ids = m.data?.all ? null : new Set(m.data?.classIds || []);
        setClasses(ids ? list.filter((cl) => ids.has(cl.id)) : list);
      })
      .catch(() => setClasses([]));
  }, [schoolId]);

  // ── Centers: load the active timetable's rows for this course on this
  // weekday so the user can pick a scheduled period. Schools have NO period —
  // the class+date is the daily session, so we skip this and load the roster
  // directly.
  useEffect(() => {
    setTtRows(null); setPeriod(''); setRoster(null);
    if (!isCenter) return; // schools: no timetable/period step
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

  // School flow: once a class + date are picked, load the roster directly
  // (no period). Keyed on classId+date.
  useEffect(() => {
    if (isCenter) return;
    if (classId && date) loadSchoolRoster();
    else setRoster(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classId, date, isCenter]);

  const selectedRow = useMemo(
    () => (ttRows || []).find((r) => String(r.period) === String(period)) || null,
    [ttRows, period]
  );

  // ── Center roster: load once a period is chosen (class + date + period). ──
  async function loadCenterRoster() {
    if (!classId || !period || !date) return;
    setLoadingRoster(true); setRoster(null);
    try {
      const { data } = await api.get('/attendance/roster', { params: { classId, period, date }, latest: 'att-roster' });
      setRoster(data);
      seedMarks(data);
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not load the roster.');
      setRoster(null);
    } finally {
      setLoadingRoster(false);
    }
  }

  useEffect(() => {
    if (!isCenter) return;
    if (period) loadCenterRoster();
    else setRoster(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period]);

  // ── School roster: no period — just class + date. ──
  async function loadSchoolRoster() {
    if (!classId || !date) return;
    setLoadingRoster(true); setRoster(null);
    try {
      const { data } = await api.get('/attendance/roster', { params: { classId, date }, latest: 'att-roster' });
      setRoster(data);
      seedMarks(data);
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not load the roster.');
      setRoster(null);
    } finally {
      setLoadingRoster(false);
    }
  }

  function seedMarks(data) {
    const seed = {};
    for (const s of (data.students || [])) {
      seed[s.studentId] = {
        status: s.status || 'present',
        reason: s.reason || 'sick',
        reasonText: s.reasonText || '',
      };
    }
    setMarks(seed);
  }

  const reloadRoster = () => (isCenter ? loadCenterRoster() : loadSchoolRoster());

  function setMark(studentId, patch) {
    setMarks((m) => ({ ...m, [studentId]: { ...m[studentId], ...patch } }));
  }

  // Build the records[] payload from the current marks.
  function buildRecords() {
    return (roster.students || []).map((s) => {
      const m = marks[s.studentId] || { status: 'present' };
      const rec = { studentId: s.studentId, status: m.status };
      if (m.status !== 'present') {
        rec.reason = m.reason || 'sick';
        if (rec.reason === 'other') rec.reasonText = m.reasonText || '';
      }
      return rec;
    });
  }

  async function submit() {
    if (!roster || roster.locked) return;
    const row = selectedRow;
    const records = buildRecords();
    const payload = {
      schoolId,
      classId,
      // Inverted model: centers carry a period + timetable row; schools carry none.
      timetableRowId: isCenter ? (row?.id || null) : null,
      period: isCenter ? Number(period) : null,
      subject: isCenter ? (row?.subject || null) : null,
      teacherId: isCenter ? (row?.teacherId || null) : null,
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
      await reloadRoster(); // reload → now locked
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
            Pick an institution, date and class. Schools record attendance once per day; centers record per period (pick the scheduled period). Once submitted the roster locks.
          </p>
        </div>

        <div className="flex items-end gap-3 flex-wrap">
          {!preScoped && (
            <SchoolPick icon={isCenter ? '🎓' : '🏫'} label={isCenter ? 'Center' : 'School'} schools={schools} value={schoolId} onChange={setSchoolId} searchPlaceholder="Type to search…" />
          )}

          {/* Same height for both fields so their labels line up; they share the row on phones. */}
          <label className="flex flex-col gap-1 flex-1" style={{ minWidth: 150, maxWidth: 260 }}>
            <span className="text-xs font-bold text-ink">Date</span>
            <DateField value={date} onChange={setDate} max={todayISO()} style={{ minHeight: 44 }} />
          </label>

          <label className="flex flex-col gap-1 flex-1" style={{ minWidth: 150, maxWidth: 260 }}>
            <span className="text-xs font-bold text-ink">{isCenter ? 'Course / Level' : 'Class Grade'}</span>
            <select className={`${inp} w-full`} style={{ ...st, minHeight: 44, background: '#fff' }} value={classId} onChange={(e) => setClassId(e.target.value)} disabled={!classes.length}>
              <option value="">{classes.length ? (isCenter ? 'Select course…' : 'Select class grade…') : (isCenter ? 'No courses' : 'No class grades')}</option>
              {classes.map((cl) => <option key={cl.id} value={cl.id}>{cl.name}{isCenter && cl.timeSlot ? ` · ${cl.timeSlot}` : ''}</option>)}
            </select>
          </label>

          {/* Centers only: force a scheduled period select. */}
          {isCenter && (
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

        {/* Center timetable empty-state messaging + link to build one. */}
        {isCenter && classId && ttLoading && (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>Loading timetable…</p>
        )}
        {isCenter && classId && !ttLoading && ttRows && ttRows.length === 0 && (
          <div className="p-3 rounded-xl text-sm" style={{ background: 'rgba(210,150,20,0.1)', color: '#9a6a00' }}>
            No scheduled period for this course on that weekday. Build the center timetable first
            {onGotoTimetable ? (
              <>
                {' — '}
                <button type="button" onClick={onGotoTimetable}
                  className="underline font-bold" style={{ cursor: 'pointer', color: '#9a6a00' }}>
                  open the Timetable tab
                </button>
                .
              </>
            ) : ' (Timetable tab).'}
          </div>
        )}
        {!isCenter && (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>School: attendance is recorded once per day for the class — no period needed. Holidays are skipped automatically.</p>
        )}
      </div>

      {/* Roster */}
      {loadingRoster && (
        <div className="glass-card p-5 fade-up" style={{ borderRadius: 20, color: 'var(--muted)' }}>Loading roster…</div>
      )}

      {roster?.holiday && !loadingRoster && <HolidayBanner holiday={roster.holiday} />}
      {roster?.semesterBlock && !loadingRoster && (
        <div className="glass-card p-5 fade-up" style={{ borderRadius: 20, background: roster.semesterBlock.reason === 'finalized' ? '#f4f4f4' : '#fff3e0', border: '1px solid #f1c784', color: roster.semesterBlock.reason === 'finalized' ? '#444' : '#9a5a00' }}>
          <div className="font-bold">{roster.semesterBlock.reason === 'finalized' ? '🔒 Semester finalized' : '🗓️ Outside the semester'}</div>
          <div className="text-sm mt-1">{roster.semesterBlock.message}</div>
        </div>
      )}
      {roster?.semester && !roster.semesterBlock && !loadingRoster && (
        <p className="text-xs" style={{ color: 'var(--muted)' }}>🗓️ Saved into <strong>{roster.semester.yearName} · {roster.semester.name}</strong> ({roster.semester.startDate} → {roster.semester.endDate})</p>
      )}
      {roster && !roster.holiday && !roster.semesterBlock && !loadingRoster && (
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
            <>
              <LockedList students={roster.students} />
              {/* Admin-only audited unlock / correct path on a locked roster. */}
              {isAdmin && roster.session?.id && (
                <AdminCorrectionPanel
                  session={roster.session}
                  students={roster.students}
                  marks={marks}
                  setMark={setMark}
                  buildRecords={buildRecords}
                  onChanged={reloadRoster}
                />
              )}
            </>
          ) : (
            <div className="space-y-2">
              {roster.students.map((s) => {
                const m = marks[s.studentId] || { status: 'present' };
                return (
                  <StudentRow key={s.studentId} student={s} mark={m} setMark={setMark} inp={inp} st={st} />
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

// One editable student row (status pills + reason). Reused by the submit form
// and the admin correction panel.
function StudentRow({ student, mark, setMark, inp, st }) {
  const m = mark || { status: 'present' };
  return (
    <div className="p-3 rounded-xl" style={{ background: 'rgba(31,45,61,0.03)' }}>
      {/* Phones: name on its own line, the four choices in equal columns below
          (every row looks the same whatever the name's length). Wider: one line. */}
      <div className="grid gap-2 sm:flex sm:items-center sm:justify-between">
        <span className="text-sm font-bold text-ink" style={{ overflowWrap: 'anywhere' }}>{student.fullName}</span>
        <div className="grid grid-cols-4 gap-1 sm:flex sm:flex-wrap">
          {STATUS_OPTS.map((o) => {
            const on = m.status === o.v;
            return (
              <button key={o.v} type="button" onClick={() => setMark(student.studentId, { status: o.v })}
                className="px-2 sm:px-3 py-1.5 rounded-full text-xs font-bold text-center"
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
            onChange={(e) => setMark(student.studentId, { reason: e.target.value })}>
            {REASON_OPTS.map((r) => <option key={r.v} value={r.v}>{r.label}</option>)}
          </select>
          {m.reason === 'other' && (
            <input className={inp} style={{ ...st, minWidth: 180 }} placeholder="Reason details"
              value={m.reasonText || ''} onChange={(e) => setMark(student.studentId, { reasonText: e.target.value })} />
          )}
        </div>
      )}
    </div>
  );
}

// ── Admin unlock / correct / audit panel (Requirements 9.1, 9.3, 9.5) ──
// Shown only to admins on a LOCKED roster. An admin may:
//   1. Unlock the session with a reason  → POST /attendance/session/:id/unlock
//   2. Correct the (now unlocked) roster → PUT  /attendance/session/:id  (re-locks)
//   3. View the full audit trail         → GET  /attendance/session/:id/audit
function AdminCorrectionPanel({ session, students, marks, setMark, buildRecords, onChanged }) {
  const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  const unlocked = Number(session.unlocked) === 1 || Number(session.locked) === 0;
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [audit, setAudit] = useState(null); // null = not loaded, [] = loaded empty
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditLoading, setAuditLoading] = useState(false);

  async function unlock() {
    if (!reason.trim()) { toast.error('A reason is required to unlock.'); return; }
    setBusy(true);
    try {
      await api.post(`/attendance/session/${session.id}/unlock`, { reason: reason.trim() });
      toast.success('Session unlocked — you can now correct the roster.');
      await onChanged();
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not unlock the session.');
    } finally {
      setBusy(false);
    }
  }

  async function correct() {
    setBusy(true);
    try {
      await api.put(`/attendance/session/${session.id}`, {
        records: buildRecords(),
        reason: reason.trim() || null,
      });
      toast.success('Corrections saved — session re-locked.');
      if (auditOpen) await loadAudit();
      await onChanged();
    } catch (e) {
      const status = e.response?.status;
      const msg = e.response?.data?.error;
      if (status === 409) toast.error(msg || 'Unlock the session first.');
      else toast.error(msg || 'Could not save corrections.');
    } finally {
      setBusy(false);
    }
  }

  async function loadAudit() {
    setAuditLoading(true);
    try {
      const { data } = await api.get(`/attendance/session/${session.id}/audit`);
      setAudit(data.history || []);
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not load the audit history.');
    } finally {
      setAuditLoading(false);
    }
  }

  function toggleAudit() {
    const next = !auditOpen;
    setAuditOpen(next);
    if (next && audit == null) loadAudit();
  }

  return (
    <div className="mt-2 pt-3 space-y-3" style={{ borderTop: '1px dashed var(--line)' }}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-xs font-bold" style={{ color: 'var(--flame)' }}>Admin controls</span>
        <button type="button" onClick={toggleAudit}
          className="pill-btn" style={{ fontSize: 12 }}>
          {auditOpen ? 'Hide audit history' : 'View audit history'}
        </button>
      </div>

      {!unlocked ? (
        // Locked → offer to unlock with a reason.
        <div className="flex items-end gap-2 flex-wrap">
          <label className="flex flex-col gap-1 flex-1" style={{ minWidth: 220 }}>
            <span className="text-xs font-bold text-ink">Reason for unlocking</span>
            <input className={inp} style={st} placeholder="e.g. corrected a mis-marked student"
              value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <button type="button" disabled={busy} onClick={unlock}
            className="pill-btn pill-btn-primary" style={{ opacity: busy ? 0.6 : 1 }}>
            {busy ? 'Unlocking…' : 'Unlock session'}
          </button>
        </div>
      ) : (
        // Unlocked → editable roster + save corrections (re-locks).
        <div className="space-y-2">
          <p className="text-sm" style={{ color: 'var(--muted)' }}>
            Session unlocked. Adjust the roster below and save — this re-locks the session and records the change in the audit trail.
          </p>
          {students.map((s) => (
            <StudentRow key={s.studentId} student={s} mark={marks[s.studentId]} setMark={setMark} inp={inp} st={st} />
          ))}
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">Correction note (optional)</span>
            <input className={inp} style={st} placeholder="What was corrected and why"
              value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="pt-1">
            <button type="button" disabled={busy} onClick={correct}
              className="pill-btn pill-btn-primary" style={{ opacity: busy ? 0.6 : 1 }}>
              {busy ? 'Saving…' : 'Save corrections & re-lock'}
            </button>
          </div>
        </div>
      )}

      {auditOpen && (
        <AuditHistory loading={auditLoading} history={audit} />
      )}
    </div>
  );
}

// Read-only audit trail for a session (unlock → correct history).
function AuditHistory({ loading, history }) {
  if (loading) return <p className="text-sm" style={{ color: 'var(--muted)' }}>Loading audit history…</p>;
  if (!history || history.length === 0) return <p className="text-sm" style={{ color: 'var(--muted)' }}>No unlock or correction history yet.</p>;
  const when = (iso) => (iso ? String(iso).slice(0, 16).replace('T', ' ') : '');
  const actionLabel = { unlock: 'Unlocked', correct: 'Corrected', relock: 'Re-locked' };
  return (
    <ul className="text-sm space-y-2">
      {history.map((h) => (
        <li key={h.id} className="p-2 rounded-xl" style={{ background: 'rgba(31,45,61,0.03)' }}>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="font-bold" style={{ color: 'var(--ink)' }}>{actionLabel[h.action] || h.action}</span>
            <span style={{ color: 'var(--muted)' }}>{when(h.createdAt)}</span>
          </div>
          {h.reason && (
            <div style={{ color: 'var(--muted)' }}>Reason: {h.reason}</div>
          )}
          {Array.isArray(h.change) && h.change.length > 0 && (
            <div style={{ color: 'var(--muted)' }}>
              {h.change.length} record{h.change.length === 1 ? '' : 's'} changed
            </div>
          )}
        </li>
      ))}
    </ul>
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

// ─────────────────────────────────────────────────────────────────────────
// CenterAttendance — per-session center attendance (platform-enhancements-v2,
// Req 5). Centers record attendance against a specific Session of a Class_Group,
// identified by an ordinal `sessionNo` within (classId, sessionDate):
//   • A Class_Group AND a Session are both REQUIRED before records are accepted
//     (Req 5.1, 5.2) — the roster only loads once both are picked.
//   • Submitting creates + LOCKS the session (Req 5.4); the locked roster is
//     rendered read-only.
//   • A duplicate (group, date, session) is rejected by the API with 409
//     (Req 5.4/5.5); when that happens we reload so the already-submitted
//     session renders locked / read-only.
//
// Uses the per-session API contract:
//   GET  /api/attendance/roster?classId&date&session   → { locked, students[] }
//   POST /api/attendance/session { classId, sessionDate, sessionNo, records[] }
//
// Always scoped to a single center (the hub fixes the institution), so it takes
// a required `schoolId` and renders no institution picker.
export function CenterAttendance({ schoolId }) {
  const { user } = useAuth();
  const roles = user?.roles || [];
  const canMark = hasRole(roles, 'admin') || hasRole(roles, 'teacher') || hasRole(roles, 'principal');

  const [date, setDate] = useState(todayISO());
  const [groups, setGroups] = useState([]);
  const [classId, setClassId] = useState('');     // the Class_Group
  const [sessionNo, setSessionNo] = useState(''); // the Session ordinal

  const [roster, setRoster] = useState(null);     // { locked, session, students }
  const [marks, setMarks] = useState({});
  const [loadingRoster, setLoadingRoster] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  // Both a Class_Group and a Session are required before recording (Req 5.2).
  const ready = !!classId && !!sessionNo;

  // ── Load this center's Class_Groups. ──
  useEffect(() => {
    setGroups([]); setClassId(''); setRoster(null);
    if (!schoolId) return;
    api.get(`/classes?schoolId=${schoolId}`)
      .then((r) => setGroups(Array.isArray(r.data) ? r.data : (r.data?.items || [])))
      .catch(() => setGroups([]));
  }, [schoolId]);

  function seedMarks(data) {
    const seed = {};
    for (const s of (data.students || [])) {
      seed[s.studentId] = {
        status: s.status || 'present',
        reason: s.reason || 'sick',
        reasonText: s.reasonText || '',
      };
    }
    setMarks(seed);
  }

  // ── Load the per-session roster once group + session + date are all set. ──
  async function loadRoster() {
    if (!classId || !sessionNo || !date) return;
    setLoadingRoster(true); setRoster(null);
    try {
      const { data } = await api.get('/attendance/roster', {
        latest: 'center-att-roster',
        params: { classId, date, session: sessionNo },
      });
      setRoster(data);
      seedMarks(data);
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not load the roster.');
      setRoster(null);
    } finally {
      setLoadingRoster(false);
    }
  }

  useEffect(() => {
    if (ready && date) loadRoster();
    else setRoster(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classId, sessionNo, date]);

  function setMark(studentId, patch) {
    setMarks((m) => ({ ...m, [studentId]: { ...m[studentId], ...patch } }));
  }

  function buildRecords() {
    return (roster.students || []).map((s) => {
      const m = marks[s.studentId] || { status: 'present' };
      const rec = { studentId: s.studentId, status: m.status };
      if (m.status !== 'present') {
        rec.reason = m.reason || 'sick';
        if (rec.reason === 'other') rec.reasonText = m.reasonText || '';
      }
      return rec;
    });
  }

  async function submit() {
    if (!roster || roster.locked || !ready) return;
    const payload = {
      schoolId,
      classId,
      sessionNo: Number(sessionNo),
      sessionDate: date,
      records: buildRecords(),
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
      await loadRoster(); // reload → now locked / read-only
    } catch (e) {
      const status = e.response?.status;
      const serverMsg = e.response?.data?.error;
      // Conflict → the session was already submitted; reload so it renders
      // locked and read-only rather than editable (Req 5.4/5.5).
      if (status === 409) {
        toast.error(serverMsg || 'Attendance already submitted for this group and session.');
        await loadRoster();
      } else {
        toast.error(serverMsg || 'Could not submit attendance.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  // Session picker: ordinals 1..8 (a Class_Group's scheduled meetings in a day).
  const SESSION_OPTS = [1, 2, 3, 4, 5, 6, 7, 8];

  return (
    <div className="space-y-4">
      <div className="glass-card p-5 fade-up space-y-4" style={{ borderRadius: 20 }}>
        <div>
          <h3 className="font-serif text-ink text-lg">Center attendance</h3>
          <p className="text-sm" style={{ color: 'var(--muted)' }}>
            Pick a class group and a session, then record attendance. Each session is submitted once and locks on submit.
          </p>
        </div>

        <div className="flex items-end gap-3 flex-wrap">
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">Date</span>
            <DateField value={date} onChange={setDate} max={todayISO()} />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">Class group</span>
            <select className={inp} style={st} value={classId}
              onChange={(e) => setClassId(e.target.value)} disabled={!groups.length}>
              <option value="">{groups.length ? 'Select class group…' : 'No class groups'}</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>{g.name}{g.timeSlot ? ` · ${g.timeSlot}` : ''}</option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">Session</span>
            <select className={inp} style={st} value={sessionNo}
              onChange={(e) => setSessionNo(e.target.value)} disabled={!classId}>
              <option value="">Select session…</option>
              {SESSION_OPTS.map((n) => <option key={n} value={n}>Session {n}</option>)}
            </select>
          </label>
        </div>

        {!ready && (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>
            Select a class group and a session to load the roster.
          </p>
        )}
      </div>

      {loadingRoster && (
        <div className="glass-card p-5 fade-up" style={{ borderRadius: 20, color: 'var(--muted)' }}>Loading roster…</div>
      )}

      {roster?.holiday && !loadingRoster && <HolidayBanner holiday={roster.holiday} />}
      {roster?.semesterBlock && !loadingRoster && (
        <div className="glass-card p-5 fade-up" style={{ borderRadius: 20, background: roster.semesterBlock.reason === 'finalized' ? '#f4f4f4' : '#fff3e0', border: '1px solid #f1c784', color: roster.semesterBlock.reason === 'finalized' ? '#444' : '#9a5a00' }}>
          <div className="font-bold">{roster.semesterBlock.reason === 'finalized' ? '🔒 Semester finalized' : '🗓️ Outside the semester'}</div>
          <div className="text-sm mt-1">{roster.semesterBlock.message}</div>
        </div>
      )}
      {roster?.semester && !roster.semesterBlock && !loadingRoster && (
        <p className="text-xs" style={{ color: 'var(--muted)' }}>🗓️ Saved into <strong>{roster.semester.yearName} · {roster.semester.name}</strong> ({roster.semester.startDate} → {roster.semester.endDate})</p>
      )}
      {roster && !roster.holiday && !roster.semesterBlock && !loadingRoster && (
        <div className="glass-card p-5 fade-up space-y-3" style={{ borderRadius: 20 }}>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="font-serif text-ink text-lg">Roster · Session {sessionNo}</h3>
            {roster.locked && (
              <span className="badge badge-info" style={{ background: 'var(--sky)', color: '#fff' }}>
                🔒 Locked — submitted{roster.session?.submittedAt ? ` ${String(roster.session.submittedAt).slice(0, 16).replace('T', ' ')}` : ''}
              </span>
            )}
          </div>

          {(roster.students || []).length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--muted)' }}>No learners in this class group.</p>
          ) : roster.locked ? (
            // Conflict / already-submitted → render read-only (Req 5.4/5.5).
            <LockedList students={roster.students} />
          ) : (
            <div className="space-y-2">
              {roster.students.map((s) => {
                const m = marks[s.studentId] || { status: 'present' };
                return (
                  <StudentRow key={s.studentId} student={s} mark={m} setMark={setMark} inp={inp} st={st} />
                );
              })}

              {canMark && (
                <div className="pt-2">
                  <button disabled={submitting} onClick={submit}
                    className="pill-btn pill-btn-primary"
                    style={{ opacity: submitting ? 0.6 : 1 }}>
                    {submitting ? 'Submitting…' : 'Submit attendance'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
