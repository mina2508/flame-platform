import { useEffect, useState } from 'react';
import { api, cachedGet } from '../../api/client.js';
import DateField from '../DateField.jsx';
import { toast, confirmDialog } from '../Notify.jsx';
import { emailError } from '../../lib/validate.js';
import AccountBadge from './AccountBadge.jsx';

// Workers (requirements §2): non-teaching staff with a free-text job
// description, tied to a school (which fixes the country). A worker can later
// be given the Principal role at a school in its country (via SchoolManager).
export default function WorkersAdmin() {
  const [workers, setWorkers] = useState([]);
  const [countries, setCountries] = useState([]);
  const [schools, setSchools] = useState([]);
  const [fCountry, setFCountry] = useState('');
  const [fSchool, setFSchool] = useState('');
  const [f, setF] = useState({ fullName: '', birthdate: '', jobDescription: '', contact: '', email: '', schoolId: '' });
  const [busy, setBusy] = useState(false);
  const today = new Date().toISOString().slice(0, 10);

  async function loadBase() {
    const [c, s] = await Promise.all([cachedGet('/countries'), cachedGet('/schools')]);
    setCountries(c); setSchools(s);
  }
  useEffect(() => { loadBase(); }, []);

  async function loadWorkers(country = fCountry, school = fSchool) {
    const params = new URLSearchParams({ type: 'Worker' });
    if (country) params.append('countryId', country);
    if (school) params.append('schoolId', school);
    setWorkers((await api.get('/people?' + params.toString())).data);
  }
  useEffect(() => { loadWorkers(); }, [fCountry, fSchool]);

  async function add(e) {
    e.preventDefault();
    if (busy) return;
    if (!f.schoolId) { toast.error('A school is required for workers.'); return; }
    const emErr = emailError(f.email);
    if (emErr) { toast.error(emErr); return; }
    setBusy(true);
    try {
      const { data } = await api.post('/people', {
        fullName: f.fullName, birthdate: f.birthdate || null, position: 'Worker',
        jobDescription: f.jobDescription, contact: f.contact, email: f.email, schoolId: f.schoolId,
      });
      setFCountry(''); setFSchool('');
      setWorkers(prev => [data, ...prev.filter(w => w.id !== data.id)]);
      setF({ fullName: '', birthdate: '', jobDescription: '', contact: '', email: '', schoolId: '' });
      loadWorkers('', '');
      toast.success('Worker added');
    } catch (err) { toast.error(err.response?.data?.error || 'Could not add worker.'); }
    finally { setBusy(false); }
  }
  async function remove(id) {
    if (!(await confirmDialog({ message: 'Delete this worker? This can\u2019t be undone.' }))) return;
    const prev = workers;
    setWorkers(workers.filter(w => w.id !== id));
    try { await api.delete(`/people/${id}`); toast.success('Deleted'); }
    catch { setWorkers(prev); toast.error('Could not delete.'); }
  }

  const [editId, setEditId] = useState(null);
  const [editF, setEditF] = useState({});
  function startEdit(w) {
    setEditId(w.id);
    setEditF({ fullName: w.fullName || '', jobDescription: w.jobDescription || '', contact: w.contact || '', email: w.email || '', schoolId: w.schoolId || '' });
  }
  async function saveEdit(id) {
    const emErr = emailError(editF.email);
    if (emErr) { toast.error(emErr); return; }
    try {
      const { data } = await api.patch(`/people/${id}`, { ...editF, schoolId: editF.schoolId || null });
      setWorkers(prev => prev.map(w => (w.id === id ? { ...w, ...data } : w)));
      setEditId(null);
      loadWorkers();
      toast.success('Changes saved');
    } catch (err) { toast.error(err.response?.data?.error || 'Could not save changes.'); }
  }

  const inp = "border rounded-xl px-3 py-2 text-sm";
  const schoolsForCountry = fCountry ? schools.filter(s => s.countryId === fCountry) : schools;

  return (
    <div>
      <p className="text-sm mb-4" style={{ color: 'var(--muted)' }}>Create a worker with a job description and assign to a school (required). A worker can be given the Principal role at a school in its country.</p>

      {/* Create form */}
      <form onSubmit={add} className="grid gap-2 p-4 rounded-2xl mb-4" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
        <div className="flex gap-2 flex-wrap">
          <input placeholder="Worker name *" value={f.fullName} onChange={e => setF({ ...f, fullName: e.target.value })} className={`${inp} flex-1 min-w-[140px]`} style={{ borderColor: 'var(--line)' }} required />
          <div>
            <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>Birthdate</span>
            <DateField value={f.birthdate} onChange={v => setF({ ...f, birthdate: v })} max={today} placeholder="Birthdate" />
          </div>
        </div>
        <input placeholder="Job description (free text) *" value={f.jobDescription} onChange={e => setF({ ...f, jobDescription: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} required />
        <div className="flex gap-2 flex-wrap">
          <input placeholder="Contact" value={f.contact} onChange={e => setF({ ...f, contact: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
          <input type="email" placeholder="Email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
        </div>
        <select value={f.schoolId} onChange={e => setF({ ...f, schoolId: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} required>
          <option value="">School * (required)...</option>
          {schools.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <button disabled={busy} className="pill-btn pill-btn-primary text-sm justify-self-start" style={{ opacity: busy ? 0.6 : 1 }}>{busy ? 'Saving…' : '+ Add Worker'}</button>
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
        <span className="badge badge-info text-xs">{workers.length} workers</span>
      </div>

      {/* List */}
      <div className="space-y-2">
        {workers.map(w => (
          <div key={w.id} className="rounded-xl border p-3 bg-white" style={{ borderColor: 'var(--line)' }}>
            {editId === w.id ? (
              <div className="grid gap-2">
                <input value={editF.fullName} onChange={e => setEditF({ ...editF, fullName: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} placeholder="Name" />
                <input value={editF.jobDescription} onChange={e => setEditF({ ...editF, jobDescription: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} placeholder="Job description" />
                <div className="flex gap-2 flex-wrap">
                  <input value={editF.contact} onChange={e => setEditF({ ...editF, contact: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} placeholder="Contact" />
                  <input type="email" value={editF.email} onChange={e => setEditF({ ...editF, email: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} placeholder="Email" />
                </div>
                <select value={editF.schoolId} onChange={e => setEditF({ ...editF, schoolId: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }}>
                  {schools.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <div className="flex gap-2">
                  <button onClick={() => saveEdit(w.id)} className="pill-btn pill-btn-primary text-xs">Save</button>
                  <button onClick={() => setEditId(null)} className="pill-btn text-xs">Cancel</button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <strong className="text-ink text-sm">🧑‍🔧 {w.fullName}</strong>
                  <AccountBadge person={w} />
                  <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>
                    {w.jobDescription ? `${w.jobDescription}` : 'No job description'}
                    {w.school?.name ? ` · 🏫 ${w.school.name}` : (w.schoolId ? '' : ' · Unassigned')}
                    {w.school?.countryRef?.name ? ` · 🌍 ${w.school.countryRef.name}` : ''}
                  </span>
                </div>
                <div className="flex gap-2">
                  <a href={`/person/${w.id}`} className="text-xs font-bold" style={{ color: 'var(--leaf)' }}>Details →</a>
                  <button onClick={() => startEdit(w)} className="text-xs font-bold" style={{ color: 'var(--sky)', border: 'none', background: 'none', cursor: 'pointer' }}>Edit</button>
                  <button onClick={() => remove(w.id)} className="text-xs font-bold" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }}>✕</button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
