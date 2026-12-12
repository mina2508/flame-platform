import { useEffect, useState } from 'react';
import RemovedName from '../RemovedName.jsx';
import { api, cachedGet } from '../../api/client.js';
import { FilterPill, SchoolPick } from './EntityList.jsx';
import DateField from '../DateField.jsx';
import { toast } from '../Notify.jsx';
import { thisWeekRange, thisMonthRange } from '../../lib/dateRanges.js';
import { useSchoolSemesters, SemesterPill, semesterRange } from './SemesterPicker.jsx';

// Student Attendance — drill-down report (spec: student-attendance).
// Levels: all → country → school → class → student. Each breakdown row is
// clickable to drill one level deeper; a breadcrumb walks back up. The server
// already scopes results to the user's countries/schools, so this stays
// scope-agnostic. Attendance rate = (present + late) / (present + late + absent).

const LEVELS = ['all', 'country', 'school', 'class', 'student'];
const NEXT = { all: 'country', country: 'school', school: 'class', class: 'student' };
const LEVEL_LABEL = { all: 'All', country: 'Country', school: 'School', class: 'Class Grade', student: 'Student' };

const todayISO = () => new Date().toISOString().slice(0, 10);
function monthStartISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}
const rate = (attended, denom) => (denom > 0 ? `${(attended / denom * 100).toFixed(1)}%` : '—');

