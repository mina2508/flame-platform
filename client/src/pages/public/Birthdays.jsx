import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../../lib/i18n.jsx';
import { api } from '../../api/client.js';
import Loader from '../../components/Loader.jsx';
import DialogCard from '../../components/ui/DialogCard.jsx';

const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const WEEKDAYS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

function daysInMonth(year, month) {
  return new Date(year, month, 0).getDate();
}

// Birthday wish text (English / French), addressed to the parent when the
// number on file is a parent's.
function wishText(b, lang) {
  const first = String(b.name || '').trim().split(/\s+/)[0] || '';
  if (lang === 'fr') {
    return b.forParent
      ? `Bonjour${b.parentName ? ` ${b.parentName}` : ''} ! Toute la famille FLAME souhaite un très joyeux anniversaire à ${first} 🎂🎉 Que Dieu le bénisse et lui donne une année pleine de joie, de santé et de grâce.`
      : `Joyeux anniversaire ${first} ! 🎂🎉 Toute la famille FLAME te souhaite une année bénie, pleine de joie, de santé et de la grâce de Dieu.`;
  }
  return b.forParent
    ? `Hello${b.parentName ? ` ${b.parentName}` : ''}! The whole FLAME family wishes ${first} a very happy birthday 🎂🎉 May God bless them with a year full of joy, health and grace.`
    : `Happy birthday, ${first}! 🎂🎉 The whole FLAME family wishes you a blessed year full of joy, health and God's grace.`;
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    try { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta); return true; } catch { return false; }
  }
}

// WhatsApp / SMS / Call / Copy for one birthday. WhatsApp and SMS first show
// the wish so the user can edit it; the message is only sent from their own
// WhatsApp or Messages app after they press send there.
function BirthdayActions({ b }) {
  const { lang } = useI18n();
  const [compose, setCompose] = useState(null); // 'whatsapp' | 'sms'
  const [text, setText] = useState('');
  const [copied, setCopied] = useState(false);
  if (!b.contact) return <span className="text-xs text-muted">no phone on file</span>;
  const num = b.phone || b.contact;
  const waNum = String(num).replace(/[^\d]/g, '');
  const open = (kind) => { setText(wishText(b, lang)); setCompose(kind); };
  const href = compose === 'whatsapp'
    ? `https://wa.me/${waNum}?text=${encodeURIComponent(text)}`
    : `sms:${num}?&body=${encodeURIComponent(text)}`;
  const btn = 'inline-flex items-center justify-center gap-1 rounded-full px-3 py-1.5 text-xs font-bold';
  return (
    <div className="grid gap-1.5" style={{ minWidth: 0 }}>
      <span className="text-xs text-muted">{`📞 ${num}${b.contactLabel && b.contactLabel !== 'Contact' ? ` · ${b.contactLabel}` : ''}`}</span>
      <div className="grid grid-cols-4 gap-1.5 sm:flex sm:flex-wrap">
        <button type="button" onClick={() => open('whatsapp')} className={btn} style={{ background: '#25D366', color: '#fff', border: 'none', cursor: 'pointer' }} disabled={!waNum}>WhatsApp</button>
        <button type="button" onClick={() => open('sms')} className={btn} style={{ background: 'rgba(52,169,214,0.14)', color: 'var(--sky)', border: 'none', cursor: 'pointer' }}>SMS</button>
        <a href={`tel:${num}`} className={btn} style={{ background: 'rgba(39,149,106,0.14)', color: 'var(--good)', textDecoration: 'none' }}>Call</a>
        <button type="button" onClick={async () => { if (await copyText(num)) { setCopied(true); setTimeout(() => setCopied(false), 1500); } }} className={btn}
          style={{ background: copied ? 'rgba(39,149,106,0.14)' : 'rgba(31,45,61,0.06)', color: copied ? 'var(--good)' : 'var(--ink)', border: 'none', cursor: 'pointer' }}>{copied ? '✓ Copied' : 'Copy'}</button>
      </div>
      {compose && createPortal(
        <div onClick={() => setCompose(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 1000, display: 'grid', placeItems: 'center', padding: 16 }}>
          <DialogCard onClose={() => setCompose(null)} label={compose === 'whatsapp' ? `WhatsApp ${b.name}` : `SMS to ${b.name}`} onClick={(e) => e.stopPropagation()} className="glass-card p-5 space-y-3" style={{ borderRadius: 20, background: '#fff', maxWidth: 460, width: '100%' }}>
            <h3 className="font-serif text-ink text-lg">{compose === 'whatsapp' ? `WhatsApp ${b.name}` : `SMS to ${b.name}`}</h3>
            <p className="text-xs" style={{ color: 'var(--muted)' }}>{`To ${num}${b.forParent ? ` (${b.contactLabel})` : ''}. Edit the message if you like — it opens in ${compose === 'whatsapp' ? 'WhatsApp' : 'your messages app'}, and is only sent when you press send there.`}</p>
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} className="w-full rounded-xl border p-3 text-sm" style={{ borderColor: 'var(--line)', fontSize: 16 }} />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCompose(null)} className="pill-btn text-sm">Cancel</button>
              <a href={href} target="_blank" rel="noreferrer" onClick={() => setTimeout(() => setCompose(null), 300)} className="pill-btn pill-btn-primary text-sm" style={{ textDecoration: 'none' }}>
                {compose === 'whatsapp' ? 'Open WhatsApp' : 'Open messages'}
              </a>
            </div>
          </DialogCard>
        </div>, document.body,
      )}
    </div>
  );
}

