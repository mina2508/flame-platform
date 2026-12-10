import { useEffect, useState } from 'react';
import { api, cachedGet } from '../../api/client.js';
import DateField from '../DateField.jsx';
import { toast } from '../Notify.jsx';
import { emailError, validatePhone, dialCodeOf } from '../../lib/validate.js';
import CountryPhoneInput, { withDialCode } from '../CountryPhoneInput.jsx';
import AccountBadge from './AccountBadge.jsx';
import Pagination from './Pagination.jsx';
import { ListHeader, ListToolbar, Notice, EntityCard } from './EntityList.jsx';
import { useListRefresh } from '../../lib/useListRefresh.js';

export default function PriestsAdmin() {
  const [priests, setPriests] = useState([]);
  const [countries, setCountries] = useState([]);
  const [schools, setSchools] = useState([]);
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({ fullName: '', birthdate: '', nationality: 'Egyptian', nationalityOther: '', priestCountryId: '', schoolId: '', position: '', contact: '', email: '' });

  // filter + search + pagination
  const [fCountry, setFCountry] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(20);
  const [total, setTotal] = useState(null);

  async function loadBase() {
    const [c, s] = await Promise.all([cachedGet('/countries'), cachedGet('/schools', { params: { paged: 0 } })]);
    const asList = (d) => (Array.isArray(d) ? d : Array.isArray(d?.items) ? d.items : []);
    setCountries(asList(c)); setSchools(asList(s));
  }
  async function loadPriests(country = fCountry, pg = page, pp = perPage, term = q) {
    const params = new URLSearchParams({ isPriest: 'true', page: pg, perPage: pp });
    if (country) params.append('countryId', country);
    if (term) params.append('q', term);
    const { data } = await api.get('/people?' + params.toString());
    if (Array.isArray(data)) { setPriests(data); setTotal(null); }
    else { setPriests(data.items || []); setTotal(data.total ?? null); }
  }
  useEffect(() => { loadBase(); }, []);
  useEffect(() => { loadPriests(); }, [fCountry, page, perPage]);
  useListRefresh(() => loadPriests());
  useEffect(() => {
    const t = setTimeout(() => { if (page !== 1) setPage(1); else loadPriests(fCountry, 1, perPage, q); }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line
  }, [q]);

  const [busy, setBusy] = useState(false);

  async function add(e) {
    e.preventDefault();
    if (busy) return;
    const emErr = emailError(f.email);
    if (emErr) { toast.error(emErr); return; }
    const dial = dialCodeOf(countries.find((c) => c.id === f.priestCountryId));
    const ph = validatePhone(withDialCode(f.contact, dial), dial, true);
    if (!ph.ok) { toast.error(ph.error.replace('residents', 'priests')); return; }
    setBusy(true);
    try {
      const nationality = f.nationality === 'Other' ? (f.nationalityOther || 'Other') : f.nationality;
      const { data } = await api.post('/people', {
        fullName: f.fullName, birthdate: f.birthdate || null, isPriest: true, nationality,
        priestCountryId: f.priestCountryId || null,
        schoolId: f.schoolId || null,
        position: f.position || 'Priest',
        contact: ph.value, email: f.email,
      });
      setPriests(prev => [data, ...prev.filter(p => p.id !== data.id)]);
      setF({ fullName: '', birthdate: '', nationality: 'Egyptian', nationalityOther: '', priestCountryId: '', schoolId: '', position: '', contact: '', email: '' });
      setFCountry('');
      loadPriests('', 1, perPage, q); // background reconcile for nested relations
      toast.success('Priest added');
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not add priest.');
    } finally {
      setBusy(false);
    }
  }

  const [showAdd, setShowAdd] = useState(false);

  const inp = "border rounded-xl px-3 py-2 text-sm";
  const countryName = (id) => countries.find(c => c.id === id)?.name;
  const schoolName = (id) => schools.find(s => s.id === id)?.name;

  return (
    <div>
      <ListHeader
        hint="A priest is mainly assigned to a country, can also serve as principal/teacher/resident. Open any priest for full details, edit and delete."
        addLabel="+ Add Priest" showAdd={showAdd} onToggleAdd={() => setShowAdd(x => !x)} />

      {showAdd && (
      <form onSubmit={add} className="grid gap-2 p-4 rounded-2xl mb-4" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
        <div className="flex gap-2 flex-wrap">
          <input placeholder="Priest name *" value={f.fullName} onChange={e => setF({ ...f, fullName: e.target.value })} className={`${inp} flex-1 min-w-[160px]`} style={{ borderColor: 'var(--line)' }} required />
          <select value={f.nationality} onChange={e => setF({ ...f, nationality: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }}>
            <option value="Egyptian">Egyptian</option>
            <option value="Local">Local</option>
            <option value="Other">Other</option>
          </select>
          {f.nationality === 'Other' && (
            <input placeholder="Nationality *" value={f.nationalityOther} onChange={e => setF({ ...f, nationalityOther: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} required />
          )}
          <div>
            <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>Birthdate</span>
            <DateField value={f.birthdate} onChange={v => setF({ ...f, birthdate: v })} max={today} placeholder="Birthdate" />
          </div>
        </div>
        <div className="flex gap-2 flex-wrap">
          <select value={f.priestCountryId} onChange={e => setF({ ...f, priestCountryId: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }}>
            <option value="">Assigned country...</option>
            {countries.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select value={f.schoolId} onChange={e => setF({ ...f, schoolId: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }}>
            <option value="">School (optional)...</option>
            {schools.filter(s => !f.priestCountryId || s.countryId === f.priestCountryId).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select value={f.position} onChange={e => setF({ ...f, position: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }}>
            <option value="">Role (optional)...</option>
            <option value="Priest">Priest</option>
            <option value="Principal">Also Principal</option>
            <option value="Teacher">Also Teacher</option>
            <option value="Resident">Also Resident</option>
          </select>
        </div>
        <div className="flex gap-2 flex-wrap">
          <CountryPhoneInput className="flex-1" dial={dialCodeOf(countries.find((c) => c.id === f.priestCountryId))} placeholder="Phone *" required
            value={f.contact} onChange={(v) => setF({ ...f, contact: v })} />
          <input type="email" placeholder="Email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
        </div>
        <button disabled={busy} className="pill-btn pill-btn-primary text-sm justify-self-start" style={{ opacity: busy ? 0.6 : 1 }}>{busy ? 'Saving…' : 'Save priest'}</button>
      </form>
      )}

      <ListToolbar q={q} onQ={setQ} placeholder="🔍 Search by name…"
        countries={countries} country={fCountry} onCountry={(id) => { setFCountry(id); setPage(1); }}
        count={total != null ? total : priests.length} noun="priests" />

      {(() => {
        const n = priests.filter(p => !p.priestCountryId).length;
        return n > 0 ? <Notice>{n} {n === 1 ? 'priest has' : 'priests have'} no country assigned.</Notice> : null;
      })()}

      <div className="space-y-2">
        {priests.map(p => {
          // collect all roles this priest holds
          const roles = [];
          if (p.schoolId && p.position && p.position !== 'Priest') roles.push(`${p.position} @ ${p.school?.name || schoolName(p.schoolId)}`);
          else if (p.schoolId) roles.push(`At ${p.school?.name || schoolName(p.schoolId)}`);
          if (p.classesTaught?.length > 0) roles.push(`Teaches ${p.classesTaught.map(c => c.name).join(', ')}`);
          return (
            <EntityCard key={p.id}
              title={`⛪ ${p.fullName}`}
              badges={<AccountBadge person={p} />}
              warn={!p.priestCountryId} warnLabel="No country"
              meta={`${p.nationality || ''}${p.priestCountryId ? ` · 🌍 ${p.priestCountry?.name || countryName(p.priestCountryId) || ''}` : ''}`}
              chips={roles}
              manageHref={`/person/${p.id}`} />
          );
        })}
        {priests.length === 0 && <p className="text-xs" style={{ color: 'var(--muted)' }}>No priests found.</p>}
      </div>

      <Pagination page={page} perPage={perPage} total={total}
        onPage={setPage} onPerPage={(n) => { setPerPage(n); setPage(1); }} />
    </div>
  );
}
