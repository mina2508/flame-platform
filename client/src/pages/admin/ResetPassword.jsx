import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../api/client.js';

// Reached from the password-reset email link: /admin/reset?token=<token>
// Lets the user set a new password, then sends them to the login screen.
export default function ResetPassword() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const token = params.get('token') || '';

  const [newPass, setNewPass] = useState('');
  const [newPass2, setNewPass2] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const inp = 'w-full px-4 py-2.5 rounded-full border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  async function submit(e) {
    e.preventDefault(); setError('');
    if (!token) return setError('This reset link is missing its token. Please use the link from your email again.');
    if (newPass.length < 6) return setError('Password must be at least 6 characters');
    if (newPass !== newPass2) return setError('Passwords do not match');
    setBusy(true);
    try {
      await api.post('/auth/reset', { token, newPassword: newPass });
      setDone(true);
      // Give a brief confirmation, then send to login.
      setTimeout(() => navigate('/login', { replace: true }), 1500);
    } catch (err) {
      setError(err.response?.data?.error || 'This reset link is invalid or has expired. Please request a new one.');
    } finally { setBusy(false); }
  }

  if (done) {
    return (
      <div className="max-w-sm mx-auto glass-card p-8 mt-10 fade-up" style={{ borderRadius: 24 }}>
        <h1 className="font-serif font-bold text-ink text-xl mb-1">Password updated</h1>
        <p className="text-sm mt-2" style={{ color: 'var(--muted)' }}>Your password has been changed. Taking you to the login screen…</p>
        <button onClick={() => navigate('/login', { replace: true })} className="pill-btn pill-btn-primary w-full text-sm mt-5">Go to login</button>
      </div>
    );
  }

  return (
    <div className="max-w-sm mx-auto glass-card p-8 mt-10 fade-up" style={{ borderRadius: 24 }}>
      <h1 className="font-serif font-bold text-ink text-xl mb-1">Set a new password</h1>
      <p className="text-sm mb-5" style={{ color: 'var(--muted)' }}>Choose a new password for your FLAME account.</p>
      <form onSubmit={submit} className="space-y-4">
        <input type="password" className={inp} style={st} value={newPass} onChange={e => setNewPass(e.target.value)} placeholder="New password" autoComplete="new-password" />
        <input type="password" className={inp} style={st} value={newPass2} onChange={e => setNewPass2(e.target.value)} placeholder="Confirm new password" autoComplete="new-password" />
        {error && <p className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}
        <button disabled={busy} className="pill-btn pill-btn-primary w-full text-sm">{busy ? 'Saving…' : 'Set password'}</button>
      </form>
      <button onClick={() => navigate('/login', { replace: true })} className="text-xs mt-4" style={{ color: 'var(--flame)', border: 'none', background: 'none', cursor: 'pointer' }}>← Back to login</button>
    </div>
  );
}
