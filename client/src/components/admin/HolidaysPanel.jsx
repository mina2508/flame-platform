import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client.js';
import DateField from '../DateField.jsx';
import { toast, confirmDialog } from '../Notify.jsx';

// Holidays (spec: student-attendance). Per-country date ranges that block
// attendance submission. Embedded inside the Timetables tab. Add a holiday
// (country + start + optional end + label) and remove existing ones.

export default function HolidaysPanel() {
  const [countries, setCountries] = useState([]);
  const [countryId, setCountryId] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [label, setLabel] = useState('');
  const [holidays, setHolidays] = useState([]);
  const [busy, setBusy] = useState(false);

  const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  const countryName = useMemo(
    () => Object.fromEntries(countries.map((c) => [String(c.id), c.name])),
    [countries]
  );

  useEffect(() => {
    api.get('/countries').then((r) => {
      const items = Array.isArray(r.data) ? r.data : (r.data?.items || []);
      setCountries(items);
      if (items[0] && !countryId) setCountryId(items[0].id);
    }).catch(() => {});
  }, []);

  function loadHolidays(cid) {
    const url = cid ? `/holidays?countryId=${cid}` : '/holidays';
    api.get(url).then((r) => setHolidays(Array.isArray(r.data) ? r.data : (r.data?.items || []))).catch(() => setHolidays([]));
  }
  useEffect(() => { loadHolidays(countryId); }, [countryId]);

  async function add() {
    if (!countryId || !startDate) { toast.error('Pick a country and a start date.'); return; }
    setBusy(true);
    try {
      await api.post('/holidays', {
        countryId,
        startDate,
        endDate: endDate || startDate,
        label: label || null,
      });
      toast.success('Holiday added');
      setStartDate(''); setEndDate(''); setLabel('');
      loadHolidays(countryId);
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not add holiday.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(h) {
    if (!(await confirmDialog({ title: 'Delete holiday?', message: `Remove "${h.label || 'holiday'}"?` }))) return;
    try {
      await api.delete(`/holidays/${h.id}`);
      toast.success('Holiday removed');
      loadHolidays(countryId);
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not remove holiday.');
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-end gap-3 flex-wrap">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-bold text-ink">Country</span>
          <select className={inp} style={st} value={countryId} onChange={(e) => setCountryId(e.target.value)}>
            {countries.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-bold text-ink">Start</span>
          <DateField value={startDate} onChange={setStartDate} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-bold text-ink">End (optional)</span>
          <DateField value={endDate} onChange={setEndDate} min={startDate || undefined} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-bold text-ink">Label</span>
          <input className={inp} style={{ ...st, minWidth: 160 }} placeholder="e.g. Independence Day"
            value={label} onChange={(e) => setLabel(e.target.value)} />
        </label>
        <button disabled={busy} onClick={add} className="pill-btn pill-btn-primary" style={{ opacity: busy ? 0.6 : 1 }}>
          + Add holiday
        </button>
      </div>

      {holidays.length === 0 ? (
        <p className="text-sm" style={{ color: 'var(--muted)' }}>No holidays set{countryId ? ' for this country' : ''} yet.</p>
      ) : (
        <ul className="text-sm space-y-2">
          {holidays.map((h) => (
            <li key={h.id} className="flex items-center justify-between gap-2 p-2 rounded-xl" style={{ background: 'rgba(31,45,61,0.03)' }}>
              <span style={{ color: 'var(--ink)' }}>
                <b>{countryName[String(h.countryId)] || ''}</b>{' · '}
                {h.startDate}{h.endDate && h.endDate !== h.startDate ? ` → ${h.endDate}` : ''}
                {h.label ? ` · ${h.label}` : ''}
              </span>
              <button onClick={() => remove(h)} className="text-xs" title="Delete holiday"
                style={{ color: 'var(--danger)', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 900 }}>✕</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
