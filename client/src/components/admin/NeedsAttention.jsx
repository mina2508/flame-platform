import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useI18n } from '../../lib/i18n.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { hasRole } from '../../lib/permissions.js';

// Teachers / principals work in "My School", not the admin hub: send their
// alert links to the matching My School tab instead.
const MY_TAB = { missinggrades: 'missing', marks: 'grades', attendance: 'attendance', promotion: 'promotion', classoverview: 'subjects' };
function personalLink(to) {
  try {
    const u = new URL(to, window.location.origin);
    if (u.pathname !== '/admin') return to;
    const tab = MY_TAB[u.searchParams.get('tab')]; const school = u.searchParams.get('school');
    if (!tab || !school) return to;
    const q = new URLSearchParams({ tab });
    for (const [k, v] of u.searchParams) if (!['tab', 'school'].includes(k)) q.set(k, v);
    return `/my-school/${school}?${q.toString()}`;
  } catch { return to; }
}

// "Needs attention" panel (requirements §12), shown on the admin home after
// login. Role-specific, scope-limited items from /api/attention. Hidden when
// there's nothing to flag. Items are clickable: a per-school item opens that
// school; an admin country roll-up expands to list the exact schools (each
// clickable to its detail page).
// How many alerts to show before the list is capped behind a "Show all" toggle.
const PREVIEW_COUNT = 4;

export default function NeedsAttention() {
  const navigate = useNavigate();
  const { t, lang } = useI18n();
  const { user } = useAuth();
  const roles = user?.roles || [];
  const personalOnly = !['admin', 'viewer', 'team_member', 'resident', 'priest'].some((r) => hasRole(roles, r));
  const [data, setData] = useState(null);
  const [openIdx, setOpenIdx] = useState(null);
  // Collapse the whole panel (so it never dominates the page) and cap the list.
  const [collapsed, setCollapsed] = useState(false);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    // Send the current UI language so server-generated alert text is localized
    // (admins have no country, so the server honors this header).
    api.get('/attention', { __noLoader: true, headers: { 'X-Lang': lang } })
      .then((r) => setData(r.data)).catch(() => setData(null));
  }, [lang]);

  if (!data || !data.count) return null;

  const items = data.items || [];
  const visible = showAll ? items : items.slice(0, PREVIEW_COUNT);
  const hiddenCount = items.length - visible.length;

  const colour = (sev) => (sev === 'warn' ? '#b26a00' : 'var(--sky)');
  const bg = (sev) => (sev === 'warn' ? 'rgba(178,106,0,0.08)' : 'rgba(52,169,214,0.08)');

  function onItem(it, i) {
    // If the item carries a school list (admin roll-up), expand it inline.
    if (Array.isArray(it.schools) && it.schools.length) {
      setOpenIdx(openIdx === i ? null : i);
      return;
    }
    if (it.to) navigate(personalOnly ? personalLink(it.to) : it.to);
  }

  return (
    <div className="glass-card p-4 fade-up" style={{ borderRadius: 18, border: '1px solid var(--line)' }}>
      {/* Header doubles as a collapse toggle so the panel can be tucked away. */}
      <button onClick={() => setCollapsed((v) => !v)}
        className="w-full flex items-center gap-2 mb-2"
        style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
        <span style={{ fontSize: 18 }}>🔔</span>
        <h3 className="font-serif text-ink text-base">{t('Needs attention')}</h3>
        <span className="text-xs px-2 py-0.5 rounded-full" style={{ background: 'var(--flame)', color: '#fff' }}>{data.count}</span>
        <span className="ml-auto text-xs" style={{ color: 'var(--muted)' }}>{collapsed ? '▼ Show' : '▲ Hide'}</span>
      </button>

      {!collapsed && (
      <>
      <div className="space-y-1.5" style={{ maxHeight: 280, overflowY: visible.length > 6 ? 'auto' : 'visible' }}>
        {visible.map((it, i) => {
          const expandable = Array.isArray(it.schools) && it.schools.length;
          const open = openIdx === i;
          return (
            <div key={i}>
              <button onClick={() => onItem(it, i)}
                className="w-full text-left px-3 py-2 rounded-xl text-sm flex items-center gap-2"
                style={{ background: bg(it.severity), color: 'var(--ink)', border: 'none', cursor: 'pointer' }}>
                <span style={{ color: colour(it.severity) }}>●</span>
                <span className="flex-1">{it.text}</span>
                <span className="text-xs" style={{ color: 'var(--muted)' }}>{expandable ? (open ? '▲' : '▼') : '→'}</span>
              </button>
              {/* Expanded school list for admin country roll-ups. */}
              {expandable && open && (
                <div className="mt-1 ml-6 flex flex-wrap gap-1.5">
                  {it.schools.map((s) => (
                    <button key={s.id} onClick={() => navigate(`/school/${s.id}`)}
                      className="text-xs rounded-full px-2.5 py-1"
                      style={{ background: '#fff2ec', color: 'var(--flame-deep)', border: '1px solid var(--line)', cursor: 'pointer' }}>
                      🏫 {s.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {/* Cap the list: show a few, then reveal the rest on demand. */}
      {items.length > PREVIEW_COUNT && (
        <button onClick={() => setShowAll((v) => !v)}
          className="mt-2 text-xs font-bold"
          style={{ color: 'var(--flame-deep)', background: 'none', border: 'none', cursor: 'pointer' }}>
          {showAll ? '▲ Show less' : `▼ Show all (${hiddenCount} more)`}
        </button>
      )}
      </>
      )}
    </div>
  );
}
