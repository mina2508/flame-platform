import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client.js';
import { toast, confirmDialog } from '../Notify.jsx';
import Pagination from './Pagination.jsx';
import { useListRefresh } from '../../lib/useListRefresh.js';

export default function ResidenceManager({ open: openProp, onToggle }) {
  const [items, setItems] = useState([]);
  const [countries, setCountries] = useState([]);
  const [openState, setOpenState] = useState(false);
  const isControlled = openProp !== undefined;
  const open = isControlled ? openProp : openState;
  const toggleOpen = () => { if (isControlled) onToggle?.(); else setOpenState(o => !o); };
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: '', city: '', address: '', countryId: '' });
  const [showAdd, setShowAdd] = useState(false);
  // filter + search + client-side pagination (the /residences endpoint returns
  // a hydrated array with nested residents, so we page on the client).
  const [fCountry, setFCountry] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(20);

  async function load() {
    setItems((await api.get('/residences')).data);
    setCountries((await api.get('/countries')).data);
  }
  useEffect(() => { load(); }, []);
  useListRefresh(() => load());

  async function add(e) {
    e.preventDefault();
    if (!form.countryId) return toast.error('Country is required for a residence');
    if (busy) return;
    setBusy(true);
    try {
      const { data } = await api.post('/residences', form);
      setItems(prev => [...prev, data]);
      setForm({ name: '', city: '', address: '', countryId: '' });
      load();
      toast.success('Residence added');
    } catch (err) { toast.error(err.response?.data?.error || 'Could not add residence.'); }
    finally { setBusy(false); }
  }
  async function remove(id) {
    if (!(await confirmDialog({ message: 'Delete this residence? This can\u2019t be undone.' }))) return;
    const prev = items;
    setItems(items.filter(r => r.id !== id));
    try { await api.delete(`/residences/${id}`); toast.success('Deleted'); }
    catch { setItems(prev); toast.error('Could not delete.'); }
  }

  const inp = "border rounded-xl px-3 py-2 text-sm";
  const countryName = (id) => countries.find(c => c.id === id)?.name || '—';

  // Client-side filter + search + pagination.
  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return items.filter(r =>
      (!fCountry || r.countryId === fCountry) &&
      (!term || (r.name || '').toLowerCase().includes(term) || (r.city || '').toLowerCase().includes(term))
    );
  }, [items, fCountry, q]);
  const total = filtered.length;
  const pageItems = filtered.slice((page - 1) * perPage, page * perPage);
  useEffect(() => { setPage(1); }, [fCountry, q]);

  return (
    <div className="glass-card p-4 fade-up" style={{ borderRadius: 18 }}>
      <button onClick={toggleOpen} className="w-full text-left font-serif text-lg text-ink flex justify-between items-center" style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
        <span>Residences</span>
        <span className="text-sm" style={{ color: 'var(--muted)' }}>{items.length} items {open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div className="mt-4 space-y-3">
          <div className="flex items-center justify-end">
            <button type="button" onClick={() => setShowAdd(s => !s)} className="pill-btn pill-btn-primary text-sm">{showAdd ? 'Close' : '+ Add Residence'}</button>
          </div>
          {showAdd && (
          <form onSubmit={add} className="grid gap-2 p-3 rounded-xl" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
            <div className="flex gap-2 flex-wrap">
              <input placeholder="Residence name *" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className={`${inp} flex-1 min-w-[140px]`} style={{ borderColor: 'var(--line)' }} required />
              <select value={form.countryId} onChange={e => setForm({ ...form, countryId: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} required>
                <option value="">Country * ...</option>
                {countries.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div className="flex gap-2 flex-wrap">
              <input placeholder="City" value={form.city} onChange={e => setForm({ ...form, city: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
              <input placeholder="Address" value={form.address} onChange={e => setForm({ ...form, address: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
            </div>
            <button disabled={busy} className="pill-btn pill-btn-primary text-sm justify-self-start" style={{ opacity: busy ? 0.6 : 1 }}>{busy ? 'Saving…' : 'Save residence'}</button>
          </form>
          )}

          {/* Search + filter */}
          <div className="flex items-center gap-3 flex-wrap">
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="🔍 Search by name or city…" className={`${inp} flex-1 min-w-[180px]`} style={{ borderColor: 'var(--line)' }} />
            <select value={fCountry} onChange={e => setFCountry(e.target.value)} className={inp} style={{ borderColor: 'var(--line)' }}>
              <option value="">All countries</option>
              {countries.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <span className="badge badge-info text-xs">{total} residences</span>
          </div>

          <div className="space-y-2">
            {pageItems.map(r => (
              <div key={r.id} className="rounded-xl border p-3 bg-white" style={{ borderColor: 'var(--line)' }}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <strong className="text-ink text-sm">{r.name}</strong>
                    <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>🌍 {r.country?.name || countryName(r.countryId)}{r.city ? ` · ${r.city}` : ''} · {r.residents?.length || 0} residents</span>
                  </div>
                  <button onClick={() => remove(r.id)} className="text-xs font-bold" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }}>✕</button>
                </div>
                {r.residents?.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-2">
                    {r.residents.map(p => (
                      <span key={p.id} className="text-xs rounded-full px-2 py-0.5" style={{ background: '#fff2ec', color: 'var(--flame-deep)' }}>🏠 {p.fullName}</span>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {pageItems.length === 0 && <p className="text-xs" style={{ color: 'var(--muted)' }}>No residences found.</p>}
          </div>

          <Pagination page={page} perPage={perPage} total={total}
            onPage={setPage} onPerPage={(n) => { setPerPage(n); setPage(1); }} />
        </div>
      )}
    </div>
  );
}
