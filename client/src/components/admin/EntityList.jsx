import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cachedGet } from '../../api/client.js';
import { useAuth } from '../../lib/auth.jsx';

// Shared building blocks for every admin list, matching the Schools screen:
//   <ListHeader>   title line + the "+ Add" button on the right
//   <ListToolbar>  search box, optional country filter, count chip
//   <Notice>       the amber "N items need attention" banner
//   <EntityCard>   one row: name, chips, meta line, warning state, actions
// Keep the look in ONE place so every entity screen stays identical.

export const inputCls = 'border rounded-xl px-3 py-2 text-sm';

export function ListHeader({ hint, addLabel, showAdd, onToggleAdd }) {
  return (
    <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
      <p className="text-sm" style={{ color: 'var(--muted)', margin: 0 }}>{hint}</p>
      {addLabel && (
        <button type="button" onClick={onToggleAdd} className="pill-btn pill-btn-primary text-sm">
          {showAdd ? 'Close' : addLabel}
        </button>
      )}
    </div>
  );
}

export function ListToolbar({ q, onQ, placeholder, countries, country, onCountry, count, noun, children }) {
  return (
    <div className="flex items-center gap-3 flex-wrap mb-3">
      <input value={q} onChange={(e) => onQ(e.target.value)} placeholder={placeholder || '\ud83d\udd0d Search\u2026'}
        className={`${inputCls} flex-1 min-w-[180px]`} style={{ borderColor: 'var(--line)' }} />
      {countries && <CountrySelect countries={countries} value={country} onChange={onCountry} />}
      {children}
      <span className="badge badge-info text-xs">{count} {noun}</span>
    </div>
  );
}

export function Notice({ children }) {
  if (!children) return null;
  return (
    <div className="text-xs px-3 py-2 rounded-xl mb-3" style={{ background: '#fff3e0', color: '#9a5a00', border: '1px solid #f1c784' }}>
      {'\u26a0 '}{children}
    </div>
  );
}

// One list row. `warn` tints the card amber and shows `warnLabel` as a pill.
// `actions` is rendered at the right, before Manage / Details.
export function EntityCard({ title, badges, meta, chips, warn, warnLabel, actions, onManage, manageHref, detailsHref, onTitleClick, children }) {
  return (
    <div className="rounded-xl border bg-white mb-2"
      style={{ borderColor: warn ? '#f3c7a0' : 'var(--line)', background: warn ? 'linear-gradient(180deg,#fff8ef,#fff)' : '#fff' }}>
      <div className="flex items-center justify-between p-3 gap-2 flex-wrap">
        <div className="text-left flex-1 min-w-[140px]" onClick={onTitleClick} style={{ cursor: onTitleClick ? 'pointer' : 'default' }}>
          <strong className="text-ink">{title}</strong>
          {badges}
          {warn && warnLabel && (
            <span className="ml-2 text-xs font-bold" style={{ background: '#fff3e0', color: '#9a5a00', border: '1px solid #f1c784', borderRadius: 999, padding: '2px 8px' }}>{'\u26a0 '}{warnLabel}</span>
          )}
          {meta && <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>{meta}</span>}
          {chips && chips.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-1">
              {chips.map((c, i) => <span key={i} className="badge badge-good text-xs">{c}</span>)}
            </div>
          )}
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {actions}
          {onManage && <button type="button" onClick={onManage} className="pill-btn pill-btn-primary text-xs">Manage {'\u2192'}</button>}
          {manageHref && <a href={manageHref} className="pill-btn pill-btn-primary text-xs">Manage {'\u2192'}</a>}
          {detailsHref && <a href={detailsHref} className="text-xs font-bold" style={{ color: 'var(--sky)' }}>Details {'\u2192'}</a>}
        </div>
      </div>
      {children}
    </div>
  );
}

