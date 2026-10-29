import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { useAuth } from '../../lib/auth.jsx';
import { toast } from '../Notify.jsx';

// "Manage subscriptions" (requirements §12). Opt-in weekly emails: news,
// birthdays, and per-school / per-country reports (scope-limited by the API).
export default function Subscriptions() {
  const { user } = useAuth();
  const [subs, setSubs] = useState([]);
  const [schools, setSchools] = useState([]);
  const [countries, setCountries] = useState([]);
  const [schoolId, setSchoolId] = useState('');
  const [countryId, setCountryId] = useState('');
  const [birthdayFreq, setBirthdayFreq] = useState('weekly');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const hasEmail = !!user?.email;

  function load() { api.get('/subscriptions').then((r) => setSubs(r.data || [])).catch(() => setSubs([])); }
  useEffect(() => {
    load();
    api.get('/schools').then((r) => setSchools(r.data || [])).catch(() => {});
    api.get('/countries').then((r) => setCountries(r.data || [])).catch(() => {});
  }, []);

  const isOn = (kind, targetId = null) => subs.some((s) => s.kind === kind && (s.targetId || null) === (targetId || null) && s.active);

  async function toggle(kind, targetId = null, frequency = 'weekly') {
    setMsg(''); setErr('');
    try {
      const { data } = await api.post('/subscriptions', { kind, targetId, frequency });
      setMsg(data.active ? 'Subscribed.' : 'Unsubscribed.');
      toast.success(data.active ? 'Subscribed' : 'Unsubscribed');
      load();
    } catch (e) { setErr(e.response?.data?.error || 'Could not update subscription'); toast.error(e.response?.data?.error || 'Could not update subscription.'); }
  }

  if (!hasEmail) {
    return (
      <div className="glass-card p-6 text-center" style={{ borderRadius: 20, color: 'var(--muted)' }}>
        Add an email to your profile to subscribe to weekly updates.
      </div>
    );
  }

  const Toggle = ({ on, onClick, label }) => (
    <button onClick={onClick} className="px-4 py-2 rounded-full text-sm font-bold" style={{
      cursor: 'pointer', border: '1px solid var(--line)',
      background: on ? 'var(--flame)' : 'transparent', color: on ? '#fff' : 'var(--ink)',
    }}>{on ? '✓ ' : ''}{label}</button>
  );
  const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  return (
    <div className="space-y-4">
      <div className="glass-card p-5 fade-up space-y-4" style={{ borderRadius: 20 }}>
        <div>
          <h3 className="font-serif text-ink text-lg">Manage subscriptions</h3>
          <p className="text-sm" style={{ color: 'var(--muted)' }}>Weekly emails to {user.email}. Off by default.</p>
        </div>

        <div className="flex items-center justify-between gap-3 p-3 rounded-xl" style={{ background: 'rgba(31,45,61,0.03)' }}>
          <div><div className="font-bold text-sm text-ink">News</div><div className="text-xs" style={{ color: 'var(--muted)' }}>The week's published news.</div></div>
          <Toggle on={isOn('news')} onClick={() => toggle('news')} label={isOn('news') ? 'Subscribed' : 'Subscribe'} />
        </div>

        <div className="flex items-center justify-between gap-3 p-3 rounded-xl" style={{ background: 'rgba(31,45,61,0.03)' }}>
          <div><div className="font-bold text-sm text-ink">Birthdays</div><div className="text-xs" style={{ color: 'var(--muted)' }}>Upcoming birthdays.</div></div>
          <div className="flex items-center gap-2">
            <select className={inp} style={st} value={birthdayFreq} onChange={(e) => setBirthdayFreq(e.target.value)}>
              <option value="weekly">Weekly</option><option value="monthly">Monthly</option>
            </select>
            <Toggle on={isOn('birthdays')} onClick={() => toggle('birthdays', null, birthdayFreq)} label={isOn('birthdays') ? 'Subscribed' : 'Subscribe'} />
          </div>
        </div>

        <div className="p-3 rounded-xl" style={{ background: 'rgba(31,45,61,0.03)' }}>
          <div className="font-bold text-sm text-ink mb-2">School report</div>
          <div className="flex items-center gap-2 flex-wrap">
            <select className={inp} style={st} value={schoolId} onChange={(e) => setSchoolId(e.target.value)}>
              <option value="">Select a school…</option>
              {schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <Toggle on={schoolId && isOn('school_report', schoolId)} onClick={() => schoolId && toggle('school_report', schoolId)} label={schoolId && isOn('school_report', schoolId) ? 'Subscribed' : 'Subscribe'} />
          </div>
        </div>

        <div className="p-3 rounded-xl" style={{ background: 'rgba(31,45,61,0.03)' }}>
          <div className="font-bold text-sm text-ink mb-2">Country report</div>
          <div className="flex items-center gap-2 flex-wrap">
            <select className={inp} style={st} value={countryId} onChange={(e) => setCountryId(e.target.value)}>
              <option value="">Select a country…</option>
              {countries.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <Toggle on={countryId && isOn('country_report', countryId)} onClick={() => countryId && toggle('country_report', countryId)} label={countryId && isOn('country_report', countryId) ? 'Subscribed' : 'Subscribe'} />
          </div>
        </div>

        {msg && <p className="text-sm" style={{ color: 'var(--good, #1a7f4b)' }}>{msg}</p>}
        {err && <p className="text-sm" style={{ color: 'var(--danger)' }}>{err}</p>}
        <p className="text-xs" style={{ color: 'var(--muted)' }}>Every email includes an unsubscribe link.</p>
      </div>

      {subs.filter((s) => s.active).length > 0 && (
        <div className="glass-card p-5 fade-up" style={{ borderRadius: 20 }}>
          <h3 className="font-serif text-ink text-lg mb-2">Active subscriptions</h3>
          <ul className="text-sm space-y-1">
            {subs.filter((s) => s.active).map((s) => (
              <li key={s.id} style={{ color: 'var(--muted)' }}>• {s.kind.replace('_', ' ')}{s.targetId ? ` (${s.targetId})` : ''} — {s.frequency}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
