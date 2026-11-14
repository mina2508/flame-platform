import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useState, useRef, useEffect } from 'react';
import { useAuth } from '../lib/auth.jsx';
import { useI18n } from '../lib/i18n.jsx';
import { can, hasRole } from '../lib/permissions.js';
import GlobalSearch from './GlobalSearch.jsx';
import { adminSectionsFor } from '../lib/adminSections.js';
import { useClickOutside } from '../lib/useClickOutside.js';

// Everyday browse destinations (former public pages). Capability-gated.
const PUBLIC_LINKS = [
  { to: '/', key: 'nav.home', label: 'Home' },
  { to: '/activities', key: 'nav.activities', label: 'Activities', cap: 'seeActivities' },
  { to: '/news', key: 'nav.news', label: 'News', cap: 'seeNews' },
  { to: '/curriculum', key: 'nav.curriculum', label: 'Curriculum', cap: 'seeCurriculum' },
  { to: '/birthdays', key: 'nav.birthdays', label: 'Birthdays', cap: 'seeBirthdays' },
  { to: '/missions', key: 'nav.missions', label: 'Missions', cap: 'seeMissions' },
  { to: '/map', key: 'nav.map', label: 'Map' },
];

// How many items sit directly in the desktop bar before the rest fold into
// "More ▾" (keeps the bar from overflowing on mid-width screens).
const INLINE_MAX = 7;

