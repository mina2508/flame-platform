import { useEffect, useState } from 'react';
import { api, cachedGet } from '../../api/client.js';
import DateField from '../DateField.jsx';
import { toast, confirmDialog } from '../Notify.jsx';
import { emailError } from '../../lib/validate.js';
import AccountBadge from './AccountBadge.jsx';

export default function TeachersAdmin() {
  const [teachers, setTeachers] = useState([]);
  const [countries, setCountries] = useState([]);
  const [schools, setSchools] = useState([]);
  // filters
  const [fCountry, setFCountry] = useState('');
  const [fSchool, setFSchool] = useState('');
  // create form (teachers attach to a school only — not to a class grade)
  const [f, setF] = useState({ fullName: '', birthdate: '', nationality: '', contact: '', email: '', schoolId: '', teacherFlags: [] });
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
    const [c, s] = await Promise.all([cachedGet('/countries'), cachedGet('/schools')]);
    setCountries(c); setSchools(s);
  }
  useEffect(() => { loadBase(); }, []);

  async function loadTeachers(country = fCountry, school = fSchool) {
    const params = new URLSearchParams({ type: 'Teacher' });
    if (country) params.append('countryId', country);
    if (school) params.append('schoolId', school);
    setTeachers((await api.get('/people?' + params.toString())).data);
  }
  useEffect(() => { loadTeachers(); }, [fCountry, fSchool]);

  const [busy, setBusy] = useState(false);

  async function add(e) {
    e.preventDefault();
    if (busy) return;
    if (!f.schoolId) { toast.error('A school is required for teachers.'); return; }
    const emErr = emailError(f.email);
    if (emErr) { toast.error(emErr); return; }
    setBusy(true);
    try {
      const chosenSchool = schools.find(s => s.id === f.schoolId);
      const { data } = await api.post('/people', {
        fullName: f.fullName, birthdate: f.birthdate || null, position: 'Teacher',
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
      setF({ fullName: '', birthdate: '', nationality: '', contact: '', email: '', schoolId: '', teacherFlags: [] });

      // Reconcile with the server (fills in nested relations) without blocking the UI.
      loadTeachers('', '');
      toast.success('Teacher added');
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not add teacher.');
    } finally {
      setBusy(false);
    }
  }
  async function remove(id) {
    if (!(await confirmDialog({ message: 'Delete this teacher? This can\u2019t be undone.' }))) return;
    const prev = teachers;
    setTeachers(teachers.filter(t => t.id !== id)); // optimistic
    try { await api.delete(`/people/${id}`); toast.success('Deleted'); }
    catch { setTeachers(prev); toast.error('Could not delete.'); }
  }

  const [editId, setEditId] = useState(null);
  const [editF, setEditF] = useState({});
  function startEdit(t) {
    setEditId(t.id);
    setEditF({ fullName: t.fullName || '', birthdate: t.birthdate ? t.birthdate.slice(0,10) : '', nationality: t.nationality || '', contact: t.contact || '', email: t.email || '', schoolId: t.schoolId || '', teacherFlags: Array.isArray(t.teacherFlags) ? t.teacherFlags : [] });
  }
  async function saveEdit(id) {
    const emErr = emailError(editF.email);
    if (emErr) { toast.error(emErr); return; }
    try {
      const { data } = await api.patch(`/people/${id}`, { ...editF, birthdate: editF.birthdate || null, schoolId: editF.schoolId || null, teacherFlags: editF.teacherFlags || [] });
      // Merge the updated fields in place so the change shows instantly.
      setTeachers(prev => prev.map(t => (t.id === id ? { ...t, ...data } : t)));
      setEditId(null);
      loadTeachers(); // background reconcile for nested relations
      toast.success('Changes saved');
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not save changes.');
    }
  }

  const inp = "border rounded-xl px-3 py-2 text-sm";
  const schoolsForCountry = fCountry ? schools.filter(s => s.countryId === fCountry) : schools;

  return (
    <div>
      <p className="text-sm mb-4" style={{ color: 'var(--muted)' }}>Create a teacher and assign to a school. Filter by country and school.</p>

      {/* Create form */}
      <form onSubmit={add} className="grid gap-2 p-4 rounded-2xl mb-4" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
        <div className="flex gap-2 flex-wrap">
          <input placeholder="Teacher name *" value={f.fullName} onChange={e => setF({ ...f, fullName: e.target.value })} className={`${inp} flex-1 min-w-[140px]`} style={{ borderColor: 'var(--line)' }} required />
          <div>
            <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>Birthdate</span>
            <DateField value={f.birthdate} onChange={v => setF({ ...f, birthdate: v })} max={today} placeholder="Birthdate" />
          </div>
        </div>
        <div className="flex gap-2 flex-wrap">
          <input placeholder="Nationality" value={f.nationality} onChange={e => setF({ ...f, nationality: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
          <input placeholder="Contact" value={f.contact} onChange={e => setF({ ...f, contact: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
          <input type="email" placeholder="Email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
        </div>
        <div className="flex gap-2 flex-wrap">
          <select value={f.schoolId} onChange={e => setF({ ...f, schoolId: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} required>
            <option value="">School * (required)...</option>
            {schools.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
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
        <button disabled={busy} className="pill-btn pill-btn-primary text-sm justify-self-start" style={{ opacity: busy ? 0.6 : 1 }}>{busy ? 'Saving…' : '+ Add Teacher'}</button>
      </form>

      {/* Filters */}
      <div className="flex items-center gap-3 flex-wrap mb-3">
        <select value={fCountry} onChange={e => { setFCountry(e.target.value); setFSchool(''); }} className={inp} style={{ borderColor: 'var(--line)' }}>
          <option value="">All countries</option>
          {countries.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select value={fSchool} onChange={e => setFSchool(e.target.value)} className={inp} style={{ borderColor: 'var(--line)' }}>
          <option value="">All schools</option>
          {schoolsForCountry.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <span className="badge badge-info text-xs">{teachers.length} teachers</span>
      </div>

      {/* List */}
      <div className="space-y-2">
        {teachers.map(t => (
          <div key={t.id} className="rounded-xl border p-3 bg-white" style={{ borderColor: 'var(--line)' }}>
            {editId === t.id ? (
              <div className="grid gap-2">
                <div className="flex gap-2 flex-wrap">
                  <input value={editF.fullName} onChange={e => setEditF({ ...editF, fullName: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} placeholder="Name" />
                  <DateField value={editF.birthdate} onChange={v => setEditF({ ...editF, birthdate: v })} max={today} placeholder="Birthdate" />
                </div>
                <div className="flex gap-2 flex-wrap">
                  <input value={editF.nationality} onChange={e => setEditF({ ...editF, nationality: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} placeholder="Nationality" />
                  <input value={editF.contact} onChange={e => setEditF({ ...editF, contact: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} placeholder="Contact" />
                  <input type="email" value={editF.email} onChange={e => setEditF({ ...editF, email: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} placeholder="Email" />
                </div>
                <select value={editF.schoolId} onChange={e => setEditF({ ...editF, schoolId: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }}>
                  <option value="">Unassigned</option>
                  {schools.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <div>
                  <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>Form flags</span>
                  <div className="flex gap-2 flex-wrap">
                    {FLAGS.map((fl) => (
                      <button key={fl.id} type="button" onClick={() => setEditF({ ...editF, teacherFlags: toggleFlag(editF.teacherFlags || [], fl.id) })}
                        className="px-2.5 py-1 rounded-full text-xs font-bold" style={flagChip((editF.teacherFlags || []).includes(fl.id))}>
                        {(editF.teacherFlags || []).includes(fl.id) ? '✓ ' : ''}{fl.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => saveEdit(t.id)} className="pill-btn pill-btn-primary text-xs">Save</button>
                  <button onClick={() => setEditId(null)} className="pill-btn text-xs">Cancel</button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <strong className="text-ink text-sm">👩‍🏫 {t.fullName}</strong>
                  <AccountBadge person={t} />
                  <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>
                    {t.school?.name ? `🏫 ${t.school.name}` : 'Unassigned'}
                    {t.school?.countryRef?.name ? ` · 🌍 ${t.school.countryRef.name}` : ''}
                  </span>
                  {Array.isArray(t.teacherFlags) && t.teacherFlags.length > 0 && (
                    <span className="ml-2">
                      {t.teacherFlags.map((fl) => (
                        <span key={fl} className="badge text-xs ml-1" style={{ background: 'rgba(240,74,24,0.12)', color: 'var(--flame-deep)' }}>
                          {FLAGS.find((x) => x.id === fl)?.label || fl}
                        </span>
                      ))}
                    </span>
                  )}
                </div>
                <div className="flex gap-2">
                  <a href={`/person/${t.id}`} className="text-xs font-bold" style={{ color: 'var(--leaf)' }}>Details →</a>
                  <button onClick={() => startEdit(t)} className="text-xs font-bold" style={{ color: 'var(--sky)', border: 'none', background: 'none', cursor: 'pointer' }}>Edit</button>
                  <button onClick={() => remove(t.id)} className="text-xs font-bold" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }}>✕</button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
