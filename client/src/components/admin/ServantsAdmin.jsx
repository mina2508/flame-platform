import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../api/client.js';
import DateField from '../DateField.jsx';
import { toast } from '../Notify.jsx';
import { emailError } from '../../lib/validate.js';
import AccountBadge from './AccountBadge.jsx';
import Pagination from './Pagination.jsx';
import { ListHeader, ListToolbar, Notice, EntityCard } from './EntityList.jsx';
import { useListRefresh } from '../../lib/useListRefresh.js';
import DialogCard from '../ui/DialogCard.jsx';

export default function ServantsAdmin() {
  const [servants, setServants] = useState([]);
  const [countries, setCountries] = useState([]);
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({ fullName: '', birthdate: '', nationality: '', countryIds: [], contact: '', email: '', available: true });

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
        countryIds: f.countryIds, contact: f.contact, email: f.email, available: f.available,
      });
      setServants(prev => [data, ...prev.filter(s => s.id !== data.id)]);
      setF({ fullName: '', birthdate: '', nationality: '', countryIds: [], contact: '', email: '', available: true });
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
  const [editing, setEditing] = useState(null); // servant whose countries are being edited
  async function saveCountries(p, ids) {
    try {
      await api.patch(`/people/${p.id}`, { countryIds: ids });
      setServants((prev) => prev.map((s) => (s.id === p.id ? { ...s, countryIds: ids, priestCountryId: ids[0] || null } : s)));
      setEditing(null); toast.success('Countries saved');
    } catch (err) { toast.error(err?.response?.data?.error || 'Could not save the countries.'); }
  }

  const inp = "border rounded-xl px-3 py-2 text-sm";
  const countryName = (id) => countries.find(c => c.id === id)?.name;

  return (
    <div>
      <ListHeader hint="Acting servants. Availability shows when selecting people for missions. Open any servant for full details, edit and delete."
        addLabel="+ Add Servant" showAdd={showAdd} onToggleAdd={() => setShowAdd(x => !x)} />

      {showAdd && (
      <form onSubmit={add} className="grid gap-2 p-4 rounded-2xl mb-4" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
        <div className="flex gap-2 flex-wrap">
          <input placeholder="Servant name *" value={f.fullName} onChange={e => setF({ ...f, fullName: e.target.value })} className={`${inp} flex-1 min-w-[160px]`} style={{ borderColor: 'var(--line)' }} required />
          <input placeholder="Nationality" value={f.nationality} onChange={e => setF({ ...f, nationality: e.target.value })} className={inp} style={{ borderColor: 'var(--line)' }} />
        </div>
        <div>
          <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>Countries they serve (optional, one or more)</span>
          <CountryChips countries={countries} value={f.countryIds} onChange={(ids) => setF({ ...f, countryIds: ids })} />
        </div>
        <div>
          <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>Birthdate</span>
          <DateField value={f.birthdate} onChange={v => setF({ ...f, birthdate: v })} max={today} placeholder="Birthdate" />
        </div>
        <div className="flex gap-2 flex-wrap">
          <input placeholder="Phone * — any country code (e.g. +20…, +233…)" value={f.contact} onChange={e => setF({ ...f, contact: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} required />
          <input type="email" placeholder="Email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
        </div>
        <button disabled={busy} className="pill-btn pill-btn-primary text-sm justify-self-start" style={{ opacity: busy ? 0.6 : 1 }}>{busy ? 'Saving…' : 'Save servant'}</button>
      </form>
      )}

      <ListToolbar q={q} onQ={setQ} placeholder={'🔍 Search by name…'}
        countries={countries} country={fCountry} onCountry={(id) => { setFCountry(id); setPage(1); }}
        count={total != null ? total : servants.length} noun="servants" />

      {(() => {
        const n = servants.filter(p => p.available === false || p.available === 0).length;
        return n > 0 ? <Notice>{n} {n === 1 ? 'servant is' : 'servants are'} marked unavailable for missions.</Notice> : null;
      })()}

      <div className="space-y-2">
        {servants.map(p => (
          <EntityCard key={p.id}
            title={`🙏 ${p.fullName}`}
            badges={<AccountBadge person={p} />}
            meta={`${p.nationality || ''}${(p.countryIds || []).length ? ` · 🌍 ${p.countryIds.map(countryName).filter(Boolean).join(', ')}` : ''}`}
            actions={<span className="flex gap-2 flex-wrap items-center">
              <button onClick={() => setEditing(p)} className="text-xs font-bold" style={{ color: 'var(--sky)', border: 'none', background: 'none', cursor: 'pointer' }}>🌍 Countries</button>
              <button onClick={() => toggleAvailable(p)} className="px-3 py-1 rounded-full text-xs font-bold"
                style={p.available ? { background: 'rgba(39,149,106,0.12)', color: 'var(--good)', border: 'none', cursor: 'pointer' } : { background: 'rgba(199,53,53,0.12)', color: 'var(--danger)', border: 'none', cursor: 'pointer' }}>
                {p.available ? '🟢 Available' : '🔴 Unavailable'}
              </button></span>}
            manageHref={`/person/${p.id}`} />
        ))}
        {servants.length === 0 && <p className="text-xs" style={{ color: 'var(--muted)' }}>No servants found.</p>}
      </div>

      {editing && <CountriesDialog person={editing} countries={countries} onClose={() => setEditing(null)} onSave={(ids) => saveCountries(editing, ids)} />}

      <Pagination page={page} perPage={perPage} total={total}
        onPage={setPage} onPerPage={(n) => { setPerPage(n); setPage(1); }} />
    </div>
  );
}

// Multi-select country chips.
function CountryChips({ countries, value = [], onChange }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {countries.map((c) => {
        const on = value.includes(c.id);
        return (
          <button key={c.id} type="button" onClick={() => onChange(on ? value.filter((x) => x !== c.id) : [...value, c.id])}
            className="px-2.5 py-1 rounded-full text-xs font-bold"
            style={on ? { background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff', border: 'none', cursor: 'pointer' } : { background: '#fff', color: 'var(--muted)', border: '1px solid var(--line)', cursor: 'pointer' }}>
            {on ? '✓ ' : ''}{c.name}
          </button>
        );
      })}
    </div>
  );
}

function CountriesDialog({ person, countries, onClose, onSave }) {
  const [ids, setIds] = useState(person.countryIds || (person.priestCountryId ? [person.priestCountryId] : []));
  return createPortal(
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 1000, display: 'grid', placeItems: 'center', padding: 16 }}>
      <DialogCard onClose={onClose} label={`Countries for ${person.fullName}`} onClick={(e) => e.stopPropagation()} className="glass-card p-6 space-y-3" style={{ borderRadius: 20, background: '#fff', maxWidth: 480, width: '100%' }}>
        <h3 className="font-serif text-ink text-xl">{`Countries for ${person.fullName}`}</h3>
        <p className="text-sm" style={{ color: 'var(--muted)' }}>Pick every country this servant serves. If they have a team-member account, it follows these countries.</p>
        <CountryChips countries={countries} value={ids} onChange={setIds} />
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="pill-btn text-sm">Cancel</button>
          <button type="button" onClick={() => onSave(ids)} className="pill-btn pill-btn-primary text-sm">Save</button>
        </div>
      </DialogCard>
    </div>, document.body,
  );
}