export default function Birthdays() {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [items, setItems] = useState([]);
  const [selected, setSelected] = useState(null);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api.get('/birthdays', { params: { month }, latest: 'birthdays' })
      .then((r) => { if (active) setItems(r.data); })
      .catch(() => { if (active) setItems([]); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [month]);

  const days = daysInMonth(year, month);
  const firstDay = new Date(year, month - 1, 1).getDay();

  function prev() {
    if (month === 1) { setMonth(12); setYear(year - 1); } else setMonth(month - 1);
    setSelected(null);
  }
  function next() {
    if (month === 12) { setMonth(1); setYear(year + 1); } else setMonth(month + 1);
    setSelected(null);
  }
  function today() { setMonth(now.getMonth() + 1); setYear(now.getFullYear()); setSelected(null); }

  const dayBirthdays = (d) => items.filter((b) => b.day === d);
  const selectedBdays = selected ? dayBirthdays(selected) : [];

  const filtered = q
    ? items.filter((b) =>
        b.name.toLowerCase().includes(q.toLowerCase()) ||
        (b.position || '').toLowerCase().includes(q.toLowerCase()))
    : [];

  return (
    <div className="space-y-8">
      <header className="fade-up">
        <p className="text-xs tracking-[0.2em] uppercase font-semibold text-flame-deep">
          CELEBRATIONS
        </p>
        <h1 className="text-3xl sm:text-4xl font-display font-bold text-ink mt-2">
          Birthdays Calendar
        </h1>
        <p className="text-muted mt-2">
          {items.length} {items.length === 1 ? 'birthday' : 'birthdays'} in {MONTHS[month - 1]}
        </p>
      </header>

      {/* Controls */}
      <div className="glass-card-static p-4 flex gap-3 items-center flex-wrap fade-up fade-up-1">
        <button onClick={prev} className="pill-btn pill-btn-ghost text-xs">← Prev</button>
        <button onClick={today} className="pill-btn pill-btn-primary text-xs">Current</button>
        <button onClick={next} className="pill-btn pill-btn-ghost text-xs">Next →</button>
        <input
          placeholder="Search name / position"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="bg-soft rounded-full px-4 py-2 text-sm outline-none text-ink placeholder:text-muted ml-auto border border-transparent focus:border-flame transition-colors"
        />
      </div>

      {q && filtered.length > 0 && (
        <div className="glass-card-static p-4 text-sm space-y-1.5 fade-up">
          {filtered.map((b) => (
            <div key={b.id} className="grid gap-1.5 py-2 sm:flex sm:items-center sm:gap-3" style={{ borderBottom: '1px solid var(--line)' }}>
              <span className="min-w-0"><span>🎂 </span><span className="font-medium text-ink">{b.name}</span>
                <span className="text-muted">{` · ${b.position} · ${MONTHS[b.month - 1]} ${b.day}`}</span></span>
              <span className="sm:ml-auto"><BirthdayActions b={b} /></span>
            </div>
          ))}
        </div>
      )}

      {/* Calendar */}
      <div className="glass-card-static p-6 fade-up fade-up-2">
        <h2 className="font-display font-semibold text-center text-xl text-ink mb-4">
          {MONTHS[month - 1]} {year}
        </h2>
        {loading && <Loader label="Loading birthdays…" />}
        {!loading && (<>
        <div className="grid grid-cols-7 text-center text-xs text-muted font-semibold mb-2">
          {WEEKDAYS.map((d) => <div key={d}>{d}</div>)}
        </div>
        <div className="grid grid-cols-7 gap-1.5 text-sm">
          {Array.from({ length: firstDay }).map((_, i) => <div key={'e' + i} />)}
          {Array.from({ length: days }).map((_, i) => {
            const d = i + 1;
            const bdays = dayBirthdays(d);
            const isToday = d === now.getDate() && month === now.getMonth() + 1 && year === now.getFullYear();
            const isSelected = selected === d;
            return (
              <button
                key={d}
                onClick={() => setSelected(d)}
                className={`aspect-square rounded-xl flex flex-col items-center justify-center transition-all
                  ${isToday ? 'bg-flame text-white' : ''}
                  ${!isToday && bdays.length ? 'bg-flame/10 text-flame-deep font-semibold' : ''}
                  ${!isToday && !bdays.length ? 'hover:bg-soft text-ink' : ''}
                  ${isSelected ? 'ring-2 ring-flame ring-offset-1' : ''}`}
              >
                <span>{d}</span>
                {bdays.length > 0 && (
                  <span className={`text-[10px] ${isToday ? 'text-white' : 'text-flame'}`}>
                    {bdays.length} 🎂
                  </span>
                )}
              </button>
            );
          })}
        </div>
        </>)}
      </div>

      {/* Selected day */}
      {selected && (
        <div className="glass-card-static p-6 fade-up">
          <h3 className="font-display font-semibold text-lg text-ink">
            {MONTHS[month - 1]} {selected}, {year}
          </h3>
          {selectedBdays.length === 0 ? (
            <p className="text-sm text-muted mt-2">No birthdays on this day.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {selectedBdays.map((b) => (
                <li key={b.id} className="grid gap-2 text-sm p-3 rounded-xl sm:flex sm:items-center sm:gap-3" style={{ background: 'rgba(31,45,61,0.03)' }}>
                  <span className="min-w-0"><span>🎂 </span><span className="font-medium text-ink">{b.name}</span>
                    <span className="block text-xs text-muted" style={{ overflowWrap: 'anywhere' }}>{b.position}</span></span>
                  <span className="sm:ml-auto"><BirthdayActions b={b} /></span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
