import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { searchQuery } from '../api/client.js';
import { useAuth } from '../lib/auth.jsx';
import { can } from '../lib/permissions.js';
import { useClickOutside } from '../lib/useClickOutside.js';

// Navigation targets (requirements §8 "navigation search"): pages/features by
// name, filtered to what the user's role can open. English names for v1;
// French aliases can be added in the i18n slice.
function navTargets(roles) {
  const all = [
    { label: 'Home (Dashboard)', to: '/', keywords: 'home dashboard overview start' },
    { label: 'News', to: '/news', keywords: 'news updates' },
    { label: 'Activities', to: '/activities', keywords: 'activities events' },
    { label: 'Curriculum', to: '/curriculum', keywords: 'curriculum library lessons' },
    { label: 'Birthdays', to: '/birthdays', keywords: 'birthdays' },
    { label: 'Missions', to: '/missions', keywords: 'missions' },
    { label: 'Map', to: '/map', keywords: 'map world schools' },
    { label: 'Admin portal', to: '/admin', keywords: 'admin portal management', auth: true },
    { label: 'Log a form', to: '/admin?tab=logforms', keywords: 'log form morning assembly values visitation activity', cap: 'fillAssemblyValuesActivities|fillFormation|fillFollowUpMedical|fillVisitation' },
    { label: 'Logs & Reports', to: '/admin?tab=logs', keywords: 'logs reports pdf export', cap: 'seeLogs|seeReports' },
    { label: 'Users', to: '/admin?tab=users', keywords: 'users accounts manage', cap: 'manageUsers' },
    { label: 'Database', to: '/admin?tab=database', keywords: 'database schools people students', role: 'admin' },
  ];
  return all.filter((t) => {
    if (t.role && !roles.includes(t.role)) return false;
    if (t.cap && !t.cap.split('|').some((c) => can(roles, c))) return false;
    return true;
  });
}

export default function GlobalSearch() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [groups, setGroups] = useState([]);
  const [navHits, setNavHits] = useState([]);
  const [loading, setLoading] = useState(false);
  const boxRef = useRef(null);
  const timer = useRef(null);
  const seq = useRef(0); // newest search wins

  const roles = user?.roles || [];

  // Close the results dropdown on an outside pointer press (mouse/touch) or
  // Escape, consistent with every other popup via the shared hook.
  useClickOutside(open, () => setOpen(false), boxRef);

  useEffect(() => {
    clearTimeout(timer.current);
    const term = q.trim();
    // Navigation search is instant + local.
    if (term.length >= 1 && user) {
      const l = term.toLowerCase();
      setNavHits(navTargets(roles).filter((t) => t.label.toLowerCase().includes(l) || t.keywords.includes(l)).slice(0, 6));
    } else setNavHits([]);
    // Global (API) search is debounced + needs login.
    if (term.length >= 2 && user) {
      setLoading(true);
      timer.current = setTimeout(() => {
        // Only the newest search may update the list: an older, slower
        // response ("ab") must not replace the results for "abc".
        const my = ++seq.current;
        searchQuery(term)
          .then((g) => { if (my === seq.current) setGroups(g); })
          .catch(() => { if (my === seq.current) setGroups([]); })
          .finally(() => { if (my === seq.current) setLoading(false); });
      }, 250);
    } else { setGroups([]); setLoading(false); }
    return () => clearTimeout(timer.current);
  }, [q, user]);

  // Only show search for logged-in users (public page has no lists per §7).
  if (!user) return null;

  function go(to) { setOpen(false); setQ(''); navigate(to); }

  const hasResults = navHits.length || groups.some((g) => g.items.length);

  return (
    <div ref={boxRef} className="relative" style={{ minWidth: 120, width: 150 }}>
      <input
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        placeholder="Search…"
        className="w-full px-3 py-1.5 rounded-full text-sm outline-none"
        style={{ border: '1px solid var(--line)', background: '#fff' }}
      />
      {open && q.trim().length >= 1 && (
        <div className="absolute mt-1 w-80 right-0 glass-card p-2 z-50" style={{ borderRadius: 14, maxHeight: '70vh', overflowY: 'auto', background: '#fff' }}>
          {/* Navigation */}
          {navHits.length > 0 && (
            <div className="mb-2">
              <div className="text-xs font-bold px-2 py-1" style={{ color: 'var(--muted)' }}>Go to</div>
              {navHits.map((t) => (
                <button key={t.to} onMouseDown={(e) => { e.preventDefault(); go(t.to); }} className="w-full text-left px-2 py-1.5 rounded-lg text-sm hover:bg-black/5" style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ink)' }}>
                  → {t.label}
                </button>
              ))}
            </div>
          )}
          {/* Global results grouped by type */}
          {groups.map((g) => g.items.length > 0 && (
            <div key={g.type} className="mb-2">
              <div className="text-xs font-bold px-2 py-1" style={{ color: 'var(--muted)' }}>{g.label}</div>
              {g.items.map((it) => (
                <button key={`${g.type}:${it.to}`} onMouseDown={(e) => { e.preventDefault(); go(it.to); }} className="w-full text-left px-2 py-1.5 rounded-lg text-sm hover:bg-black/5" style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ink)' }}>
                  <div className="font-medium truncate">{it.title}</div>
                  {it.subtitle && <div className="text-xs truncate" style={{ color: 'var(--muted)' }}>{it.subtitle}</div>}
                </button>
              ))}
            </div>
          ))}
          {loading && <div className="px-2 py-2 text-xs" style={{ color: 'var(--muted)' }}>Searching…</div>}
          {!loading && q.trim().length >= 2 && !hasResults && <div className="px-2 py-2 text-xs" style={{ color: 'var(--muted)' }}>No matches.</div>}
        </div>
      )}
    </div>
  );
}
