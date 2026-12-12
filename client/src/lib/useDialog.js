import { useEffect, useRef } from 'react';

// Accessibility for pop-up dialogs: spread the returned props on the dialog
// card. Marks it as a modal dialog (screen readers), moves focus into it on
// open, keeps Tab inside it, closes on Escape, and puts focus back on the
// element that opened it when it closes.
//   const dlg = useDialog(onClose, 'Assign principal');
//   <div {...dlg}>…</div>
export default function useDialog(onClose, label) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const opener = document.activeElement;
    const node = ref.current;
    const focusables = () => (node ? [...node.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )].filter((el) => el.offsetParent !== null) : []);
    // Focus the dialog itself (not the first field) so phones don't pop the keyboard.
    if (node && !node.contains(document.activeElement)) node.focus({ preventScroll: true });
    // Only the top-most open dialog reacts (portals append to <body> in
    // opening order, so the last one in the DOM is on top).
    const isTop = () => { const ds = document.querySelectorAll('[role="dialog"][aria-modal="true"]'); return ds[ds.length - 1] === node; };
    function onKey(e) {
      if (!isTop()) return;
      if (e.key === 'Escape') {
        // Let an open picker inside the dialog close first.
        if (e.defaultPrevented) return;
        e.stopPropagation();
        closeRef.current?.();
        return;
      }
      if (e.key !== 'Tab' || !node) return;
      const els = focusables();
      if (!els.length) { e.preventDefault(); return; }
      const first = els[0]; const last = els[els.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === node)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus({ preventScroll: true });
    };
  }, []);
  return { ref, role: 'dialog', 'aria-modal': true, 'aria-label': label || undefined, tabIndex: -1 };
}
