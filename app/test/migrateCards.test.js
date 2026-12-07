// Tests for app/migrate-cards.js against BACKLOG_STANDARD 1.3.0.
// Every test runs on a throwaway fixture backlog in the OS temp folder, never on a real repo.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inferType, migrateData, migrateProject, parseFrontMatter } from '../migrate-cards.js';

let passed = 0;
let failed = 0;

function runTest(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { passed++; console.log(`PASS ${name}`); })
    .catch((error) => {
      failed++;
      console.error(`FAIL ${name}`);
      console.error(error);
      process.exitCode = 1;
    });
}

function makeFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-tools-migrate-'));
  const projectPath = path.join(dir, 'project');
  for (const folder of ['active', 'completed', 'deferred', 'archived']) {
    fs.mkdirSync(path.join(projectPath, 'backlog', folder), { recursive: true });
  }
  return projectPath;
}

function card(fields, body = '\n# Card\n\n## Summary\nFixture.\n') {
  const lines = ['---'];
  for (const [k, v] of Object.entries(fields)) lines.push(`${k}: ${v}`);
  lines.push('---');
  return `${lines.join('\n')}\n${body}`;
}

function writeCard(projectPath, folder, name, fields, body) {
  const p = path.join(projectPath, 'backlog', folder, name);
  fs.writeFileSync(p, fields === null ? body : card(fields, body), 'utf8');
  return p;
}

function readCard(projectPath, folder, name) {
  return parseFrontMatter(fs.readFileSync(path.join(projectPath, 'backlog', folder, name), 'utf8')).data;
}

const exists = (projectPath, folder, name) => fs.existsSync(path.join(projectPath, 'backlog', folder, name));

// ── Status mapping (BACKLOG_STANDARD 1.3.0, Legacy Status Mapping) ──────────

await runTest('Deferred becomes Inbox + tag deferred and moves deferred/ -> active/', async () => {
  const p = makeFixture();
  writeCard(p, 'deferred', 'FEAT-0001-x.md', { id: 'FEAT-0001', type: 'Feature', title: 'X', status: 'Deferred', tags: '[]' });
  const r = await migrateProject(p);
  assert.equal(exists(p, 'deferred', 'FEAT-0001-x.md'), false);
  const d = readCard(p, 'active', 'FEAT-0001-x.md');
  assert.equal(d.status, 'Inbox');
  assert.deepEqual(d.tags, ['deferred']);
  assert.equal(r.moved, 1);
});

await runTest('Developed becomes Review', async () => {
  const p = makeFixture();
  writeCard(p, 'active', 'SEC-0039-x.md', { id: 'SEC-0039', type: 'Security', title: 'X', status: 'Developed', tags: '[]' });
  const r = await migrateProject(p);
  assert.equal(readCard(p, 'active', 'SEC-0039-x.md').status, 'Review');
  assert.equal(r.needsTriage.length, 0);
});

await runTest('Dispatched becomes In Progress', async () => {
  const p = makeFixture();
  writeCard(p, 'active', 'FEAT-0002-x.md', { id: 'FEAT-0002', type: 'Feature', title: 'X', status: 'Dispatched', tags: '[]' });
  await migrateProject(p);
  assert.equal(readCard(p, 'active', 'FEAT-0002-x.md').status, 'In Progress');
});

await runTest('Dispatched with a developed date (delivery evidence) becomes Review', async () => {
  const p = makeFixture();
  writeCard(p, 'active', 'FEAT-0003-x.md', { id: 'FEAT-0003', type: 'Feature', title: 'X', status: 'Dispatched', developed: '2026-10-01', tags: '[]' });
  await migrateProject(p);
  assert.equal(readCard(p, 'active', 'FEAT-0003-x.md').status, 'Review');
});

await runTest('legacy status matching ignores case and surrounding spaces', () => {
  assert.equal(migrateData({ id: 'BUG-0001', status: 'developed ' }).updated.status, 'Review');
  assert.equal(migrateData({ id: 'BUG-0001', status: 'ready to release' }).updated.status, 'Review');
});

await runTest('Blocked becomes Inbox, keeps tag blocked and blocked_by', async () => {
  const p = makeFixture();
  writeCard(p, 'active', 'BUG-0004-x.md', { id: 'BUG-0004', type: 'Bug', title: 'X', status: 'Blocked', tags: '[ui]', blocked_by: '[FEAT-0001]' });
  await migrateProject(p);
  const d = readCard(p, 'active', 'BUG-0004-x.md');
  assert.equal(d.status, 'Inbox');
  assert.deepEqual(d.tags, ['ui', 'blocked']);
  assert.deepEqual(d.blocked_by, ['FEAT-0001']);
});

await runTest('condition tag is not duplicated when already present', () => {
  const { updated } = migrateData({ id: 'BUG-0005', status: 'Blocked', tags: ['blocked'] });
  assert.deepEqual(updated.tags, ['blocked']);
});

await runTest('older legacy values still map (Backlog, Needs Validation, Ready to Release)', () => {
  assert.equal(migrateData({ id: 'A-1', status: 'Backlog' }).updated.status, 'Inbox');
  assert.equal(migrateData({ id: 'A-1', status: 'Needs Validation' }).updated.status, 'Review');
  assert.equal(migrateData({ id: 'A-1', status: 'Ready to Release' }).updated.status, 'Review');
});

