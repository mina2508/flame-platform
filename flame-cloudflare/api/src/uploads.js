// R2-backed file uploads + serving for the Worker.
// Files are stored in the R2 bucket bound as env.BUCKET and served back via
// GET /uploads/:key (the client builds URLs as `${API_ORIGIN}/uploads/...`).
import { all, one, run, insert, update, del, uuid, nowIso } from './db.js';
import { requireAuth, requireRole } from './auth.js';
import { CAN_EDIT_CONTENT } from './permissions.js';
import { rolesOf, studentListScope } from './scope.js';

// Anyone who can fill a form may upload its photos (incl. flagged teachers).
const CAN_UPLOAD_PHOTO = ['admin', 'resident', 'priest', 'team_member', 'teacher', 'principal', 'content_editor'];

// Detect the REAL file type from its first bytes. Browsers/OSes sometimes label
// files by extension only (e.g. an SVG saved as "photo.png"), and an <img> then
// fails because the bytes don't match the declared type.
function sniffType(bytes, fallback) {
  const b = bytes;
  const starts = (...sig) => sig.every((v, i) => b[i] === v);
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (starts(0x52, 0x49, 0x46, 0x46) && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  if (starts(0x25, 0x50, 0x44, 0x46)) return 'application/pdf';
  const head = new TextDecoder().decode(b.slice(0, 512)).trimStart().toLowerCase();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml';
  return fallback || 'application/octet-stream';
}
const EXT_FOR = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp', 'application/pdf': '.pdf', 'image/svg+xml': '.svg' };

// Store a File (from multipart form-data) in R2; return the public path.
async function putFile(env, file, { priv = false } = {}) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const type = sniffType(buf, file.type);
  const nameExt = (file.name && file.name.includes('.')) ? file.name.slice(file.name.lastIndexOf('.')).replace(/[^.\w]/g, '').slice(0, 10) : '';
  const ext = EXT_FOR[type] || nameExt;
  // Private files live under "private/": the public /uploads/:key route only
  // matches one path segment, so they can't be fetched without signing in.
  const key = `${priv ? 'private/' : ''}${uuid()}${ext}`;
  await env.BUCKET.put(key, buf, { httpMetadata: { contentType: type } });
  return priv ? `/api/files/${key}` : `/uploads/${key}`;
}

// Fetch an external image URL and store it in R2; returns the /uploads path
// (or null if it's already an R2 path or can't be fetched).
async function fetchToR2(env, url) {
  if (!url || typeof url !== 'string') return null;
  if (url.startsWith('/uploads/')) return url; // already migrated
  try {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || 'image/jpeg';
    if (!ct.startsWith('image/')) return null;
    const ext = ct.includes('png') ? '.png' : ct.includes('webp') ? '.webp' : ct.includes('gif') ? '.gif' : '.jpg';
    const key = `${uuid()}${ext}`;
    await env.BUCKET.put(key, res.body, { httpMetadata: { contentType: ct } });
    return `/uploads/${key}`;
  } catch { return null; }
}

