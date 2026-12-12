import { useEffect, useRef } from 'react';

// Shared "dismiss on outside interaction" hook for floating popups/dropdowns
// (the Navbar "More ▾" menu, global search results, the date picker, etc.).
//
// When `active` is true it attaches global listeners that call `onClose()` when:
//   - a pointer press (mouse OR touch) lands outside the referenced element(s)
//   - the Escape key is pressed
// Listeners are only attached while `active` is true, and are torn down on
// close/unmount, so there is no idle global handler.
//
// Usage:
//   const ref = useRef(null);
//   useClickOutside(open, () => setOpen(false), ref);
//   return <div ref={ref}>…</div>;
//
// Multiple refs are supported for popups whose trigger and panel are rendered
// in separate DOM subtrees (e.g. a portal/fixed panel):
//   useClickOutside(open, close, [triggerRef, panelRef]);
export function useClickOutside(active, onClose, refs) {
  // Keep the callback in a ref so listeners always call the latest closure
  // without re-subscribing on every render.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!active) return undefined;

    const refList = Array.isArray(refs) ? refs : [refs];

    const isInside = (target) =>
      refList.some((r) => r && r.current && r.current.contains(target));

    const onPointer = (e) => {
      if (!isInside(e.target)) onCloseRef.current?.();
    };
    const onKey = (e) => {
      // preventDefault tells an enclosing dialog (useDialog) that this Escape
      // only closed the popup.
      if (e.key === 'Escape') { e.preventDefault(); onCloseRef.current?.(); }
    };

    // mousedown + touchstart cover desktop and touch; keydown covers Escape
    // (capture phase, so it runs before a dialog's own Escape handler).
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('touchstart', onPointer);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('touchstart', onPointer);
      document.removeEventListener('keydown', onKey, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
}
