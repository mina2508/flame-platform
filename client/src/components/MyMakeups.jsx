// "My make-up exams" card for teachers: students assigned to them for a summer
// make-up or a subject carried to next year; they enter the grade here.
import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import MakeupList from './MakeupList.jsx';

export default function MyMakeups() {
  const [items, setItems] = useState(null);
  function load() { api.get('/remediations', { params: { mine: 1 } }).then((r) => setItems(Array.isArray(r.data) ? r.data : [])).catch(() => setItems([])); }
  useEffect(() => { load(); }, []);
  if (!items || !items.length) return null;
  const open = items.filter((x) => x.status === 'open').length;
  return (
    <div className="glass-card p-5 fade-up" style={{ borderRadius: 18, borderLeft: '4px solid #e0a100' }}>
      <h3 className="font-serif text-ink text-lg mb-1">☀️ Make-up exams <span className="text-sm" style={{ color: 'var(--muted)' }}>({open} open)</span></h3>
      <p className="text-xs mb-3" style={{ color: 'var(--muted)' }}>Students you were assigned for a summer make-up or a subject carried to next year. Enter their grade once they sit the exam.</p>
      <MakeupList items={items} canEdit onChanged={load} />
    </div>
  );
}
