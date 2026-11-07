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
    const run = () => { try { ref.current?.(); } catch { /* ignore */ } };
    const onVisible = () => { if (document.visibilityState === 'visible') run(); };

    const off = onDataChanged(run);
    window.addEventListener('focus', run);
    window.addEventListener('pageshow', run);
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      off();
      window.removeEventListener('focus', run);
      window.removeEventListener('pageshow', run);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
}
