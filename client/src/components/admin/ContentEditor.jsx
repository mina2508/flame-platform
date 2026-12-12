import { useEffect, useState } from 'react';
import { api, cachedGet, fileUrl } from '../../api/client.js';
import { toast, confirmDialog } from '../Notify.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { hasRole } from '../../lib/permissions.js';
import Pagination from './Pagination.jsx';
import { shrinkImages } from '../../lib/imageResize.js';

// News / Activities editor with real image UPLOADS to R2 (max 5), not URLs.
// `kind` = 'news' | 'activity'. Lists existing items with edit/delete.
//
// Linking (spec: login-gated-platform §5): a post may optionally be linked to a
// Country and/or a School. admin & team_member choose freely; resident/priest
// default to their own country (and may pick any school in it); a school always
// implies its country. "Publish to public" is a separate flag (isPublic).
const MAX_IMAGES = 5;

// Props:
//   kind          'news' | 'activity'
//   startInEditId  when set, open directly in edit mode loading that item
//   hideManage     hide the "find existing" search list (used in a modal)
//   onDone         called after a successful save (e.g. close the modal)
export default function ContentEditor({ kind, startInEditId = null, hideManage = false, onDone }) {
  const isNews = kind === 'news';
  const endpoint = isNews ? '/news' : '/activities';
  const { user } = useAuth();
  const roles = user?.roles || [];
  const scope = user?.scope; // 'all' | { schools:[], countries:[] }
  const isAdmin = hasRole(roles, 'admin');
  const isTeam = hasRole(roles, 'team_member');
  const isResidentPriest = hasRole(roles, 'resident') || hasRole(roles, 'priest');
  // admin & team_member may link freely; resident/priest default to own country.
  const freeChoice = isAdmin || isTeam;

  const [items, setItems] = useState([]);
  const [schools, setSchools] = useState([]);
  const [countries, setCountries] = useState([]);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  // ── Manage-existing search (spec: don't preload the whole list). The results
  // panel is empty until the user searches or clicks "Browse", and is paginated
  // so we never pull everything at once. ──
  const [showManage, setShowManage] = useState(false);
  const [query, setQuery] = useState('');
  const [searchTerm, setSearchTerm] = useState(''); // the term actually sent
  const [searched, setSearched] = useState(false);
  const [listLoading, setListLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(20);
  const [total, setTotal] = useState(null);

  // form state
  const [editId, setEditId] = useState(null); // null = create mode
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [countryId, setCountryId] = useState('');
  const [schoolId, setSchoolId] = useState('');
  const [images, setImages] = useState([]); // R2 paths
  const [isPublic, setIsPublic] = useState(true); // "Publish to public" — default on

  const [drafts, setDrafts] = useState([]);

  // Load one paginated page of results for the current search term. Only called
  // when the manage panel is open — nothing loads on first entry.
  function load(opts = {}) {
    const p = opts.page ?? page;
    const pp = opts.perPage ?? perPage;
    const q = opts.q ?? searchTerm;
    setListLoading(true);
    const params = { page: p, perPage: pp };
    if (q) params.q = q;
    api.get(endpoint, { params })
      .then((r) => {
        const d = r.data;
        if (Array.isArray(d)) { setItems(d); setTotal(d.length); }
        else { setItems(d.items || []); setTotal(d.total ?? 0); }
        setSearched(true);
      })
      .catch(() => { setItems([]); setTotal(0); setSearched(true); })
      .finally(() => setListLoading(false));
  }
  function loadDrafts() { if (isNews) api.get('/news/drafts').then((r) => setDrafts(r.data || [])).catch(() => setDrafts([])); }

  // On mount: load only the light reference data (schools/countries) + the news
  // drafts review queue. The existing-items list is NOT loaded here.
  useEffect(() => {
    loadDrafts();
    api.get('/schools', { params: { paged: 0, scoped: '1' } }).then((r) => setSchools(Array.isArray(r.data) ? r.data : (r.data?.items || []))).catch(() => {});
    cachedGet('/countries').then((d) => setCountries(Array.isArray(d) ? d : (d?.items || []))).catch(() => {});
    // eslint-disable-next-line
  }, [kind]);

  // Re-fetch when page/perPage change (only while the manage panel is active).
  useEffect(() => {
    if (showManage && searched) load();
    // eslint-disable-next-line
  }, [page, perPage]);

  // External edit entry (from a detail page): fetch the item and open edit mode.
  useEffect(() => {
    if (!startInEditId) return;
    api.get(`${endpoint}/${startInEditId}`)
      .then((r) => { if (r.data) startEdit(r.data); })
      .catch(() => {});
    // eslint-disable-next-line
  }, [startInEditId]);

  function runSearch(e) {
    if (e) e.preventDefault();
    setSearchTerm(query.trim());
    setPage(1);
    setShowManage(true);
    load({ page: 1, q: query.trim() });
  }
  function openManage() {
    setShowManage(true);
    if (!searched) load({ page: 1, q: '' });
  }

  // Default country for resident/priest = their (first) assigned country.
  const defaultCountry = (scope && scope !== 'all' && scope.countries?.[0]) || '';
  useEffect(() => {
    if (!editId && isResidentPriest && !freeChoice && defaultCountry && !countryId) setCountryId(defaultCountry);
    // eslint-disable-next-line
  }, [defaultCountry, editId]);

  // Schools selectable: all for free-choice; otherwise schools in the chosen/own country.
  const effectiveCountry = countryId || defaultCountry;
  const selectableSchools = freeChoice
    ? schools
    : schools.filter((s) => !effectiveCountry || s.countryId === effectiveCountry);

  async function publishDraft(d, title, body) {
    try { await api.post(`/news/${d.id}/publish`, { title, body }); loadDrafts(); refreshIfManaging(); } catch {}
  }
  async function discardDraft(id) {
    if (!(await confirmDialog({ title: 'Discard draft?', message: 'This draft will be removed.', confirmLabel: 'Discard' }))) return;
    try { await api.delete(`/news/${id}`); loadDrafts(); toast.success('Draft discarded'); } catch { toast.error('Could not discard draft.'); }
  }

  async function pickImages(files) {
    setError('');
    const room = MAX_IMAGES - images.length;
    if (room <= 0) { setError(`Maximum ${MAX_IMAGES} images.`); return; }
    const toUpload = [...files].slice(0, room);
    const fd = new FormData();
    setUploading(true);
    try {
      for (const f of await shrinkImages(toUpload)) fd.append('file', f);
      const { data } = await api.post('/uploads/photo', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setImages((p) => [...p, ...(data.urls || [])].slice(0, MAX_IMAGES));
    } catch { setError('Upload failed. Try a smaller image.'); }
    finally { setUploading(false); }
  }

  function reset() { setEditId(null); setTitle(''); setBody(''); setDate(new Date().toISOString().slice(0, 10)); setCountryId(isResidentPriest && !freeChoice ? defaultCountry : ''); setSchoolId(''); setImages([]); setIsPublic(true); setError(''); }

  // Load an existing item into the form for editing (incl. its images).
  async function startEdit(it) {
    setError('');
    setEditId(it.id);
    setTitle(it.title || it.caption || '');
    setDate(String(it.postDate || it.activityDate || new Date().toISOString()).slice(0, 10));
    setCountryId(it.countryId || '');
    setSchoolId(it.schoolId || '');
    // Reflect the item's current public state in the toggle (isPublic is now a
    // dedicated flag on both news and activities).
    setIsPublic(isNews
      ? (it.isPublic === undefined || it.isPublic === null ? true : !!it.isPublic)
      : (it.public === undefined || it.public === null ? true : !!it.public));
    try {
      const path = isNews ? `/details/news/${it.id}` : `/details/activity/content/${it.id}`;
      const { data } = await api.get(path);
      setBody(isNews ? (data.body || '') : (data.description || ''));
      setImages((data.images || []).filter(Boolean).slice(0, MAX_IMAGES));
    } catch { setBody(it.body || it.summary || ''); setImages([]); }
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function save(e) {
    e.preventDefault(); setError('');
    if (!title.trim()) return setError('Title is required');
    if (!isNews && images.length === 0) return setError('At least one photo is required for an activity');
    // Optional links. A school implies its country (the server normalizes too).
    const linkCountry = countryId || null;
    const linkSchool = schoolId || null;
    const payload = isNews
      ? { title, body, postDate: date, imageUrls: images, isPublic, countryId: linkCountry, schoolId: linkSchool }
      : { title, summary: body, activityDate: date, schoolId: linkSchool, countryId: linkCountry, scope: linkSchool ? 'school' : 'country', imageUrls: images, public: isPublic };
    setBusy(true);
    try {
      if (editId) await api.patch(`${endpoint}/${editId}`, payload);
      else await api.post(endpoint, payload);
      const verb = editId ? 'Changes saved' : (isNews ? 'News published' : 'Activity saved');
      reset();
      if (showManage && searched) load();
      toast.success(verb);
      if (onDone) onDone();
    }
    catch (err) { setError(err.response?.data?.error || 'Could not save'); toast.error(err.response?.data?.error || 'Could not save'); }
    finally { setBusy(false); }
  }

  async function remove(id) {
    if (!(await confirmDialog({ message: 'Delete this item? This can\u2019t be undone.' }))) return;
    try { await api.delete(`${endpoint}/${id}`); load(); toast.success('Deleted'); } catch { toast.error('Could not delete.'); }
  }

  // publishDraft refresh guard: only reload the list if the manage panel is open.
  const refreshIfManaging = () => { if (showManage && searched) load(); };

  const inp = 'w-full px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };

  return (
    <div className="space-y-4">
      <form onSubmit={save} className="glass-card p-5 fade-up space-y-3" style={{ borderRadius: 18 }}>
        <div className="flex items-center justify-between">
          <h3 className="font-serif text-ink text-lg">{editId ? (isNews ? 'Edit News' : 'Edit Activity') : (isNews ? 'Post News' : 'Log an Activity')}</h3>
          {editId && <button type="button" onClick={reset} className="text-sm" style={{ color: 'var(--muted)', background: 'none', border: 'none', cursor: 'pointer' }}>Cancel edit</button>}
        </div>
        <div>
          <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Title</label>
          <input className={inp} style={st} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={isNews ? 'News headline' : 'Activity title'} />
        </div>
        {/* Optional Country + School links. */}
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>
              Link to Country {isNews ? '(optional)' : '(optional)'}
            </label>
            <select className={inp} style={st} value={countryId}
              disabled={!freeChoice && !!defaultCountry}
              onChange={(e) => { setCountryId(e.target.value); setSchoolId(''); }}>
              <option value="">{freeChoice ? 'No country link' : 'Your country'}</option>
              {countries.map((cn) => <option key={cn.id} value={cn.id}>{cn.name}</option>)}
            </select>
            {!freeChoice && !!defaultCountry && (
              <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>Defaulted to your country.</p>
            )}
          </div>
          <div>
            <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>
              Link to School {!isNews && schoolId ? '' : '(optional)'}
            </label>
            <select className={inp} style={st} value={schoolId}
              onChange={(e) => {
                const sid = e.target.value; setSchoolId(sid);
                const sch = schools.find((s) => s.id === sid);
                if (sch?.countryId) setCountryId(sch.countryId); // school implies country
              }}>
              <option value="">No school link</option>
              {selectableSchools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
        </div>
        <div>
          <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>{isNews ? 'Body' : 'Description'}</label>
          <textarea className={inp} style={st} rows={3} value={body} onChange={(e) => setBody(e.target.value)} />
        </div>
        <div>
          <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>Date</label>
          <input type="date" className={inp} style={st} value={date} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <label className="block text-xs font-bold mb-1" style={{ color: 'var(--muted)' }}>
            Photos (upload, max {MAX_IMAGES}){!isNews ? ' — at least one required' : ''}
          </label>
          <input type="file" accept="image/*" multiple disabled={uploading || images.length >= MAX_IMAGES}
            onChange={(e) => { pickImages(e.target.files); e.target.value = ''; }} className="text-sm" />
          {uploading && <span className="text-xs ml-2" style={{ color: 'var(--muted)' }}>Uploading…</span>}
          {images.length > 0 && (
            <div className="flex gap-2 flex-wrap mt-2">
              {images.map((u, i) => (
                <div key={i} className="relative">
                  <img src={fileUrl(u)} alt="" className="w-16 h-16 object-cover rounded-lg" />
                  <button aria-label="Remove" type="button" onClick={() => setImages((p) => p.filter((_, j) => j !== i))}
                    className="absolute -top-1 -right-1 w-5 h-5 rounded-full text-xs" style={{ background: 'var(--danger)', color: '#fff', border: 'none', cursor: 'pointer' }}>×</button>
                </div>
              ))}
            </div>
          )}
          <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>{images.length}/{MAX_IMAGES} uploaded</p>
        </div>
        <div className="rounded-xl p-3 transition-colors" style={isPublic
          ? { background: 'linear-gradient(135deg, rgba(167,25,20,0.08), rgba(255,170,40,0.10))', border: '1px solid var(--flame)' }
          : { background: 'rgba(31,45,61,0.03)', border: '1px solid var(--line)' }}>
          <label className="flex items-start gap-2 cursor-pointer text-sm" style={{ color: 'var(--ink)' }}>
            <input type="checkbox" className="mt-0.5" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />
            <span>
              <strong>Publish to public</strong>
            </span>
          </label>
          <WhoCanSee isPublic={isPublic}
            schoolName={schoolId ? (schools.find((x) => x.id === schoolId)?.name || 'this school') : ''}
            countryName={(countryId || defaultCountry) ? (countries.find((x) => x.id === (countryId || defaultCountry))?.name || 'this country') : ''} />
        </div>
        {error && <p className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}
        <button disabled={busy || uploading} className="pill-btn pill-btn-primary text-sm">{busy ? 'Saving…' : editId ? 'Save changes' : (isNews ? 'Publish' : 'Save activity')}</button>
      </form>

      {!hideManage && isNews && drafts.length > 0 && (
        <div className="glass-card p-5 fade-up" style={{ borderRadius: 18, border: '1px solid var(--line)' }}>
          <h3 className="font-serif text-ink text-lg mb-1">AI drafts awaiting review ({drafts.length})</h3>
          <p className="text-xs mb-3" style={{ color: 'var(--muted)' }}>Auto-generated from logged activities/values/formation. Review, edit, then publish.</p>
          <div className="space-y-3">
            {drafts.map((d) => <DraftCard key={d.id} d={d} onPublish={publishDraft} onDiscard={discardDraft} />)}
          </div>
        </div>
      )}

      {/* Manage existing — search-driven + paginated. Hidden when embedded in a
          modal (hideManage); editing existing items happens from their detail page. */}
      {!hideManage && (
      <div className="glass-card p-5 fade-up" style={{ borderRadius: 18 }}>
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h3 className="font-serif text-ink text-lg">Find existing {isNews ? 'news' : 'activities'}</h3>
          {showManage && (
            <button type="button" onClick={() => { setShowManage(false); }} className="text-xs" style={{ color: 'var(--muted)', background: 'none', border: 'none', cursor: 'pointer' }}>Hide</button>
          )}
        </div>
        <form onSubmit={runSearch} className="flex gap-2 flex-wrap mt-3">
          <input
            className={`${inp} flex-1 min-w-[180px]`} style={st}
            value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder={isNews ? 'Search news by title or body…' : 'Search activities by title or caption…'} />
          <button type="submit" className="pill-btn pill-btn-primary text-sm">Search</button>
          {!showManage && (
            <button type="button" onClick={openManage} className="pill-btn text-sm">Browse all</button>
          )}
          {showManage && query && (
            <button type="button" onClick={() => { setQuery(''); setSearchTerm(''); setPage(1); load({ page: 1, q: '' }); }} className="pill-btn text-sm">Clear</button>
          )}
        </form>

        {!showManage && (
          <p className="text-xs mt-3" style={{ color: 'var(--muted)' }}>
            Search above (or Browse all) to find an existing item. To keep things fast, nothing loads until you ask.
          </p>
        )}

        {showManage && (
          <div className="mt-4">
            {listLoading ? (
              <div className="py-8 text-center"><span className="flame-spinner" /></div>
            ) : items.length ? (
              <div className="space-y-2">
                {searchTerm && <p className="text-xs" style={{ color: 'var(--muted)' }}>Results for “{searchTerm}”</p>}
                {items.map((it) => (
                  <a key={it.id} href={isNews ? `/news/${it.id}` : `/activity/content/${it.id}`}
                    className="flex items-center justify-between gap-3 p-3 rounded-xl transition-colors hover:bg-black/5" style={{ background: 'rgba(31,45,61,0.03)' }}>
                    <div className="flex items-center gap-3 min-w-0">
                      {(it.imageUrl || it.localPath) && <img src={fileUrl(it.localPath || it.imageUrl)} alt="" className="w-12 h-12 object-cover rounded-lg shrink-0" />}
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-ink truncate">
                          {it.title || it.caption || 'Untitled'}
                          {((isNews && it.status && it.status !== 'published') || (!isNews && (it.public === 0 || it.public === false))) && (
                            <span className="badge badge-watch text-xs ml-2">Hidden from public</span>
                          )}
                        </div>
                        <div className="text-xs" style={{ color: 'var(--muted)' }}>{String(it.postDate || it.activityDate || '').slice(0, 10)}</div>
                      </div>
                    </div>
                    <span className="text-xs shrink-0" style={{ color: 'var(--flame)' }}>Open →</span>
                  </a>
                ))}
                <Pagination page={page} perPage={perPage} total={total}
                  onPage={setPage} onPerPage={(n) => { setPerPage(n); setPage(1); }} />
              </div>
            ) : (
              <p className="text-sm" style={{ color: 'var(--muted)' }}>
                {searchTerm ? `No ${isNews ? 'news' : 'activities'} match “${searchTerm}”.` : `No ${isNews ? 'news' : 'activities'} yet.`}
              </p>
            )}
          </div>
        )}
      </div>
      )}
    </div>
  );
}

function DraftCard({ d, onPublish, onDiscard }) {
  const [title, setTitle] = useState(d.title || '');
  const [body, setBody] = useState(d.body || '');
  const inp = 'w-full px-3 py-2 rounded-xl border text-sm outline-none';
  const st = { borderColor: 'var(--line)' };
  const imgs = (d.images || []).filter(Boolean);
  return (
    <div className="p-3 rounded-xl" style={{ background: 'rgba(31,45,61,0.03)' }}>
      <input className={`${inp} mb-2 font-bold`} style={st} value={title} onChange={(e) => setTitle(e.target.value)} />
      <textarea className={inp} style={st} rows={3} value={body} onChange={(e) => setBody(e.target.value)} />
      {imgs.length > 0 && (
        <div className="flex gap-2 flex-wrap mt-2">
          {imgs.map((u, i) => <img key={i} src={fileUrl(u)} alt="" className="w-14 h-14 object-cover rounded-lg" />)}
        </div>
      )}
      <div className="flex gap-3 mt-2">
        <button onClick={() => onPublish(d, title, body)} className="pill-btn pill-btn-primary text-sm">Publish</button>
        <button onClick={() => onDiscard(d.id)} className="text-sm" style={{ color: 'var(--danger)', background: 'none', border: 'none', cursor: 'pointer' }}>Discard</button>
      </div>
    </div>
  );
}

// Friendly "Who will see this?" panel under the Publish toggle. Mirrors the
// server rule canSeeContent() in flame-cloudflare/api/src/scope.js — keep in sync.
// Every page needs a login, so "public" means all logged-in users.
function WhoCanSee({ isPublic, schoolName, countryName }) {
  let lines;
  if (isPublic) {
    lines = [['👥', 'Everyone who can log in to FLAME', 'viewers, teachers and principals included']];
  } else if (schoolName) {
    lines = [
      ['🛡️', 'Admins', ''],
      ['⛪', `Team members, residents & priests covering ${countryName || 'its country'}`, ''],
      ['🏫', `Principal & teachers of ${schoolName}`, ''],
    ];
  } else if (countryName) {
    lines = [
      ['🛡️', 'Admins', ''],
      ['⛪', `Team members, residents & priests assigned to ${countryName}`, ''],
    ];
  } else {
    lines = [
      ['🛡️', 'Admins', ''],
      ['⛪', 'All team members, residents & priests', 'in every country'],
    ];
  }
  const hidden = isPublic ? null
    : (!schoolName && !countryName
      ? 'Hidden from viewers, principals and teachers. Tip: link a country or school to narrow it down.'
      : `Hidden from viewers and from anyone outside this ${schoolName ? 'school' : 'country'}.`);
  return (
    <div className="mt-2 rounded-lg px-3 py-2 text-xs" style={{ background: 'rgba(255,255,255,0.7)', border: '1px dashed var(--line)' }}>
      <p className="font-bold mb-1" style={{ color: 'var(--ink)' }}>👁️ Who will see this?</p>
      <ul className="space-y-0.5">
        {lines.map(([icon, who, note]) => (
          <li key={who} style={{ color: 'var(--ink)' }}>{icon} {who}{note && <span style={{ color: 'var(--muted)' }}> — {note}</span>}</li>
        ))}
      </ul>
      {hidden && <p className="mt-1" style={{ color: 'var(--muted)' }}>🔒 {hidden}</p>}
    </div>
  );
}
