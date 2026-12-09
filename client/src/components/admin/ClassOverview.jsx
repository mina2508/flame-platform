// School → Class Overview: pick a school, see each class with its subjects
// (teacher, scale, pass, weight, curriculum, grade components) and its weekly
// timetable. Read-only; editing stays in Academics / Timetables.
import { useEffect, useState } from 'react';
import { api, cachedGet } from '../../api/client.js';
import { SubjectCards, TimetableGrid } from '../../pages/detail/ClassAcademics.jsx';

const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
const st = { borderColor: 'var(--line)' };

function ClassPanel({ cls, open, onToggle }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!open || d) return;
    api.get(`/details/class/${cls.id}`).then((r) => setD(r.data)).catch((e) => setErr(e?.response?.data?.error || 'Could not load this class.'));
  }, [open, cls.id, d]);
  const missing = d ? (d.subjects || []).filter((s) => !s.teacher).length : 0;
  return (
    <div className="glass-card fade-up" style={{ borderRadius: 18 }}>
      <button type="button" onClick={onToggle} className="w-full flex items-center gap-3 flex-wrap p-4 text-left" style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
        <span style={{ color: 'var(--muted)' }}>{open ? '▾' : '▸'}</span>
        <span className="font-serif text-ink text-lg">{cls.name}</span>
        <span className="badge" style={{ background: '#eef3f7', color: 'var(--ink)' }}>🎒 {cls.studentCount || 0} students</span>
        {d && <span className="badge" style={{ background: '#eef3f7', color: 'var(--ink)' }}>📚 {(d.subjects || []).length} subjects</span>}
        {d && <span className="badge" style={{ background: '#eef3f7', color: 'var(--ink)' }}>🗓️ {(d.timetable || []).length} periods / week</span>}
        {d && missing > 0 && <span className="badge" style={{ background: '#fff3e0', color: '#9a5a00' }}>⚠ {missing} without a teacher</span>}
        <a href={`/class/${cls.id}`} onClick={(e) => e.stopPropagation()} className="ml-auto text-xs font-bold" style={{ color: 'var(--sky)' }}>Open class page ↗</a>
      </button>
      {open && (
        <div className="px-4 pb-4 space-y-4">
          {err && <p className="text-sm" style={{ color: 'var(--danger)' }}>{err}</p>}
          {!err && !d && <p className="text-sm" style={{ color: 'var(--muted)' }}>Loading…</p>}
          {d && (
            <>
              <div>
                <h4 className="text-xs font-black uppercase mb-2" style={{ color: 'var(--muted)' }}>Subjects</h4>
                <SubjectCards d={d} />
              </div>
              <div>
                <h4 className="text-xs font-black uppercase mb-2" style={{ color: 'var(--muted)' }}>Weekly timetable</h4>
                <TimetableGrid d={d} />
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default function ClassOverview() {
  const [countries, setCountries] = useState([]);
  const [countryId, setCountryId] = useState('');
  const [schools, setSchools] = useState([]);
  const [schoolId, setSchoolId] = useState('');

  const [ready, setReady] = useState(false);
  // Default: the first country (in the list order) that has a school, with
  // its first school selected.
  useEffect(() => {
    Promise.all([
      cachedGet('/countries').catch(() => []),
      api.get('/schools', { params: { kind: 'school', paged: 0 } }).then((r) => (Array.isArray(r.data) ? r.data : (r.data?.items || []))).catch(() => []),
    ]).then(([c, allSchools]) => {
      const list = Array.isArray(c) ? c : [];
      setCountries(list);
      const withSchools = new Set(allSchools.map((x) => x.countryId).filter(Boolean));
      const first = list.find((x) => withSchools.has(x.id)) || list[0];
      setCountryId(first?.id || '');
      setReady(true);
    });
  }, []);
  const [classes, setClasses] = useState(null);
  const [open, setOpen] = useState({});

  useEffect(() => {
    if (!ready) return;
    const params = { kind: 'school', paged: 0 };
    if (countryId) params.countryId = countryId;
    api.get('/schools', { params }).then((r) => {
      const items = Array.isArray(r.data) ? r.data : (r.data?.items || []);
      setSchools(items);
      setSchoolId(items[0]?.id || '');
    }).catch(() => { setSchools([]); setSchoolId(''); });
  }, [countryId, ready]);

  useEffect(() => {
    if (!schoolId) { setClasses(null); return; }
    setClasses(null); setOpen({});
    api.get(`/schools/${schoolId}`).then((r) => setClasses(r.data?.classes || [])).catch(() => setClasses([]));
  }, [schoolId]);

  const allOpen = classes && classes.length > 0 && classes.every((c) => open[c.id]);
  return (
    <div className="space-y-4">
      <div className="glass-card p-4 fade-up flex items-center gap-2 flex-wrap" style={{ borderRadius: 18 }}>
        <label className="text-sm font-bold text-ink">Country</label>
        <select className={inp} style={st} value={countryId} onChange={(e) => setCountryId(e.target.value)}>
          <option value="">All countries</option>
          {countries.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <label className="text-sm font-bold text-ink">School</label>
        <select className={inp} style={st} value={schoolId} onChange={(e) => setSchoolId(e.target.value)}>
          {schools.length === 0 && <option value="">{countryId ? 'No schools in this country' : 'No schools'}</option>}
          {schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <span className="text-xs" style={{ color: 'var(--muted)' }}>Each class with its subjects, teachers and weekly timetable. Edit them in Academics and Timetables.</span>
        {classes && classes.length > 0 && (
          <button type="button" className="pill-btn text-xs ml-auto" onClick={() => setOpen(allOpen ? {} : Object.fromEntries(classes.map((c) => [c.id, true])))}>
            {allOpen ? 'Collapse all' : 'Expand all'}
          </button>
        )}
      </div>
      {!schoolId && schools.length === 0 && <p className="text-sm" style={{ color: 'var(--muted)' }}>{countryId ? 'No schools in this country.' : 'No schools yet.'}</p>}
      {classes === null && schoolId && <p className="text-sm" style={{ color: 'var(--muted)' }}>Loading…</p>}
      {classes && classes.length === 0 && <p className="text-sm" style={{ color: 'var(--muted)' }}>This school has no classes yet.</p>}
      {(classes || []).map((cls) => (
        <ClassPanel key={cls.id} cls={cls} open={!!open[cls.id]} onToggle={() => setOpen((o) => ({ ...o, [cls.id]: !o[cls.id] }))} />
      ))}
    </div>
  );
}
