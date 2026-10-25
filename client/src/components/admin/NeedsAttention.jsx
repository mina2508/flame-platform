import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';

// "Needs attention" panel (requirements §12), shown on the admin home after
// login. Role-specific, scope-limited items from /api/attention. Hidden when
// there's nothing to flag.
export default function NeedsAttention() {
  const navigate = useNavigate();
  const [data, setData] = useState(null);

  useEffect(() => { api.get('/attention', { __noLoader: true }).then((r) => setData(r.data)).catch(() => setData(null)); }, []);

  if (!data || !data.count) return null;

  const colour = (sev) => (sev === 'warn' ? '#b26a00' : 'var(--sky)');
  const bg = (sev) => (sev === 'warn' ? 'rgba(178,106,0,0.08)' : 'rgba(52,169,214,0.08)');

  return (
    <div className="glass-card p-4 fade-up" style={{ borderRadius: 18, border: '1px solid var(--line)' }}>
      <div className="flex items-center gap-2 mb-2">
        <span style={{ fontSize: 18 }}>🔔</span>
        <h3 className="font-serif text-ink text-base">Needs attention</h3>
        <span className="text-xs px-2 py-0.5 rounded-full" style={{ background: 'var(--flame)', color: '#fff' }}>{data.count}</span>
      </div>
      <div className="space-y-1.5">
        {data.items.map((it, i) => (
          <button key={i} onClick={() => navigate(it.to)}
            className="w-full text-left px-3 py-2 rounded-xl text-sm flex items-center gap-2"
            style={{ background: bg(it.severity), color: 'var(--ink)', border: 'none', cursor: 'pointer' }}>
            <span style={{ color: colour(it.severity) }}>●</span>
            <span className="flex-1">{it.text}</span>
            <span className="text-xs" style={{ color: 'var(--muted)' }}>→</span>
          </button>
        ))}
      </div>
    </div>
  );
}
