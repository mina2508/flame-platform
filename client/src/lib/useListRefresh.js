import { useEffect, useRef } from 'react';
import { onDataChanged } from '../api/client.js';

// Keep an admin list fresh after writes that happen elsewhere (e.g. deleting
// an entity on its detail page, then navigating back). Re-runs `reload`:
//   - on any successful write anywhere in the app (flame-data-changed)
//   - when the tab/page regains focus or visibility
//   - on browser back/forward restore (pageshow)
// `reload` is kept in a ref so listeners always call the latest closure
// without needing to re-subscribe on every render.
export function useListRefresh(reload) {
  const ref = useRef(reload);
  ref.current = reload;

  useEffect(() => {
    // Coalesce bursts: returning to the tab fires focus + visibilitychange +
    // pageshow together, and a save fires data-changed — that used to reload
    // the same list 2–3 times at once. Now: at most one reload per 1.5 s, and
    // a trigger inside that window runs once at its end.
    let last = 0; let timer = null;
    const exec = () => { last = Date.now(); timer = null; try { ref.current?.(); } catch { /* ignore */ } };
    const run = () => {
      if (timer) return;
      const wait = 1500 - (Date.now() - last);
      if (wait <= 0) exec(); else timer = setTimeout(exec, wait);
    };
    const onVisible = () => { if (document.visibilityState === 'visible') run(); };

    const off = onDataChanged(run);
    window.addEventListener('focus', run);
    window.addEventListener('pageshow', run);
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      clearTimeout(timer);
      off();
      window.removeEventListener('focus', run);
      window.removeEventListener('pageshow', run);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
}