await runTest('current statuses and Archived pass through unchanged', () => {
  for (const s of ['Inbox', 'Ready', 'In Progress', 'Review', 'Done', 'Archived']) {
    assert.equal(migrateData({ id: 'A-1', status: s }).updated.status, s);
  }
});

await runTest('unknown status is not demoted: card left untouched and reported for triage', async () => {
  const p = makeFixture();
  const file = writeCard(p, 'active', 'FEAT-0006-x.md', { id: 'FEAT-0006', type: 'Feature', title: 'X', status: 'Parked', tags: '[]' });
  const before = fs.readFileSync(file, 'utf8');
  const r = await migrateProject(p);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.equal(r.needsTriage.length, 1);
  assert.match(r.needsTriage[0], /FEAT-0006.*Parked/);
});

// ── Prefix -> type (BACKLOG_STANDARD 1.3.0, Item Types And Prefixes) ────────

await runTest('TEST prefix infers type Task, not Spike', () => {
  assert.equal(inferType('TEST'), 'Task');
});

await runTest('missing type is inferred from the id prefix when no prefix field exists', () => {
  assert.equal(migrateData({ id: 'TEST-0007', status: 'Inbox' }).updated.type, 'Task');
  assert.equal(migrateData({ id: 'ARCH-0008', status: 'Inbox' }).updated.type, 'Refactor');
  assert.equal(migrateData({ id: 'UX-0009', status: 'Inbox' }).updated.type, 'Enhancement');
});

await runTest('standard prefixes map to their types', () => {
  const expected = { FEAT: 'Feature', BUG: 'Bug', ENH: 'Enhancement', REFA: 'Refactor', DOC: 'Documentation', SPIKE: 'Spike', SEC: 'Security', TASK: 'Task', API: 'Task', DATA: 'Task', OPS: 'Task', PERF: 'Task', RISK: 'Task', AI: 'Task', REQ: 'Task', PM: 'Task', REL: 'Task', ARCH: 'Refactor', UX: 'Enhancement', UI: 'Enhancement' };
  for (const [prefix, type] of Object.entries(expected)) assert.equal(inferType(prefix), type, prefix);
});

// ── Fields ────────────────────────────────────────────────────────────────

await runTest('does not add fields outside the standard (sprint, blocks, defer_reason)', () => {
  const { updated } = migrateData({ id: 'FEAT-0010', status: 'Inbox' });
  for (const f of ['sprint', 'blocks', 'defer_reason']) assert.equal(Object.hasOwn(updated, f), false, f);
  assert.deepEqual(updated.tags, []);
  assert.deepEqual(updated.blocked_by, []);
});

// ── Non-card files and safety ─────────────────────────────────────────────

await runTest('non-card files are reported, not silently skipped, and left untouched', async () => {
  const p = makeFixture();
  const plan = writeCard(p, 'active', 'TEST-PLAN-voice.md', null, '# Test plan\n\nNo front matter here.\n');
  writeCard(p, 'active', 'notes.md', { title: 'Has front matter but no id' });
  fs.writeFileSync(path.join(p, 'backlog', 'active', 'screenshot.png'), 'x');
  const r = await migrateProject(p);
  assert.equal(r.notCards.length, 3);
  assert.ok(r.notCards.some((l) => /TEST-PLAN-voice\.md.*no front matter/.test(l)));
  assert.ok(r.notCards.some((l) => /notes\.md.*no id/.test(l)));
  assert.ok(r.notCards.some((l) => /screenshot\.png.*not markdown/.test(l)));
  assert.equal(fs.readFileSync(plan, 'utf8'), '# Test plan\n\nNo front matter here.\n');
});

await runTest('dry run reports changes but writes nothing', async () => {
  const p = makeFixture();
  const file = writeCard(p, 'deferred', 'FEAT-0011-x.md', { id: 'FEAT-0011', type: 'Feature', title: 'X', status: 'Deferred', tags: '[]' });
  const before = fs.readFileSync(file, 'utf8');
  const r = await migrateProject(p, { dryRun: true });
  assert.equal(r.moved, 1);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.equal(exists(p, 'active', 'FEAT-0011-x.md'), false);
});

await runTest('a move never overwrites an existing file at the destination', async () => {
  const p = makeFixture();
  writeCard(p, 'deferred', 'FEAT-0012-x.md', { id: 'FEAT-0012', type: 'Feature', title: 'X', status: 'Deferred', tags: '[]' });
  writeCard(p, 'active', 'FEAT-0012-x.md', { id: 'FEAT-0012', type: 'Feature', title: 'Other', status: 'Inbox', tags: '[]' });
  const r = await migrateProject(p);
  // The active/ card may get its own field normalization, but must not be replaced by the deferred one.
  assert.equal(readCard(p, 'active', 'FEAT-0012-x.md').title, 'Other');
  assert.equal(readCard(p, 'deferred', 'FEAT-0012-x.md').status, 'Deferred');
  assert.equal(exists(p, 'deferred', 'FEAT-0012-x.md'), true);
  assert.equal(r.conflicts.length, 1);
});

console.log(`\n${passed} passed, ${failed} failed`);
