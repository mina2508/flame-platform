import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useState, useRef, useEffect } from 'react';
import { useAuth } from '../lib/auth.jsx';
import { useI18n } from '../lib/i18n.jsx';
import { can, hasRole } from '../lib/permissions.js';
import GlobalSearch from './GlobalSearch.jsx';
import { adminAreasFor } from '../lib/adminSections.js';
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
  const [moreOpen, setMoreOpen] = useState(null); // open area-menu id (desktop)
  const moreRef = useRef(null);                 // desktop dropdown container
  const drawerRef = useRef(null);               // mobile drawer container
  const currentTab = new URLSearchParams(search).get('tab');

  // Close the open area menu on an outside pointer press / Escape. Both the
  // desktop nav AND the mobile drawer count as "inside" so tapping an area
  // toggle inside the drawer collapses it (its own onClick) instead of the
  // outside handler racing it open again.
  useClickOutside(!!moreOpen, () => setMoreOpen(null), [moreRef, drawerRef]);

  // Close the dropdown whenever the route (path or query) changes (Req 14.3).
  useEffect(() => { setMoreOpen(null); }, [pathname, search]);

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
    // My Classes is covered by My School → Classes, so it's no longer a top link.
    ...(isPersonalStaff ? [
      { id: '/my-schools', label: t('My School'), to: '/my-schools' },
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

  // Browse + personal "My…" destinations always render inline.
  // Personal-only users (teacher/principal): a lean bar — no Map, and no
  // general Curriculum when "My Curriculum" is there.
  const browseItems = [
    ...PUBLIC_LINKS
      .filter((l) => !l.cap || can(roles, l.cap))
      .filter((l) => !(isPersonalOnly && l.to === '/map'))
      .filter((l) => !(showMyCurriculum && l.to === '/curriculum'))
      .map((l) => ({ id: l.to, label: t(l.key, l.label), to: l.to, kind: 'link' })),
    ...myLinks.map((l) => ({ ...l, kind: 'link' })),
  ];

  // role-based-views: admin-type roles get GROUPED AREA MENUS (School ▾ /
  // Center ▾ / FLAME Servants ▾ / Administration ▾) instead of a flat "More".
  // Personal-only roles (teacher/principal) get no admin menus at all.
  const { areas: adminAreas } = isPersonalOnly
    ? { areas: [] }
    : adminAreasFor(roles, { coordinator: !!user?.coordinator });

  // Too many items for one row below 1280px (Logout ended up off-screen at 1024px) → menu button there.
  const crowded = browseItems.length + adminAreas.length > 6;
  const isActive = (it) => it.kind === 'link'
    ? pathname === it.to
    : (pathname.startsWith('/admin') && currentTab === it.id);

  const areaActive = (area) => pathname.startsWith('/admin')
    && area.sections.some((s) => s.id === currentTab);

  const linkStyle = (active) => active
    ? { background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff' }
    : { color: 'var(--ink)' };

  function go(to) { setMoreOpen(null); setOpen(false); navigate(to); }

  const LangToggle = () => (
    <button onClick={() => setLang(lang === 'en' ? 'fr' : 'en')} className="px-2 py-1.5 rounded-full text-xs font-bold" style={{ color: 'var(--ink)', border: '1px solid var(--line)', background: 'transparent', cursor: 'pointer' }} title="Language">
      {lang === 'en' ? 'FR' : 'EN'}
    </button>
  );

  return (
    <header
      className="app-header fixed top-3 left-1/2 -translate-x-1/2 z-50 flex items-center justify-between gap-3"
      style={{ width: 'min(1320px, calc(100% - 20px))' }}
    >
      {/* Brand + language toggle (kept on the left so it can never be pushed off-screen) */}
      <div className="flex items-center gap-2 shrink-0">
      <Link to="/" className="glass-card flex items-center gap-2 px-3 py-2 shrink-0" style={{ borderRadius: 14 }}>
        <span className="flame-logo-nav">
          <img src="/flame-logo.png" alt="FLAME" className="w-9 h-9 object-contain" />
        </span>
        <span className="font-serif font-bold hidden sm:inline" style={{ background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent', letterSpacing: '0.02em' }}>FLAME</span>
      </Link>
      <span className="glass-card inline-flex items-center px-1.5 py-1" style={{ borderRadius: 999 }}><LangToggle /></span>
      </div>

      {/* Desktop: browse/personal links inline + grouped area dropdown menus */}
      {/* With the admin area menus the bar doesn't fit below 1280px (Logout ended up off-screen), so switch to the menu button earlier. */}
      <nav className={`glass-card ${crowded ? 'hidden xl:flex' : 'hidden lg:flex'} items-center gap-0.5 px-1.5 py-1 min-w-0`} style={{ borderRadius: 999 }} ref={moreRef}>
        {browseItems.map((it) => (
          <button key={it.id} onClick={() => go(it.to)} className="px-2.5 py-1.5 rounded-full text-[13px] font-bold transition-all whitespace-nowrap"
            style={{ border: 'none', cursor: 'pointer', ...linkStyle(isActive(it)) }}>
            {it.label}
          </button>
        ))}

        {adminAreas.map((area) => (
          <div key={area.id} className="relative">
            <button onClick={() => setMoreOpen((o) => (o === area.id ? null : area.id))}
              className="px-2.5 py-1.5 rounded-full text-[13px] font-bold transition-all whitespace-nowrap inline-flex items-center gap-1"
              style={{ border: 'none', cursor: 'pointer', ...linkStyle(areaActive(area)) }}>
              {area.label} <span style={{ fontSize: '.7em' }}>▾</span>
            </button>
            {moreOpen === area.id && (
              <div className="glass-card absolute right-0 mt-2 p-2 w-64 z-50 flex flex-col gap-0.5" style={{ borderRadius: 16, maxHeight: '72vh', overflowY: 'auto' }}>
                {area.groups.map((g) => (
                  <div key={g.name || '_'}>
                    {area.groups.length > 1 && g.name && (
                      <p className="px-3 pt-2 pb-1 text-xs font-black uppercase" style={{ color: 'var(--muted)', letterSpacing: '0.05em' }}>{g.name}</p>
                    )}
                    {g.sections.map((s) => (
                      <button key={s.id} onClick={() => go(`/admin?tab=${s.id}`)}
                        className="px-3 py-2 rounded-xl text-sm font-bold text-left transition-all w-full"
                        style={(pathname.startsWith('/admin') && currentTab === s.id) ? linkStyle(true) : { color: 'var(--ink)', background: 'transparent', border: 'none', cursor: 'pointer' }}>
                        {s.label}
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}

        <GlobalSearch />
        <button onClick={() => { logout(); navigate('/login'); }} className="px-3 py-1.5 rounded-full text-sm font-bold" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }}>{t('nav.logout', 'Logout')}</button>
      </nav>

      {/* Mobile hamburger */}
      <button onClick={() => setOpen(!open)} className={`glass-card ${crowded ? 'xl:hidden' : 'lg:hidden'} grid place-items-center w-11 h-11 shrink-0`}
        style={{ borderRadius: 14, border: '1px solid var(--line)', cursor: 'pointer' }} aria-label="Menu">
        <span className="text-xl">{open ? '✕' : '☰'}</span>
      </button>

      {/* Mobile drawer: browse links + expandable area groups */}
      {open && (
        <nav ref={drawerRef} className={`glass-card ${crowded ? 'xl:hidden' : 'lg:hidden'} absolute top-16 right-0 flex flex-col gap-1 p-3 z-50`} style={{ borderRadius: 18, maxHeight: '80vh', overflowY: 'auto', width: 'min(18rem, calc(100vw - 24px))' }}>
          {browseItems.map((it) => (
            <button key={it.id} onClick={() => go(it.to)} className="px-3 py-2 rounded-xl text-sm font-bold text-left"
              style={isActive(it) ? linkStyle(true) : { color: 'var(--ink)', background: 'transparent', border: 'none', cursor: 'pointer' }}>
              {it.label}
            </button>
          ))}

          {adminAreas.map((area) => (
            <div key={area.id}>
              <button onClick={() => setMoreOpen((o) => (o === area.id ? null : area.id))}
                className="px-3 py-2 rounded-xl text-sm font-bold text-left w-full flex items-center justify-between"
                style={areaActive(area) ? linkStyle(true) : { color: 'var(--ink)', background: 'transparent', border: 'none', cursor: 'pointer' }}>
                <span>{area.label}</span><span style={{ fontSize: '.7em' }}>{moreOpen === area.id ? '▲' : '▼'}</span>
              </button>
              {moreOpen === area.id && (
                <div className="flex flex-col gap-0.5 mt-1 mb-1" style={{ marginLeft: 10, paddingLeft: 8, borderLeft: '2px solid var(--line)' }}>
                  {area.sections.map((s) => (
                    <button key={s.id} onClick={() => go(`/admin?tab=${s.id}`)}
                      className="px-3 py-2 rounded-xl text-sm font-semibold text-left"
                      style={(pathname.startsWith('/admin') && currentTab === s.id) ? linkStyle(true) : { color: 'var(--ink)', background: 'transparent', border: 'none', cursor: 'pointer' }}>
                      {s.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}

          <div className="h-px my-1" style={{ background: 'var(--line)' }} />
          <button onClick={() => { logout(); navigate('/login'); setOpen(false); }} className="px-3 py-2 rounded-xl text-sm font-bold text-left" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }}>{t('nav.logout', 'Logout')}</button>
          <button onClick={() => setLang(lang === 'en' ? 'fr' : 'en')} className="px-3 py-2 rounded-xl text-sm font-bold text-left" style={{ color: 'var(--ink)', border: 'none', background: 'none', cursor: 'pointer' }}>{lang === 'en' ? 'Français' : 'English'}</button>
        </nav>
      )}
    </header>
  );
}
