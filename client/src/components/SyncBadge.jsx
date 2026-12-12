import { useEffect, useState } from 'react';
import { count, flush, onChange, onDropped } from '../lib/offlineQueue.js';
import { toast } from './Notify.jsx';

// "Waiting to upload" badge (requirements §10). Shows how many offline form
// submissions are queued in IndexedDB and lets the user trigger a sync. Hidden
// entirely when the queue is empty, so it stays out of the way online.
export default function SyncBadge() {
  const [n, setN] = useState(0);
  const [online, setOnline] = useState(navigator.onLine);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    count().then(setN).catch(() => {});
    const off = onChange(setN);
    // Forms queued in an earlier visit are sent when the app opens, and every
    // minute while some are waiting (each item keeps its own back-off).
    flush().catch(() => {});
    const tick = setInterval(() => { count().then((k) => { if (k) flush().catch(() => {}); }).catch(() => {}); }, 60000);
    const offDrop = onDropped(({ status, reason }) => {
      toast.error(`A saved offline form could not be uploaded${reason ? `: ${reason}` : status ? ` (error ${status})` : ''}. Please fill it in again.`, { duration: 9000 });
    });
    const on = () => setOnline(true);
    const offl = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', offl);
    return () => { off(); offDrop(); clearInterval(tick); window.removeEventListener('online', on); window.removeEventListener('offline', offl); };
  }, []);

  async function sync() {
    setBusy(true);
    try {
      const r = await flush({ force: true });
      if (r.sent) toast.success(`${r.sent} form${r.sent > 1 ? 's' : ''} uploaded`);
      else if (r.failed) toast.error('Could not upload yet — will retry automatically.');
    } finally { setBusy(false); }
  }

  if (n === 0) return null;

  return (
    <div className="fixed z-50" style={{ bottom: 16, right: 16 }}>
      <div className="glass-card px-4 py-3 flex items-center gap-3" style={{ borderRadius: 16, boxShadow: '0 8px 30px rgba(0,0,0,0.15)' }}>
        <span className="text-sm font-bold text-ink">
          {n} form{n > 1 ? 's' : ''} waiting to upload
        </span>
        <span className="text-xs" style={{ color: online ? 'var(--good, #1a7f4b)' : 'var(--muted)' }}>
          {online ? 'online' : 'offline'}
        </span>
        <button onClick={sync} disabled={busy || !online}
          className="px-3 py-1 rounded-full text-xs font-bold"
          style={{ cursor: (busy || !online) ? 'default' : 'pointer', border: 'none', background: 'var(--flame)', color: '#fff', opacity: (busy || !online) ? 0.5 : 1 }}>
          {busy ? 'Syncing…' : 'Sync now'}
        </button>
      </div>
    </div>
  );
}
