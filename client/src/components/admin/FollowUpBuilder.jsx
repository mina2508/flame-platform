import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { toast } from '../Notify.jsx';
import { confirmDialog } from '../Notify.jsx';

// FollowUpBuilder (platform-enhancements-v2 §6). Admin screen to add / edit /
// reorder / remove the configurable follow-up questions. The question TYPE set
// is closed; a single_select question carries its options. Reorder is done via
// explicit up/down which persist an `order` value. The same question set is
// used by follow-up forms for both schools and centers (§7.1).

const TYPES = [
  { value: 'short_text', label: 'Short text' },
  { value: 'long_text', label: 'Long text' },
  { value: 'yesno', label: 'Yes / No' },
  { value: 'rating', label: 'Rating (number)' },
  { value: 'single_select', label: 'Single select' },
];

const blank = { label: '', type: 'short_text', required: true, options: [] };

export default function FollowUpBuilder() {
  const [items, setItems] = useState([]);
  const [draft, setDraft] = useState(blank);
  const [optionsText, setOptionsText] = useState('');
  const [busy, setBusy] = useState(false);
  const [editId, setEditId] = useState(null);

  const inp = 'px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  async function load() {
    try {
      const { data } = await api.get('/followup-questions');
      setItems(data);
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not load questions.');
    }
  }
  useEffect(() => { load(); }, []);

  function resetDraft() { setDraft(blank); setOptionsText(''); setEditId(null); }

  function startEdit(q) {
    setEditId(q.id);
    setDraft({ label: q.label, type: q.type, required: q.required, options: q.options || [] });
    setOptionsText((q.options || []).join(', '));
  }

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    if (!draft.label.trim()) { toast.error('A question label is required.'); return; }
    const payload = {
      label: draft.label.trim(),
      type: draft.type,
      required: draft.required,
    };
    if (draft.type === 'single_select') {
      const opts = optionsText.split(',').map((o) => o.trim()).filter(Boolean);
      if (!opts.length) { toast.error('A single-select question needs at least one option.'); return; }
      payload.options = opts;
    }
    setBusy(true);
    try {
      if (editId) {
        await api.patch(`/followup-questions/${editId}`, payload);
        toast.success('Question updated');
      } else {
        await api.post('/followup-questions', payload);
        toast.success('Question added');
      }
      resetDraft();
      load();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Could not save the question.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(q) {
    if (!(await confirmDialog({ message: 'Remove this follow-up question?' }))) return;
    try {
      await api.delete(`/followup-questions/${q.id}`);
      load();
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not remove.');
    }
  }

  // Reorder by swapping explicit `order` values with the neighbour.
  async function move(idx, dir) {
    const j = idx + dir;
    if (j < 0 || j >= items.length) return;
    const a = items[idx], b = items[j];
    try {
      await Promise.all([
        api.patch(`/followup-questions/${a.id}`, { order: b.order }),
        api.patch(`/followup-questions/${b.id}`, { order: a.order }),
      ]);
      load();
    } catch (e) {
      toast.error('Could not reorder.');
    }
  }

  return (
    <div className="space-y-4">
      <div className="glass-card p-5 fade-up space-y-3" style={{ borderRadius: 20 }}>
        <h3 className="font-serif text-ink text-lg">Follow-up questions</h3>
        <p className="text-sm" style={{ color: 'var(--muted)' }}>
          These questions appear on the follow-up form for both schools and education centers.
        </p>

        <form onSubmit={submit} className="grid gap-2 p-3 rounded-xl" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
          <div className="flex gap-2 flex-wrap">
            <input
              className={`${inp} flex-1 min-w-[180px]`} style={st}
              placeholder="Question label *"
              value={draft.label}
              onChange={(e) => setDraft({ ...draft, label: e.target.value })}
            />
            <select className={inp} style={st} value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value })}>
              {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
            <label className="flex items-center gap-1 text-sm" style={{ color: 'var(--ink)' }}>
              <input type="checkbox" checked={draft.required} onChange={(e) => setDraft({ ...draft, required: e.target.checked })} />
              Required
            </label>
          </div>
          {draft.type === 'single_select' && (
            <input
              className={inp} style={st}
              placeholder="Options, comma-separated (e.g. Yes, No, Maybe)"
              value={optionsText}
              onChange={(e) => setOptionsText(e.target.value)}
            />
          )}
          <div className="flex gap-2">
            <button disabled={busy} className="pill-btn pill-btn-primary text-sm" style={{ opacity: busy ? 0.6 : 1 }}>
              {busy ? 'Saving…' : editId ? 'Update question' : 'Add question'}
            </button>
            {editId && <button type="button" onClick={resetDraft} className="pill-btn text-sm">Cancel</button>}
          </div>
        </form>

        <div className="space-y-2">
          {items.length === 0 && <p className="text-xs" style={{ color: 'var(--muted)' }}>No questions yet.</p>}
          {items.map((q, idx) => (
            <div key={q.id} className="flex items-center justify-between gap-2 p-3 rounded-xl flex-wrap" style={{ background: 'rgba(31,45,61,0.03)' }}>
              <div className="flex-1 min-w-[180px]">
                <strong className="text-ink text-sm">{q.label}</strong>
                <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>
                  {TYPES.find((t) => t.value === q.type)?.label || q.type}
                  {!q.required && ' · optional'}
                  {q.type === 'single_select' && q.options?.length ? ` · [${q.options.join(', ')}]` : ''}
                </span>
              </div>
              <div className="flex gap-1">
                <button type="button" onClick={() => move(idx, -1)} disabled={idx === 0} className="pill-btn text-xs" style={{ opacity: idx === 0 ? 0.4 : 1 }}>↑</button>
                <button type="button" onClick={() => move(idx, +1)} disabled={idx === items.length - 1} className="pill-btn text-xs" style={{ opacity: idx === items.length - 1 ? 0.4 : 1 }}>↓</button>
                <button type="button" onClick={() => startEdit(q)} className="pill-btn text-xs">Edit</button>
                <button type="button" onClick={() => remove(q)} className="pill-btn text-xs" style={{ color: 'var(--flame)' }}>Remove</button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
