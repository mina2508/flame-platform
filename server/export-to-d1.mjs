// Export all Neon (Postgres) data as SQLite-compatible INSERT statements for D1.
// Run from the server folder (uses its Prisma client + .env DATABASE_URL).
//   node export-to-d1.mjs
// Produces ../../flame-cloudflare/data.sql
import { PrismaClient } from '@prisma/client';
import { writeFileSync } from 'node:fs';

const prisma = new PrismaClient();

// Order matters: parents before children (FK order).
const PLAN = [
  ['User', () => prisma.user.findMany()],
  ['Country', () => prisma.country.findMany()],
  ['Residence', () => prisma.residence.findMany()],
  ['School', () => prisma.school.findMany()],
  ['Person', () => prisma.person.findMany()],
  ['ClassLevel', () => prisma.classLevel.findMany()],
  ['Student', () => prisma.student.findMany()],
  ['MedicalTeamMember', () => prisma.medicalTeamMember.findMany()],
  ['Curriculum', () => prisma.curriculum.findMany()],
  ['CurriculumClass', () => prisma.curriculumClass.findMany()],
  ['CurriculumSchool', () => prisma.curriculumSchool.findMany()],
  ['ValuesClass', () => prisma.valuesClass.findMany()],
  ['ValuesClassClass', () => prisma.valuesClassClass.findMany()],
  ['ValuesClassSchool', () => prisma.valuesClassSchool.findMany()],
  ['Formation', () => prisma.formation.findMany()],
  ['FormationSchool', () => prisma.formationSchool.findMany()],
  ['Mission', () => prisma.mission.findMany()],
  ['MissionCountry', () => prisma.missionCountry.findMany()],
  ['MissionSchool', () => prisma.missionSchool.findMany()],
  ['MissionPerson', () => prisma.missionPerson.findMany()],
  ['MissionMedical', () => prisma.missionMedical.findMany()],
  ['MorningAssembly', () => prisma.morningAssembly.findMany()],
  ['LogType', () => prisma.logType.findMany()],
  ['MissionLog', () => prisma.missionLog.findMany()],
  ['TaskRecord', () => prisma.taskRecord.findMany()],
  ['Activity', () => prisma.activity.findMany()],
  ['NewsPost', () => prisma.newsPost.findMany()],
  ['FormField', () => prisma.formField.findMany()],
  ['Application', () => prisma.application.findMany()],
  ['MiscEntry', () => prisma.miscEntry.findMany()],
];

// SQLite reserved words used as columns in our schema.
const QUOTE_COLS = new Set(['order', 'values']);

function sqlVal(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'boolean') return v ? '1' : '0';
  if (typeof v === 'number') return String(v);
  if (v instanceof Date) return `'${v.toISOString().replace('T', ' ').slice(0, 19)}'`;
  // string — escape single quotes
  return `'${String(v).replace(/'/g, "''")}'`;
}

function colName(c) { return QUOTE_COLS.has(c) ? `"${c}"` : c; }

// D1 manages its own transactions and rejects BEGIN/COMMIT/PRAGMA in batch
// files, so we emit plain INSERTs only, in FK-safe parent→child order.
const out = [];
const counts = {};

for (const [table, fetch] of PLAN) {
  const rows = await fetch();
  counts[table] = rows.length;
  for (const row of rows) {
    const cols = Object.keys(row);
    const names = cols.map(colName).join(', ');
    const vals = cols.map(c => sqlVal(row[c])).join(', ');
    out.push(`INSERT INTO ${table} (${names}) VALUES (${vals});`);
  }
}

writeFileSync('../../flame-cloudflare/data.sql', out.join('\n'), 'utf8');
console.log('Row counts:', JSON.stringify(counts, null, 2));
console.log('Total statements:', out.length - 4);
await prisma.$disconnect();
