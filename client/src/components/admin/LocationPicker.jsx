import { useState, useEffect, useRef } from 'react';

// ─────────────────────────────────────────────────────────────────────────────
// School location picker — Google Maps (free, keyless embed).
//   1. Type the school name → Google's own map below shows Google's result.
//   2. Open it in Google Maps (button), click the right place, copy the link.
//   3. Paste the link (or "lat, lng") → the exact coordinates are saved and the
//      preview pins that spot.
// The embed can't report clicks back to us (cross-origin), which is why the
// coordinates come from the pasted link.
// ─────────────────────────────────────────────────────────────────────────────

// Accept coordinates or a Google Maps link:
//   "30.1234, 31.2345" · ".../@30.1234,31.2345,17z" · "...?q=30.12,31.23"
//   "...!3d30.1234!4d31.2345" (exact place — preferred) · "...ll=30.12,31.23"
// Returns { lat, lng } or null. Short links (maps.app.goo.gl) can't be expanded
// from the browser — open them and copy the full address instead.
export function parseCoords(text) {
  const t = String(text || '').trim();
  const ok = (a, b) => {
    const la = parseFloat(a), lo = parseFloat(b);
    return Number.isFinite(la) && Number.isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180 ? { lat: la, lng: lo } : null;
  };
  const num = '(-?\\d{1,3}(?:\\.\\d+)?)';
  const pats = [
    new RegExp('!3d' + num + '!4d' + num),
    new RegExp('@' + num + ',' + num),
    new RegExp('[?&](?:q|query|ll|destination)=' + num + '(?:,|%2C)\\s*' + num),
    new RegExp('^' + num + '\\s*[,\\s]\\s*' + num + '$'),
  ];
  for (const re of pats) { const m = t.match(re); if (m) { const c = ok(m[1], m[2]); if (c) return c; } }
  return null;
}

// Free live suggestions while typing (OpenStreetMap via Photon + Nominatim, all
// countries). Google's own suggestions need a paid API key.
async function suggest(q) {
  const [pho, nomi] = await Promise.all([
    fetch('https://photon.komoot.io/api/?limit=8&q=' + encodeURIComponent(q)).then((r) => (r.ok ? r.json() : {})).then((d) =>
      (d.features || []).map((f) => {
        const p = f.properties || {}; const [lon, lat] = f.geometry?.coordinates || [];
        const parts = [...new Set([p.name, p.street, p.district, p.city, p.state, p.country].filter(Boolean))];
        return { lat, lon, name: p.name || parts[0], sub: parts.slice(1).join(', ') };
      })).catch(() => []),
    fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&q=' + encodeURIComponent(q)).then((r) => (r.ok ? r.json() : [])).then((d) =>
      d.map((x) => ({ lat: +x.lat, lon: +x.lon, name: x.name || x.display_name.split(',')[0], sub: x.display_name }))).catch(() => []),
  ]);
  const out = [];
  for (const r of [...pho, ...nomi]) {
    if (r.lat == null || r.lon == null) continue;
    if (!out.some((x) => Math.abs(x.lat - r.lat) < 0.0005 && Math.abs(x.lon - r.lon) < 0.0005)) out.push(r);
  }
  return out.slice(0, 10);
}

const embed = (q, z) => `https://maps.google.com/maps?q=${encodeURIComponent(q)}&z=${z}&output=embed`;