export default function AttendanceReport({ schoolId: fixedSchool = '', schoolName = '' }) {
  // crumbs: array of { level, id, name } describing how we drilled in.
  // A fixed school (My School) starts there and can't go above it.
  const [crumbs, setCrumbs] = useState(fixedSchool ? [{ level: 'school', id: fixedSchool, name: schoolName || 'School' }] : [{ level: 'all', id: null, name: 'All' }]);
  const [from, setFrom] = useState(monthStartISO());
  const [to, setTo] = useState(todayISO());
  const [data, setData] = useState(null);
  // Schools: once drilled into a school, filter by one of its semesters.
  const schoolCrumb = crumbs.find((c) => c.level === 'school' && c.id) || null;
  const { semesters, semesterId, setSemesterId, semester } = useSchoolSemesters(schoolCrumb?.id, !!schoolCrumb, { allowAll: true });
  function pickSemester(id) {
    setSemesterId(id);
    const sm = semesters.find((x) => x.id === id);
    if (sm?.startDate) { setFrom(sm.startDate); setTo(sm.endDate > todayISO() ? todayISO() : sm.endDate); }
  }
  const [loading, setLoading] = useState(false);

  const current = crumbs[crumbs.length - 1];

  async function load() {
    setLoading(true);
    try {
      const { data } = await api.get('/attendance/report', {
        latest: 'attreport-data',
        params: { level: current.level, id: current.id || undefined, from, to, semesterId: semesterId || undefined },
      });
      setData(data);
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not load the attendance report.');
      setData(null);
    } finally {
      setLoading(false);
    }
  }

  // While a level button waits for its choice (which country / school / class /
  // student), nothing is loaded — before, "School" silently added up every school.
  const [choosing, setChoosing] = useState(null);
  useEffect(() => { if (!choosing) load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [crumbs, from, to, semesterId, choosing]);

  // Lists for the chooser (all scoped to what this user may see).
  const [pickSchools, setPickSchools] = useState([]);
  const [pickCountries, setPickCountries] = useState([]);
  const [pickClasses, setPickClasses] = useState([]);
  const [pickStudents, setPickStudents] = useState([]);
  const [pk, setPk] = useState({ countryId: '', schoolId: '', classId: '' });
  useEffect(() => {
    if (!choosing || pickSchools.length) return;
    api.get('/schools', { params: { paged: 0, scoped: '1' } }).then((r) => setPickSchools((Array.isArray(r.data) ? r.data : (r.data?.items || [])).filter((x) => (x.kind || 'school') !== 'education_center'))).catch(() => {});
    cachedGet('/countries').then((d) => setPickCountries(Array.isArray(d) ? d : (d?.items || []))).catch(() => {});
  }, [choosing]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setPickClasses([]); setPk((x) => ({ ...x, classId: '' }));
    if (!pk.schoolId || !['class', 'student'].includes(choosing)) return;
    api.get(`/classes?schoolId=${pk.schoolId}`, { latest: 'attreport-classes' }).then((r) => setPickClasses(Array.isArray(r.data) ? r.data : (r.data?.items || []))).catch(() => {});
  }, [pk.schoolId, choosing]);
  useEffect(() => {
    setPickStudents([]);
    if (!pk.classId || choosing !== 'student') return;
    api.get(`/schools/${pk.schoolId}/students`, { latest: 'attreport-students', params: { classId: pk.classId, limit: 500 } })
      .then((r) => setPickStudents((r.data?.items || r.data || []).map((x) => ({ id: x.id, name: x.fullName }))))
      .catch(() => {});
  }, [pk.classId, choosing]); // eslint-disable-line react-hooks/exhaustive-deps

  const schoolById = (id) => pickSchools.find((x) => x.id === id);
  const countryName = (id) => pickCountries.find((x) => x.id === id)?.name || 'Country';
  // Build the breadcrumb path down to the chosen item, then load it.
  // `sid` is passed in: the school just picked isn't in `pk` yet (state updates
  // land after this call), which sent the report back to "All".
  function finish(level, item, sid = pk.schoolId) {
    const sch = schoolById(sid);
    const path = [{ level: 'all', id: null, name: 'All' }];
    if (level === 'country') path.push({ level: 'country', id: item.id, name: item.name });
    else if (sch) {
      if (sch.countryId) path.push({ level: 'country', id: sch.countryId, name: countryName(sch.countryId) });
      path.push({ level: 'school', id: sch.id, name: sch.name });
      if (level === 'class' || level === 'student') {
        const cl = level === 'class' ? item : pickClasses.find((x) => x.id === pk.classId);
        if (cl) path.push({ level: 'class', id: cl.id, name: cl.name });
      }
      if (level === 'student') path.push({ level: 'student', id: item.id, name: item.name });
    }
    setChoosing(null);
    setCrumbs(path);
  }

  // Top buttons: "All" loads at once; the others ask which one first.
  function pickLevel(level) {
    if (level === 'all') { setChoosing(null); setCrumbs([{ level, id: null, name: LEVEL_LABEL[level] }]); return; }
    setPk({ countryId: '', schoolId: '', classId: '' });
    setChoosing(level);
  }
  // Drill into a breakdown row.
  function drill(row) {
    // "Student" picked at the top shows all students; a row opens that student.
    const next = (current.level === 'student' && !current.id) ? 'student' : NEXT[current.level];
    if (!next) return;
    setCrumbs((c) => [...c, { level: next, id: row.id, name: row.name }]);
  }
  // Walk back up via breadcrumb.
  function goTo(idx) {
    setCrumbs((c) => c.slice(0, idx + 1));
  }

  // Quick filters (§18.2–18.4): constrain the view to the current week/month.
  // Both helpers always contain today, so the from/to pair is applied directly.
  function applyThisWeek() {
    const { from: f, to: t } = thisWeekRange();
    setFrom(f);
    setTo(t);
  }
  function applyThisMonth() {
    const { from: f, to: t } = thisMonthRange();
    setFrom(f);
    setTo(t);
  }
  // Highlight a quick filter when the current range matches it exactly.
  const week = thisWeekRange();
  const month = thisMonthRange();
  const weekActive = from === week.from && to === week.to;
  const monthActive = from === month.from && to === month.to;

  const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };
  const counts = data?.counts || { present: 0, absent: 0, late: 0, excused: 0 };
  const studentDetail = current.level === 'student' && !!current.id; // one student's sessions
  const canDrill = !!NEXT[current.level] || (current.level === 'student' && !current.id);

  return (
    <div className="space-y-4">
      <div className="glass-card p-5 fade-up space-y-4" style={{ borderRadius: 20 }}>
        <div>
          <h3 className="font-serif text-ink text-lg">Attendance reports</h3>
          <p className="text-sm" style={{ color: 'var(--muted)' }}>
            Drill down from all countries to a single student. Rate counts present and late as attended.
          </p>
        </div>

        {/* Level selector */}
        {!fixedSchool && <div className="flex gap-2 flex-wrap">
          {LEVELS.map((lv) => {
            const on = choosing ? choosing === lv : current.level === lv;
            return (
              <button key={lv} type="button" onClick={() => pickLevel(lv)}
                className="px-4 py-2 rounded-xl text-sm font-bold"
                style={on
                  ? { background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff', border: 'none', cursor: 'pointer' }
                  : { background: 'transparent', color: 'var(--ink)', border: '1px solid var(--line)', cursor: 'pointer' }}>
                {LEVEL_LABEL[lv]}
              </button>
            );
          })}
        </div>}

        {/* Semester (schools, once a school is selected) */}
        {schoolCrumb && semesters.length > 0 && (
          <div className="flex items-center gap-2 flex-wrap">
            <SemesterPill semesters={semesters} value={semesterId} onChange={pickSemester} allLabel="All semesters" />
            {semester && <span className="text-xs" style={{ color: 'var(--muted)' }}>{semester.yearName} · {semester.name}: {semesterRange(semester)}{semester.status === 'finalized' ? ' · 🔒 finalized' : semester.status === 'current' ? ' · current' : ''}</span>}
          </div>
        )}
        {/* Date range */}
        <div className="flex items-end gap-3 flex-wrap">
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">From</span>
            <DateField value={from} onChange={setFrom} max={to || todayISO()} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-ink">To</span>
            <DateField value={to} onChange={setTo} min={from} max={todayISO()} />
          </label>

          {/* Quick filters (§18.2): constrain to the current week/month */}
          <div className="flex gap-2">
            <button type="button" onClick={applyThisWeek}
              className="px-3 py-2 rounded-xl text-sm font-bold"
              style={weekActive
                ? { background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff', border: 'none', cursor: 'pointer' }
                : { background: 'transparent', color: 'var(--ink)', border: '1px solid var(--line)', cursor: 'pointer' }}>
              This week
            </button>
            <button type="button" onClick={applyThisMonth}
              className="px-3 py-2 rounded-xl text-sm font-bold"
              style={monthActive
                ? { background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff', border: 'none', cursor: 'pointer' }
                : { background: 'transparent', color: 'var(--ink)', border: '1px solid var(--line)', cursor: 'pointer' }}>
              This month
            </button>
          </div>
        </div>

        {/* Chooser: which country / school / class / student */}
        {choosing && (
          <div className="rounded-xl p-3 space-y-2" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
            <p className="text-sm font-bold text-ink">{{ country: 'Which country?', school: 'Which school?', class: 'Which class grade?', student: 'Which student?' }[choosing]}</p>
            <div className="flex items-center gap-2 flex-wrap">
              {choosing === 'country' ? (
                <FilterPill icon="🌍" label="Country" items={pickCountries.filter((c) => pickSchools.some((x) => x.countryId === c.id))} value=""
                  onChange={(v) => { const c = pickCountries.find((x) => x.id === v); if (c) finish('country', c); }} emptyLabel="Pick a country…" searchPlaceholder="Type a country…" />
              ) : (
                <SchoolPick schools={pickSchools} countries={pickCountries} value={pk.schoolId}
                  onChange={(v) => { setPk((x) => ({ ...x, schoolId: v })); if (v && choosing === 'school') { const sc = schoolById(v); if (sc) finish('school', sc, v); } }} emptyLabel="Pick a school…" />
              )}
              {['class', 'student'].includes(choosing) && pk.schoolId && (
                <FilterPill icon="🏷️" label="Class" items={pickClasses} value={pk.classId} emptyLabel={pickClasses.length ? 'Pick a class…' : 'No classes'}
                  onChange={(v) => { setPk((x) => ({ ...x, classId: v })); if (v && choosing === 'class') { const cl = pickClasses.find((x) => x.id === v); if (cl) finish('class', cl); } }} />
              )}
              {choosing === 'student' && pk.classId && (
                <FilterPill icon="🎒" label="Student" items={pickStudents} value="" emptyLabel={pickStudents.length ? 'Pick a student…' : 'No students'} searchPlaceholder="Type a name…"
                  onChange={(v) => { const st2 = pickStudents.find((x) => x.id === v); if (st2) finish('student', st2); }} />
              )}
              <button type="button" onClick={() => setChoosing(null)} className="text-sm font-bold" style={{ border: 'none', background: 'none', color: 'var(--muted)', cursor: 'pointer' }}>Cancel</button>
            </div>
          </div>
        )}

        {/* Breadcrumb */}
        {crumbs.length > 1 && (
          <div className="flex items-center gap-1 flex-wrap text-sm">
            {crumbs.map((c, i) => (
              <span key={i} className="flex items-center gap-1">
                {i > 0 && <span style={{ color: 'var(--muted)' }}>›</span>}
                <button type="button" onClick={() => goTo(i)}
                  className="font-bold" style={{ background: 'none', border: 'none', cursor: 'pointer', color: i === crumbs.length - 1 ? 'var(--ink)' : 'var(--flame)' }}>
                  {LEVEL_LABEL[c.level]}{c.name && c.level !== 'all' ? `: ${c.name}` : ''}
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Summary */}
      <div className="glass-card p-5 fade-up" style={{ borderRadius: 20 }}>
        <div className="flex items-center gap-6 flex-wrap">
          <div>
            <div className="text-xs font-bold" style={{ color: 'var(--muted)' }}>Attendance rate</div>
            <div className="font-serif" style={{ fontSize: 'clamp(2rem, 6vw, 3rem)', color: 'var(--flame)', lineHeight: 1 }}>
              {data?.attendanceRate != null ? `${data.attendanceRate}%` : '—'}
            </div>
          </div>
          <div className="flex gap-2 flex-wrap">
            <span className="badge badge-info" style={{ background: 'var(--good, #1a7f4b)', color: '#fff' }}>Present {counts.present}</span>
            <span className="badge badge-info" style={{ background: 'var(--danger)', color: '#fff' }}>Absent {counts.absent}</span>
            <span className="badge badge-info" style={{ background: 'var(--flame)', color: '#fff' }}>Late {counts.late}</span>
            <span className="badge badge-info" style={{ background: 'var(--sky)', color: '#fff' }}>Excused {counts.excused}</span>
          </div>
        </div>
      </div>

      {/* Breakdown */}
      <div className="glass-card p-5 fade-up" style={{ borderRadius: 20 }}>
        <h3 className="font-serif text-ink text-lg mb-2">
          {studentDetail ? 'Session detail' : current.level === 'student' ? 'Students — pick one to see their sessions' : `Breakdown by ${LEVEL_LABEL[NEXT[current.level]] || ''}`}
        </h3>

        {loading ? (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>Loading…</p>
        ) : !data || !(data.breakdown || []).length ? (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>No attendance records for this range.</p>
        ) : studentDetail ? (
          <div className="overflow-x-auto">
            <table className="text-xs w-full" style={{ borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--muted)' }}>
                  <th className="p-1">Date</th><th className="p-1">Semester</th><th className="p-1">Period</th><th className="p-1">Subject</th>
                  <th className="p-1">Class</th><th className="p-1">Status</th><th className="p-1">Reason</th>
                </tr>
              </thead>
              <tbody>
                {data.breakdown.map((r, i) => (
                  <tr key={i} style={{ borderTop: '1px solid var(--line)' }}>
                    <td className="p-1">{r.date}</td>
                    <td className="p-1">{r.semesterName || '—'}</td>
                    <td className="p-1">{r.period ?? ''}</td>
                    <td className="p-1">{r.subject || ''}</td>
                    <td className="p-1">{r.className || ''}</td>
                    <td className="p-1" style={{ textTransform: 'capitalize' }}>{r.status}</td>
                    <td className="p-1">{r.reason === 'other' && r.reasonText ? `other: ${r.reasonText}` : (r.reason || '')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="text-sm w-full" style={{ borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--muted)' }}>
                  <th className="p-2">Name</th><th className="p-2">Attended</th><th className="p-2">Rate</th>
                  {canDrill && <th className="p-2"></th>}
                </tr>
              </thead>
              <tbody>
                {data.breakdown.map((r) => (
                  <tr key={r.id} onClick={() => canDrill && drill(r)}
                    style={{ borderTop: '1px solid var(--line)', cursor: canDrill ? 'pointer' : 'default' }}>
                    <td className="p-2" style={{ color: 'var(--ink)', fontWeight: 700 }}>{(r.removed || (!r.name && (current.level === 'class' || current.level === 'student'))) ? <RemovedName name={r.name} removed /> : (r.name || r.id)}
                      {r.joinedDate && (current.level === 'class' || current.level === 'student') && <span className="block text-xs font-normal" style={{ color: 'var(--muted)' }}>{`joined ${r.joinedDate}`}</span>}</td>
                    <td className="p-2" style={{ color: 'var(--muted)' }}>{r.attended}/{r.denom}</td>
                    <td className="p-2" style={{ color: 'var(--ink)' }}>{rate(r.attended, r.denom)}</td>
                    {canDrill && <td className="p-2" style={{ color: 'var(--flame)' }}>›</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
