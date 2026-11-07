import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import DateField from '../DateField.jsx';
import { toast } from '../Notify.jsx';
import { emailError } from '../../lib/validate.js';
import AccountBadge from './AccountBadge.jsx';
import Pagination from './Pagination.jsx';
import { useListRefresh } from '../../lib/useListRefresh.js';

export default function ServantsAdmin() {
  const [servants, setServants] = useState([]);
  const [countries, setCountries] = useState([]);
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({ fullName: '', birthdate: '', nationality: '', priestCountryId: '', contact: '', email: '', available: true });

  // filter + search + pagination
  const [fCountry, setFCountry] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(20);
  const [total, setTotal] = useState(null);

  async function loadServants(country = fCountry, pg = page, pp = perPage, term = q) {
    const params = new URLSearchParams({ type: 'Servant', page: pg, perPage: pp });
    if (country) params.append('countryId', country);
    if (term) params.append('q', term);
    const { data } = await api.get('/people?' + params.toString());
    if (Array.isArray(data)) { setServants(data); setTotal(null); }
    else { setServants(data.items || []); setTotal(data.total ?? null); }
  }
  async function loadCountries() { setCountries((await api.get('/countries')).data); }
  useEffect(() => { loadCountries(); }, []);
  useEffect(() => { loadServants(); }, [fCountry, page, perPage]);
  useListRefresh(() => loadServants());
  useEffect(() => {
    const t = setTimeout(() => { if (page !== 1) setPage(1); else loadServants(fCountry, 1, perPage, q); }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line
  }, [q]);

  const [busy, setBusy] = useState(false);

  async function add(e) {
    e.preventDefault();
    if (busy) return;
    const emErr = emailError(f.email);
    if (emErr) { toast.error(emErr); return; }
    setBusy(true);
    try {
      const { data } = await api.post('/people', {
        fullName: f.fullName, birthdate: f.birthdate || null, position: 'Servant', nationality: f.nationality,
        priestCountryId: f.priestCountryId || null, contact: f.contact, email: f.email, available: f.available,
      });
      setServants(prev => [data, ...prev.filter(s => s.id !== data.id)]);
      setF({ fullName: '', birthdate: '', nationality: '', priestCountryId: '', contact: '', email: '', available: true });
      toast.success('Servant added');
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Could not add servant.');
    } finally {
      setBusy(false);
    }
  }
  async function toggleAvailable(p) {
    setServants(prev => prev.map(s => (s.id === p.id ? { ...s, available: !s.available } : s))); // optimistic
    try { await api.patch(`/people/${p.id}`, { available: !p.available }); }
    catch { setServants(prev => prev.map(s => (s.id === p.id ? { ...s, available: p.available } : s))); }
  }

  const [showAdd, setShowAdd] = useState(false);

  const inp = "border rounded-xl px-3 py-2 text-sm";
  const countryName = (id) => countries.find(c => c.id === id)?.name;

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <p className="text-sm" style={{ color: 'var(--muted)' }}>Acting servants. Availability shows when selecting people for missions. Open any servant for full details, edit and delete.</p>
        <button type="button" onClick={() => setShowAdd(s => !s)} className="pill-btn pill-btn-primary text-sm">{showAdd ? 'Close' : '+ Add Servant'}</button>
      </div>

      {showAdd && (
      <form onSubmit={add} className="grid gap-2 p-4 rounded-2xl mb-4" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
        <div className="flex gap-2 flex-wrap">
          <input placeholder="Servant name *" value={f.fullName} onChange={e => setF({ ...f, fullName: e.target.value })} className={`${inp} flex-1 min-w-[160px]`} style={{ borderColor: 'var(--line)' }} required />
          <input placeholder="Nationality" value={f.nationality} onChange={e => setF({ ...f, nationality: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} />
          <select value={f.priestCountryId} onChange={e => setF({ ...f, priestCountryId: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }}>
            <option value="">Country (optional)...</option>
            {countries.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>Birthdate</span>
          <DateField value={f.birthdate} onChange={v => setF({ ...f, birthdate: v })} max={today} placeholder="Birthdate" />
        </div>
        <div className="flex gap-2 flex-wrap">
          <input placeholder="Phone * (e.g. +233…)" value={f.contact} onChange={e => setF({ ...f, contact: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} required />
          <input type="email" placeholder="Email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
        </div>
        <button disabled={busy} className="pill-btn pill-btn-primary text-sm justify-self-start" style={{ opacity: busy ? 0.6 : 1 }}>{busy ? 'Saving…' : 'Save servant'}</button>
      </form>
      )}

      {/* Search + filter */}
      <div className="flex items-center gap-3 flex-wrap mb-3">
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="🔍 Search by name…" className={`${inp} flex-1 min-w-[180px]`} style={{ borderColor: 'var(--line)' }} />
        <select value={fCountry} onChange={e => { setFCountry(e.target.value); setPage(1); }} className={inp} style={{ borderColor: 'var(--line)' }}>
          <option value="">All countries</option>
          {countries.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <span className="badge badge-info text-xs">{total != null ? total : servants.length} servants</span>
      </div>

      <div className="space-y-2">
        {servants.map(p => (
          <div key={p.id} className="rounded-xl border p-3 bg-white" style={{ borderColor: 'var(--line)' }}>
            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex-1 min-w-[150px]">
                <strong className="text-ink text-sm">🙏 {p.fullName}</strong>
                <AccountBadge person={p} />
                <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>
                  {p.nationality || ''}{p.priestCountryId ? ` · 🌍 ${countryName(p.priestCountryId) || ''}` : ''}
                </span>
              </div>
              <button onClick={() => toggleAvailable(p)} className="px-3 py-1 rounded-full text-xs font-bold"
                style={p.available ? { background: 'rgba(39,149,106,0.12)', color: 'var(--good)', border: 'none', cursor: 'pointer' } : { background: 'rgba(199,53,53,0.12)', color: 'var(--danger)', border: 'none', cursor: 'pointer' }}>
                {p.available ? '🟢 Available' : '🔴 Unavailable'}
              </button>
              <a href={`/person/${p.id}`} className="text-xs font-bold" style={{ color: 'var(--leaf)' }}>Details →</a>
            </div>
          </div>
        ))}
        {servants.length === 0 && <p className="text-xs" style={{ color: 'var(--muted)' }}>No servants found.</p>}
      </div>

      <Pagination page={page} perPage={perPage} total={total}
        onPage={setPage} onPerPage={(n) => { setPerPage(n); setPage(1); }} />
    </div>
  );
}
