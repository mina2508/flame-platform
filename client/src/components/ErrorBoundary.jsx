import { Component } from 'react';

// App-level safety net: if any screen throws while rendering, show a friendly
// message and a Reload button instead of a blank white page. Without this, an
// uncaught render error unmounts the whole React tree (blank screen).
const CHUNK_RE = /dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk|Failed to fetch|MIME type/i;

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error, updating: CHUNK_RE.test(String(error?.message || error || '')) };
  }

  componentDidCatch(error, info) {
    // Keep a console trace for debugging; never swallow silently.
    console.error('[FLAME] Screen error:', error, info);

    // Stale-deploy recovery: after a new version ships, the browser may still
    // reference old lazy-chunk hashes that no longer exist on the CDN, so the
    // dynamic import 404s. Reload ONCE (guarded) to pull the fresh index + chunks.
    const msg = String(error?.message || error || '');
    const isChunkError = CHUNK_RE.test(msg);
    if (isChunkError) {
      const KEY = 'flame_chunk_reloaded_at';
      const last = Number(sessionStorage.getItem(KEY) || 0);
      // Only auto-reload if we haven't just done so (avoid reload loops).
      if (Date.now() - last > 10000) {
        sessionStorage.setItem(KEY, String(Date.now()));
        window.location.reload();
      }
    }
  }

  reset = () => {
    this.setState({ error: null, updating: false });
  };

  render() {
    if (this.state.error && this.state.updating) {
      return (
        <div className="glass-card p-6 fade-up" style={{ borderRadius: 20, maxWidth: 480, margin: '2rem auto', textAlign: 'center', color: 'var(--muted)' }}>
          Loading the latest version…
        </div>
      );
    }
    if (this.state.error) {
      return (
        <div className="glass-card p-6 fade-up" style={{ borderRadius: 20, maxWidth: 640, margin: '2rem auto', borderColor: 'var(--danger)' }}>
          <h2 className="font-serif text-ink mb-2" style={{ fontSize: '1.4rem' }}>Something went wrong on this screen</h2>
          <p className="mb-4 text-sm" style={{ color: 'var(--muted)' }}>
            The page hit an unexpected error. Your data is safe. Try reloading, or go back and try again.
          </p>
          <pre className="text-xs p-3 rounded-lg mb-4 overflow-auto" style={{ background: '#fff2ec', color: 'var(--flame-deep)', maxHeight: 160 }}>
            {String(this.state.error?.message || this.state.error)}
          </pre>
          <div className="flex gap-2">
            <button onClick={() => window.location.reload()} className="pill-btn pill-btn-primary text-sm">Reload</button>
            <button onClick={this.reset} className="pill-btn text-sm">Dismiss</button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
