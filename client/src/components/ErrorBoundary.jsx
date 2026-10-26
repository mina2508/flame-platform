import { Component } from 'react';

// App-level safety net: if any screen throws while rendering, show a friendly
// message and a Reload button instead of a blank white page. Without this, an
// uncaught render error unmounts the whole React tree (blank screen).
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // Keep a console trace for debugging; never swallow silently.
    console.error('[FLAME] Screen error:', error, info);
  }

  reset = () => {
    this.setState({ error: null });
  };

  render() {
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
