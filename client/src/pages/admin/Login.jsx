import { useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../lib/auth.jsx';
import { useI18n } from '../../lib/i18n.jsx';
import { api } from '../../api/client.js';
import ApplyModal from '../../components/ApplyModal.jsx';
import VideoHero from '../../components/VideoHero.jsx';

// Login-gated platform: this is the landing page for everyone who isn't signed
// in. The intro VideoHero sits on top (video + info only — no nav/tabs), with
// the auth card below. Branding, show/hide password, remember-me,
// forgot-password, EN/FR toggle, friendly errors, and an "Apply to FLAME" entry.
export default function Login() {
  const { login, changePassword, pending, logout } = useAuth();
  const { lang, setLang } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const from = location.state?.from?.pathname && location.state.from.pathname !== '/login'
    ? location.state.from.pathname
    : '/';

  const [loginId, setLoginId] = useState(() => localStorage.getItem('flame_remember_id') || '');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [remember, setRemember] = useState(() => !!localStorage.getItem('flame_remember_id'));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [applyOpen, setApplyOpen] = useState(false);

  // First-login password change
  // Also forced after a reload while the temporary password is still unchanged.
  const [mustChange, setMustChange] = useState(() => !!pending);
  const [curPass, setCurPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [newPass2, setNewPass2] = useState('');

  // Forgot password
  const [forgot, setForgot] = useState(false);
  const [forgotSent, setForgotSent] = useState(false);

  const T = lang === 'fr'
    ? { title: 'Bienvenue', sub: 'Connectez-vous pour accéder à la plateforme FLAME.',
        idph: "Nom d'utilisateur ou e-mail", pwph: 'Mot de passe', show: 'Afficher', hide: 'Masquer',
        remember: 'Se souvenir de moi', login: 'Se connecter', loggingIn: 'Connexion…',
        forgot: 'Mot de passe oublié ?', bad: 'Identifiants invalides. Vérifiez et réessayez.',
        busy: 'Le serveur est occupé. Veuillez réessayer dans un instant.',
        apply: 'Postuler à FLAME', applyHint: 'Pas encore membre ?',
        setTitle: 'Définir votre mot de passe', setSub: 'Pour votre sécurité, choisissez un nouveau mot de passe.',
        np: 'Nouveau mot de passe', np2: 'Confirmer le mot de passe', saveCont: 'Enregistrer et continuer', saving: 'Enregistrement…',
        resetTitle: 'Réinitialiser le mot de passe', sendLink: 'Envoyer le lien', sending: 'Envoi…',
        resetSent: "Si un compte avec e-mail existe pour cet identifiant, un lien a été envoyé. Les utilisateurs sans e-mail doivent demander à un administrateur.",
        back: '← Retour à la connexion', short: 'Le mot de passe doit comporter au moins 8 caractères', mism: 'Les mots de passe ne correspondent pas',
        heroTag: 'Service copte de Saint-Paul', heroText: 'Un foyer numérique unifié pour les missions scolaires, le suivi, les valeurs, les soins médicaux, les activités et des rapports clairs.' }
    : { title: 'Welcome back', sub: 'Sign in to access the FLAME platform.',
        idph: 'Username or email', pwph: 'Password', show: 'Show', hide: 'Hide',
        remember: 'Remember me', login: 'Login', loggingIn: 'Signing in…',
        forgot: 'Forgot password?', bad: 'Invalid credentials. Please check and try again.',
        busy: 'The server is busy right now. Please try again in a moment.',
        apply: 'Apply to FLAME', applyHint: 'Not a member yet?',
        setTitle: 'Set your password', setSub: 'For security, choose a new password before continuing.',
        np: 'New password', np2: 'Confirm new password', saveCont: 'Save & continue', saving: 'Saving…',
        resetTitle: 'Reset password', sendLink: 'Send reset link', sending: 'Sending…',
        resetSent: 'If an account with an email exists for that login, a reset link has been sent. Users without an email should ask an admin to reset their password.',
        back: '← Back to login', short: 'Password must be at least 8 characters', mism: 'Passwords do not match',
        heroTag: 'St. Paul Coptic Service', heroText: 'A unified digital home for school missions, follow-up, values, medical care, activities, and clear reporting for decision makers.' };

  async function submit(e) {
    e.preventDefault(); setError(''); setBusy(true);
    try {
      const user = await login(loginId, password);
      if (remember) localStorage.setItem('flame_remember_id', loginId);
      else localStorage.removeItem('flame_remember_id');
      if (user.mustChangePassword) setMustChange(true);
      else navigate(from, { replace: true });
    } catch (err) {
      // Distinguish a real auth failure (401) from a transient server/network
      // problem (5xx or no response). Only a 401 means bad credentials; a 5xx
      // or network error means the server is busy — tell the user to retry.
      const status = err?.response?.status;
      if (status === 401) setError(T.bad);
      else if (!err?.response || status >= 500) setError(T.busy);
      else setError(T.bad);
    }
    finally { setBusy(false); }
  }

  async function doChange(e) {
    e.preventDefault(); setError('');
    if (newPass.length < 8) return setError(T.short);
    if (newPass !== newPass2) return setError(T.mism);
    setBusy(true);
    try { await changePassword(password || curPass, newPass); navigate(from, { replace: true }); }
    catch (err) { setError(err.response?.data?.error || 'Could not change password'); }
    finally { setBusy(false); }
  }

  async function doForgot(e) {
    e.preventDefault(); setBusy(true);
    try { await api.post('/auth/forgot', { login: loginId }); setForgotSent(true); }
    catch (err) {
      // 4xx stays generic (no account enumeration); network/5xx must not claim success.
      const st = err?.response?.status;
      if (!err?.response || st >= 500) setError(T.busy); else setForgotSent(true);
    }
    finally { setBusy(false); }
  }

  const inp = 'w-full px-4 py-2.5 rounded-full border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  // ── The auth card (changes per mode). Rendered below the hero. ──
  let card;
  if (mustChange) {
    card = (
      <div className="glass-card sheen p-8 pop-in" style={{ borderRadius: 24, animationDelay: '0.12s' }}>
        <h1 className="font-serif font-bold text-ink text-xl mb-1">{T.setTitle}</h1>
        <p className="text-sm mb-5" style={{ color: 'var(--muted)' }}>{T.setSub}</p>
        <form onSubmit={doChange} className="space-y-4">
          {!password && <input type="password" className={inp} style={st} value={curPass} onChange={e => setCurPass(e.target.value)} placeholder={lang === 'fr' ? 'Mot de passe temporaire' : 'Temporary password'} />}
          <input type="password" className={inp} style={st} value={newPass} onChange={e => setNewPass(e.target.value)} placeholder={T.np} />
          <input type="password" className={inp} style={st} value={newPass2} onChange={e => setNewPass2(e.target.value)} placeholder={T.np2} />
          {error && <p className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}
          <button disabled={busy} className="pill-btn pill-btn-primary w-full text-sm">{busy ? T.saving : T.saveCont}</button>
        </form>
        <button type="button" onClick={() => { logout(); setMustChange(false); setPassword(''); setCurPass(''); }} className="text-xs mt-4" style={{ color: 'var(--flame)', border: 'none', background: 'none', cursor: 'pointer' }}>{T.back}</button>
      </div>
    );
  } else if (forgot) {
    card = (
      <div className="glass-card sheen p-8 pop-in" style={{ borderRadius: 24, animationDelay: '0.12s' }}>
        <h1 className="font-serif font-bold text-ink text-xl mb-1">{T.resetTitle}</h1>
        {forgotSent ? (
          <p className="text-sm mt-3" style={{ color: 'var(--muted)' }}>{T.resetSent}</p>
        ) : (
          <form onSubmit={doForgot} className="space-y-4 mt-3">
            <input className={inp} style={st} value={loginId} onChange={e => setLoginId(e.target.value)} placeholder={T.idph} />
            <button disabled={busy} className="pill-btn pill-btn-primary w-full text-sm">{busy ? T.sending : T.sendLink}</button>
          </form>
        )}
        <button onClick={() => { setForgot(false); setForgotSent(false); }} className="text-xs mt-4" style={{ color: 'var(--flame)', border: 'none', background: 'none', cursor: 'pointer' }}>{T.back}</button>
      </div>
    );
  } else {
    card = (
      <div className="glass-card sheen p-8 pop-in" style={{ borderRadius: 24, animationDelay: '0.12s' }}>
        <h1 className="font-serif font-bold gradient-text text-xl mb-1" style={{ display: 'inline-block' }}>{T.title}</h1>
        <p className="text-sm mb-5" style={{ color: 'var(--muted)' }}>{T.sub}</p>
        <form onSubmit={submit} className="space-y-4">
          <div className="field-anim">
            <input className={inp} style={st} value={loginId} onChange={e => setLoginId(e.target.value)} placeholder={T.idph} autoComplete="username" />
          </div>
          <div className="relative field-anim">
            <input type={showPw ? 'text' : 'password'} className={inp} style={{ ...st, paddingRight: 64 }} value={password} onChange={e => setPassword(e.target.value)} placeholder={T.pwph} autoComplete="current-password" />
            <button type="button" onClick={() => setShowPw(s => !s)} className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold" style={{ color: 'var(--sky)', background: 'none', border: 'none', cursor: 'pointer' }}>{showPw ? T.hide : T.show}</button>
          </div>
          <label className="flex items-center gap-2 text-sm cursor-pointer" style={{ color: 'var(--muted)' }}>
            <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />
            {T.remember}
          </label>
          {error && <p className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}
          <button disabled={busy} className="pill-btn pill-btn-primary w-full text-sm">{busy ? T.loggingIn : T.login}</button>
        </form>
        <div className="flex items-center justify-between mt-4">
          <button onClick={() => setForgot(true)} className="text-xs" style={{ color: 'var(--flame)', border: 'none', background: 'none', cursor: 'pointer' }}>{T.forgot}</button>
        </div>
        <div className="h-px my-5" style={{ background: 'var(--line)' }} />
        <div className="text-center">
          <p className="text-xs mb-2" style={{ color: 'var(--muted)' }}>{T.applyHint}</p>
          <button onClick={() => setApplyOpen(true)} className="pill-btn w-full text-sm" style={{ color: '#fff', border: 0, background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))' }}>
            {T.apply}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen px-4 py-6 relative" style={{ background: 'radial-gradient(1200px 600px at 50% -10%, rgba(167,25,20,0.06), transparent)' }}>
      {/* Soft animated aurora blobs behind everything. */}
      <div className="aurora">
        <span className="blob b1" />
        <span className="blob b2" />
        <span className="blob b3" />
      </div>

      <ApplyModal open={applyOpen} onClose={() => setApplyOpen(false)} />

      {/* Language toggle (fixed) */}
      <button
        onClick={() => setLang(lang === 'en' ? 'fr' : 'en')}
        className="fixed top-4 right-4 z-50 px-3 py-1.5 rounded-full text-xs font-bold glass-card"
        style={{ color: 'var(--ink)', cursor: 'pointer' }} title="Language">
        {lang === 'en' ? 'FR' : 'EN'}
      </button>

      <div className="max-w-5xl mx-auto space-y-5 relative" style={{ zIndex: 1 }}>
        {/* Intro hero — video + info only (no nav/tabs). */}
        <div className="pop-in">
          <VideoHero>
            <div className="flex flex-col sm:flex-row items-start gap-6">
              <div className="flame-logo-hero shrink-0" style={{ width: 'clamp(72px, 9vw, 110px)', aspectRatio: '1/1' }}>
                <img src="/flame-logo.png" alt="FLAME Function logo" className="w-full h-full object-contain rounded-full" />
              </div>
              <div className="flex-1">
                <p className="eyebrow">{T.heroTag}</p>
                <h1 className="font-serif font-bold gradient-text" style={{ fontSize: 'clamp(2rem, 5vw, 3.6rem)', lineHeight: 0.96, maxWidth: '12ch', display: 'inline-block' }}>
                  FLAME Function
                </h1>
                <p className="mt-4 max-w-2xl text-base leading-relaxed" style={{ color: 'var(--muted)' }}>
                  {T.heroText}
                </p>
              </div>
            </div>
          </VideoHero>
        </div>

        {/* Auth card, centered under the hero. */}
        <div className="max-w-sm mx-auto w-full">
          {card}
        </div>
      </div>
    </div>
  );
}
