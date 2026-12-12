import { createPortal } from 'react-dom';
import ContentEditor from './ContentEditor.jsx';
import DialogCard from '../ui/DialogCard.jsx';

// Modal wrapper around ContentEditor for News/Activities. Opened by a "+ New"
// button (create mode) or from a detail page (edit mode via startInEditId).
// The search/manage list is hidden here — browsing happens on the page itself.
export default function EditorModal({ kind, startInEditId = null, onClose }) {
  return createPortal(
    <div className="fm-modal-overlay" onClick={onClose}>
      <DialogCard onClose={onClose} label={startInEditId ? (kind === 'news' ? 'Edit news' : 'Edit activity') : (kind === 'news' ? 'Post news' : 'Log an activity')} className="fm-modal-card" style={{ maxWidth: 680 }} onClick={(e) => e.stopPropagation()}>
        <div className="fm-modal-head">
          <h3 className="font-serif text-ink" style={{ fontSize: '1.15rem' }}>
            {startInEditId ? (kind === 'news' ? 'Edit news' : 'Edit activity') : (kind === 'news' ? 'Post news' : 'Log an activity')}
          </h3>
          <button className="fm-modal-x" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="fm-modal-body">
          <ContentEditor kind={kind} startInEditId={startInEditId} hideManage onDone={onClose} />
        </div>
      </DialogCard>
    </div>,
    document.body,
  );
}
