import { useEffect, useState } from 'react';
import { api, cachedGet } from '../../api/client.js';
import DateField from '../DateField.jsx';
import { toast } from '../Notify.jsx';
import { emailError, normalizePhone, validatePhone } from '../../lib/validate.js';
import AccountBadge from './AccountBadge.jsx';
import Pagination from './Pagination.jsx';
import { useListRefresh } from '../../lib/useListRefresh.js';

// Residents (country-bound people). A resident simply belongs to a country
// (platform-enhancements-v2 §9/§10: the Residence concept has been removed, so
// there is no residence link and no free-text address — a resident is a
// country + a valid phone). The create form posts only real Person fields.
export default function ResidentsAdmin() {
  const [residents, setResidents] = useState([]);
  const [countries, setCountries] = useState([]);
  const [fCountry, setFCountry] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(20);
  const [total, setTotal] = useState(null);
  const [f, setF] = useState({ fullName: '', birthdate: '', priestCountryId: '', contact: '', email: '' });
  const [busy, setBusy] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  // Field the server (or client validation) flagged, so we can highlight it.
  // Matches the error payload field names: 'priestCountryId' | 'contact'.
  const [errField, setErrField] = useState(null);
  const today = new Date().toISOString().slice(0, 10);

  // Dial code (e.g. "+233") for a given country id, from the loaded countries.
  const dialCodeFor = (countryId) => countries.find(c => c.id === countryId)?.phoneCode || '';

  async function loadBase() {
    const c = await cachedGet('/countries');
    setCountries(c);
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
  useListRefresh(() => { loadResidents(); });
  useEffect(() => {
    const t = setTimeout(() => { if (page !== 1) setPage(1); else loadResidents(fCountry, 1, perPage, q); }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line
  }, [q]);

  // Prefill the phone with the country dial code when the field is empty or
  // still holds a previous country's bare dial code. Never clobber a number the
  // user has already typed past the dial code.
  function prefillContact(prevContact, newCountryId) {
    const code = dialCodeFor(newCountryId);
    if (!code) return prevContact;
    const norm = normalizePhone(prevContact);
    // Empty, or exactly a (any) dial code with no subscriber digits → replace.
    if (!norm || /^\+?\d{1,4}$/.test(norm)) return code;
    return prevContact;
  }

  function onCountryChange(countryId) {
    setErrField(null);
    setF(prev => ({
      ...prev,
      priestCountryId: countryId,
      contact: prefillContact(prev.contact, countryId),
    }));
  }

  async function add(e) {
    e.preventDefault();
    if (busy) return;
    setErrField(null);
    // Country is REQUIRED for residents (bound to priestCountryId).
    if (!f.priestCountryId) {
      setErrField('priestCountryId');
      toast.error('Pick a country for this resident.');
      return;
    }
    const emErr = emailError(f.email);
    if (emErr) { toast.error(emErr); return; }
    // Validate the phone against the resident phone rules (country dial code)
    // BEFORE submission so we fail fast and normalize the value we send.
    const dialCode = dialCodeFor(f.priestCountryId);
    const ph = validatePhone(f.contact, dialCode, true);
    if (!ph.ok) { setErrField('contact'); toast.error(ph.error); return; }
    setBusy(true);
    try {
      // Post only real Person fields (platform-enhancements-v2 §9.3): no
      // residenceId/address are sent, so creation can never fail on a stray
      // non-Person column.
      const { data } = await api.post('/people', {
        fullName: f.fullName,
        birthdate: f.birthdate || null,
        position: 'Resident',
        priestCountryId: f.priestCountryId,
        contact: ph.value,
        email: f.email,
      });
      // Refresh the list without a full reload so the new resident appears
      // immediately (platform-enhancements-v2 §9.4).
      setResidents(prev => [data, ...prev.filter(p => p.id !== data.id)]);
      setF({ fullName: '', birthdate: '', priestCountryId: '', contact: '', email: '' });
      setFCountry('');
      setErrField(null);
      loadResidents('', 1, perPage, q);
      toast.success('Resident added');
    } catch (err) {
      const payload = err.response?.data || {};
      // Highlight the field the server flagged (priestCountryId | contact).
      if (payload.field) setErrField(payload.field);
      toast.error(payload.error || 'Could not add resident.');
    }
    finally { setBusy(false); }
  }

  const inp = "border rounded-xl px-3 py-2 text-sm";
  // Highlight style for the field flagged by validation / the error payload.
  const errStyle = (field) => (errField === field ? { borderColor: '#dc2626', boxShadow: '0 0 0 1px #dc2626' } : { borderColor: 'var(--line)' });
  const countryName = (id) => countries.find(c => c.id === id)?.name || '—';

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <p className="text-sm" style={{ color: 'var(--muted)' }}>
          Residents belong to a country. Open any resident for full details, edit and delete.
        </p>
        <button type="button" onClick={() => setShowAdd(s => !s)} className="pill-btn pill-btn-primary text-sm">{showAdd ? 'Close' : '+ Add Resident'}</button>
      </div>

      {/* Create form (toggled by the + Add button) */}
      {showAdd && (
      <form onSubmit={add} className="grid gap-2 p-4 rounded-2xl mb-4" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
        <div className="flex gap-2 flex-wrap">
          <input placeholder="Resident name *" value={f.fullName} onChange={e => setF({ ...f, fullName: e.target.value })} className={`${inp} flex-1 min-w-[140px]`} style={{ borderColor: 'var(--line)' }} required />
          <div>
            <span className="text-xs font-black uppercase block mb-1" style={{ color: 'var(--muted)' }}>Birthdate <span className="font-normal" style={{ opacity: 0.8 }}>(optional)</span></span>
            <DateField value={f.birthdate} onChange={v => setF({ ...f, birthdate: v })} max={today} placeholder="Birthdate" />
          </div>
        </div>

        <div className="flex gap-2 flex-wrap">
          <select value={f.priestCountryId} onChange={e => onCountryChange(e.target.value)} className={`${inp} flex-1`} style={errStyle('priestCountryId')} required>
            <option value="">Country *...</option>
            {countries.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>

        <div className="flex gap-2 flex-wrap">
          <input placeholder={`Phone * (e.g. ${dialCodeFor(f.priestCountryId) || '+233'}…)`} value={f.contact} onChange={e => { if (errField === 'contact') setErrField(null); setF({ ...f, contact: e.target.value }); }} className={`${inp} flex-1`} style={errStyle('contact')} required />
          <input type="email" placeholder="Email (optional)" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} className={`${inp} flex-1`} style={{ borderColor: 'var(--line)' }} />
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
                {`🌍 ${p.priestCountry?.name || countryName(p.priestCountryId)}`}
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
