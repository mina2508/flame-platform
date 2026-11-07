import { useState } from 'react';
import ContentEditor from './ContentEditor.jsx';

// "Post News & Activities" hub: pick a mode first (Activity or News) via two
// tabs, then the matching editor is shown. Each editor only loads existing
// items on demand (search / browse), paginated — nothing heavy loads up front.
export default function ContentHub() {
  const [mode, setMode] = useState('activity'); // 'activity' | 'news'

  const tab = (id, label, icon) => {
    const active = mode === id;
    return (
      <button
        key={id}
        onClick={() => setMode(id)}
        className="px-4 py-2 rounded-xl text-sm font-bold transition-all"
        style={active
          ? { background: 'linear-gradient(135deg, var(--flame), var(--flame-deep))', color: '#fff', border: 'none', cursor: 'pointer' }
          : { background: 'transparent', color: 'var(--ink)', border: 'none', cursor: 'pointer' }}>
        {icon} {label}
      </button>
    );
  };

  return (
    <div className="space-y-4">
      <div className="glass-card p-2 flex gap-2 flex-wrap fade-up" style={{ borderRadius: 16 }}>
        {tab('activity', 'Post Activity', '🎒')}
        {tab('news', 'Post News', '📰')}
      </div>
      {/* Remount on mode change so each editor starts clean (empty search). */}
      <ContentEditor key={mode} kind={mode} />
    </div>
  );
}
