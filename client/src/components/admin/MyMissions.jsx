import { useEffect, useState } from 'react';
import { api, fileUrl } from '../../api/client.js';
import { toast } from '../Notify.jsx';

// "My Missions" — the view for team_member (servant), resident and priest.
// Read-only mission list (scoped on the server to what they may see). For each
// completed mission the viewer may add/view THEIR OWN log (summary + PDF/Word/
// image attachments). Editable for 24h after creation, then locked. A banner at
// the top alerts SELECTED participants who missed a log on a completed mission.
export default function MyMissions() {
  const [missions, setMissions] = useState([]);
  const [reminders, setReminders] = useState([]);
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      const [m, r] = await Promise.all([
        api.get('/missions').then((x) => x.data),
        api.get('/my/mission-log-reminders').then((x) => x.data).catch(() => ({ missions: [] })),
      ]);
      setMissions(Array.isArray(m) ? m : (m?.items || []));
      setReminders(r?.missions || []);
    } catch { setMissions([]); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);

  if (loading) return <div className="py-10 text-center"><span className="flame-spinner" /></div>;

  return (
    <div className="space-y-4">
      {/* Missed-log alert (selected participants only). */}
      {reminders.length > 0 && (
        <div className="glass-card p-4 fade-up" style={{ borderRadius: 16, borderColor: 'var(--watch)', background: 'rgba(198,150,33,0.08)' }}>
          <strong className="text-ink">⏰ You have {reminders.length} mission log{reminders.length > 1 ? 's' : ''} to add</strong>
          <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>
            These missions are completed and still need your log:
          </p>
          <ul className="text-sm mt-1" style={{ color: 'var(--flame-deep)', paddingLeft: '1.1rem', listStyle: 'disc' }}>
            {reminders.map((m) => <li key={m.id}>{m.title}</li>)}
          </ul>
        </div>
      )}

      <div className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
        <h2 className="font-serif text-lg text-ink mb-1">My Missions</h2>
        <p className="text-sm mb-4" style={{ color: 'var(--muted)' }}>
          Missions in your area. After a mission is completed you can add your own log and attach files (PDF, Word, or image). You can edit your log for 24 hours after submitting.
        </p>
        {!missions.length ? (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>No missions to show.</p>
        ) : (
          <div className="space-y-2">
            {missions.map((m) => <MissionCard key={m.id} mission={m} onChange={load} />)}
          </div>
        )}
      </div>
    </div>
  );
}

function MissionCard({ mission, onChange }) {
  const [open, setOpen] = useState(false);
  const statusColor = { expected: 'badge-info', pending: 'badge-watch', completed: 'badge-good' }[mission.status] || 'badge-info';
  return (
    <div className="rounded-xl border p-3 bg-white" style={{ borderColor: 'var(--line)' }}>
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div>
          <a href={`/mission/${mission.id}`} className="font-bold text-ink hover:underline">{mission.title}</a>
          <span className={`badge ml-2 text-xs ${mission.type === 'Medical' ? 'badge-danger' : 'badge-info'}`}>{mission.type}</span>
          <span className={`badge ml-1 text-xs ${statusColor}`}>{mission.status || 'expected'}</span>
        </div>
        <button onClick={() => setOpen((o) => !o)} className="text-xs font-bold" style={{ color: 'var(--sky)', border: 'none', background: 'none', cursor: 'pointer' }}>
          {open ? 'Hide' : 'My log'}
        </button>
      </div>
      <div className="text-xs mt-1" style={{ color: 'var(--muted)' }}>
        {(mission.startDate || mission.endDate) && <span>{mission.startDate?.slice(0, 10) || '?'} → {mission.endDate?.slice(0, 10) || '?'}</span>}
      </div>
      {mission.summary && <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>{mission.summary}</p>}
      {open && <MyLog mission={mission} onChange={onChange} />}
    </div>
  );
}