// Searchable, FLAME-styled country filter. A native <select> is unstyleable and
// painful at hundreds of countries, so this is a type-ahead popover: a flame-
// tinted trigger (active state when a country is chosen) + a searchable list.
// Country → School picker used everywhere a school is chosen. The Country pill
// only shows when the schools span more than one country (admins, team members,
// residents over several countries); it narrows the school list, and picking a
// school selects its country. `countries` is optional (loaded and cached).
export function SchoolPick({ schools = [], value, onChange, countries: given, icon = '🏫', label = 'School', allLabel, emptyLabel = 'Select a school…', searchPlaceholder = 'Type to search…' }) {
  const [loaded, setLoaded] = useState([]);
  const { user } = useAuth() || {};
  // Admins, viewers and team members cover every country: they always choose the
  // country first. Others only when their schools span several countries.
  const global = (user?.roles || []).some((r) => ['admin', 'viewer', 'team_member'].includes(r));
  const countryIdsInList = [...new Set(schools.map((x) => x.countryId).filter(Boolean))];
  const multi = global || countryIdsInList.length > 1;
  useEffect(() => {
    if (given || !multi) return;
    cachedGet('/countries').then((d) => setLoaded(Array.isArray(d) ? d : (d?.items || []))).catch(() => setLoaded([]));
  }, [given, multi]);
  const countries = global ? (given || loaded) : (given || loaded).filter((c) => countryIdsInList.includes(c.id));
  const countryOf = (sid) => schools.find((x) => x.id === sid)?.countryId || '';
  const [countryId, setCountryId] = useState(() => countryOf(value));
  useEffect(() => { const c = countryOf(value); if (c && c !== countryId) setCountryId(c); }, [value, schools.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const items = schools.filter((x) => !countryId || x.countryId === countryId);
  return (
    <div className="flex items-center gap-2 flex-wrap" style={{ minWidth: 0 }}>
      {multi && (
        <FilterPill icon="🌍" label="Country" items={countries} value={countryId} allLabel="All countries" searchPlaceholder="Type a country…"
          onChange={(c) => { setCountryId(c); if (value && c && countryOf(value) !== c) onChange(''); }} />
      )}
      <FilterPill icon={icon} label={label} items={items} value={value} onChange={onChange} allLabel={allLabel} emptyLabel={countryId && !items.length ? 'No schools in this country' : emptyLabel} searchPlaceholder={searchPlaceholder} />
    </div>
  );
}

export function CountrySelect({ countries, value, onChange }) {
  return <FilterPill icon="🌍" label="Country" items={countries} value={value} onChange={onChange} allLabel="All countries" searchPlaceholder="Type a country…" />;
}

// Generic searchable pill dropdown (the Schools-list country filter look).
// `allLabel` adds an "All …" option (value ''); omit it to force a choice.
export function FilterPill({ icon, label, items = [], value, onChange, allLabel, searchPlaceholder = 'Type to search…', emptyLabel = 'None' }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef(null);
  const pop = useRef(null);
  const [pos, setPos] = useState(null);
  useEffect(() => {
    if (!open) return;
    const close = (e) => {
      if (ref.current?.contains(e.target) || pop.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  // The list is drawn on document.body (portal) so cards below — or a parent
  // with overflow/transform — can never cover or clip it.
  // Phones: the list opens as a panel pinned to the top of the screen (over a
  // dim backdrop) so the iOS keyboard can't push its search box off-screen.
  const phone = typeof window !== 'undefined' && window.innerWidth < 640;
  useLayoutEffect(() => {
    if (!open) return;
    if (phone) { setPos({ phone: true }); return; }
    const place = () => {
      const r = ref.current?.getBoundingClientRect();
      if (!r) return;
      const width = Math.max(260, r.width);
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
      const below = window.innerHeight - r.bottom;
      const up = below < 320 && r.top > below;
      setPos({ left, width, top: up ? undefined : r.bottom + 8, bottom: up ? window.innerHeight - r.top + 8 : undefined });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); };
  }, [open]);

  const selected = items.find((c) => c.id === value) || null;
  const f = q.trim().toLowerCase();
  const list = items.filter((c) => !f || String(c.name).toLowerCase().includes(f));
  const active = !!value && !!allLabel; // highlighted when narrowing from "All"
  const trigStyle = active
    ? { background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff', border: '2px solid transparent' }
    : { background: '#eaf3fb', color: 'var(--ink)', border: '2px solid var(--sky)' };

  return (
    <div className="relative" ref={ref}>
      <button type="button" onClick={() => { setOpen((o) => !o); setQ(''); }}
        className="inline-flex items-center gap-2 font-bold text-sm"
        style={{ borderRadius: 12, padding: '8px 14px', cursor: 'pointer', ...trigStyle }}>
        <span style={{ fontSize: '1.05rem' }}>{icon}</span>
        <span className="text-xs font-black uppercase" style={{ letterSpacing: '0.06em', opacity: active ? 0.85 : 1, color: active ? 'rgba(255,255,255,.85)' : 'var(--sky)' }}>{label}</span>
        <span style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{selected ? selected.name : (allLabel || emptyLabel)}</span>
        <span style={{ fontSize: '.7em', opacity: .7 }}>▾</span>
      </button>
      {open && pos && createPortal(
        <>
        {pos.phone && <div onMouseDown={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 1999, background: 'rgba(16,33,58,0.35)' }} />}
        <div ref={pop} style={pos.phone
          ? { position: 'fixed', zIndex: 2000, top: 'calc(env(safe-area-inset-top, 0px) + 10px)', left: 10, right: 10, background: '#fff', border: '1px solid var(--line)', borderRadius: 16, boxShadow: '0 20px 50px rgba(31,45,61,.3)', overflow: 'hidden' }
          : { position: 'fixed', zIndex: 2000, top: pos.top, bottom: pos.bottom, left: pos.left, minWidth: pos.width, maxWidth: 'calc(100vw - 16px)', background: '#fff', border: '1px solid var(--line)', borderRadius: 14, boxShadow: '0 16px 40px rgba(31,45,61,.2)', overflow: 'hidden' }}>
          {pos.phone && (
            <div className="flex items-center justify-between px-4 pt-3 pb-1">
              <strong className="text-sm text-ink">{`${icon} ${label}`}</strong>
              <button aria-label="Close" type="button" onClick={() => setOpen(false)} className="text-sm font-bold" style={{ border: 'none', background: 'none', color: 'var(--muted)', cursor: 'pointer', padding: 6 }}>✕</button>
            </div>
          )}
          <div className="flex items-center gap-2 px-3 py-2" style={{ borderBottom: '1px solid var(--line)', background: '#faf7f3' }}>
            <span>🔍</span>
            {/* 16px text: smaller makes iPhone zoom the whole page in on focus. */}
            <input autoFocus={!pos.phone} value={q} onChange={(e) => setQ(e.target.value)} placeholder={searchPlaceholder} className="flex-1" style={{ border: 'none', background: 'transparent', outline: 'none', fontSize: 16 }} />
          </div>
          <div style={{ maxHeight: pos.phone ? '45vh' : 260, overflowY: 'auto', padding: 6 }}>
            {allLabel && (
              <button type="button" onClick={() => { onChange(''); setOpen(false); }}
                className="flex w-full items-center gap-2 text-sm text-left" style={{ border: 'none', background: value ? 'transparent' : '#fff2ec', borderRadius: 9, padding: '9px 11px', cursor: 'pointer', fontWeight: value ? 600 : 800, color: value ? 'var(--ink)' : 'var(--flame-deep)' }}>
                {icon} {allLabel}
              </button>
            )}
            {list.map((c) => (
              <button key={c.id} type="button" onClick={() => { onChange(c.id); setOpen(false); }}
                className="flex w-full items-center gap-2 text-sm text-left" style={{ border: 'none', background: c.id === value ? '#fff2ec' : 'transparent', borderRadius: 9, padding: '9px 11px', cursor: 'pointer', fontWeight: c.id === value ? 800 : 600, color: c.id === value ? 'var(--flame-deep)' : 'var(--ink)' }}>
                <span style={{ flex: 1 }}>{c.name}</span>
                {c.id === value && <span style={{ color: 'var(--flame-deep)', fontWeight: 900 }}>✓</span>}
              </button>
            ))}
            {!list.length && <div className="text-sm text-center" style={{ color: 'var(--muted)', padding: 16 }}>No match</div>}
          </div>
        </div>
        </>
      , document.body)}
    </div>
  );
}
