// ─────────────────────────────────────────────────────────────────────────
// AI news drafts from logs (FLAME Requirements v1 §11). Saving an Activity,
// Values or Formation submission creates a NEWS DRAFT linked to the log.
// An AI model writes the title + caption from the form's TEXT fields only
// (never photos or student names), in the country's language, matching past
// posts' tone. If the AI is unavailable, a TEMPLATE is used. Drafts are never
// auto-published — a human reviews and publishes.
//
// Provider-swappable: default Google Gemini (free tier). Set GEMINI_API_KEY to
// enable; without it, the template fallback is used (feature still works).
// ─────────────────────────────────────────────────────────────────────────
import { all, one, insert, uuid, nowIso } from './db.js';

// Build the safe prompt text from a submission (text fields only).
function factsFor(formType, sub, extra) {
  const parts = [];
  if (extra.schoolName) parts.push(`School: ${extra.schoolName}`);
  if (extra.countryName) parts.push(`Country: ${extra.countryName}`);
  if (sub.title) parts.push(`Title: ${sub.title}`);
  if (sub.topic) parts.push(`Topic: ${sub.topic}`);
  if (extra.valueLabel) parts.push(`Value: ${extra.valueLabel}`);
  if (sub.presenter) parts.push(`Presenter: ${sub.presenter}`);
  if (sub.description) parts.push(`Description: ${sub.description}`);
  if (extra.className) parts.push(`Class: ${extra.className}`);
  if (sub.numAttended != null) parts.push(`Attendance: ${sub.numAttended}`);
  if (sub.sessionDate) parts.push(`Date: ${String(sub.sessionDate).slice(0, 10)}`);
  return parts.join('\n');
}

// Template fallback (requirements §11.3): e.g.
// "Values class on Honesty at St Peter – Ghana".
function templateDraft(formType, sub, extra) {
  // Avoid "St Peter - Ghana – Ghana" when the school name already has the country.
  const sn = extra.schoolName || '';
  const includesCountry = extra.countryName && sn.toLowerCase().includes(String(extra.countryName).toLowerCase());
  const place = includesCountry ? sn : [sn, extra.countryName].filter(Boolean).join(' – ');
  let title;
  if (formType === 'values') title = `Values class on ${extra.valueLabel || 'character'} at ${place}`;
  else if (formType === 'formation') title = `Formation session${sub.topic ? ` on ${sub.topic}` : ''} at ${place}`;
  else title = `${sub.title || 'Activity'} at ${place}`;
  const body = [
    sub.description || sub.topic || '',
    sub.presenter ? `Led by ${sub.presenter}.` : '',
    sub.numAttended != null ? `${sub.numAttended} attended.` : '',
    extra.className ? `Class: ${extra.className}.` : '',
  ].filter(Boolean).join(' ');
  return { title, body: body || title };
}

// Call Gemini to write {title, body}. Returns null on any failure → caller
// falls back to the template.
async function geminiDraft(env, facts, language) {
  if (!env.GEMINI_API_KEY) return null;
  const lang = language === 'fr' ? 'French' : 'English';
  const prompt = `You are writing a short, warm news post for a Coptic educational-missions organisation (FLAME). Using ONLY these facts, write a news TITLE (max 10 words) and a CAPTION (2-3 sentences), in ${lang}. Do not invent names or details. Do not mention individual students. Return strict JSON: {"title":"...","body":"..."}.\n\nFacts:\n${facts}`;
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${env.GEMINI_API_KEY}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.7, maxOutputTokens: 300 } }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const m = /\{[\s\S]*\}/.exec(text);
    if (!m) return null;
    const obj = JSON.parse(m[0]);
    if (obj.title && obj.body) return { title: String(obj.title), body: String(obj.body) };
    return null;
  } catch { return null; }
}

// Create a NEWS DRAFT for a submission. Idempotent per submission (one draft).
export async function createNewsDraftFromSubmission(env, submissionId) {
  const sub = await one(env.DB, 'SELECT * FROM FormSubmission WHERE id = ?', [submissionId]);
  if (!sub) return null;
  if (!['activity', 'values', 'formation'].includes(sub.formType)) return null; // §11.1

  const existing = await one(env.DB, "SELECT id FROM NewsPost WHERE sourceType = 'submission' AND sourceId = ?", [submissionId]);
  if (existing) return existing.id;

  const school = sub.schoolId ? await one(env.DB, 'SELECT id, name, countryId FROM School WHERE id = ?', [sub.schoolId]) : null;
  const country = school?.countryId ? await one(env.DB, 'SELECT name FROM Country WHERE id = ?', [school.countryId]) : null;
  const value = sub.valueId ? await one(env.DB, 'SELECT label FROM ValueOption WHERE id = ?', [sub.valueId]) : null;
  const klass = sub.classId ? await one(env.DB, 'SELECT name FROM ClassLevel WHERE id = ?', [sub.classId]) : null;
  const extra = { schoolName: school?.name, countryName: country?.name, valueLabel: value?.label, className: klass?.name };
  // Country language comes in the i18n slice; default English for now.
  const language = 'en';

  const facts = factsFor(sub.formType, sub, extra);
  const draft = (await geminiDraft(env, facts, language)) || templateDraft(sub.formType, sub, extra);

  // Copy the submission's photos into the draft as its image(s).
  const photos = await all(env.DB, 'SELECT fileUrl FROM FormPhoto WHERE submissionId = ?', [submissionId]);
  const id = uuid();
  await insert(env.DB, 'NewsPost', {
    id, title: draft.title, body: draft.body, postDate: nowIso(),
    imageUrl: photos[0]?.fileUrl || null, localPath: photos[0]?.fileUrl || null,
    country: school?.countryId || null, language,
    status: 'draft', sourceType: 'submission', sourceId: submissionId, createdAt: nowIso(),
  });
  // Mirror all photos into NewsImage so the draft has the full gallery.
  for (let i = 0; i < photos.length; i++) {
    await env.DB.prepare('INSERT INTO NewsImage (id, newsId, fileUrl, "order") VALUES (?, ?, ?, ?)').bind(uuid(), id, photos[i].fileUrl, i).run();
  }
  return id;
}