function MyLog({ mission, onChange }) {
  const [state, setState] = useState(null); // {missionStatus, participants:[self]}
  const [summary, setSummary] = useState('');
  const [attachments, setAttachments] = useState([]); // [{url,fileName,mimeType}]
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [mine, setMine] = useState(null); // my existing log

  async function load() {
    try {
      const { data } = await api.get(`/missions/${mission.id}/participant-logs`);
      setState(data);
      const self = (data.participants || [])[0] || null; // participant view returns only self
      if (self?.log) {
        setMine(self.log);
        setSummary(self.log.summary || '');
        setAttachments((self.log.attachments || []).map((a) => ({ url: a.fileUrl, fileName: a.fileName, mimeType: a.mimeType })));
      } else { setMine(null); }
    } catch { setState(null); }
  }
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [mission.id]);

  async function pickFiles(files) {
    const fd = new FormData();
    for (const f of [...files]) fd.append('file', f);
    setUploading(true);
    try {
      const { data } = await api.post('/uploads/file', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setAttachments((p) => [...p, ...(data.files || [])]);
    } catch (e) { toast.error(e.response?.data?.error || 'Upload failed.'); }
    finally { setUploading(false); }
  }

  const completed = mission.status === 'completed';
  const lockPassed = mine && mine.lockAt && new Date() > new Date(mine.lockAt);
  const canEdit = completed && (!mine || !lockPassed);

  async function save() {
    setBusy(true);
    try {
      if (mine) await api.patch(`/missions/${mission.id}/participant-logs/${mine.id}`, { summary, attachments });
      else await api.post(`/missions/${mission.id}/participant-logs`, { summary, attachments });
      toast.success('Your log was saved');
      await load();
      onChange?.();
    } catch (e) { toast.error(e.response?.data?.error || 'Could not save your log.'); }
    finally { setBusy(false); }
  }

  const inp = 'w-full px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  return (
    <div className="mt-3 p-3 rounded-xl" style={{ background: '#fffaf4', border: '1px solid var(--line)' }}>
      {!completed ? (
        <p className="text-xs" style={{ color: 'var(--muted)' }}>You can add your log once this mission is marked <strong>completed</strong>.</p>
      ) : (
        <div className="space-y-2">
          <label className="block text-xs font-bold" style={{ color: 'var(--muted)' }}>Your mission log</label>
          <textarea className={inp} style={st} rows={3} value={summary} disabled={!canEdit}
            onChange={(e) => setSummary(e.target.value)} placeholder="What did you do on this mission?" />
          <div>
            <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Attachments (PDF, Word, or image)</label>
            {canEdit && (
              <input type="file" multiple accept=".pdf,.doc,.docx,image/*,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                disabled={uploading} onChange={(e) => { pickFiles(e.target.files); e.target.value = ''; }} className="text-sm" />
            )}
            {uploading && <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>Uploading…</span>}
            {attachments.length > 0 && (
              <div className="flex gap-2 flex-wrap mt-2">
                {attachments.map((a, i) => (
                  <span key={i} className="pill-btn text-xs" style={{ minHeight: 30 }}>
                    📎 <a href={fileUrl(a.url)} target="_blank" rel="noreferrer" style={{ color: 'var(--ink)' }}>{a.fileName || 'file'}</a>
                    {canEdit && <button aria-label="Remove" type="button" onClick={() => setAttachments((p) => p.filter((_, j) => j !== i))} className="ml-1" style={{ color: 'var(--danger)', border: 'none', background: 'none', cursor: 'pointer' }}>×</button>}
                  </span>
                ))}
              </div>
            )}
          </div>
          {mine && lockPassed && (
            <p className="text-xs" style={{ color: 'var(--muted)' }}>🔒 Your log is locked (the 24-hour edit window has passed). Contact an admin for changes.</p>
          )}
          {canEdit && (
            <button onClick={save} disabled={busy || uploading} className="pill-btn pill-btn-primary text-sm">
              {busy ? 'Saving…' : mine ? 'Update my log' : 'Submit my log'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
