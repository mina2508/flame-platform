import { useEffect, useRef, useState } from 'react';

// ──────────────────────────────────────────────────────────────
// App-wide notifications: toasts + a styled confirm dialog.
//
// Imperative API (import anywhere, no hooks/props threading):
//   import { toast, confirmDialog } from '../Notify.jsx';
//   toast.success('Saved');
//   toast.error('Failed');
//   if (await confirmDialog({ message: 'Delete this?' })) { ... }
//
// A single <Notify /> host is mounted once at the app root and listens
// to a tiny event bus. Fully responsive: toasts dock bottom-center on
// mobile, bottom-right on desktop. The confirm dialog is a centered modal.
// ──────────────────────────────────────────────────────────────

const bus = new EventTarget();
let idSeq = 0;

export const toast = {
  show(message, { type = 'info', duration = 3200 } = {}) {
    if (!message) return;
    bus.dispatchEvent(new CustomEvent('toast', { detail: { id: ++idSeq, message, type, duration } }));
  },
  success(message, opts) { this.show(message, { ...opts, type: 'success' }); },
  error(message, opts) { this.show(message, { ...opts, type: 'error', duration: opts?.duration ?? 5000 }); },
  info(message, opts) { this.show(message, { ...opts, type: 'info' }); },
};

// Returns a Promise<boolean> — true if confirmed, false if cancelled.
export function confirmDialog(opts = {}) {
  return new Promise((resolve) => {
    bus.dispatchEvent(new CustomEvent('confirm', { detail: { opts, resolve } }));
  });
}

const PALETTE = {
  success: { bg: '#10281a', bar: 'var(--leaf, #3fae6b)', icon: '✓' },
  error: { bg: '#2c1414', bar: 'var(--danger, #e5484d)', icon: '!' },
  info: { bg: '#10213a', bar: 'var(--sky, #34a9d6)', icon: 'i' },
};

export default function Notify() {
  const [toasts, setToasts] = useState([]);
  const [confirmState, setConfirmState] = useState(null);
  const timers = useRef(new Map());

  useEffect(() => {
    function onToast(e) {
      const t = e.detail;
      // Same message already showing → replace it (no stacked copies); keep at most 3.
      setToasts((prev) => {
        const keep = prev.filter((x) => {
          const dup = x.message === t.message && x.type === t.type;
          if (dup) { const h = timers.current.get(x.id); if (h) { clearTimeout(h); timers.current.delete(x.id); } }
          return !dup;
        });
        return [...keep, t].slice(-3);
      });
      const handle = setTimeout(() => dismiss(t.id), t.duration);
      timers.current.set(t.id, handle);
    }
    function onConfirm(e) { setConfirmState(e.detail); }
    bus.addEventListener('toast', onToast);
    bus.addEventListener('confirm', onConfirm);
    return () => {
      bus.removeEventListener('toast', onToast);
      bus.removeEventListener('confirm', onConfirm);
    };
  }, []);

  function dismiss(id) {
    setToasts((prev) => prev.filter((t) => t.id !== id));
    const h = timers.current.get(id);
    if (h) { clearTimeout(h); timers.current.delete(id); }
  }

  function closeConfirm(result) {
    confirmState?.resolve(result);
    setConfirmState(null);
  }

  const isMobile = typeof window !== 'undefined' && window.innerWidth < 640;

  return (
    <>
      {/* Toast stack */}
      <div
        style={{
          position: 'fixed', zIndex: 4000, pointerEvents: 'none',
          bottom: isMobile ? 12 : 20,
          left: isMobile ? 12 : 'auto', right: isMobile ? 12 : 20,
          display: 'flex', flexDirection: 'column', gap: 10,
          maxWidth: isMobile ? 'none' : 400, width: isMobile ? 'auto' : 'min(400px, calc(100vw - 40px))',
        }}
      >
        {toasts.map((t) => {
          const p = PALETTE[t.type] || PALETTE.info;
          return (
            <div
              key={t.id}
              onClick={() => dismiss(t.id)}
              role="status"
              className="notify-toast"
              style={{
                pointerEvents: 'auto', cursor: 'pointer',
                display: 'flex', alignItems: 'center', gap: 12,
                background: p.bg, color: '#fff',
                borderRadius: 14, padding: '12px 14px',
                boxShadow: '0 16px 40px rgba(16,33,58,0.35)',
                borderLeft: `4px solid ${p.bar}`,
                fontSize: '0.875rem', lineHeight: 1.35,
              }}
            >
              <span
                style={{
                  flex: 'none', width: 22, height: 22, borderRadius: '50%',
                  background: p.bar, color: '#fff', fontWeight: 900,
                  display: 'grid', placeItems: 'center', fontSize: '0.8rem',
                }}
              >{p.icon}</span>
              <span style={{ flex: 1 }}>{t.message}</span>
              <span style={{ opacity: 0.6, fontSize: '1rem', lineHeight: 1 }}>×</span>
            </div>
          );
        })}
      </div>

      {/* Confirm dialog */}
      {confirmState && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 4100, background: 'rgba(16,33,58,0.45)', display: 'grid', placeItems: 'center', padding: 16 }}
          onMouseDown={() => closeConfirm(false)}
        >
          <div
            onMouseDown={(e) => e.stopPropagation()}
            style={{ background: '#fff', borderRadius: 18, boxShadow: '0 24px 60px rgba(16,33,58,0.3)', width: 'min(420px, 100%)', padding: 22 }}
          >
            <h3 className="font-serif" style={{ fontSize: '1.15rem', color: 'var(--ink)', margin: 0 }}>
              {confirmState.opts.title || 'Are you sure?'}
            </h3>
            <p style={{ color: 'var(--muted)', fontSize: '0.9rem', margin: '10px 0 20px' }}>
              {confirmState.opts.message || "This action can't be undone."}
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
              <button type="button" onClick={() => closeConfirm(false)} className="pill-btn text-sm">
                {confirmState.opts.cancelLabel || 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() => closeConfirm(true)}
                className="pill-btn text-sm"
                style={{
                  background: confirmState.opts.danger === false ? 'var(--sky)' : 'var(--danger, #e5484d)',
                  color: '#fff', border: 'none',
                }}
              >
                {confirmState.opts.confirmLabel || 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
