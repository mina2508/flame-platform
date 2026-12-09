import { useEffect, useState } from 'react';
import { api, cachedGet } from '../../api/client.js';
import PastJoinNotice from '../ui/PastJoinNotice.jsx';
import { todayLocal } from '../../lib/today.js';
import DateField from '../DateField.jsx';
import { toast } from '../Notify.jsx';
import Pagination from './Pagination.jsx';
import { ListHeader, ListToolbar, Notice, EntityCard, inputCls, FilterPill } from './EntityList.jsx';
import { useListRefresh } from '../../lib/useListRefresh.js';
import { usePeopleScope } from '../../lib/peopleScope.jsx';
import CourseTeacherPicker, { needsTeacherChoice } from './CourseTeacherPicker.jsx';

export default function StudentsAdmin() {
  const peopleScope = usePeopleScope();
  const isCtr = peopleScope === 'education_center';
  const [schools, setSchools] = useState([]);
  const [countries, setCountries] = useState([]);
  const [classes, setClasses] = useState([]);
  const [students, setStudents] = useState([]);
  const [schoolId, setSchoolId] = useState('');
  const [countryId, setCountryId] = useState(''); // create-form country
  // filters + search + pagination
  const [fCountry, setFCountry] = useState('');
  const [fSchool, setFSchool] = useState('');
  const [fClass, setFClass] = useState('');
  const [filterClasses, setFilterClasses] = useState([]);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(20);
  const [total, setTotal] = useState(null);
  const [f, setF] = useState({ fullName: '', birthday: '', enrolledDate: todayLocal(), phone: '', classId: '', fatherName: '', fatherContact: '', motherName: '', motherContact: '', courseTeacherId: '' });

  async function loadBase() {
    const schoolsUrl = isCtr ? '/schools?kind=education_center&perPage=200' : '/schools?perPage=200';
    const [s, c] = await Promise.all([cachedGet(schoolsUrl), cachedGet('/countries')]);
    setSchools(Array.isArray(s) ? s : (s?.items || [])); setCountries(c);
  }
  useEffect(() => { loadBase(); /* eslint-disable-next-line */ }, [peopleScope]);

  async function loadStudents(country = fCountry, school = fSchool, cls = fClass, pg = page, pp = perPage, term = q) {
    const params = new URLSearchParams({ page: pg, perPage: pp });
    if (peopleScope === 'school' || peopleScope === 'education_center') params.append('schoolKind', peopleScope);
    if (country) params.append('countryId', country);
    if (school) params.append('schoolId', school);
    if (cls) params.append('classId', cls);
    if (term) params.append('q', term);
    const { data } = await api.get('/students?' + params.toString());
    if (Array.isArray(data)) { setStudents(data); setTotal(null); }
    else { setStudents(data.items || []); setTotal(data.total ?? null); }
  }
  useEffect(() => { loadStudents(); /* eslint-disable-next-line */ }, [fCountry, fSchool, fClass, page, perPage, peopleScope]);
  useListRefresh(() => loadStudents());
  useEffect(() => {
    const t = setTimeout(() => { if (page !== 1) setPage(1); else loadStudents(fCountry, fSchool, fClass, 1, perPage, q); }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line
  }, [q]);

  async function loadClasses(sid) {
    setClasses(sid ? (await api.get(`/classes?schoolId=${sid}`)).data : []);
  }
  // Load the class list for the filter bar when a school filter is chosen.
  useEffect(() => {
    if (!fSchool) { setFilterClasses([]); return; }
    api.get(`/classes?schoolId=${fSchool}`).then(r => setFilterClasses(r.data || [])).catch(() => setFilterClasses([]));
  }, [fSchool]);

  const [busy, setBusy] = useState(false);

  async function add(e) {
    e.preventDefault();
    if (!f.classId) return toast.error(isCtr ? 'Select a country, education center and class — a learner must be linked to a class.' : 'Select a country, school and class — a student must be linked to a class.');
    if (busy) return;
    if (isCtr && await needsTeacherChoice(f.classId, f.courseTeacherId)) return toast.error('This course has several teachers — pick the learner’s teacher.');
    setBusy(true);
    try {
      const chosenSchool = schools.find(s => s.id === schoolId);
      const chosenClass = classes.find(c => c.id === f.classId);
      const { courseTeacherId, ...rest } = f;
      const { data } = await api.post('/students', { ...rest, ...(isCtr ? { courseTeacherId: courseTeacherId || null } : {}) });
      const optimistic = {
        ...data,
        classLevel: { name: chosenClass?.name, school: chosenSchool ? { name: chosenSchool.name } : null },
      };
      setStudents(prev => [optimistic, ...prev.filter(s => s.id !== data.id)]);
      setF({ fullName: '', birthday: '', enrolledDate: todayLocal(), phone: '', classId: '', fatherName: '', fatherContact: '', motherName: '', motherContact: '', courseTeacherId: '' });
      setCountryId(''); setSchoolId(''); setClasses([]);
      setFCountry(''); setFSchool(''); setFClass('');
      loadStudents('', '', '', 1, perPage, q); // background reconcile
      toast.success(isCtr ? 'Learner added' : 'Student added');
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not add student.');
    } finally {
      setBusy(false);
    }
  }

  const [showAdd, setShowAdd] = useState(false);

  const inp = "border rounded-xl px-3 py-2 text-sm";
  const schoolsForCountry = fCountry ? schools.filter(s => s.countryId === fCountry) : schools;

  return (
    <div>
      <ListHeader
        hint={<>Each {isCtr ? 'learner' : 'student'} is linked to {isCtr ? 'an education center' : 'a school'} and class. Open any {isCtr ? 'learner' : 'student'} for full details, edit and delete.</>}
        addLabel={isCtr ? '+ Add Learner' : '+ Add Student'} showAdd={showAdd} onToggleAdd={() => setShowAdd(x => !x)} />

      {showAdd && (
      <form onSubmit={add} className="grid gap-2 p-4 rounded-2xl mb-4" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
        {/* Cascade: Country → School → Class */}
        <div className="flex gap-2 flex-wrap">
          <select value={countryId} onChange={e => { setCountryId(e.target.value); setSchoolId(''); setClasses([]); setF({ ...f, classId: '' }); }} className={inp} style={{ borderColor: 'var(--line)' }} required>
            <option value="">Country * ...</option>
            {countries.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select value={schoolId} onChange={e => { setSchoolId(e.target.value); loadClasses(e.target.value); setF({ ...f, classId: '' }); }} className={inp} style={{ borderColor: 'var(--line)' }} required disabled={!countryId}>
            <option value="">{isCtr ? 'Education Center * ...' : 'School * ...'}</option>
            {schools.filter(s => s.countryId === countryId).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select value={f.classId} onChange={e => setF({ ...f, classId: e.target.value, courseTeacherId: '' })} className={inp} style={{ borderColor: 'var(--line)' }} required disabled={!schoolId}>
            <option value="">{isCtr ? 'Course * ...' : 'Class * ...'}</option>
            {classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {schoolId && classes.length === 0 && (
            <span className="text-xs self-center" style={{ color: 'var(--danger)' }}>{isCtr ? 'No classes in this center yet — add one in Database → Education Centers.' : 'No classes in this school yet — add one in Database → Schools.'}</span>
          )}
          {isCtr && f.classId && (
            <div className="w-full"><CourseTeacherPicker classId={f.classId} value={f.courseTeacherId} onChange={(v) => setF((x) => ({ ...x, courseTeacherId: v }))} className={inp} style={{ borderColor: 'var(--line)' }} /></div>
          )}
        </div>
        <div className="flex gap-2 flex-wrap">
          <input placeholder={isCtr ? 'Learner name *' : 'Student name *'} value={f.fullName} onChange={e => setF({ ...f, fullName: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} required />
          <DateField value={f.birthday} onChange={v => setF({ ...f, birthday: v })} max={new Date().toISOString().slice(0,10)} placeholder="Birthday" />
          <label className="flex items-center gap-1 text-xs font-bold" style={{ color: 'var(--muted)' }} title="When the student joined the school — attendance and grades count from this date">Joined <DateField value={f.enrolledDate} onChange={v => setF({ ...f, enrolledDate: v })} placeholder="Joining date" /></label>
          <PastJoinNotice schoolId={schoolId} classId={f.classId} date={f.enrolledDate} />
          <input placeholder="Phone" value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} />
        </div>
        <div className="flex gap-2 flex-wrap">
          <input placeholder="Father name" value={f.fatherName} onChange={e => setF({ ...f, fatherName: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
          <input placeholder="Father contact" value={f.fatherContact} onChange={e => setF({ ...f, fatherContact: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
        </div>
        <div className="flex gap-2 flex-wrap">
          <input placeholder="Mother name" value={f.motherName} onChange={e => setF({ ...f, motherName: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
          <input placeholder="Mother contact" value={f.motherContact} onChange={e => setF({ ...f, motherContact: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
        </div>
        <button disabled={busy} className="pill-btn pill-btn-primary text-sm justify-self-start" style={{ opacity: busy ? 0.6 : 1 }}>{busy ? 'Saving…' : 'Save student'}</button>
      </form>
      )}

      <ListToolbar q={q} onQ={setQ} placeholder={'🔍 Search by name…'}
        countries={countries} country={fCountry} onCountry={(id) => { setFCountry(id); setFSchool(''); setFClass(''); setPage(1); }}
        count={total != null ? total : students.length} noun={isCtr ? 'learners' : 'students'}>
        <FilterPill icon={isCtr ? '🎓' : '🏫'} label={isCtr ? 'Center' : 'School'} items={schoolsForCountry} value={fSchool}
          onChange={(v) => { setFSchool(v); setFClass(''); setPage(1); }} allLabel={isCtr ? 'All centers' : 'All schools'} searchPlaceholder="Type to search…" />
        <select value={fClass} onChange={e => { setFClass(e.target.value); setPage(1); }} className={inputCls} style={{ borderColor: 'var(--line)' }} disabled={!fSchool}>
          <option value="">All classes</option>
          {filterClasses.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </ListToolbar>

      {(() => {
        const n = students.filter(st => !st.classLevel?.name).length;
        return n > 0 ? <Notice>{n} {n === 1 ? (isCtr ? 'learner has' : 'student has') : (isCtr ? 'learners have' : 'students have')} no class assigned.</Notice> : null;
      })()}

      <div className="space-y-2">
        {students.map(st => (
          <EntityCard key={st.id}
            title={st.fullName}
            warn={!st.classLevel?.name} warnLabel="No class"
            meta={`${st.classLevel?.school?.name ? `🏫 ${st.classLevel.school.name}` : ''}${st.classLevel?.name ? ` · ${st.classLevel.name}` : ''}${st.phone ? ` · ${st.phone}` : ''}`}
            manageHref={`/student/${st.id}`} />
        ))}
        {students.length === 0 && <p className="text-xs" style={{ color: 'var(--muted)' }}>{isCtr ? 'No learners found.' : 'No students found.'}</p>}
      </div>

      <Pagination page={page} perPage={perPage} total={total}
        onPage={setPage} onPerPage={(n) => { setPerPage(n); setPage(1); }} />
    </div>
  );
}
