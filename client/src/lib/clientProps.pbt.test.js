// Client-side property tests for platform-enhancements-v2 Properties 2, 3, 4,
// 33, 34, 36 — the pure-logic helpers that live only in the client and have no
// API-side equivalent. Run with Node's built-in runner from flame-platform/client:
//   node --test src/lib/clientProps.pbt.test.js
//
// These helpers are framework-free, so they import cleanly under node:test.
// We generate >=200 randomized inputs per property with a seeded PRNG (no
// fast-check dependency required in the client package).
import test from 'node:test';
import assert from 'node:assert/strict';

import { buildWhatsAppUrl, toBirthdayRow, NO_SCHOOL_LABEL } from './birthdayRow.js';
import { thisWeekRange, thisMonthRange } from './dateRanges.js';
import { shouldShowOptionalMarker, isRequired } from '../components/ui/fieldMarker.js';
import { adminAreasFor } from './adminSections.js';
import { can } from './permissions.js';

// ── tiny seeded PRNG so runs are deterministic ──
let seed = 1234567;
function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
function pick(arr) { return arr[Math.floor(rnd() * arr.length)]; }
function randDigits(n) { let s = ''; for (let i = 0; i < n; i++) s += Math.floor(rnd() * 10); return s; }
const RUNS = 200;

// ── Property 4: WhatsApp link builder is well-formed (Req 2.4) ──
test('Property 4: buildWhatsAppUrl -> https://wa.me/<digits only>', () => {
  for (let i = 0; i < RUNS; i++) {
    const raw = randDigits(1 + Math.floor(rnd() * 14));
    const decorated = `+${raw.slice(0, 3)} (${raw.slice(3, 6)}) ${raw.slice(6)}`;
    const url = buildWhatsAppUrl(decorated);
    assert.equal(url, `https://wa.me/${raw}`);
    assert.match(url, /^https:\/\/wa\.me\/\d+$/);
  }
  // No digits -> null.
  assert.equal(buildWhatsAppUrl(''), null);
  assert.equal(buildWhatsAppUrl('   '), null);
  assert.equal(buildWhatsAppUrl(null), null);
});

// ── Property 2: birthday row shows country/school when present, else an
//    explicit absence indicator (Req 2.1, 2.2) ──
test('Property 2: country/school present -> shown; school absent -> NO_SCHOOL_LABEL', () => {
  for (let i = 0; i < RUNS; i++) {
    const hasCountry = rnd() < 0.5;
    const hasSchool = rnd() < 0.5;
    const person = {
      name: 'P' + i,
      country: hasCountry ? 'Ghana' : pick(['', null, undefined]),
      school: hasSchool ? { name: 'St Peter' } : pick(['', null, undefined]),
    };
    const row = toBirthdayRow(person, ['admin']);
    assert.equal(row.hasCountry, hasCountry);
    assert.equal(row.hasSchool, hasSchool);
    if (hasSchool) assert.equal(row.schoolLabel, 'St Peter');
    else assert.equal(row.schoolLabel, NO_SCHOOL_LABEL); // never blank/broken
  }
});

// ── Property 3: WhatsApp CTA shown iff phone available AND role permits contact
//    (Req 2.3, 2.5, 2.6) ──
test('Property 3: showWhatsApp === (phoneAvailable && rolePermitsContact)', () => {
  const rolesByPermit = { yes: ['admin'], no: ['teacher'] };
  for (let i = 0; i < RUNS; i++) {
    const phoneAvailable = rnd() < 0.5;
    const permit = rnd() < 0.5;
    const phone = phoneAvailable ? '+233' + randDigits(8) : pick(['', '   ', null]);
    const role = permit ? rolesByPermit.yes : rolesByPermit.no;
    const row = toBirthdayRow({ name: 'x', phone }, role);
    assert.equal(row.showWhatsApp, phoneAvailable && permit);
    if (row.showWhatsApp) assert.match(row.whatsAppUrl, /^https:\/\/wa\.me\/\d+$/);
    else assert.equal(row.whatsAppUrl, null);
  }
});

// ── Property 36: quick-filter ranges always contain their reference date ──
test('Property 36: thisWeekRange/thisMonthRange contain the reference date', () => {
  for (let i = 0; i < RUNS; i++) {
    const y = 2020 + Math.floor(rnd() * 12);
    const m = Math.floor(rnd() * 12);
    const d = 1 + Math.floor(rnd() * 28);
    const ref = new Date(y, m, d);
    const refYmd = `${ref.getFullYear()}-${String(ref.getMonth() + 1).padStart(2, '0')}-${String(ref.getDate()).padStart(2, '0')}`;

    const wk = thisWeekRange(ref);
    assert.ok(wk.from <= refYmd && refYmd <= wk.to, `week ${wk.from}..${wk.to} must contain ${refYmd}`);

    const mo = thisMonthRange(ref);
    assert.ok(mo.from <= refYmd && refYmd <= mo.to, `month ${mo.from}..${mo.to} must contain ${refYmd}`);
    assert.ok(mo.from.endsWith('-01'), 'month range starts on day 01');
  }
});

// ── Property 33: optional-field marker shown iff NOT required ──
test('Property 33: shouldShowOptionalMarker === !isRequired', () => {
  const samples = [true, false, undefined, null, 0, 1, 'true', 'false', 'required', 'yes', 'no', '', 2, -1];
  for (const s of samples) {
    assert.equal(shouldShowOptionalMarker(s), !isRequired(s));
  }
});

// ── Property 34: reports live inside each area as a "Reports" sub-group.
//    A "Reports" group appears iff it has >=1 permitted report section, and
//    the school grade/attendance reports show iff the role may view reports
//    (viewAttendance or seeReports) (Req 17.3/17.4) ──
test('Property 34: reports area appears iff >=1 report permission passes', () => {
  const ALL = ['admin', 'viewer', 'team_member', 'resident', 'priest', 'principal', 'teacher', 'content_editor', 'reviewer', 'form_manager'];
  const reportIds = (roles) => adminAreasFor(roles).areas
    .flatMap((a) => a.groups.filter((g) => g.name === 'Reports').flatMap((g) => g.sections.map((s) => s.id)));
  for (let i = 0; i < 200; i++) {
    const roles = ALL.filter(() => rnd() < 0.3);
    const { areas } = adminAreasFor(roles);
    for (const a of areas) {
      for (const g of a.groups) assert.ok(g.sections.length >= 1, 'no empty sub-groups');
    }
    const canReports = can(roles, 'viewAttendance') || can(roles, 'seeReports');
    assert.equal(reportIds(roles).includes('gradereport'), canReports, `gradereport for ${roles}`);
    assert.equal(reportIds(roles).includes('attreport'), canReports, `attreport for ${roles}`);
  }
  assert.ok(reportIds(['admin']).includes('gradereport'));
  assert.equal(reportIds([]).length, 0);
});
