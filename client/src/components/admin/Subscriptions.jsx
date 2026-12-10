import { useEffect, useState } from 'react';
import { api, cachedGet } from '../../api/client.js';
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
  // Email verification + admin kill-switch state.
  const [status, setStatus] = useState(null); // { email, hasEmail, verified, blocked, emailConfigured }
  const [sending, setSending] = useState(false);
  const [sentInfo, setSentInfo] = useState('');
  const [code, setCode] = useState('');

  function load() { api.get('/subscriptions').then((r) => setSubs(r.data || [])).catch(() => setSubs([])); }
  function loadStatus() { api.get('/account/email-status').then((r) => setStatus(r.data)).catch(() => setStatus(null)); }
  useEffect(() => {
    load(); loadStatus();
    api.get('/schools', { params: { paged: 0, scoped: '1' } }).then((r) => setSchools(Array.isArray(r.data) ? r.data : (r.data?.items || []))).catch(() => {});
    cachedGet('/countries').then((d) => setCountries(Array.isArray(d) ? d : (d?.items || []))).catch(() => {});
  }, []);

  const hasEmail = status ? status.hasEmail : !!user?.email;
  const verified = !!status?.verified;
  const blocked = !!status?.blocked;

  async function sendVerification() {
    setSending(true); setSentInfo(''); setErr('');
    try {
      const { data } = await api.post('/account/send-verification', {});
      if (data.alreadyVerified) { setSentInfo('Your email is already verified.'); loadStatus(); }
      else setSentInfo('Verification email sent to ' + (data.sentTo || status?.email) + '. Click the link or enter the 6-digit code below.');
    } catch (e) { setErr(e.response?.data?.error || 'Could not send the verification email.'); }
    finally { setSending(false); }
  }
  async function verifyByCode() {
    setErr('');
    try {
      await api.post('/account/verify-code', { code: code.trim() });
      toast.success('Email verified'); setCode(''); setSentInfo(''); loadStatus();
    } catch (e) { setErr(e.response?.data?.error || 'Could not verify the code.'); }
  }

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
        Add an email to your profile to subscribe to updates.
      </div>
    );
  }

  // Admin has disabled subscriptions for this account.
  if (blocked) {
    return (
      <div className="glass-card p-6" style={{ borderRadius: 20 }}>
        <h3 className="font-serif text-ink text-lg mb-2">Subscriptions</h3>
        <div className="p-3 rounded-xl text-sm" style={{ background: 'rgba(199,53,53,0.08)', color: 'var(--danger)' }}>
          🔒 An administrator has disabled email subscriptions for your account. You won't receive subscription emails and can't opt in until an admin re-enables it.
        </div>
      </div>
    );
  }

  // Email must be verified before opting in.
  if (!verified) {
    return (
      <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
        <h3 className="font-serif text-ink text-lg mb-1">Verify your email to subscribe</h3>
        <p className="text-sm mb-3" style={{ color: 'var(--muted)' }}>
          To receive FLAME report emails, confirm your address <strong>{status?.email}</strong> first.
        </p>
        {status && status.emailConfigured === false && (
          <div className="p-3 rounded-xl text-sm mb-3" style={{ background: 'rgba(210,150,20,0.1)', color: '#9a6a00' }}>
            Email sending isn't configured on the server yet, so verification can't be sent. Please contact an administrator.
          </div>
        )}
        <button onClick={sendVerification} disabled={sending || status?.emailConfigured === false}
          className="pill-btn pill-btn-primary text-sm" style={{ opacity: sending ? 0.6 : 1 }}>
          {sending ? 'Sending…' : 'Send verification email'}
        </button>
        {sentInfo && (
          <div className="mt-3 space-y-2">
            <p className="text-sm" style={{ color: 'var(--leaf)' }}>{sentInfo}</p>
            <div className="flex items-end gap-2 flex-wrap">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-bold text-ink">Enter the 6-digit code</span>
                <input className="px-3 py-2 rounded-xl border text-sm outline-none" style={{ borderColor: 'var(--line)', width: 160, letterSpacing: 3 }}
                  value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="______" />
              </label>
              <button onClick={verifyByCode} disabled={code.length !== 6} className="pill-btn pill-btn-primary text-sm" style={{ opacity: code.length === 6 ? 1 : 0.5 }}>Verify</button>
            </div>
          </div>
        )}
        {err && <p className="text-sm mt-2" style={{ color: 'var(--danger)' }}>{err}</p>}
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