export function registerUploads(app) {
  // ── Generic photo upload (used by the 8 log forms, news, activities) ──
  // Accepts multipart form-data with one or more `file` parts; returns the
  // stored R2 paths. The caller attaches them to a FormSubmission/news post.
  app.post('/api/uploads/photo', requireAuth(), requireRole(...CAN_UPLOAD_PHOTO), async (c) => {
    const form = await c.req.formData();
    const files = form.getAll('file').filter((f) => f && typeof f.stream === 'function');
    if (!files.length) return c.json({ error: 'No file provided' }, 400);
    const urls = [];
    for (const f of files) urls.push(await putFile(c.env, f));
    return c.json({ urls, url: urls[0] }, 201);
  });

  // ── Generic document/image upload (mission logs): pdf / word / image ──
  // Returns rich metadata per file so callers can store name + type.
  const ALLOWED_DOC = [
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'image/', // any image/*
  ];
  const isAllowedDoc = (type) => ALLOWED_DOC.some((t) => (t.endsWith('/') ? String(type || '').startsWith(t) : type === t));
  app.post('/api/uploads/file', requireAuth(), async (c) => {
    const priv = c.req.query('private') === '1';
    const form = await c.req.formData();
    const files = form.getAll('file').filter((f) => f && typeof f.stream === 'function');
    if (!files.length) return c.json({ error: 'No file provided' }, 400);
    const out = [];
    for (const f of files) {
      if (!isAllowedDoc(f.type)) return c.json({ error: `Unsupported file type: ${f.type || 'unknown'}. Use PDF, Word, or an image.` }, 415);
      if (f.size > 15 * 1024 * 1024) return c.json({ error: 'File too large (max 15 MB).' }, 413);
      const url = await putFile(c.env, f, { priv });
      out.push({ url, fileName: f.name || 'file', mimeType: f.type || 'application/octet-stream' });
    }
    return c.json({ files: out }, 201);
  });

  // ── Private files (student documents): only for users who may see the
  // student the file belongs to (security audit 2026-12-12). ──
  app.get('/api/files/private/:name', requireAuth(), async (c) => {
    const key = `private/${c.req.param('name')}`;
    const url = `/api/files/${key}`;
    const owner = await one(c.env.DB, 'SELECT studentId FROM StudentBackground WHERE documents LIKE ? LIMIT 1', [`%${url}%`]);
    const user = c.get('user');
    let allowed = rolesOf(user).includes('admin');
    if (!allowed && owner) {
      const sc = await studentListScope(c.env, user);
      if (sc.all) allowed = true;
      else if (sc.sql) allowed = !!(await one(c.env.DB, `SELECT 1 AS ok FROM Student s LEFT JOIN ClassLevel cl ON cl.id = s.classId WHERE s.id = ? AND ${sc.sql}`, [owner.studentId, ...sc.params]));
    }
    // A file uploaded but not yet saved on a student: only roles that edit Before joining may preview it.
    if (!allowed && !owner) allowed = rolesOf(user).some((r) => ['admin', 'resident', 'priest', 'principal'].includes(r));
    if (!allowed) return c.json({ error: 'Not found' }, 404);
    const obj = await c.env.BUCKET.get(key);
    if (!obj) return c.json({ error: 'Not found' }, 404);
    const buf = new Uint8Array(await obj.arrayBuffer());
    const headers = new Headers();
    headers.set('Content-Type', sniffType(buf, obj.httpMetadata?.contentType));
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Cache-Control', 'private, no-store');
    headers.set('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
    return new Response(buf, { headers });
  });

  // ── One-time migration: pull external image URLs into R2 (admin only) ──
  // Rewrites NewsPost.imageUrl/localPath, Activity.imageUrl/localPath, and
  // seeds NewsImage/ActivityImage so detail galleries serve from R2.
  app.post('/api/admin/migrate-images', requireAuth(), requireRole('admin'), async (c) => {
    const out = { news: 0, newsImages: 0, activities: 0, activityImages: 0, skipped: 0 };
    const isExternal = (u) => u && typeof u === 'string' && /^https?:\/\//i.test(u);

    // NewsPost: migrate the single imageUrl/localPath; also seed NewsImage.
    const news = await all(c.env.DB, 'SELECT id, imageUrl, localPath FROM NewsPost');
    for (const n of news) {
      const src = n.localPath || n.imageUrl;
      const existing = await one(c.env.DB, 'SELECT COUNT(*) AS n FROM NewsImage WHERE newsId = ?', [n.id]);
      if (existing.n > 0) { out.skipped++; continue; }
      if (!isExternal(src)) continue;
      const r2 = await fetchToR2(c.env, src);
      if (!r2) continue;
      await run(c.env.DB, 'UPDATE NewsPost SET imageUrl = ?, localPath = ? WHERE id = ?', [r2, r2, n.id]);
      await run(c.env.DB, 'INSERT INTO NewsImage (id, newsId, fileUrl, "order") VALUES (?, ?, ?, 0)', [uuid(), n.id, r2]);
      out.news++; out.newsImages++;
    }

    // Activity: migrate imageUrl/localPath; also seed ActivityImage.
    const acts = await all(c.env.DB, 'SELECT id, imageUrl, localPath FROM Activity');
    for (const a of acts) {
      const src = a.localPath || a.imageUrl;
      const existing = await one(c.env.DB, 'SELECT COUNT(*) AS n FROM ActivityImage WHERE activityId = ?', [a.id]);
      if (existing.n > 0) { out.skipped++; continue; }
      if (!isExternal(src)) continue;
      const r2 = await fetchToR2(c.env, src);
      if (!r2) continue;
      await run(c.env.DB, 'UPDATE Activity SET imageUrl = ?, localPath = ? WHERE id = ?', [r2, r2, a.id]);
      await run(c.env.DB, 'INSERT INTO ActivityImage (id, activityId, fileUrl, "order") VALUES (?, ?, ?, 0)', [uuid(), a.id, r2]);
      out.activities++; out.activityImages++;
    }
    return c.json(out);
  });

  // ── Serve a file from R2 ──
  app.get('/uploads/:key', async (c) => {
    const obj = await c.env.BUCKET.get(c.req.param('key'));
    if (!obj) return c.text('Not found', 404);
    const headers = new Headers();
    obj.writeHttpMetadata(headers);
    headers.set('etag', obj.httpEtag);
    headers.set('Cache-Control', 'public, max-age=31536000');
    // Serve with the REAL type (fixes files stored before type sniffing, e.g. an
    // SVG uploaded as .png). Lock down active content: an SVG opened directly
    // must not run scripts.
    const buf = new Uint8Array(await obj.arrayBuffer());
    headers.set('Content-Type', sniffType(buf, headers.get('Content-Type')));
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
    return new Response(buf, { headers });
  });

  // ── Curriculum / Values / Formation: create WITH file (multipart) ──
  // Mirrors the JSON create routes but accepts an uploaded PDF.
  function docUpload(path, table, classLink, schoolLink, classCol, scCol, hasClasses) {
    app.post(`/api/${path}/upload`, requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
      const form = await c.req.formData();
      const file = form.get('file');
      const id = uuid();
      const data = { id, createdAt: nowIso(), title: form.get('title') || '', description: form.get('description') || null };
      if (form.get('language') !== null) data.language = form.get('language') || null;
      if (file && typeof file.stream === 'function') data.fileUrl = await putFile(c.env, file);
      await insert(c.env.DB, table, data);
      const schoolIds = JSON.parse(form.get('schoolIds') || '[]');
      const classIds = JSON.parse(form.get('classIds') || '[]');
      for (const sid of schoolIds) await run(c.env.DB, `INSERT OR IGNORE INTO ${schoolLink} (${scCol}, schoolId, status) VALUES (?, ?, 'expected')`, [id, sid]);
      if (hasClasses) for (const cid of classIds) await run(c.env.DB, `INSERT OR IGNORE INTO ${classLink} (${classCol}, classId) VALUES (?, ?)`, [id, cid]);
      return c.json(await one(c.env.DB, `SELECT * FROM ${table} WHERE id = ?`, [id]), 201);
    });
  }
  docUpload('curriculum-docs', 'Curriculum', 'CurriculumClass', 'CurriculumSchool', 'curriculumId', 'curriculumId', true);
  docUpload('values-classes', 'ValuesClass', 'ValuesClassClass', 'ValuesClassSchool', 'valuesClassId', 'valuesClassId', true);
  docUpload('formation', 'Formation', null, 'FormationSchool', null, 'formationId', false);

  // ── Morning Assembly: text OR file per section (multipart) ──
  const SECTIONS = ['openingPrayer', 'physicalExercise', 'radio', 'nationalAnthem', 'inspection', 'announcement'];
  app.post('/api/morning-assembly', requireAuth(), requireRole(...CAN_EDIT_CONTENT), async (c) => {
    const ct = c.req.header('content-type') || '';
    const id = uuid();
    const data = { id, createdAt: nowIso() };
    if (ct.includes('multipart/form-data')) {
      const form = await c.req.formData();
      data.schoolId = form.get('schoolId') || null;
      data.date = form.get('date') ? new Date(form.get('date')).toISOString().replace('T', ' ').slice(0, 19) : nowIso();
      for (const s of SECTIONS) {
        data[s] = form.get(s) || null;
        const f = form.get(`${s}File`);
        data[`${s}File`] = (f && typeof f.stream === 'function') ? await putFile(c.env, f) : null;
      }
    } else {
      const body = await c.req.json();
      data.schoolId = body.schoolId || null;
      data.date = body.date ? new Date(body.date).toISOString().replace('T', ' ').slice(0, 19) : nowIso();
      for (const s of SECTIONS) { data[s] = body[s] || null; data[`${s}File`] = body[`${s}File`] || null; }
    }
    await insert(c.env.DB, 'MorningAssembly', data);
    return c.json(await one(c.env.DB, 'SELECT * FROM MorningAssembly WHERE id = ?', [id]), 201);
  });
}