export default function Navbar() {
  const { user, logout } = useAuth();
  const { t, lang, setLang } = useI18n();
  const roles = user?.roles || [];
  const isAdmin = hasRole(roles, 'admin');
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const [open, setOpen] = useState(false);      // mobile drawer
  const [moreOpen, setMoreOpen] = useState(false); // desktop overflow
  const moreRef = useRef(null);                 // dropdown container (button + panel)
  const currentTab = new URLSearchParams(search).get('tab');

  // Close the "More ▾" dropdown on an outside pointer press (mouse/touch) or
  // Escape via the shared hook (Req 14.1, 14.2). `moreRef` wraps both the
  // toggle button and the panel, so clicks on either are treated as "inside".
  useClickOutside(moreOpen, () => setMoreOpen(false), moreRef);

  // Close the dropdown whenever the route (path or query) changes (Req 14.3).
  useEffect(() => { setMoreOpen(false); }, [pathname, search]);

  // "My Timetable" — a teacher's own calendar. Shown to teachers/principals
  // (who teach) but not admins (they use the Timetables admin tab).
  const showMyTimetable = !isAdmin && (hasRole(roles, 'teacher') || hasRole(roles, 'principal'));

  // Personal scope-filtered tabs for non-admin staff. Teacher/principal get
  // their own school; priest/resident get their country. "My Subjects" is
  // teacher-only. Admins don't get these (they have the full admin tabs).
  const isPersonalStaff = !isAdmin && ['teacher', 'principal', 'priest', 'resident'].some((r) => hasRole(roles, r));
  const showMySubjects = !isAdmin && hasRole(roles, 'teacher');
  // role-based-views Req 3.8 / 5.6 / 6.5: curriculum entry point for teachers
  // (filtered to assigned subjects) and residents/priests (full access).
  const showMyCurriculum = !isAdmin && ['teacher', 'resident', 'priest'].some((r) => hasRole(roles, r));
  const myLinks = [
    ...(showMyTimetable ? [{ id: '/my-timetable', label: t('My Timetable'), to: '/my-timetable' }] : []),
    ...(isPersonalStaff ? [
      { id: '/my-schools', label: t('My Schools'), to: '/my-schools' },
      { id: '/my-classes', label: t('My Classes'), to: '/my-classes' },
      { id: '/my-students', label: t('My Students'), to: '/my-students' },
    ] : []),
    ...(showMySubjects ? [{ id: '/my-subjects', label: t('My Subjects'), to: '/my-subjects' }] : []),
    ...(showMyCurriculum ? [{ id: '/my-curriculum', label: t('My Curriculum'), to: '/my-curriculum' }] : []),
  ];

  // role-based-views Req 3/4: a "personal-only" user (teacher and/or principal
  // with NO admin-panel role) gets the focused personal workspace — browse links
  // + "My…" destinations only, no admin tab shortcuts, and no "More" overflow.
  const PANEL_ROLES = ['admin', 'viewer', 'team_member', 'resident', 'priest'];
  const hasPanelRole = PANEL_ROLES.some((r) => hasRole(roles, r));
  const isPersonalOnly = !hasPanelRole && (hasRole(roles, 'teacher') || hasRole(roles, 'principal'));

  // One flat, equal list of destinations: browse links + personal tabs + admin.
  // Personal-only roles omit the admin tab shortcuts entirely.
  const items = [
    ...PUBLIC_LINKS
      .filter((l) => !l.cap || can(roles, l.cap))
      .map((l) => ({ id: l.to, label: t(l.key, l.label), to: l.to, kind: 'link' })),
    ...myLinks.map((l) => ({ ...l, kind: 'link' })),
    ...(isPersonalOnly
      ? []
      : adminSectionsFor(roles, { coordinator: !!user?.coordinator })
          .map((s) => ({ id: s.id, label: s.label, to: `/admin?tab=${s.id}`, kind: 'tab' }))),
  ];

  const isActive = (it) => it.kind === 'link'
    ? pathname === it.to
    : (pathname.startsWith('/admin') && currentTab === it.id);

  const linkStyle = (active) => active
    ? { background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff' }
    : { color: 'var(--ink)' };

  // role-based-views Req 3.3 / 4.3 / 5.*: personal-only roles keep every
  // destination inline (no "More" overflow); all other roles are unchanged.
  const inlineCap = isPersonalOnly ? items.length : INLINE_MAX;
  const inline = items.slice(0, inlineCap);
  const overflow = items.slice(inlineCap);

  function go(to) { setMoreOpen(false); setOpen(false); navigate(to); }

  const LangToggle = () => (
    <button onClick={() => setLang(lang === 'en' ? 'fr' : 'en')} className="px-2 py-1.5 rounded-full text-xs font-bold" style={{ color: 'var(--ink)', border: '1px solid var(--line)', background: 'transparent', cursor: 'pointer' }} title="Language">
      {lang === 'en' ? 'FR' : 'EN'}
    </button>
  );

  return (
    <header
      className="fixed top-3 left-1/2 -translate-x-1/2 z-50 flex items-center justify-between gap-3"
      style={{ width: 'min(1320px, calc(100% - 20px))' }}
    >
      {/* Brand */}
      <Link to="/" className="glass-card flex items-center gap-2 px-3 py-2 shrink-0" style={{ borderRadius: 14 }}>
        <span className="flame-logo-nav">
          <img src="/flame-logo.png" alt="FLAME" className="w-9 h-9 object-contain" />
        </span>
        <span className="font-serif font-bold hidden sm:inline" style={{ background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent', letterSpacing: '0.02em' }}>FLAME</span>
      </Link>

      {/* Desktop: flat equal items + overflow */}
      <nav className="glass-card hidden lg:flex items-center gap-1 px-2 py-1.5" style={{ borderRadius: 999 }}>
        {inline.map((it) => (
          <button key={it.id} onClick={() => go(it.to)} className="px-3 py-1.5 rounded-full text-sm font-bold transition-all whitespace-nowrap"
            style={{ border: 'none', cursor: 'pointer', ...linkStyle(isActive(it)) }}>
            {it.label}
          </button>
        ))}

        {overflow.length > 0 && (
          <div className="relative" ref={moreRef}>
            <button onClick={() => setMoreOpen((o) => !o)} className="px-3 py-1.5 rounded-full text-sm font-bold transition-all whitespace-nowrap"
              style={{ border: 'none', cursor: 'pointer', ...linkStyle(overflow.some(isActive)) }}>
              {t('More ▾')}
            </button>
            {moreOpen && (
              <div className="glass-card absolute right-0 mt-2 p-2 w-60 z-50 flex flex-col gap-0.5" style={{ borderRadius: 16, maxHeight: '72vh', overflowY: 'auto' }}>
                {overflow.map((it) => (
                  <button key={it.id} onClick={() => go(it.to)}
                    className="px-3 py-2 rounded-xl text-sm font-bold text-left transition-all"
                    style={isActive(it) ? linkStyle(true) : { color: 'var(--ink)', background: 'transparent', border: 'none', cursor: 'pointer' }}>
                    {it.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <GlobalSearch />
        <button onClick={() => { logout(); navigate('/login'); }} className="px-3 py-1.5 rounded-full text-sm font-bold" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }}>{t('nav.logout', 'Logout')}</button>
        <LangToggle />
      </nav>

      {/* Mobile hamburger */}
      <button onClick={() => setOpen(!open)} className="glass-card lg:hidden grid place-items-center w-11 h-11 shrink-0"
        style={{ borderRadius: 14, border: '1px solid var(--line)', cursor: 'pointer' }} aria-label="Menu">
        <span className="text-xl">{open ? '✕' : '☰'}</span>
      </button>

      {/* Mobile drawer: the same flat list */}
      {open && (
        <nav className="glass-card lg:hidden absolute top-16 right-0 flex flex-col gap-1 p-3 w-64 z-50" style={{ borderRadius: 18, maxHeight: '80vh', overflowY: 'auto' }}>
          {items.map((it) => (
            <button key={it.id} onClick={() => go(it.to)} className="px-3 py-2 rounded-xl text-sm font-bold text-left"
              style={isActive(it) ? linkStyle(true) : { color: 'var(--ink)', background: 'transparent', border: 'none', cursor: 'pointer' }}>
              {it.label}
            </button>
          ))}
          <div className="h-px my-1" style={{ background: 'var(--line)' }} />
          <button onClick={() => { logout(); navigate('/login'); setOpen(false); }} className="px-3 py-2 rounded-xl text-sm font-bold text-left" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }}>{t('nav.logout', 'Logout')}</button>
          <button onClick={() => setLang(lang === 'en' ? 'fr' : 'en')} className="px-3 py-2 rounded-xl text-sm font-bold text-left" style={{ color: 'var(--ink)', border: 'none', background: 'none', cursor: 'pointer' }}>{lang === 'en' ? 'Français' : 'English'}</button>
        </nav>
      )}
    </header>
  );
}
