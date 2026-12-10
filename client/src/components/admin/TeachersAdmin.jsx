import { useEffect, useState } from 'react';
import { api, cachedGet } from '../../api/client.js';
import { todayLocal } from '../../lib/today.js';
import DateField from '../DateField.jsx';
import { toast } from '../Notify.jsx';
import { emailError } from '../../lib/validate.js';
import AccountBadge from './AccountBadge.jsx';
import Pagination from './Pagination.jsx';
import { ListHeader, ListToolbar, Notice, EntityCard, inputCls, FilterPill } from './EntityList.jsx';
import { useListRefresh } from '../../lib/useListRefresh.js';
import { usePeopleScope } from '../../lib/peopleScope.jsx';

export default function TeachersAdmin() {
  const peopleScope = usePeopleScope();
  const isCtr = peopleScope === 'education_center';
  const [teachers, setTeachers] = useState([]);
  const [countries, setCountries] = useState([]);
  const [schools, setSchools] = useState([]);
  // filters + search + pagination
  const [fCountry, setFCountry] = useState('');
  const [fSchool, setFSchool] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(20);
  const [total, setTotal] = useState(null);
  // create form (teachers attach to a school only — not to a class grade)
  const [f, setF] = useState({ fullName: '', birthdate: '', joinDate: todayLocal(), nationality: '', contact: '', email: '', schoolId: '', teacherFlags: [] });
  const today = new Date().toISOString().slice(0, 10);

  // Teacher form flags (requirements §4.7): which of the 3 forms a teacher may fill.
  const FLAGS = [
    { id: 'morning_assembly', label: 'Morning Assembly' },
    { id: 'values', label: 'Values' },
    { id: 'activities', label: 'Activities' },
  ];
  const toggleFlag = (list, id) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const flagChip = (on) => on
    ? { background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff', border: 'none', cursor: 'pointer' }
    : { background: '#fff', color: 'var(--muted)', border: '1px solid var(--line)', cursor: 'pointer' };

  async function loadBase() {
    const schoolsUrl = peopleScope === 'education_center' ? '/schools?kind=education_center&perPage=200' : '/schools?perPage=200';
    const [c, s] = await Promise.all([cachedGet('/countries'), cachedGet(schoolsUrl)]);
    setCountries(c); setSchools(Array.isArray(s) ? s : (s?.items || []));
  }
  useEffect(() => { loadBase(); /* eslint-disable-next-line */ }, [peopleScope]);

  async function loadTeachers(country = fCountry, school = fSchool, pg = page, pp = perPage, term = q) {
    const params = new URLSearchParams({ type: 'Teacher', page: pg, perPage: pp });
    if (peopleScope === 'school' || peopleScope === 'education_center') params.append('schoolKind', peopleScope);
    if (country) params.append('countryId', country);
    if (school) params.append('schoolId', school);
    if (term) params.append('q', term);
    const { data } = await api.get('/people?' + params.toString());
    if (Array.isArray(data)) { setTeachers(data); setTotal(null); }
    else { setTeachers(data.items || []); setTotal(data.total ?? null); }
  }
  useEffect(() => { loadTeachers(); /* eslint-disable-next-line */ }, [fCountry, fSchool, page, perPage, peopleScope]);
  // Refetch when returning from a detail page (delete/edit elsewhere), focus, etc.
  useListRefresh(() => loadTeachers());
  // Debounced search: reset to page 1 (or reload in place if already there).
  useEffect(() => {
    const t = setTimeout(() => { if (page !== 1) setPage(1); else loadTeachers(fCountry, fSchool, 1, perPage, q); }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line
  }, [q]);

  const [busy, setBusy] = useState(false);

  async function add(e) {
    e.preventDefault();
    if (busy) return;
    if (!f.schoolId) { toast.error(isCtr ? 'An education center is required for teachers.' : 'A school is required for teachers.'); return; }
    const emErr = emailError(f.email);
    if (emErr) { toast.error(emErr); return; }
    setBusy(true);
    try {
      const chosenSchool = schools.find(s => s.id === f.schoolId);
      const { data } = await api.post('/people', {
        fullName: f.fullName, birthdate: f.birthdate || null, joinDate: f.joinDate || null, position: 'Teacher',
        nationality: f.nationality, contact: f.contact, email: f.email, schoolId: f.schoolId || null,
        teacherFlags: f.teacherFlags,
      });

      // Optimistically show the new teacher immediately (clear filters so it's visible).
      const optimistic = {
        ...data,
        school: chosenSchool ? { name: chosenSchool.name, countryRef: null } : null,
      };
      setFCountry(''); setFSchool('');
      setTeachers(prev => [optimistic, ...prev.filter(t => t.id !== data.id)]);
      setF({ fullName: '', birthdate: '', joinDate: todayLocal(), nationality: '', contact: '', email: '', schoolId: '', teacherFlags: [] });

      // Reconcile with the server (fills in nested relations) without blocking the UI.
      loadTeachers('', '');
      toast.success('Teacher added');
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not add teacher.');
    } finally {
      setBusy(false);
    }
  }

  const [showAdd, setShowAdd] = useState(false);

  // Remove a layered school role from a Resident/Priest, reverting them to
  // their pure base identity (the server preserves `position`, clears
  // `assignedRole` + schoolId). Admin-only on the server (403 otherwise).
  async function unassign(t) {
    try {
      await api.post(`/people/${t.id}/unassign-role`);
      toast.success(`${t.fullName} reverted to ${t.position}`);
      loadTeachers();
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not unassign the role.');
    }
  }

  const inp = "border rounded-xl px-3 py-2 text-sm";
  const schoolsForCountry = fCountry ? schools.filter(s => s.countryId === fCountry) : schools;

  return (
    <div>
      <ListHeader
        hint={`Teachers are assigned to ${isCtr ? 'an education center' : 'a school'}. Open any teacher for full details, edit and delete.`}
        addLabel="+ Add Teacher" showAdd={showAdd} onToggleAdd={() => setShowAdd(x => !x)} />

      {/* Create form (toggled by the + Add button) */}
      {showAdd && (
      <form onSubmit={add} className="grid gap-2 p-4 rounded-2xl mb-4" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
        <div className="flex gap-2 flex-wrap">
          <input placeholder="Teacher name *" value={f.fullName} onChange={e => setF({ ...f, fullName: e.target.value })} className={`${inp} flex-1 min-w-[140px]`} style={{ borderColor: 'var(--line)' }} required />
          <div>
            <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>Birthdate</span>
            <DateField value={f.birthdate} onChange={v => setF({ ...f, birthdate: v })} max={today} placeholder="Birthdate" />
          </div>
          <div title="When they started teaching at our school (info)">
            <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>Joined</span>
            <DateField value={f.joinDate} onChange={v => setF({ ...f, joinDate: v })} placeholder="Joining date" />
          </div>
        </div>
        <div className="flex gap-2 flex-wrap">
          <input placeholder="Nationality" value={f.nationality} onChange={e => setF({ ...f, nationality: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
          <input placeholder="Contact" value={f.contact} onChange={e => setF({ ...f, contact: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
          <input type="email" placeholder="Email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
        </div>
        <div className="flex gap-2 flex-wrap">
          <select value={f.schoolId} onChange={e => setF({ ...f, schoolId: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} required>
            <option value="">{isCtr ? 'Education Center * (required)...' : 'School * (required)...'}</option>
            {schools.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        {/* Form flags gate the 8 FLAME log forms — school-only. Education
            centers have no morning assembly / values / activities, so hidden. */}
        {!isCtr && (
          <div>
            <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>
              Form flags — which forms this teacher may fill (and log in to use)
            </span>
            <div className="flex gap-2 flex-wrap">
              {FLAGS.map((fl) => (
                <button key={fl.id} type="button" onClick={() => setF({ ...f, teacherFlags: toggleFlag(f.teacherFlags, fl.id) })}
                  className="px-2.5 py-1 rounded-full text-xs font-bold" style={flagChip(f.teacherFlags.includes(fl.id))}>
                  {f.teacherFlags.includes(fl.id) ? '✓ ' : ''}{fl.label}
                </button>
              ))}
            </div>
            <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>No flags = list record only (can't fill forms).</p>
          </div>
        )}
        <button disabled={busy} className="pill-btn pill-btn-primary text-sm justify-self-start" style={{ opacity: busy ? 0.6 : 1 }}>{busy ? 'Saving…' : 'Save teacher'}</button>
      </form>
      )}

      <ListToolbar q={q} onQ={setQ} placeholder={'🔍 Search by name…'}
        countries={countries} country={fCountry} onCountry={(id) => { setFCountry(id); setFSchool(''); setPage(1); }}
        count={total != null ? total : teachers.length} noun="teachers">
        <FilterPill icon={isCtr ? '🎓' : '🏫'} label={isCtr ? 'Center' : 'School'} items={schoolsForCountry} value={fSchool}
          onChange={(v) => { setFSchool(v); setPage(1); }} allLabel={isCtr ? 'All centers' : 'All schools'} searchPlaceholder="Type to search…" />
      </ListToolbar>

      {(() => {
        const n = teachers.filter(t => !t.school?.name).length;
        return n > 0 ? <Notice>{n} {n === 1 ? 'teacher is' : 'teachers are'} not assigned to {isCtr ? 'a center' : 'a school'}.</Notice> : null;
      })()}

      {/* List */}
      <div className="space-y-2">
        {teachers.map(t => (
          <EntityCard key={t.id}
            title={`👩‍🏫 ${t.fullName}`}
            badges={<>
              <AccountBadge person={t} />
              {t.teacherLeftAt && <span className="badge text-xs ml-2" style={{ background: '#fdecec', color: '#b42318' }}>{`⛔ No longer teaching · since ${String(t.teacherLeftAt).slice(0, 10)}`}</span>}
              {/* Dual-role: when a Resident/Priest also holds a school role,
                  show their base identity so it's clear they keep it. */}
              {t.assignedRole && ['Resident', 'Priest'].includes(t.position) && (
                <span className="badge text-xs ml-2" style={{ background: 'rgba(31,45,61,0.08)', color: 'var(--ink)' }}>
                  {t.position} · also {t.assignedRole}
                </span>
              )}
            </>}
            warn={!t.school?.name} warnLabel="Unassigned"
            meta={`${t.school?.name ? `🏫 ${t.school.name}` : ''}${t.school?.countryRef?.name ? ` · 🌍 ${t.school.countryRef.name}` : ''}`}
            chips={Array.isArray(t.teacherFlags) ? t.teacherFlags.map((fl) => FLAGS.find((x) => x.id === fl)?.label || fl) : []}
            actions={t.assignedRole && ['Resident', 'Priest'].includes(t.position) ? (
              /* Un-assign the school role from a Resident/Priest, reverting
                 them to their pure base identity. Admin-gated server-side. */
              <button onClick={() => unassign(t)} className="text-xs font-bold" style={{ color: 'var(--flame)', background: 'none', border: 'none', cursor: 'pointer' }}>
                Unassign role
              </button>
            ) : null}
            manageHref={`/person/${t.id}`} />
        ))}
        {teachers.length === 0 && <p className="text-xs" style={{ color: 'var(--muted)' }}>No teachers found.</p>}
      </div>

      <Pagination page={page} perPage={perPage} total={total}
        onPage={setPage} onPerPage={(n) => { setPerPage(n); setPage(1); }} />
    </div>
  );
}
