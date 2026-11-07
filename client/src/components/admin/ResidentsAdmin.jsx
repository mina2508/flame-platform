import { useEffect, useState } from 'react';
import { api, cachedGet } from '../../api/client.js';
import DateField from '../DateField.jsx';
import { toast } from '../Notify.jsx';
import { emailError } from '../../lib/validate.js';
import AccountBadge from './AccountBadge.jsx';
import Pagination from './Pagination.jsx';
import { useListRefresh } from '../../lib/useListRefresh.js';

// Residents (country-bound people). A resident may optionally live in a
// Residence. If a residence is chosen, the country is taken from it and the
// free-text address field is disabled (the address comes from the residence).
// If no residence is chosen, the resident just belongs to a country.
export default function ResidentsAdmin() {
  const [residents, setResidents] = useState([]);
  const [countries, setCountries] = useState([]);
  const [residences, setResidences] = useState([]);
  const [fCountry, setFCountry] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(20);
  const [total, setTotal] = useState(null);
  const [f, setF] = useState({ fullName: '', birthdate: '', priestCountryId: '', residenceId: '', address: '', contact: '', email: '' });
  const [busy, setBusy] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const today = new Date().toISOString().slice(0, 10);

  async function loadBase() {
    const [c, r] = await Promise.all([cachedGet('/countries'), cachedGet('/residences')]);
    setCountries(c); setResidences(r);
  }
  useEffect(() => { loadBase(); }, []);

  async function loadResidents(country = fCountry, pg = page, pp = perPage, term = q) {
    const params = new URLSearchParams({ type: 'Resident', page: pg, perPage: pp });
    if (country) params.append('countryId', country);
    if (term) params.append('q', term);
    const { data } = await api.get('/people?' + params.toString());
    if (Array.isArray(data)) { setResidents(data); setTotal(null); }
    else { setResidents(data.items || []); setTotal(data.total ?? null); }
  }
  useEffect(() => { loadResidents(); }, [fCountry, page, perPage]);
  useListRefresh(() => { loadResidents(); loadBase(); });
  useEffect(() => {
    const t = setTimeout(() => { if (page !== 1) setPage(1); else loadResidents(fCountry, 1, perPage, q); }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line
  }, [q]);

  // When a residence is picked, inherit its country and disable the address.
  const chosenResidence = residences.find(r => r.id === f.residenceId) || null;
  const residenceLinked = !!f.residenceId;

  function onResidenceChange(residenceId) {
    const res = residences.find(r => r.id === residenceId);
    setF(prev => ({
      ...prev,
      residenceId,
      // inherit country from the residence; clear the address (it comes from the residence)
      priestCountryId: res ? (res.countryId || prev.priestCountryId) : prev.priestCountryId,
      address: res ? '' : prev.address,
    }));
  }

  async function add(e) {
    e.preventDefault();
    if (busy) return;
    if (!f.priestCountryId && !f.residenceId) { toast.error('Pick a country (or a residence, which sets the country).'); return; }
    const emErr = emailError(f.email);
    if (emErr) { toast.error(emErr); return; }
    setBusy(true);
    try {
      const { data } = await api.post('/people', {
        fullName: f.fullName,
        birthdate: f.birthdate || null,
        position: 'Resident',
        priestCountryId: f.priestCountryId || null, // server also derives from residence
        residenceId: f.residenceId || null,
        address: f.residenceId ? null : (f.address || null),
        contact: f.contact,
        email: f.email,
      });
      setResidents(prev => [data, ...prev.filter(p => p.id !== data.id)]);
      setF({ fullName: '', birthdate: '', priestCountryId: '', residenceId: '', address: '', contact: '', email: '' });
      setFCountry('');
      loadResidents('', 1, perPage, q);
      loadBase(); // refresh residence resident-counts
      toast.success('Resident added');
    } catch (err) { toast.error(err.response?.data?.error || 'Could not add resident.'); }
    finally { setBusy(false); }
  }

  const inp = "border rounded-xl px-3 py-2 text-sm";
  const residencesForCountry = f.priestCountryId ? residences.filter(r => r.countryId === f.priestCountryId) : residences;
  const residenceName = (id) => residences.find(r => r.id === id)?.name || null;
  const countryName = (id) => countries.find(c => c.id === id)?.name || '—';

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <p className="text-sm" style={{ color: 'var(--muted)' }}>
          Residents belong to a country, optionally to a residence. Open any resident for full details, edit and delete.
        </p>
        <button type="button" onClick={() => setShowAdd(s => !s)} className="pill-btn pill-btn-primary text-sm">{showAdd ? 'Close' : '+ Add Resident'}</button>
      </div>

      {/* Create form (toggled by the + Add button) */}
      {showAdd && (
      <form onSubmit={add} className="grid gap-2 p-4 rounded-2xl mb-4" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
        <div className="flex gap-2 flex-wrap">
          <input placeholder="Resident name *" value={f.fullName} onChange={e => setF({ ...f, fullName: e.target.value })} className={`${inp} flex-1 min-w-[140px]`} style={{ borderColor: 'var(--line)' }} required />
          <div>
            <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>Birthdate</span>
            <DateField value={f.birthdate} onChange={v => setF({ ...f, birthdate: v })} max={today} placeholder="Birthdate" />
          </div>
        </div>

        <div className="flex gap-2 flex-wrap">
          <select value={f.priestCountryId} onChange={e => setF({ ...f, priestCountryId: e.target.value, residenceId: '' })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} disabled={residenceLinked} title={residenceLinked ? 'Country is set by the chosen residence' : ''}>
            <option value="">Country{residenceLinked ? ' (from residence)' : ' *'}...</option>
            {countries.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select value={f.residenceId} onChange={e => onResidenceChange(e.target.value)} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }}>
            <option value="">No residence (optional)</option>
            {residencesForCountry.map(r => <option key={r.id} value={r.id}>{r.name}{r.city ? ` · ${r.city}` : ''}</option>)}
          </select>
        </div>

        {/* Address only applies when NOT linked to a residence. */}
        <input
          placeholder={residenceLinked ? 'Address comes from the residence' : 'Address (optional)'}
          value={residenceLinked ? (chosenResidence?.address || '') : f.address}
          onChange={e => setF({ ...f, address: e.target.value })}
          className={inp}
          style={{ borderColor: 'var(--line)', opacity: residenceLinked ? 0.6 : 1 }}
          disabled={residenceLinked}
        />

        <div className="flex gap-2 flex-wrap">
          <input placeholder="Phone * (e.g. +233…)" value={f.contact} onChange={e => setF({ ...f, contact: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} required />
          <input type="email" placeholder="Email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
        </div>
        <button disabled={busy} className="pill-btn pill-btn-primary text-sm justify-self-start" style={{ opacity: busy ? 0.6 : 1 }}>{busy ? 'Saving…' : 'Save resident'}</button>
      </form>
      )}

      {/* Search + filter */}
      <div className="flex items-center gap-3 flex-wrap mb-3">
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="🔍 Search by name…" className={`${inp} flex-1 min-w-[180px]`} style={{ borderColor: 'var(--line)' }} />
        <select value={fCountry} onChange={e => { setFCountry(e.target.value); setPage(1); }} className={inp} style={{ borderColor: 'var(--line)' }}>
          <option value="">All countries</option>
          {countries.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <span className="badge badge-info text-xs">{total != null ? total : residents.length} residents</span>
      </div>

      {/* List */}
      <div className="space-y-2">
        {residents.map(p => (
          <div key={p.id} className="rounded-xl border p-3 bg-white flex items-center justify-between flex-wrap gap-2" style={{ borderColor: 'var(--line)' }}>
            <div>
              <strong className="text-ink text-sm">🏠 {p.fullName}</strong>
              <AccountBadge person={p} />
              <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>
                {p.residenceId ? `🏡 ${residenceName(p.residenceId) || 'Residence'}` : 'No residence'}
                {` · 🌍 ${p.priestCountry?.name || countryName(p.priestCountryId)}`}
              </span>
            </div>
            <a href={`/person/${p.id}`} className="text-xs font-bold shrink-0" style={{ color: 'var(--leaf)' }}>Details →</a>
          </div>
        ))}
        {residents.length === 0 && <p className="text-xs" style={{ color: 'var(--muted)' }}>No residents found.</p>}
      </div>

      <Pagination page={page} perPage={perPage} total={total}
        onPage={setPage} onPerPage={(n) => { setPerPage(n); setPage(1); }} />
    </div>
  );
}