export default function LocationPicker({ value, onChange, nameHint = '', cityHint = '', countryHint = '' }) {
  const lat = value?.latitude ?? null;
  const lng = value?.longitude ?? null;
  const hasPin = lat != null && lng != null;

  const [query, setQuery] = useState('');
  const [shownQuery, setShownQuery] = useState(''); // debounced → iframe
  const [link, setLink] = useState('');
  const [note, setNote] = useState('');
  const touched = useRef(false);
  const [sugs, setSugs] = useState([]);
  const [open, setOpen] = useState(false);
  const skipNext = useRef(false); // don't re-suggest right after a pick

  // Prefill the search from the form (name, city, country) until the user types.
  useEffect(() => {
    if (touched.current) return;
    const q = [nameHint, cityHint, countryHint].filter(Boolean).join(', ');
    setQuery(q);
  }, [nameHint, cityHint, countryHint]);

  // Update the embedded map 600 ms after typing stops (not on every key).
  useEffect(() => {
    const t = setTimeout(() => setShownQuery(query.trim()), 600);
    return () => clearTimeout(t);
  }, [query]);

  // Live suggestions 300 ms after typing stops (only once the user has typed).
  useEffect(() => {
    const q = query.trim();
    if (skipNext.current) { skipNext.current = false; return; }
    if (!touched.current || q.length < 3) { setSugs([]); return; }
    let live = true;
    const t = setTimeout(() => { suggest(q).then((r) => { if (live) { setSugs(r); setOpen(true); } }); }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [query]);

  function pickSuggestion(r) {
    onChange(Number(r.lat), Number(r.lon));
    skipNext.current = true;
    setQuery(r.name || query);
    setOpen(false); setSugs([]);
    setNote('\u2705 Location set from the suggestion — check the map below. If it\u2019s not the right building, use steps 2 and 3.');
  }

  function onPaste(v) {
    setLink(v);
    const t = v.trim();
    if (!t) { setNote(''); return; }
    const c = parseCoords(t);
    if (c) {
      onChange(c.lat, c.lng);
      setNote('✅ Location saved from the link.');
    } else if (/goo\.gl|maps\.app/.test(t)) {
      setNote('Short links can\u2019t be read. Open the link, then copy the full address from the browser bar.');
    } else {
      setNote('Couldn\u2019t find coordinates in that text. Paste the Google Maps link from the address bar, or "lat, lng".');
    }
  }

  const src = hasPin
    ? embed(`${lat},${lng}`, 17)
    : embed(shownQuery || countryHint || 'Africa', shownQuery ? 16 : 5);
  const googleSearch = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query || countryHint || '');

  return (
    <div className="rounded-xl border p-3 space-y-2" style={{ borderColor: 'var(--line)', background: '#fff' }}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-black uppercase" style={{ color: 'var(--muted)' }}>📍 Location on map</span>
        {hasPin && <span className="text-xs font-bold" style={{ color: 'var(--good)' }}>✓ {Number(lat).toFixed(5)}, {Number(lng).toFixed(5)}</span>}
      </div>

      <div className="flex gap-2 flex-wrap">
        <div className="relative flex-1 min-w-[200px]">
          <input value={query} dir="auto"
            onChange={(e) => { touched.current = true; setQuery(e.target.value); }}
            onFocus={() => sugs.length && setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 200)}
            placeholder="1 · Type the school name (any language)"
            className="border rounded-xl px-3 py-2 text-sm w-full" style={{ borderColor: 'var(--line)' }} />
          {open && sugs.length > 0 && (
            <ul className="absolute z-[1000] left-0 right-0 mt-1 rounded-xl border bg-white shadow-lg max-h-64 overflow-auto divide-y" style={{ borderColor: 'var(--line)' }}>
              <li className="px-3 py-1.5 text-xs" style={{ color: 'var(--muted)', background: '#fbf7f2' }}>
                Free suggestions (OpenStreetMap). Not here? Use the Google map below.
              </li>
              {sugs.map((r, i) => (
                <li key={i}>
                  <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pickSuggestion(r)}
                    className="w-full text-left px-3 py-2 text-sm" dir="auto"
                    style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ink)' }}>
                    <span className="block font-semibold">{r.name}</span>
                    {r.sub && <span className="block text-xs" style={{ color: 'var(--muted)' }}>{r.sub}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <a href={googleSearch} target="_blank" rel="noreferrer" className="pill-btn text-sm whitespace-nowrap">2 · Open in Google Maps ↗</a>
      </div>

      <input value={link} onChange={(e) => onPaste(e.target.value)} dir="ltr"
        placeholder="3 · Paste the Google Maps link here (or lat, lng)"
        className="border rounded-xl px-3 py-2 text-sm w-full" style={{ borderColor: hasPin ? 'var(--good)' : 'var(--line)' }} />
      {note && <p className="text-xs" style={{ color: note.startsWith('✅') ? 'var(--good)' : 'var(--watch)' }}>{note}</p>}

      <div style={{ borderRadius: 12, overflow: 'hidden', border: '1px solid var(--line)', height: 300 }}>
        <iframe title="Google map" src={src} width="100%" height="100%" style={{ border: 0 }} loading="lazy" referrerPolicy="no-referrer-when-downgrade" />
      </div>
      <p className="text-xs" style={{ color: 'var(--muted)' }}>
        {hasPin
          ? 'The map shows the saved location. To change it, paste a new link.'
          : 'Google map shows the right school? Click “Open in Maps” at the top-left of the map, copy the address bar and paste it in step 3.'}
      </p>
      {hasPin && (
        <button type="button" onClick={() => { onChange(null, null); setLink(''); setNote(''); }}
          className="text-xs font-bold" style={{ color: 'var(--danger)', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
          Clear location
        </button>
      )}
    </div>
  );
}
