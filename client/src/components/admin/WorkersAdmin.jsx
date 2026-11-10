import { useEffect, useState } from 'react';
import { api, cachedGet } from '../../api/client.js';
import DateField from '../DateField.jsx';
import { toast } from '../Notify.jsx';
import { emailError } from '../../lib/validate.js';
import AccountBadge from './AccountBadge.jsx';
import Pagination from './Pagination.jsx';
import { useListRefresh } from '../../lib/useListRefresh.js';
import { usePeopleScope } from '../../lib/peopleScope.jsx';

// Workers (requirements §2): non-teaching staff with a free-text job
// description, tied to a school (which fixes the country). A worker can later
// be given the Principal role at a school in its country (via SchoolManager).
export default function WorkersAdmin() {
  const peopleScope = usePeopleScope();
  const isCtr = peopleScope === 'education_center';
  const [workers, setWorkers] = useState([]);
  const [countries, setCountries] = useState([]);
  const [schools, setSchools] = useState([]);
  const [fCountry, setFCountry] = useState('');
  const [fSchool, setFSchool] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(20);
  const [total, setTotal] = useState(null);
  const [f, setF] = useState({ fullName: '', birthdate: '', jobDescription: '', contact: '', email: '', schoolId: '' });
  const [busy, setBusy] = useState(false);
  const today = new Date().toISOString().slice(0, 10);

  async function loadBase() {
    const schoolsUrl = peopleScope === 'education_center' ? '/schools?kind=education_center&perPage=200' : '/schools?perPage=200';
    const [c, s] = await Promise.all([cachedGet('/countries'), cachedGet(schoolsUrl)]);
    setCountries(c); setSchools(Array.isArray(s) ? s : (s?.items || []));
  }
  useEffect(() => { loadBase(); /* eslint-disable-next-line */ }, [peopleScope]);

  async function loadWorkers(country = fCountry, school = fSchool, pg = page, pp = perPage, term = q) {
    const params = new URLSearchParams({ type: 'Worker', page: pg, perPage: pp });
    if (peopleScope === 'school' || peopleScope === 'education_center') params.append('schoolKind', peopleScope);
    if (country) params.append('countryId', country);
    if (school) params.append('schoolId', school);
    if (term) params.append('q', term);
    const { data } = await api.get('/people?' + params.toString());
    if (Array.isArray(data)) { setWorkers(data); setTotal(null); }
    else { setWorkers(data.items || []); setTotal(data.total ?? null); }
  }
  useEffect(() => { loadWorkers(); /* eslint-disable-next-line */ }, [fCountry, fSchool, page, perPage, peopleScope]);
  useListRefresh(() => loadWorkers());
  useEffect(() => {
    const t = setTimeout(() => { if (page !== 1) setPage(1); else loadWorkers(fCountry, fSchool, 1, perPage, q); }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line
  }, [q]);

  async function add(e) {
    e.preventDefault();
    if (busy) return;
    if (!f.schoolId) { toast.error(isCtr ? 'An education center is required for workers.' : 'A school is required for workers.'); return; }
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
      loadWorkers('', '', 1, perPage, q);
      toast.success('Worker added');
    } catch (err) { toast.error(err.response?.data?.error || 'Could not add worker.'); }
    finally { setBusy(false); }
  }

  const [showAdd, setShowAdd] = useState(false);

  const inp = "border rounded-xl px-3 py-2 text-sm";
  const schoolsForCountry = fCountry ? schools.filter(s => s.countryId === fCountry) : schools;

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <p className="text-sm" style={{ color: 'var(--muted)' }}>Workers have a job description and {isCtr ? 'an education center' : 'a school'}. A worker can be given the Principal role. Open any worker for full details, edit and delete.</p>
        <button type="button" onClick={() => setShowAdd(s => !s)} className="pill-btn pill-btn-primary text-sm">{showAdd ? 'Close' : '+ Add Worker'}</button>
      </div>

      {/* Create form (toggled by the + Add button) */}
      {showAdd && (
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
          <option value="">{isCtr ? 'Education Center * (required)...' : 'School * (required)...'}</option>
          {schools.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <button disabled={busy} className="pill-btn pill-btn-primary text-sm justify-self-start" style={{ opacity: busy ? 0.6 : 1 }}>{busy ? 'Saving…' : 'Save worker'}</button>
      </form>
      )}

      {/* Search + filters */}
      <div className="flex items-center gap-3 flex-wrap mb-3">
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="🔍 Search by name…" className={`${inp} flex-1 min-w-[180px]`} style={{ borderColor: 'var(--line)' }} />
        <select value={fCountry} onChange={e => { setFCountry(e.target.value); setFSchool(''); setPage(1); }} className={inp} style={{ borderColor: 'var(--line)' }}>
          <option value="">All countries</option>
          {countries.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select value={fSchool} onChange={e => { setFSchool(e.target.value); setPage(1); }} className={inp} style={{ borderColor: 'var(--line)' }}>
          <option value="">{isCtr ? 'All centers' : 'All schools'}</option>
          {schoolsForCountry.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <span className="badge badge-info text-xs">{total != null ? total : workers.length} workers</span>
      </div>

      {/* List */}
      <div className="space-y-2">
        {workers.map(w => (
          <div key={w.id} className="rounded-xl border p-3 bg-white" style={{ borderColor: 'var(--line)' }}>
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
              <a href={`/person/${w.id}`} className="text-xs font-bold" style={{ color: 'var(--leaf)' }}>Details →</a>
            </div>
          </div>
        ))}
        {workers.length === 0 && <p className="text-xs" style={{ color: 'var(--muted)' }}>No workers found.</p>}
      </div>

      <Pagination page={page} perPage={perPage} total={total}
        onPage={setPage} onPerPage={(n) => { setPerPage(n); setPage(1); }} />
    </div>
  );
}
