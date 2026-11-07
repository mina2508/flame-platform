import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useState } from 'react';
import { useAuth } from '../lib/auth.jsx';
import { useI18n } from '../lib/i18n.jsx';
import { can, hasRole } from '../lib/permissions.js';
import GlobalSearch from './GlobalSearch.jsx';
import { adminSectionsFor } from '../lib/adminSections.js';

// Former public pages, now gated like everything else. Each carries an optional
// capability key; links the current role can't use are hidden.
const links = [
  // "Home" is the dashboard (the landing page after login).
  { to: '/', key: 'nav.home' },
  { to: '/activities', key: 'nav.activities', cap: 'seeActivities' },
  { to: '/news', key: 'nav.news', cap: 'seeNews' },
  { to: '/curriculum', key: 'nav.curriculum', cap: 'seeCurriculum' },
  { to: '/birthdays', key: 'nav.birthdays', cap: 'seeBirthdays' },
  { to: '/missions', key: 'nav.missions', cap: 'seeMissions' },
  { to: '/map', key: 'nav.map' },
];

export default function Navbar() {
  const { user, logout } = useAuth();
  const { t, lang, setLang } = useI18n();
  const roles = user?.roles || [];
  const isAdmin = hasRole(roles, 'admin');
  const visibleLinks = links.filter((l) => (!l.adminOnly || isAdmin) && (!l.cap || can(roles, l.cap)));
  const adminSections = adminSectionsFor(roles);
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const [open, setOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const currentTab = new URLSearchParams(search).get('tab');

  const LangToggle = () => (
    <button onClick={() => setLang(lang === 'en' ? 'fr' : 'en')} className="px-2 py-1.5 rounded-full text-xs font-bold" style={{ color: 'var(--ink)', border: '1px solid var(--line)', background: 'transparent', cursor: 'pointer' }} title="Language">
      {lang === 'en' ? 'FR' : 'EN'}
    </button>
  );

  const linkStyle = (active) => active
    ? { background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff' }
    : { color: 'var(--ink)' };

  function goAdmin(id) {
    setAdminOpen(false); setOpen(false);
    navigate(id ? `/admin?tab=${id}` : '/admin');
  }

  return (
    <header
      className="fixed top-3 left-1/2 -translate-x-1/2 z-50 flex items-center justify-between gap-3"
      style={{ width: 'min(1180px, calc(100% - 20px))' }}
    >
      {/* Brand */}
      <Link to="/" className="glass-card flex items-center gap-2 px-3 py-2 shrink-0" style={{ borderRadius: 14 }}>
        <span className="flame-logo-nav">
          <img src="/flame-logo.png" alt="FLAME" className="w-9 h-9 object-contain" />
        </span>
        <span className="font-serif font-bold hidden sm:inline" style={{ background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent', letterSpacing: '0.02em' }}>FLAME</span>
      </Link>

      {/* Desktop links */}
      <nav className="glass-card hidden lg:flex items-center gap-1 px-2 py-1.5" style={{ borderRadius: 999 }}>
        {visibleLinks.map((l) => (
          <Link key={l.to} to={l.to} className="px-3 py-1.5 rounded-full text-sm font-bold transition-all" style={linkStyle(pathname === l.to)}>
            {t(l.key)}
          </Link>
        ))}

        {/* Unified admin/sections menu — the permission-filtered management tabs
            now live here as peers of the former public pages. */}
        {adminSections.length > 0 && (
          <div className="relative">
            <button
              onClick={() => setAdminOpen((o) => !o)}
              className="px-3 py-1.5 rounded-full text-sm font-bold transition-all"
              style={linkStyle(pathname.startsWith('/admin'))}>
              {t('nav.admin')} ▾
            </button>
            {adminOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setAdminOpen(false)} />
                <div className="glass-card absolute right-0 mt-2 p-2 w-60 z-50 flex flex-col gap-0.5" style={{ borderRadius: 16, maxHeight: '70vh', overflowY: 'auto' }}>
                  {adminSections.map((s) => (
                    <button key={s.id} onClick={() => goAdmin(s.id)}
                      className="px-3 py-2 rounded-xl text-sm font-bold text-left transition-all"
                      style={currentTab === s.id && pathname.startsWith('/admin') ? linkStyle(true) : { color: 'var(--ink)', background: 'transparent' }}>
                      {s.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        <GlobalSearch />
        <button onClick={() => { logout(); navigate('/login'); }} className="px-3 py-1.5 rounded-full text-sm font-bold" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }}>{t('nav.logout')}</button>
        <LangToggle />
      </nav>

      {/* Mobile hamburger */}
      <button
        onClick={() => setOpen(!open)}
        className="glass-card lg:hidden grid place-items-center w-11 h-11 shrink-0"
        style={{ borderRadius: 14, border: '1px solid var(--line)', cursor: 'pointer' }}
        aria-label="Menu"
      >
        <span className="text-xl">{open ? '✕' : '☰'}</span>
      </button>

      {/* Mobile menu */}
      {open && (
        <nav className="glass-card lg:hidden absolute top-16 right-0 flex flex-col gap-1 p-3 w-64 z-50" style={{ borderRadius: 18, maxHeight: '80vh', overflowY: 'auto' }}>
          {visibleLinks.map((l) => (
            <Link key={l.to} to={l.to} onClick={() => setOpen(false)} className="px-3 py-2 rounded-xl text-sm font-bold" style={linkStyle(pathname === l.to)}>
              {t(l.key)}
            </Link>
          ))}
          {adminSections.length > 0 && (
            <>
              <div className="h-px my-1" style={{ background: 'var(--line)' }} />
              <p className="px-3 text-xs font-bold" style={{ color: 'var(--muted)' }}>{t('nav.admin')}</p>
              {adminSections.map((s) => (
                <button key={s.id} onClick={() => goAdmin(s.id)}
                  className="px-3 py-2 rounded-xl text-sm font-bold text-left"
                  style={currentTab === s.id && pathname.startsWith('/admin') ? linkStyle(true) : { color: 'var(--ink)', background: 'transparent', border: 'none', cursor: 'pointer' }}>
                  {s.label}
                </button>
              ))}
            </>
          )}
          <div className="h-px my-1" style={{ background: 'var(--line)' }} />
          <button onClick={() => { logout(); navigate('/login'); setOpen(false); }} className="px-3 py-2 rounded-xl text-sm font-bold text-left" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }}>{t('nav.logout')}</button>
          <button onClick={() => setLang(lang === 'en' ? 'fr' : 'en')} className="px-3 py-2 rounded-xl text-sm font-bold text-left" style={{ color: 'var(--ink)', border: 'none', background: 'none', cursor: 'pointer' }}>{lang === 'en' ? 'Français' : 'English'}</button>
        </nav>
      )}
    </header>
  );
}
