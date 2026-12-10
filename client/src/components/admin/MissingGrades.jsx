// School → Reports → Missing Grades: for one semester, every class → subject →
// student whose grade is not entered yet (component subjects list the missing
// components). Reached from the "Finalize semester" check too (?semester=…).
// Grades only count as MISSING once the semester has ended; while it is still
// running the same list is shown as neutral "not entered yet" progress.
import { useEffect, useState } from 'react';
import { api, cachedGet } from '../../api/client.js';
import { CountrySelect, FilterPill } from './EntityList.jsx';
import { useSchoolSemesters, SemesterPill, semesterRange } from './SemesterPicker.jsx';

export default function MissingGrades({ schoolId: fixedSchool = '' } = {}) {
  const qs = new URLSearchParams(window.location.search);
  const [countries, setCountries] = useState([]);
  const [countryId, setCountryId] = useState('');
  const [schools, setSchools] = useState([]);
  const [schoolId, setSchoolId] = useState(fixedSchool || qs.get('school') || '');
  const { semesters, semesterId, setSemesterId, semester } = useSchoolSemesters(schoolId, !!schoolId);
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => { cachedGet('/countries').then((c) => setCountries(Array.isArray(c) ? c : [])).catch(() => {}); }, []);
  useEffect(() => {
    if (fixedSchool) return;
    const params = { kind: 'school', paged: 0, scoped: '1' }; // only schools the user may see
    if (countryId) params.countryId = countryId;
    api.get('/schools', { params }).then((r) => {
      const items = Array.isArray(r.data) ? r.data : (r.data?.items || []);
      setSchools(items);
      setSchoolId((cur) => (cur && items.some((x) => x.id === cur) ? cur : (items[0]?.id || '')));
    }).catch(() => setSchools([]));
  }, [countryId]);
  // Deep link: preselect the semester passed in the URL once the list loads.
  // Otherwise prefer the latest semester that has ENDED but isn't finalized —
  // that's where grades are really missing.
  useEffect(() => {
    const want = qs.get('semester');
    if (want && semesters.some((s) => s.id === want)) { setSemesterId(want); return; }
    const ended = semesters.filter((s) => s.status === 'ended').sort((a, b) => String(b.endDate).localeCompare(String(a.endDate)))[0];
    if (ended) setSemesterId(ended.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [semesters]);

  useEffect(() => {
    setData(null); setErr('');
    if (!semesterId) return;
    // Ignore an older semester's answer arriving after a newer selection.
    let alive = true;
    api.get(`/semesters/${semesterId}/missing-grades`).then((r) => { if (alive) setData(r.data); }).catch((e) => { if (alive) setErr(e?.response?.data?.error || 'Could not load.'); });
    return () => { alive = false; };
  }, [semesterId]);

  // Running (or upcoming) semester → nothing is "missing" yet.
  const running = !!semester && (semester.status === 'current' || semester.status === 'upcoming');
  const tone = running ? { bg: '#eef4fb', fg: '#1d5fa8' } : { bg: '#fff3e0', fg: '#9a5a00' };
  const word = running ? 'to enter' : 'missing';

  return (
    <div className="space-y-4">
      <div className="glass-card p-4 fade-up" style={{ borderRadius: 18 }}>
        <div className="flex items-center gap-2 flex-wrap">
          {!fixedSchool && (<>
          <CountrySelect countries={countries} value={countryId} onChange={setCountryId} />
          <FilterPill icon="🏫" label="School" items={schools} value={schoolId} onChange={setSchoolId} searchPlaceholder="Type a school…" emptyLabel="No schools" />
          </>)}
          <SemesterPill semesters={semesters} value={semesterId} onChange={setSemesterId} />
        </div>
        <p className="text-xs mt-2" style={{ color: 'var(--muted)' }}>
          Grades count as missing only after a semester ends — while it is running this shows what is still to be entered. A semester can only be finalized when nothing is missing (an admin can override).
          {semester && ` ${semester.yearName} · ${semester.name}: ${semesterRange(semester)}.`}
        </p>
      </div>

      {data?.mineOnly && <p className="text-xs font-bold" style={{ color: '#1d5fa8' }}>👩‍🏫 Showing only the subjects you teach.</p>}
      {schoolId && !semesters.length && <p className="text-sm" style={{ color: 'var(--muted)' }}>This school has no semesters yet — add them in Academics.</p>}
      {err && <p className="text-sm" style={{ color: 'var(--danger)' }}>{err}</p>}
      {semesterId && !data && !err && <p className="text-sm" style={{ color: 'var(--muted)' }}>Loading…</p>}

      {data && (
        data.total === 0 ? (
          data.mineOnly && data.subjectCount === 0 ? (
            <div className="glass-card p-5 fade-up" style={{ borderRadius: 18, background: '#f4f8fc', color: 'var(--ink)' }}>
              <strong>{`You don't teach any subject in ${data.semester.yearName} · ${data.semester.name}`}</strong>
              <span className="block text-sm" style={{ color: 'var(--muted)' }}>Nothing for you to grade here.</span>
            </div>
          ) : data.subjectCount === 0 ? (
            <div className="glass-card p-5 fade-up" style={{ borderRadius: 18, background: '#f4f8fc', color: 'var(--ink)' }}>
              <strong>{`No subjects are set up for ${data.semester.yearName} · ${data.semester.name}`}</strong>
              <span className="block text-sm" style={{ color: 'var(--muted)' }}>Nothing to grade. Add subjects in Academics if this semester should have grades.</span>
            </div>
          ) : data.studentCount === 0 ? (
            <div className="glass-card p-5 fade-up" style={{ borderRadius: 18, background: '#f4f8fc', color: 'var(--ink)' }}>
              <strong>{`No students were at the school during ${data.semester.yearName} · ${data.semester.name}`}</strong>
              <span className="block text-sm" style={{ color: 'var(--muted)' }}>{`Every current student joined after ${data.semester.endDate}, so there is nothing to grade here. Set an earlier joining date on a student's page to include them.`}</span>
            </div>
          ) : (
            <div className="glass-card p-5 fade-up" style={{ borderRadius: 18, background: '#e8f4ec', color: '#1a7f4b' }}>
              <strong>✓ All grades are entered</strong> {`for ${data.semester.name} (${data.studentCount} student(s)). It can be finalized.`}
            </div>
          )
        ) : (
          <>
            <div className="glass-card p-4 fade-up flex items-center gap-3 flex-wrap" style={{ borderRadius: 18, background: tone.bg, color: tone.fg }}>
              <strong>{running ? `🕒 ${data.total} grade(s) not entered yet` : `⚠ ${data.total} grade(s) missing`}</strong>
              <span className="text-sm">{`in ${data.classes.length} class(es) — ${data.semester.yearName} · ${data.semester.name}`}</span>
              {running && <span className="text-xs w-full">{`The semester is still running (ends ${semester.endDate}) — this is progress, not a problem. Anything still empty after that date becomes missing.`}</span>}
              <a href="/admin?tab=marks" className="pill-btn text-xs ml-auto">✏️ Open Grade Entry</a>
            </div>
            {data.classes.map((cl) => (
              <div key={cl.classId} className="glass-card p-4 fade-up" style={{ borderRadius: 18 }}>
                <h3 className="font-serif text-ink text-lg mb-2">{cl.className} <span className="text-sm" style={{ color: 'var(--muted)' }}>{`(${cl.subjects.reduce((n, s) => n + s.students.length, 0)} ${word})`}</span></h3>
                <div className="grid gap-2">
                  {cl.subjects.map((su) => (
                    <div key={su.classSubjectId} className="rounded-xl border p-3 bg-white text-sm" style={{ borderColor: 'var(--line)' }}>
                      <div className="flex items-center gap-2 flex-wrap mb-1.5">
                        <strong className="text-ink">{su.subject}</strong>
                        <span className="text-xs" style={{ color: su.teacherName ? 'var(--muted)' : '#9a5a00' }}>👩‍🏫 {su.teacherName || 'no teacher assigned'}</span>
                        <span className="badge ml-auto" style={{ background: tone.bg, color: tone.fg }}>{`${su.students.length} ${word}`}</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {su.students.map((st) => (
                          <a key={st.studentId} href={`/student/${st.studentId}`} className="badge" style={{ background: '#f4f8fc', color: 'var(--ink)' }}>
                            {st.name}{st.missing ? ` — ${st.missing.join(', ')}` : ''}
                          </a>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </>
        )
      )}
    </div>
  );
}
