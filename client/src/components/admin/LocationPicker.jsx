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
        <input value={query} dir="auto"
          onChange={(e) => { touched.current = true; setQuery(e.target.value); }}
          placeholder="1 · Type the school name (any language)"
          className="border rounded-xl px-3 py-2 text-sm flex-1 min-w-[200px]" style={{ borderColor: 'var(--line)' }} />
        <a href={googleSearch} target="_blank" rel="noreferrer" className="pill-btn text-sm whitespace-nowrap">2 · Open in Google Maps ↗</a>
      </div>

      <div className="flex gap-2 flex-wrap">
        <input value={link} onChange={(e) => onPaste(e.target.value)} dir="ltr"
          placeholder="3 · Paste the Google Maps link here (or lat, lng)"
          className="border rounded-xl px-3 py-2 text-sm flex-1 min-w-[200px]" style={{ borderColor: hasPin ? 'var(--good)' : 'var(--line)' }} />
        <button type="button" className="pill-btn pill-btn-primary text-sm whitespace-nowrap"
          onClick={async () => {
            try { const t = await navigator.clipboard.readText(); if (t) onPaste(t); }
            catch { setNote('Your browser blocked reading the clipboard. Paste into the box with Ctrl+V.'); }
          }}>📋 Paste link</button>
      </div>
      {note && <p className="text-xs" style={{ color: note.startsWith('✅') ? 'var(--good)' : 'var(--watch)' }}>{note}</p>}

      <div style={{ position: 'relative', borderRadius: 12, overflow: 'hidden', border: '1px solid var(--line)', height: 300 }}>
        <iframe title="Google map" src={src} width="100%" height="100%" style={{ border: 0 }} loading="lazy" referrerPolicy="no-referrer-when-downgrade" />
        {/* Transparent strip over Google's footer links (Terms, Report a map
            error, Keyboard shortcuts) so they can't be clicked; the credit stays visible. */}
        <div aria-hidden="true" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 22, background: 'transparent' }} />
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
