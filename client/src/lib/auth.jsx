import { createContext, useContext, useState, useEffect } from 'react';
import { api } from '../api/client.js';
import { applyDefaultLanguage } from './i18n.jsx';
import { toast } from '../components/Notify.jsx';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  // Signed in with a temporary password: the app stays on the login screen
  // until a new password is set (holds the user until then).
  const [pending, setPending] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = localStorage.getItem('flame_token');
    if (!token) { setLoading(false); return; }
    api.get('/auth/me')
      .then((r) => { if (r.data?.mustChangePassword) setPending(r.data); else setUser(r.data); if (r.data?.defaultLanguage) applyDefaultLanguage(r.data.defaultLanguage); })
      // Only a real "not signed in" (401) drops the token. A network blip or a
      // server error used to sign people out (e.g. opening the app offline).
      .catch((e) => {
        if (e?.response?.status === 401) { localStorage.removeItem('flame_token'); return; }
        // (after the sign-in screen, which hosts the toasts, has mounted)
        setTimeout(() => toast.error('Could not reach the server — reload the page to try again.'), 400);
      })
      .finally(() => setLoading(false));
  }, []);

  // Session ended while using the app (password changed elsewhere, account
  // disabled, token expired): sign out once with a clear message.
  useEffect(() => {
    const h = (e) => {
      if (!localStorage.getItem('flame_token')) return;
      localStorage.removeItem('flame_token');
      setUser(null); setPending(null);
      toast.error(e.detail?.message && /session|sign in|account/i.test(e.detail.message) ? e.detail.message : 'Your session has ended — please sign in again.');
    };
    window.addEventListener('flame-session-ended', h);
    return () => window.removeEventListener('flame-session-ended', h);
  }, []);

  // login accepts a username OR an email (server matches either).
  async function login(loginId, password) {
    const { data } = await api.post('/auth/login', { login: loginId, email: loginId, password });
    localStorage.setItem('flame_token', data.token);
    if (data.user?.mustChangePassword) setPending(data.user);
    else setUser(data.user);
    // Apply the user's country default UI language (unless they chose one before).
    if (data.user?.defaultLanguage) applyDefaultLanguage(data.user.defaultLanguage);
    return data.user;
  }

  // First-login / self-service password change.
  async function changePassword(currentPassword, newPassword) {
    const { data } = await api.post('/auth/change-password', { currentPassword, newPassword });
    // The server ends older sessions on a password change and returns a fresh token.
    if (data?.token) localStorage.setItem('flame_token', data.token);
    // After a successful change the user is no longer forced to change it.
    setUser((u) => (u ? { ...u, mustChangePassword: false } : (pending ? { ...pending, mustChangePassword: false } : u)));
    setPending(null);
    return data;
  }

  function logout() {
    localStorage.removeItem('flame_token');
    setUser(null); setPending(null);
  }

  return (
    <AuthContext.Provider value={{ user, pending, login, logout, changePassword, loading }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
