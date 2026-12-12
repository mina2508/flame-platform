import { useEffect, useState } from 'react';
import { api, cachedGet } from '../../api/client.js';
import { toast, confirmDialog } from '../Notify.jsx';
import { CountrySelect, FilterPill } from './EntityList.jsx';
import { useSchoolSemesters, SemesterPill, semesterRange } from './SemesterPicker.jsx';
import CopyTimetable from './CopyTimetable.jsx';

// Timetable UI builder (spec: student-attendance). A dropdown-driven
// alternative to the CSV uploader. Class and teacher dropdowns are populated
// from the selected school, so every selection is guaranteed valid (the
// "teacher must exist in the school" rule holds by construction). Saves via
// POST /timetables/build.

const DAYS = [
  { v: 1, label: 'Mon' }, { v: 2, label: 'Tue' }, { v: 3, label: 'Wed' },
  { v: 4, label: 'Thu' }, { v: 5, label: 'Fri' }, { v: 6, label: 'Sat' }, { v: 7, label: 'Sun' },
];

const emptyRow = () => ({ classId: '', day: 1, period: 1, subject: '', teacherId: '' });

// `institutionType` (optional) targets the Schools ⇄ Centers switch when the
// builder is used standalone from the top nav — it filters the institution
// dropdown to that kind (Requirement 3.3). `scopedSchoolId` (optional) pins the
// builder to a single institution when hosted inside the InstitutionHub
// (Requirements 2.5, 10.1): the dropdown is hidden and the center's own classes/
// teachers load, so a center timetable builds against the right institution.
export default function TimetableBuilder({ onSaved, schoolId: scopedSchoolId = '', institutionType = 'school' } = {}) {
  const preScoped = !!scopedSchoolId;
  const isCenter = institutionType === 'education_center';
  const [countries, setCountries] = useState([]);
  const [countryId, setCountryId] = useState('');
  const [schools, setSchools] = useState([]);
  const [schoolId, setSchoolId] = useState(scopedSchoolId || '');
  // Schools: timetables belong to a semester (defaults to the current one).
  const { semesters, semesterId, setSemesterId, semester } = useSchoolSemesters(schoolId, institutionType !== 'education_center');
  const [classes, setClasses] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [rows, setRows] = useState([emptyRow()]);
  const [busy, setBusy] = useState(false);
  // Subjects attached to each class grade (classId -> [{id,name}]), loaded on
  // demand. If a class has subjects, the Subject field becomes a dropdown and
  // the server enforces the choice; otherwise it stays free-text.
  const [subjectsByClass, setSubjectsByClass] = useState({});

  const inp = 'px-2 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  // Subjects differ per semester: reload them when the semester changes.
  useEffect(() => { setSubjectsByClass({}); }, [semesterId]);
  useEffect(() => {
    if (Object.keys(subjectsByClass).length) return;
    [...new Set(rows.map((r) => r.classId).filter(Boolean))].forEach((cid) => ensureSubjects(cid));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subjectsByClass]);

  async function ensureSubjects(classId) {
    if (!classId || subjectsByClass[classId] !== undefined) return;
    try {
      const { data } = await api.get('/class-subjects', { params: { classId, semesterId: semesterId || undefined } });
      setSubjectsByClass((m) => ({ ...m, [classId]: (data || []).map((cs) => ({ id: cs.subjectId, name: cs.subjectName, teacherId: cs.teacherId || '', teacherName: cs.teacherName || '' })) }));
    } catch {
      setSubjectsByClass((m) => ({ ...m, [classId]: [] }));
    }
  }

  useEffect(() => {
    // Pre-scoped inside the hub: lock onto the given institution and skip the
    // list fetch that only feeds the (now hidden) picker.
    if (preScoped) { setSchoolId(scopedSchoolId); return; }
    // Standalone: target the institution kind, scoped to the chosen country so
    // the picker isn't flooded with every school/center at once.
    const params = { kind: institutionType, paged: 0, scoped: '1' };
    if (countryId) params.countryId = countryId;
    api.get('/schools', { params }).then((r) => {
      const items = Array.isArray(r.data) ? r.data : (r.data?.items || []);
      setSchools(items);
      if (items[0]) setSchoolId(items[0].id);
      else setSchoolId('');
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preScoped, scopedSchoolId, institutionType, countryId]);

  // Load the country list once for the filter (skipped when pre-scoped).
  useEffect(() => {
    if (preScoped) return;
    cachedGet('/countries').then((c) => setCountries(Array.isArray(c) ? c : [])).catch(() => setCountries([]));
  }, [preScoped]);

  useEffect(() => {
    setClasses([]); setTeachers([]);
    if (!schoolId) return;
    // Centers: load courses with their assigned teachers (teacherIds) so the
    // Teacher dropdown only offers the course's own teachers.
    (isCenter
      ? api.get(`/schools/${schoolId}`).then((r) => r.data?.classes || [])
      : api.get(`/classes?schoolId=${schoolId}`).then((r) => (Array.isArray(r.data) ? r.data : (r.data?.items || []))))
      .then(setClasses)
      .catch(() => setClasses([]));
    // Eligible teachers: teacher/worker of this school, or priest/resident of its country.
    api.get(`/schools/${schoolId}/eligible-teachers`)
      .then((r) => setTeachers(Array.isArray(r.data) ? r.data : (r.data?.items || [])))
      .catch(() => setTeachers([]));
    // Reset the editor when the school changes so stale class/teacher ids don't linger.
    setRows([emptyRow()]);
  }, [schoolId, isCenter]);

  // Teachers offered for a row: a center course → only its assigned teachers.
  function teachersFor(classId) {
    if (!isCenter || !classId) return teachers;
    const ids = new Set(classes.find((c) => c.id === classId)?.teacherIds || []);
    return teachers.filter((t) => ids.has(t.id));
  }

  function setRow(i, patch) {
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }
  function addRow() { setRows((rs) => [...rs, emptyRow()]); }
  function removeRow(i) { setRows((rs) => (rs.length > 1 ? rs.filter((_, idx) => idx !== i) : rs)); }

  async function save() {
    if (!schoolId) { toast.error('Pick a school first.'); return; }
    const payloadRows = rows
      .filter((r) => r.classId && r.subject && r.teacherId)
      .map((r) => ({
        classId: r.classId,
        day: Number(r.day),
        period: Number(r.period),
        subject: r.subject,
        teacherId: r.teacherId,
      }));
    if (!payloadRows.length) { toast.error('Add at least one complete row (class, subject and teacher).'); return; }

    setBusy(true);
    try {
      await doPost(payloadRows, false);
    } finally {
      setBusy(false);
    }
  }

  // POST the rows; on a 409 conflict, show the message and (if confirmed) retry
  // with confirm:true. Replaced rows are archived to history server-side.
  async function doPost(payloadRows, confirm) {
    try {
      // Tag the build with the institution kind (Requirement 10.1/10.2). The
      // server treats the School row's own kind as authoritative and falls back
      // to this when a row is legacy/untagged.
      const { data } = await api.post('/timetables/build', { schoolId, rows: payloadRows, confirm, kind: institutionType, semesterId: semesterId || undefined });
      toast.success(`Saved ${data?.saved || 0} new, ${data?.updated || 0} updated`);
      setRows([emptyRow()]);
      onSaved?.(schoolId); // refresh the parent "Saved timetables" list (same institution)
    } catch (e) {
      const d = e.response?.data;
      if (e.response?.status === 409 && d?.conflict) {
        const ok = await confirmDialog({ title: 'Scheduling conflict', message: `${d.message || 'A teacher or class is double-booked at the same day & period.'}\n\nProceed anyway? Previous entries are kept as history.`, confirmLabel: 'Proceed', danger: true });
        if (ok) await doPost(payloadRows, true);
        return;
      }
      const parse = Array.isArray(d?.parseErrors) ? d.parseErrors.join('; ') : '';
      toast.error(parse || d?.error || 'Could not save the timetable.');
    }
  }

  const teacherName = (t) => `${t.fullName || t.name}${t.position ? ` (${t.position})` : ''}`;

  return (
    <div className="space-y-4">
      {/* Pre-scoped inside the hub → the institution is fixed, so the picker is
          hidden (the hub already targets one institution of one kind). */}
      {!preScoped && (
        <div className="flex items-center gap-2 flex-wrap">
          {/* Country filter scopes the institution picker to one country. */}
          <CountrySelect countries={countries} value={countryId} onChange={setCountryId} />
          <FilterPill icon={isCenter ? '🎓' : '🏫'} label={isCenter ? 'Center' : 'School'} items={schools} value={schoolId} onChange={setSchoolId} searchPlaceholder="Type to search…" emptyLabel={isCenter ? 'No education centers' : 'No schools'} />
        </div>
      )}
      {!isCenter && semesters.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap">
          <SemesterPill semesters={semesters} value={semesterId} onChange={setSemesterId} />
          <span className="text-xs" style={{ color: semester?.status === 'finalized' ? 'var(--danger)' : 'var(--muted)' }}>
            {semester ? `Saved into ${semester.name} (${semesterRange(semester)})${semester.status === 'finalized' ? ' — finalized, pick another semester' : ''}` : 'Pick the semester this timetable is for.'}
          </span>
        </div>
      )}
      {!isCenter && semesters.length > 1 && semesterId && <CopyTimetable schoolId={schoolId} semesters={semesters} semesterId={semesterId} />}

      {schoolId && teachers.length === 0 && (
        <div className="p-3 rounded-xl text-sm" style={{ background: 'rgba(210,150,20,0.1)', color: '#9a6a00' }}>
          No eligible teachers for this school yet. Add a teacher or worker to this school, or a priest/resident in its country, then they'll appear here.
        </div>
      )}

      <div className="space-y-2">
        {rows.map((r, i) => (
          <div key={i} className="flex items-end gap-2 flex-wrap p-3 rounded-xl" style={{ background: 'rgba(31,45,61,0.03)' }}>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-bold text-ink">{isCenter ? 'Course' : 'Class Grade'}</span>
              <select className={inp} style={st} value={r.classId} onChange={(e) => {
                const cid = e.target.value;
                const opts = teachersFor(cid);
                const keep = opts.some((t) => t.id === r.teacherId) ? r.teacherId : (isCenter && opts.length === 1 ? opts[0].id : '');
                setRow(i, { classId: cid, subject: '', teacherId: keep });
                if (!isCenter) ensureSubjects(cid);
              }}>
                <option value="">Select…</option>
                {classes.map((cl) => <option key={cl.id} value={cl.id}>{cl.name}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-bold text-ink">Day</span>
              <select className={inp} style={st} value={r.day} onChange={(e) => setRow(i, { day: Number(e.target.value) })}>
                {DAYS.map((d) => <option key={d.v} value={d.v}>{d.label}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-bold text-ink">Period</span>
              <input type="number" min={1} className={inp} style={{ ...st, width: 70 }} value={r.period}
                onChange={(e) => setRow(i, { period: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-bold text-ink">Subject</span>
              {(() => {
                // Centers: courses are free-text with no subject catalog, so the
                // subject is a plain text field (Requirement 10.1). The period +
                // course + teacher are what the center timetable needs.
                if (isCenter) {
                  return (
                    <input className={inp} style={{ ...st, minWidth: 150 }} value={r.subject}
                      placeholder="Subject / topic"
                      onChange={(e) => setRow(i, { subject: e.target.value })}
                      disabled={!r.classId} />
                  );
                }
                const subs = r.classId ? subjectsByClass[r.classId] : undefined;
                // No class picked yet → disabled prompt.
                if (!r.classId) {
                  return <select className={inp} style={{ ...st, minWidth: 150 }} disabled value="">
                    <option value="">Pick a class first…</option>
                  </select>;
                }
                // Class picked, subjects still loading.
                if (subs === undefined) {
                  return <select className={inp} style={{ ...st, minWidth: 150 }} disabled value="">
                    <option value="">Loading subjects…</option>
                  </select>;
                }
                // Class has subjects → enforced dropdown.
                if (subs.length) {
                  return (
                    <select className={inp} style={{ ...st, minWidth: 150 }} value={r.subject}
                      onChange={(e) => { const sub = subs.find((x) => x.name === e.target.value); setRow(i, { subject: e.target.value, teacherId: sub?.teacherId || '' }); }}>
                      <option value="">Select subject…</option>
                      {subs.map((s) => <option key={s.id} value={s.name}>{s.name}</option>)}
                    </select>
                  );
                }
                // Class has NO subjects → block with a clear hint (don't silently
                // show a free-text box the server will accept but that bypasses
                // the subject catalog).
                return (
                  <select className={inp} style={{ ...st, minWidth: 150, borderColor: 'var(--danger)' }} disabled value="">
                    <option value="">No subjects — add in School Academics</option>
                  </select>
                );
              })()}
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-bold text-ink">Teacher</span>
              {(() => {
                // Schools: the subject's assigned teacher (School Academics) is
                // the only choice — filled in automatically and locked.
                if (!isCenter) {
                  const subs = r.classId ? subjectsByClass[r.classId] : undefined;
                  const sub = r.subject && subs ? subs.find((x) => x.name === r.subject) : null;
                  if (!r.subject || !sub) {
                    return <select className={inp} style={st} disabled value=""><option value="">Pick a subject first…</option></select>;
                  }
                  if (!sub.teacherId) {
                    return (
                      <>
                        <select className={inp} style={{ ...st, borderColor: '#f1c784' }} disabled value=""><option value="">No teacher on this subject</option></select>
                        <span className="text-xs" style={{ color: '#9a5a00' }}>⚠ Assign a teacher to {sub.name} in School Academics first.</span>
                      </>
                    );
                  }
                  return (
                    <span className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold" title="Set in School Academics (one teacher per subject per class)"
                      style={{ background: '#e8f4ec', color: '#1a7f4b', border: '1px solid #b7dcc4', minWidth: 150 }}>
                      🔒 {sub.teacherName}
                    </span>
                  );
                }
                const opts = teachersFor(r.classId);
                const noneForCourse = isCenter && r.classId && opts.length === 0;
                return (
                  <>
                    <select className={inp} style={st} value={opts.some((t) => t.id === r.teacherId) ? r.teacherId : ''} disabled={noneForCourse}
                      onChange={(e) => setRow(i, { teacherId: e.target.value })}>
                      <option value="">{noneForCourse ? 'No teacher on this course' : 'Select…'}</option>
                      {opts.map((t) => <option key={t.id} value={t.id}>{teacherName(t)}</option>)}
                    </select>
                    {noneForCourse && <span className="text-xs" style={{ color: '#9a5a00' }}>⚠ Assign teachers to this course in Courses first.</span>}
                  </>
                );
              })()}
            </label>
            <button aria-label="Remove row" onClick={() => removeRow(i)} className="text-xs" title="Remove row"
              style={{ color: 'var(--danger)', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 900, paddingBottom: 8 }}>✕</button>
          </div>
        ))}
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <button onClick={addRow} className="pill-btn text-sm">+ Add row</button>
        <button disabled={busy} onClick={save} className="pill-btn pill-btn-primary" style={{ opacity: busy ? 0.6 : 1 }}>
          {busy ? 'Saving…' : 'Save timetable'}
        </button>
      </div>
      <p className="text-xs" style={{ color: 'var(--muted)' }}>
        Rows are saved into each class's timetable. Adding a row for a class with the same <strong>day + period</strong> updates that existing slot instead of duplicating it.
      </p>
    </div>
  );
}
