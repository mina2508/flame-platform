import { createContext, useContext, useState, useEffect } from 'react';
import { api } from '../api/client.js';
import { applyDefaultLanguage } from './i18n.jsx';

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
      .catch(() => localStorage.removeItem('flame_token'))
      .finally(() => setLoading(false));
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
