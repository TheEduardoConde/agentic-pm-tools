import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  applyValidationFix,
  createBacklogItem,
  createRelease,
  deleteBacklogItem,
  dispatchRelease,
  getReleases,
  getNextSequenceNumber,
  normalizeStatus,
  parseBodySections,
  parseFrontMatter,
  prefixFromType,
  readBacklogItems,
  slugifyTitle,
  typeFromPrefix,
  updateBacklogItem,
  validateBacklog,
} from '../server.js';

function runTest(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => console.log(`PASS ${name}`))
    .catch((error) => {
      console.error(`FAIL ${name}`);
      console.error(error);
      process.exitCode = 1;
    });
}

function makeProjectFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-tools-'));
  const projectPath = path.join(dir, 'project');
  for (const folder of ['active', 'completed', 'deferred', 'archived']) {
    fs.mkdirSync(path.join(projectPath, 'backlog', folder), { recursive: true });
  }
  return { dir, projectPath };
}

// ── Parsing ──────────────────────────────────────────────────────────────────

await runTest('parseFrontMatter extracts scalar fields', () => {
  const parsed = parseFrontMatter(`---
id: FEAT-0001
title: Sample item
status: Inbox
priority: Medium
---

# Body
`);
  assert.equal(parsed.data.id, 'FEAT-0001');
  assert.equal(parsed.data.title, 'Sample item');
  assert.equal(parsed.data.status, 'Inbox');
  assert.equal(parsed.data.priority, 'Medium');
  assert.ok(parsed.body.includes('# Body'));
});

await runTest('parseFrontMatter handles array fields', () => {
  const parsed = parseFrontMatter(`---
id: FEAT-0002
tags: [alpha, beta]
blocked_by: [BUG-0001]
---
`);
  assert.deepEqual(parsed.data.tags, ['alpha', 'beta']);
  assert.deepEqual(parsed.data.blocked_by, ['BUG-0001']);
});

await runTest('parseBodySections extracts known sections', () => {
  const parsed = parseBodySections(`## Summary

Short summary.

## Acceptance Criteria

- [ ] First criterion
- [ ] Second criterion

## Implementation Notes

Some hints.
`);
  assert.equal(parsed.sections.Summary.content, 'Short summary.');
  assert.ok(parsed.sections['Acceptance Criteria'].content.includes('First criterion'));
  assert.equal(parsed.sections['Implementation Notes'].content, 'Some hints.');
});

await runTest('parseBodySections preserves unknown custom sections in otherSections', () => {
  const parsed = parseBodySections(`## Summary

Known.

## Custom Notes

- Keep this.
`);
  assert.equal(parsed.sections.Summary.content, 'Known.');
  assert.equal(parsed.otherSections.length, 1);
  assert.equal(parsed.otherSections[0].title, 'Custom Notes');
});

// ── Utilities ─────────────────────────────────────────────────────────────────

await runTest('slugifyTitle creates safe filenames', () => {
  assert.equal(slugifyTitle('Add PM Tools: Create Item!'), 'add-pm-tools-create-item');
  assert.equal(slugifyTitle('../escape path'), 'escape-path');
  assert.equal(slugifyTitle(''), 'untitled');
});

await runTest('prefixFromType and typeFromPrefix round-trip', () => {
  assert.equal(prefixFromType('Feature'), 'FEAT');
  assert.equal(prefixFromType('Bug'), 'BUG');
  assert.equal(prefixFromType('Task'), 'TASK');
  assert.equal(typeFromPrefix('BUG'), 'Bug');
  assert.equal(typeFromPrefix('UNKNOWN'), 'Unknown');
});

await runTest('getNextSequenceNumber scans all backlog folders globally', async () => {
  const { dir, projectPath } = makeProjectFixture();
  fs.writeFileSync(path.join(projectPath, 'backlog', 'active', 'FEAT-0203-alpha.md'), `---
id: FEAT-0203
title: Alpha
---
`, 'utf8');
  fs.writeFileSync(path.join(projectPath, 'backlog', 'completed', 'BUG-0204-beta.md'), `---
id: BUG-0204
title: Beta
---
`, 'utf8');
  assert.equal(await getNextSequenceNumber(projectPath), 205);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ── CRUD ──────────────────────────────────────────────────────────────────────

await runTest('createBacklogItem requires type and title', async () => {
  const { dir, projectPath } = makeProjectFixture();
  const result = await createBacklogItem({}, projectPath);
  assert.ok(result.error);
  assert.equal(result.statusCode, 400);
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('createBacklogItem requires summary and acceptanceCriteria', async () => {
  const { dir, projectPath } = makeProjectFixture();
  const result = await createBacklogItem({ type: 'Feature', title: 'No summary' }, projectPath);
  assert.ok(result.error);
  assert.equal(result.statusCode, 400);
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('createBacklogItem creates valid markdown with new schema', async () => {
  const { dir, projectPath } = makeProjectFixture();
  const result = await createBacklogItem({
    type: 'Feature',
    title: 'Add CSV export',
    priority: 'High',
    effort: 'M',
    tags: ['export', 'csv'],
    summary: 'Users need CSV export.',
    acceptanceCriteria: 'Data exports correctly\nFile downloads properly',
  }, projectPath);

  assert.ok(!result.error, result.error);
  assert.equal(result.id, 'FEAT-0000');
  const filePath = path.join(projectPath, result.filePath);
  assert.ok(fs.existsSync(filePath));
  const md = fs.readFileSync(filePath, 'utf8');
  assert.ok(md.includes('id: FEAT-0000'));
  assert.ok(md.includes('type: Feature'));
  assert.ok(md.includes('status: Inbox'));
  assert.ok(md.includes('priority: High'));
  assert.ok(md.includes('effort: M'));
  assert.ok(md.includes('- [ ] Data exports correctly'));
  assert.ok(md.includes('- [ ] File downloads properly'));
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('createBacklogItem places item in active/ folder', async () => {
  const { dir, projectPath } = makeProjectFixture();
  const result = await createBacklogItem({
    type: 'Bug',
    title: 'Fix login crash',
    summary: 'App crashes on login.',
    acceptanceCriteria: 'Login works',
  }, projectPath);
  assert.ok(result.filePath.startsWith('backlog/active/'));
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('updateBacklogItem changes title and status', async () => {
  const { dir, projectPath } = makeProjectFixture();
  await createBacklogItem({
    type: 'Task',
    title: 'Original title',
    summary: 'Summary.',
    acceptanceCriteria: 'Criterion',
  }, projectPath);

  const result = await updateBacklogItem('TASK-0000', {
    title: 'Updated title',
    status: 'Ready',
    priority: 'High',
    effort: 'S',
    summary: 'New summary.',
    acceptanceCriteria: '- [ ] New criterion',
  }, projectPath);

  assert.ok(!result.error, result.error);
  assert.equal(result.item.title, 'Updated title');
  assert.equal(result.item.status, 'Ready');
  assert.equal(result.item.priority, 'High');
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('updateBacklogItem moves item to completed/ when status becomes Done', async () => {
  const { dir, projectPath } = makeProjectFixture();
  await createBacklogItem({
    type: 'Bug',
    title: 'Fix me',
    summary: 'Summary.',
    acceptanceCriteria: 'Fixed',
  }, projectPath);

  const result = await updateBacklogItem('BUG-0000', {
    title: 'Fix me',
    status: 'Done',
    summary: 'Summary.',
    acceptanceCriteria: 'Fixed',
  }, projectPath);

  assert.ok(!result.error, result.error);
  assert.equal(result.item.folder, 'completed');
  assert.ok(fs.existsSync(path.join(projectPath, 'backlog', 'completed', 'BUG-0000-fix-me.md')));
  assert.ok(!fs.existsSync(path.join(projectPath, 'backlog', 'active', 'BUG-0000-fix-me.md')));
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('updateBacklogItem maps legacy status Backlog → Inbox on read, saves as Inbox', async () => {
  const { dir, projectPath } = makeProjectFixture();
  // Write a file with old-style status
  fs.writeFileSync(path.join(projectPath, 'backlog', 'active', 'FEAT-0050-legacy.md'), `---
id: FEAT-0050
title: Legacy item
status: Backlog
priority: Medium
effort: S
tags: []
blocked_by: []
created: 2025-01-01
updated: 2025-01-01
---

## Summary

Old item.

## Acceptance Criteria

- [ ] Works
`, 'utf8');

  const items = await readBacklogItems(projectPath);
  const item = items.items.find((i) => i.id === 'FEAT-0050');
  assert.equal(item.status, 'Inbox', 'Legacy Backlog status should map to Inbox');
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('deleteBacklogItem removes the file', async () => {
  const { dir, projectPath } = makeProjectFixture();
  await createBacklogItem({
    type: 'Task',
    title: 'Delete me',
    summary: 'Summary.',
    acceptanceCriteria: 'Deleted',
  }, projectPath);

  const result = await deleteBacklogItem('TASK-0000', projectPath);
  assert.ok(!result.error, result.error);
  assert.ok(!fs.existsSync(path.join(projectPath, 'backlog', 'active', 'TASK-0000-delete-me.md')));
  fs.rmSync(dir, { recursive: true, force: true });
});

// ── Releases ──────────────────────────────────────────────────────────────────

await runTest('createRelease requires a title', async () => {
  const { dir, projectPath } = makeProjectFixture();
  const result = await createRelease({}, projectPath);
  assert.ok(result.error);
  assert.equal(result.statusCode, 400);
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('createRelease writes a release file and returns id', async () => {
  const { dir, projectPath } = makeProjectFixture();
  const result = await createRelease({ title: 'First release', items: [] }, projectPath);
  assert.ok(!result.error, result.error);
  assert.ok(result.release.id.startsWith('REL-'));
  const releasesPath = path.join(projectPath, 'backlog', 'releases');
  assert.ok(fs.existsSync(path.join(releasesPath, `${result.release.id}.md`)));
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('getReleases lists created releases', async () => {
  const { dir, projectPath } = makeProjectFixture();
  await createRelease({ title: 'Release A', items: [] }, projectPath);
  await createRelease({ title: 'Release B', items: [] }, projectPath);
  const releases = await getReleases(projectPath);
  assert.equal(releases.length, 2);
  assert.ok(releases.some((r) => r.title === 'Release A'));
  assert.ok(releases.some((r) => r.title === 'Release B'));
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('dispatchRelease generates work package and marks items In Progress', async () => {
  const { dir, projectPath } = makeProjectFixture();
  await createBacklogItem({
    type: 'Feature',
    title: 'Export data',
    summary: 'Users need export.',
    acceptanceCriteria: 'CSV file downloads',
  }, projectPath);
  const relResult = await createRelease({ title: 'Sprint 1', items: ['FEAT-0000'] }, projectPath);
  const releaseId = relResult.release.id;

  const dispatch = await dispatchRelease(releaseId, projectPath);
  assert.ok(!dispatch.error, dispatch.error);
  assert.ok(dispatch.workPackage.includes('FEAT-0000'));
  assert.ok(dispatch.workPackage.includes('Export data'));
  assert.ok(dispatch.workPackage.includes('CSV file downloads'));

  // Check items marked In Progress
  const backlog = await readBacklogItems(projectPath);
  const item = backlog.items.find((i) => i.id === 'FEAT-0000');
  assert.equal(item.status, 'In Progress');

  // Check release file updated to Dispatched
  const releases = await getReleases(projectPath);
  const rel = releases.find((r) => r.id === releaseId);
  assert.equal(rel.status, 'Dispatched');

  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('dispatchRelease fails if no items', async () => {
  const { dir, projectPath } = makeProjectFixture();
  const relResult = await createRelease({ title: 'Empty release', items: [] }, projectPath);
  const dispatch = await dispatchRelease(relResult.release.id, projectPath);
  assert.ok(dispatch.error);
  assert.equal(dispatch.statusCode, 400);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ── Status map (BACKLOG_STANDARD 1.3.0) ─────────────────────────────────────────

function writeCard(projectPath, folder, fileName, frontMatter) {
  const filePath = path.join(projectPath, 'backlog', folder, fileName);
  const lines = Object.entries(frontMatter).map(([k, v]) => `${k}: ${v}`);
  fs.writeFileSync(filePath, `---\n${lines.join('\n')}\n---\n\n## Summary\n\nSomething.\n\n## Acceptance Criteria\n\n- [ ] Works\n`, 'utf8');
  return filePath;
}

await runTest('normalizeStatus follows the standard: current, legacy, Archived, blank', () => {
  const cases = [
    ['Inbox', 'Inbox'], ['Ready', 'Ready'], ['In Progress', 'In Progress'], ['Review', 'Review'], ['Done', 'Done'],
    ['in progress', 'In Progress'], ['  review ', 'Review'],
    ['Archived', 'Archived'], ['', 'Inbox'], [undefined, 'Inbox'],
    ['Backlog', 'Inbox'], ['Needs Validation', 'Review'], ['needs   validation', 'Review'], ['Ready to Release', 'Review'],
    ['Developed', 'Review'], ['Dispatched', 'In Progress'],
  ];
  for (const [raw, expected] of cases) {
    const result = normalizeStatus(raw);
    assert.equal(result.status, expected, `"${raw}" should read as ${expected}`);
    assert.equal(result.known, true, `"${raw}" is a known status`);
  }
  assert.deepEqual(normalizeStatus('Blocked'), { status: 'Inbox', known: true, tag: 'blocked' });
  assert.deepEqual(normalizeStatus('Deferred'), { status: 'Inbox', known: true, tag: 'deferred' });
  assert.equal(normalizeStatus('Dispatched', { developed: '2026-11-01' }).status, 'Review', 'a developed date is delivery evidence');
  assert.equal(normalizeStatus('Dispatched', { developed: '' }).status, 'In Progress');
});

await runTest('normalizeStatus leaves an unknown status as written and marks it unknown', () => {
  assert.deepEqual(normalizeStatus('Parked'), { status: 'Parked', known: false });
  assert.deepEqual(normalizeStatus(' On Hold '), { status: 'On Hold', known: false });
});

await runTest('readBacklogItems keeps Archived cards Archived (not Done)', async () => {
  const { dir, projectPath } = makeProjectFixture();
  writeCard(projectPath, 'archived', 'FEAT-0060-withdrawn.md', { id: 'FEAT-0060', title: 'Withdrawn', status: 'Archived' });
  const item = (await readBacklogItems(projectPath)).items.find((i) => i.id === 'FEAT-0060');
  assert.equal(item.status, 'Archived');
  assert.equal(item.statusUnknown, false);
  assert.equal(item.folder, 'archived');
  const findings = (await validateBacklog(projectPath)).findings.filter((f) => f.id === 'FEAT-0060' && f.severity === 'Error');
  assert.deepEqual(findings, [], 'Archived is a valid status');
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('readBacklogItems maps Blocked and Deferred to Inbox with their condition tag', async () => {
  const { dir, projectPath } = makeProjectFixture();
  writeCard(projectPath, 'active', 'BUG-0061-stuck.md', { id: 'BUG-0061', title: 'Stuck', status: 'Blocked', tags: '[ui]', blocked_by: '[FEAT-0001]' });
  writeCard(projectPath, 'deferred', 'ENH-0062-later.md', { id: 'ENH-0062', title: 'Later', status: 'Deferred', tags: '[deferred]' });
  const items = (await readBacklogItems(projectPath)).items;
  const blocked = items.find((i) => i.id === 'BUG-0061');
  assert.equal(blocked.status, 'Inbox');
  assert.deepEqual(blocked.tags, ['ui', 'blocked']);
  assert.deepEqual(blocked.blocked_by, ['FEAT-0001']);
  const deferred = items.find((i) => i.id === 'ENH-0062');
  assert.equal(deferred.status, 'Inbox');
  assert.deepEqual(deferred.tags, ['deferred'], 'the tag is not added twice');
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('an unknown status is shown as written, flagged by validation, and the file is not touched', async () => {
  const { dir, projectPath } = makeProjectFixture();
  const filePath = writeCard(projectPath, 'active', 'FEAT-0063-odd.md', { id: 'FEAT-0063', title: 'Odd status', status: 'Parked' });
  const before = fs.readFileSync(filePath);

  const item = (await readBacklogItems(projectPath)).items.find((i) => i.id === 'FEAT-0063');
  assert.equal(item.status, 'Parked', 'not demoted to Inbox');
  assert.equal(item.statusUnknown, true);

  const findings = (await validateBacklog(projectPath)).findings.filter((f) => f.id === 'FEAT-0063' && f.severity === 'Error');
  assert.equal(findings.length, 1);
  assert.match(findings[0].message, /Unknown status "Parked"/);
  assert.ok(fs.readFileSync(filePath).equals(before), 'reading and validating never rewrite the card');
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('editing an unknown-status card keeps its status and folder unless a real status is picked', async () => {
  const { dir, projectPath } = makeProjectFixture();
  writeCard(projectPath, 'completed', 'FEAT-0064-odd.md', { id: 'FEAT-0064', title: 'Odd', status: 'Parked', priority: 'Medium', effort: 'S' });

  const kept = await updateBacklogItem('FEAT-0064', { title: 'Odd renamed', status: 'Parked', priority: 'High', effort: 'S' }, projectPath);
  assert.ok(!kept.error, kept.error);
  assert.equal(kept.item.status, 'Parked');
  assert.equal(kept.item.statusUnknown, true);
  assert.equal(kept.item.priority, 'High');
  assert.ok(fs.existsSync(path.join(projectPath, 'backlog', 'completed', 'FEAT-0064-odd-renamed.md')), 'stays in its folder');
  assert.match(fs.readFileSync(path.join(projectPath, 'backlog', 'completed', 'FEAT-0064-odd-renamed.md'), 'utf8'), /^status: Parked$/m);

  const triaged = await updateBacklogItem('FEAT-0064', { title: 'Odd renamed', status: 'Ready', priority: 'High', effort: 'S' }, projectPath);
  assert.ok(!triaged.error, triaged.error);
  assert.equal(triaged.item.status, 'Ready');
  assert.equal(triaged.item.statusUnknown, false);
  assert.ok(fs.existsSync(path.join(projectPath, 'backlog', 'active', 'FEAT-0064-odd-renamed.md')), 'moves once a real status is set');
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('an unknown-status card is not saved with a different unknown or blank status', async () => {
  const { dir, projectPath } = makeProjectFixture();
  const filePath = writeCard(projectPath, 'active', 'FEAT-0065-odd.md', { id: 'FEAT-0065', title: 'Odd', status: 'Parked', priority: 'Medium', effort: 'S' });
  const before = fs.readFileSync(filePath);
  for (const status of ['Waiting', '']) {
    const result = await updateBacklogItem('FEAT-0065', { title: 'Odd', status, priority: 'Medium', effort: 'S' }, projectPath);
    assert.equal(result.statusCode, 400, `status "${status}" is refused`);
  }
  assert.ok(fs.readFileSync(filePath).equals(before));
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('a known card still cannot be given an unknown status', async () => {
  const { dir, projectPath } = makeProjectFixture();
  writeCard(projectPath, 'active', 'FEAT-0066-normal.md', { id: 'FEAT-0066', title: 'Normal', status: 'Ready', priority: 'Medium', effort: 'S' });
  const result = await updateBacklogItem('FEAT-0066', { title: 'Normal', status: 'Parked', priority: 'Medium', effort: 'S' }, projectPath);
  assert.equal(result.statusCode, 400);
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('setting status Archived moves the card to archived/', async () => {
  const { dir, projectPath } = makeProjectFixture();
  writeCard(projectPath, 'active', 'FEAT-0067-drop.md', { id: 'FEAT-0067', title: 'Drop', status: 'Inbox', priority: 'Medium', effort: 'S' });
  const result = await updateBacklogItem('FEAT-0067', { title: 'Drop', status: 'Archived', priority: 'Medium', effort: 'S' }, projectPath);
  assert.ok(!result.error, result.error);
  assert.equal(result.item.status, 'Archived');
  assert.ok(fs.existsSync(path.join(projectPath, 'backlog', 'archived', 'FEAT-0067-drop.md')));
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('dispatchRelease leaves an unknown-status card untouched', async () => {
  const { dir, projectPath } = makeProjectFixture();
  const filePath = writeCard(projectPath, 'active', 'FEAT-0068-odd.md', { id: 'FEAT-0068', title: 'Odd', status: 'Parked', priority: 'Medium', effort: 'S' });
  const before = fs.readFileSync(filePath);
  const rel = await createRelease({ title: 'Odd release', items: ['FEAT-0068'] }, projectPath);
  const dispatch = await dispatchRelease(rel.release.id, projectPath);
  assert.ok(!dispatch.error, dispatch.error);
  assert.ok(fs.readFileSync(filePath).equals(before));
  assert.equal((await readBacklogItems(projectPath)).items.find((i) => i.id === 'FEAT-0068').status, 'Parked');
  fs.rmSync(dir, { recursive: true, force: true });
});

// ── Validation safe fixes (ENH-0011) ──────────────────────────────────────────

const MOVE_FIX = 'move-to-status-folder';
const REWRITE_FIX = 'rewrite-legacy-status';

function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function writeRaw(projectPath, folder, fileName, text) {
  const dirPath = path.join(projectPath, 'backlog', folder);
  fs.mkdirSync(dirPath, { recursive: true });
  const filePath = path.join(dirPath, fileName);
  fs.writeFileSync(filePath, text, 'utf8');
  return filePath;
}

function cardFindings(validation, id) {
  return validation.findings.filter((f) => f.id === id);
}

function fixFinding(validation, id, fix) {
  return validation.findings.find((f) => f.id === id && f.fix === fix);
}

function requestFor(finding) {
  return { fix: finding.fix, id: finding.id, path: finding.path, contentHash: finding.contentHash };
}

// Lines that differ between two texts of the same line count (line endings kept on each line).
function changedLines(before, after) {
  const a = before.split(/(?<=\n)/);
  const b = after.split(/(?<=\n)/);
  assert.equal(a.length, b.length, 'same number of lines');
  return a.map((line, i) => (line === b[i] ? null : { before: line, after: b[i] })).filter(Boolean);
}

const RICH_LEGACY_CARD = [
  '---',
  'id: ENH-0070',
  'prefix: ENH',
  'type: Enhancement',
  'title: Rich legacy card',
  'status: Needs Validation',
  'priority: High',
  'effort: M',
  'tags: [ui, "quoted tag"]',
  'blocked_by: []',
  'release: REL-0003',
  'sprint: Sprint 9',
  'created: 2026-04-29',
  'updated: 2026-05-06',
  'developed: 2026-05-06',
  '---',
  '',
  '# ENH-0070: Rich legacy card',
  '',
  '## Summary',
  '',
  'Something.',
  '',
  '## Acceptance Criteria',
  '',
  '- [x] Works',
  '',
  '## Testing Notes',
  '',
  'Ran npm test: 40 passed.',
  '',
  '## Changed Files',
  '',
  '- app/server.js',
  '',
  '## Activity',
  '',
  '- 2026-05-06 developed',
  '',
].join('\n');

await runTest('ENH-0011: a Done card in active/ gets one wrong-folder Warning naming completed/; the move keeps its bytes', async () => {
  const { dir, projectPath } = makeProjectFixture();
  const filePath = writeCard(projectPath, 'active', 'FEAT-0071-finished.md', { id: 'FEAT-0071', title: 'Finished', status: 'Done', priority: 'Medium' });
  const before = fs.readFileSync(filePath);

  const validation = await validateBacklog(projectPath);
  const findings = cardFindings(validation, 'FEAT-0071');
  assert.equal(findings.length, 1, JSON.stringify(findings));
  assert.equal(findings[0].severity, 'Warning');
  assert.equal(findings[0].fix, MOVE_FIX);
  assert.match(findings[0].message, /wrong folder/i);
  assert.match(findings[0].message, /completed\//);
  assert.equal(findings[0].path, 'backlog/active/FEAT-0071-finished.md');
  assert.ok(findings[0].contentHash, 'the finding carries the content hash the fix must match');

  const result = await applyValidationFix(requestFor(findings[0]), projectPath);
  assert.ok(!result.error, result.error);
  assert.equal(result.newPath, 'backlog/completed/FEAT-0071-finished.md');
  const movedPath = path.join(projectPath, 'backlog', 'completed', 'FEAT-0071-finished.md');
  assert.ok(fs.readFileSync(movedPath).equals(before), 'moved byte for byte, same file name');
  assert.ok(!fs.existsSync(filePath), 'old file is gone');
  assert.deepEqual(cardFindings(result.validation, 'FEAT-0071'), [], 'the fix returns fresh findings without this one');
  fs.rmSync(dir, { recursive: true, force: true });
});

for (const order of [[REWRITE_FIX, MOVE_FIX], [MOVE_FIX, REWRITE_FIX]]) {
  await runTest(`ENH-0011: a Deferred card in deferred/ gets both findings; ${order.join(' then ')} leaves Inbox + deferred tag in active/`, async () => {
    const { dir, projectPath } = makeProjectFixture();
    writeCard(projectPath, 'deferred', 'ENH-0072-later.md', { id: 'ENH-0072', title: 'Later', status: 'Deferred', priority: 'Low', tags: '[deferred]', updated: '2025-01-01' });

    let validation = await validateBacklog(projectPath);
    const fixes = cardFindings(validation, 'ENH-0072').map((f) => f.fix).sort();
    assert.deepEqual(fixes, [MOVE_FIX, REWRITE_FIX].sort());
    assert.match(fixFinding(validation, 'ENH-0072', MOVE_FIX).message, /active\//);
    assert.match(fixFinding(validation, 'ENH-0072', REWRITE_FIX).message, /"Deferred"/);
    assert.match(fixFinding(validation, 'ENH-0072', REWRITE_FIX).message, /Inbox/);

    for (const fix of order) {
      const result = await applyValidationFix(requestFor(fixFinding(validation, 'ENH-0072', fix)), projectPath);
      assert.ok(!result.error, `${fix}: ${result.error}`);
      validation = result.validation;
    }

    const finalPath = path.join(projectPath, 'backlog', 'active', 'ENH-0072-later.md');
    assert.ok(fs.existsSync(finalPath), 'in active/');
    assert.ok(!fs.existsSync(path.join(projectPath, 'backlog', 'deferred', 'ENH-0072-later.md')));
    const text = fs.readFileSync(finalPath, 'utf8');
    assert.match(text, /^status: Inbox$/m);
    assert.equal(text.match(/deferred/g).length, 1, 'tag deferred exactly once');
    assert.match(text, /^tags: \[deferred\]$/m);
    assert.match(text, new RegExp(`^updated: ${localToday()}$`, 'm'));
    assert.deepEqual(cardFindings(await validateBacklog(projectPath), 'ENH-0072'), [], 'no findings left for the card');
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

await runTest('ENH-0011: rewriting Needs Validation changes only the status: and updated: lines', async () => {
  const { dir, projectPath } = makeProjectFixture();
  const filePath = writeRaw(projectPath, 'active', 'ENH-0070-rich.md', RICH_LEGACY_CARD);
  const validation = await validateBacklog(projectPath);
  const finding = fixFinding(validation, 'ENH-0070', REWRITE_FIX);
  assert.ok(finding, 'legacy-status finding offered');
  assert.equal(finding.severity, 'Warning');
  assert.match(finding.message, /"Needs Validation"/);
  assert.match(finding.message, /Review/);
  assert.equal(fixFinding(validation, 'ENH-0070', MOVE_FIX), undefined, 'already in the right folder');

  const result = await applyValidationFix(requestFor(finding), projectPath);
  assert.ok(!result.error, result.error);
  assert.equal(result.newPath, 'backlog/active/ENH-0070-rich.md', 'the rewrite does not move the file');
  const after = fs.readFileSync(filePath, 'utf8');
  assert.deepEqual(changedLines(RICH_LEGACY_CARD, after), [
    { before: 'status: Needs Validation\n', after: 'status: Review\n' },
    { before: 'updated: 2026-05-06\n', after: `updated: ${localToday()}\n` },
  ]);
  for (const kept of ['prefix: ENH', 'release: REL-0003', 'sprint: Sprint 9', 'developed: 2026-05-06', '## Testing Notes', '## Changed Files', '## Activity', 'tags: [ui, "quoted tag"]']) {
    assert.ok(after.includes(kept), `kept: ${kept}`);
  }
  assert.deepEqual(cardFindings(result.validation, 'ENH-0070'), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('ENH-0011: the rewrite keeps CRLF line endings', async () => {
  const { dir, projectPath } = makeProjectFixture();
  const crlf = RICH_LEGACY_CARD.replace(/\n/g, '\r\n');
  const filePath = writeRaw(projectPath, 'active', 'ENH-0070-rich.md', crlf);
  const finding = fixFinding(await validateBacklog(projectPath), 'ENH-0070', REWRITE_FIX);
  const result = await applyValidationFix(requestFor(finding), projectPath);
  assert.ok(!result.error, result.error);
  const after = fs.readFileSync(filePath, 'utf8');
  assert.equal((after.match(/\r\n/g) || []).length, (crlf.match(/\r\n/g) || []).length, 'same number of CRLFs');
  assert.ok(!/[^\r]\n/.test(after), 'no bare LF introduced');
  assert.deepEqual(changedLines(crlf, after), [
    { before: 'status: Needs Validation\r\n', after: 'status: Review\r\n' },
    { before: 'updated: 2026-05-06\r\n', after: `updated: ${localToday()}\r\n` },
  ]);
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('ENH-0011: Dispatched rewrites to Review with a developed: date, else In Progress', async () => {
  const { dir, projectPath } = makeProjectFixture();
  const withDate = writeCard(projectPath, 'active', 'FEAT-0073-shipped.md', { id: 'FEAT-0073', title: 'Shipped', status: 'Dispatched', priority: 'Medium', updated: '2025-01-01', developed: '2026-11-01' });
  const withoutDate = writeCard(projectPath, 'active', 'FEAT-0074-sent.md', { id: 'FEAT-0074', title: 'Sent', status: 'Dispatched', priority: 'Medium', updated: '2025-01-01' });
  let validation = await validateBacklog(projectPath);
  let result = await applyValidationFix(requestFor(fixFinding(validation, 'FEAT-0073', REWRITE_FIX)), projectPath);
  assert.ok(!result.error, result.error);
  result = await applyValidationFix(requestFor(fixFinding(result.validation, 'FEAT-0074', REWRITE_FIX)), projectPath);
  assert.ok(!result.error, result.error);
  assert.match(fs.readFileSync(withDate, 'utf8'), /^status: Review$/m);
  assert.match(fs.readFileSync(withoutDate, 'utf8'), /^status: In Progress$/m);
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('ENH-0011: Blocked rewrites to Inbox and adds the blocked tag only when missing', async () => {
  const { dir, projectPath } = makeProjectFixture();
  const tagged = writeCard(projectPath, 'active', 'BUG-0075-stuck.md', { id: 'BUG-0075', title: 'Stuck', status: 'Blocked', priority: 'Medium', tags: '[blocked]', updated: '2025-01-01' });
  const other = writeCard(projectPath, 'active', 'BUG-0076-stuck.md', { id: 'BUG-0076', title: 'Stuck too', status: 'Blocked', priority: 'Medium', tags: '[ui]', updated: '2025-01-01' });
  const none = writeCard(projectPath, 'active', 'BUG-0077-stuck.md', { id: 'BUG-0077', title: 'Stuck three', status: 'Blocked', priority: 'Medium', updated: '2025-01-01' });
  let validation = await validateBacklog(projectPath);
  for (const id of ['BUG-0075', 'BUG-0076', 'BUG-0077']) {
    const result = await applyValidationFix(requestFor(fixFinding(validation, id, REWRITE_FIX)), projectPath);
    assert.ok(!result.error, `${id}: ${result.error}`);
    validation = result.validation;
  }
  const taggedText = fs.readFileSync(tagged, 'utf8');
  assert.match(taggedText, /^status: Inbox$/m);
  assert.match(taggedText, /^tags: \[blocked\]$/m);
  assert.equal(taggedText.match(/blocked/g).length, 1, 'blocked exactly once');
  assert.match(fs.readFileSync(other, 'utf8'), /^tags: \[ui, blocked\]$/m);
  const noneText = fs.readFileSync(none, 'utf8');
  assert.match(noneText, /^status: Inbox\ntags: \[blocked\]$/m, 'a missing tags: line is added after status:');
  for (const id of ['BUG-0075', 'BUG-0076', 'BUG-0077']) assert.deepEqual(cardFindings(validation, id), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('ENH-0011: a block-list tags: field gets the tag as one more list line', async () => {
  const { dir, projectPath } = makeProjectFixture();
  const text = '---\nid: BUG-0078\ntitle: Block list\nstatus: Deferred\npriority: Medium\ntags:\n  - ui\n  - later\nupdated: 2025-01-01\n---\n\n## Summary\n\nX.\n\n## Acceptance Criteria\n\n- [ ] Y\n';
  const filePath = writeRaw(projectPath, 'active', 'BUG-0078-block-list.md', text);
  const result = await applyValidationFix(requestFor(fixFinding(await validateBacklog(projectPath), 'BUG-0078', REWRITE_FIX)), projectPath);
  assert.ok(!result.error, result.error);
  assert.equal(fs.readFileSync(filePath, 'utf8'), text.replace('status: Deferred', 'status: Inbox').replace('  - later\n', '  - later\n  - deferred\n').replace('updated: 2025-01-01', `updated: ${localToday()}`));
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('ENH-0011: a status that differs from a current one only in case or spacing is not reported', async () => {
  const { dir, projectPath } = makeProjectFixture();
  writeCard(projectPath, 'active', 'FEAT-0079-lower.md', { id: 'FEAT-0079', title: 'Lower', status: 'inbox', priority: 'Medium' });
  writeCard(projectPath, 'active', 'FEAT-0080-spaced.md', { id: 'FEAT-0080', title: 'Spaced', status: 'in   progress', priority: 'Medium' });
  const validation = await validateBacklog(projectPath);
  assert.deepEqual(cardFindings(validation, 'FEAT-0079'), []);
  assert.deepEqual(cardFindings(validation, 'FEAT-0080'), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('ENH-0011: an unknown status gets its Error with no fix and no wrong-folder finding', async () => {
  const { dir, projectPath } = makeProjectFixture();
  writeCard(projectPath, 'completed', 'FEAT-0081-parked.md', { id: 'FEAT-0081', title: 'Parked', status: 'Parked', priority: 'Medium' });
  const findings = cardFindings(await validateBacklog(projectPath), 'FEAT-0081');
  assert.equal(findings.length, 1, JSON.stringify(findings));
  assert.equal(findings[0].severity, 'Error');
  assert.match(findings[0].message, /Unknown status "Parked"/);
  assert.equal(findings[0].fix, undefined, 'no fix button');
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('ENH-0011: a move onto an existing file name is refused with 409; both files and the finding stay', async () => {
  const { dir, projectPath } = makeProjectFixture();
  const source = writeCard(projectPath, 'active', 'FEAT-0082-clash.md', { id: 'FEAT-0082', title: 'Clash', status: 'Done', priority: 'Medium' });
  const target = writeRaw(projectPath, 'completed', 'FEAT-0082-clash.md', '---\nid: FEAT-0082\ntitle: Other copy\nstatus: Done\n---\n\nOther body.\n');
  const sourceBefore = fs.readFileSync(source);
  const targetBefore = fs.readFileSync(target);
  const finding = fixFinding(await validateBacklog(projectPath), 'FEAT-0082', MOVE_FIX);
  assert.ok(finding, 'move offered');
  const result = await applyValidationFix(requestFor(finding), projectPath);
  assert.equal(result.statusCode, 409);
  assert.equal(result.code, 'target-exists');
  assert.ok(fs.readFileSync(source).equals(sourceBefore), 'source unchanged');
  assert.ok(fs.readFileSync(target).equals(targetBefore), 'target unchanged');
  assert.equal(fs.readdirSync(path.join(projectPath, 'backlog', 'completed')).length, 1, 'no temp file left behind');
  assert.ok(fixFinding(await validateBacklog(projectPath), 'FEAT-0082', MOVE_FIX), 'finding remains');
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('ENH-0011: a card changed on disk after validation is refused with 409 and left as edited', async () => {
  const { dir, projectPath } = makeProjectFixture();
  const filePath = writeCard(projectPath, 'active', 'FEAT-0083-edited.md', { id: 'FEAT-0083', title: 'Edited', status: 'Backlog', priority: 'Medium' });
  const movePath = writeCard(projectPath, 'active', 'FEAT-0084-edited.md', { id: 'FEAT-0084', title: 'Edited too', status: 'Done', priority: 'Medium' });
  const validation = await validateBacklog(projectPath);
  const rewrite = fixFinding(validation, 'FEAT-0083', REWRITE_FIX);
  const move = fixFinding(validation, 'FEAT-0084', MOVE_FIX);

  fs.appendFileSync(filePath, '\nEdited by hand.\n');
  fs.appendFileSync(movePath, '\nEdited by hand.\n');
  const editedRewrite = fs.readFileSync(filePath);
  const editedMove = fs.readFileSync(movePath);

  for (const finding of [rewrite, move]) {
    const result = await applyValidationFix(requestFor(finding), projectPath);
    assert.equal(result.statusCode, 409, `${finding.fix} refused`);
    assert.equal(result.code, 'card-changed');
    assert.match(result.error, /re-run validation/i);
  }
  assert.ok(fs.readFileSync(filePath).equals(editedRewrite), 'rewrite target keeps the hand edit');
  assert.ok(fs.readFileSync(movePath).equals(editedMove), 'move source keeps the hand edit and stays put');
  assert.ok(!fs.existsSync(path.join(projectPath, 'backlog', 'completed', 'FEAT-0084-edited.md')));

  // Moved away (path no longer matches) and wrong id are refused the same way.
  fs.renameSync(filePath, path.join(projectPath, 'backlog', 'active', 'FEAT-0083-renamed.md'));
  const gone = await applyValidationFix(requestFor(rewrite), projectPath);
  assert.equal(gone.statusCode, 409);
  assert.equal(gone.code, 'card-changed');
  const fresh = fixFinding(await validateBacklog(projectPath), 'FEAT-0084', MOVE_FIX);
  const wrongId = await applyValidationFix({ ...requestFor(fresh), id: 'FEAT-0999' }, projectPath);
  assert.equal(wrongId.statusCode, 409);
  assert.ok(fs.existsSync(movePath));
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('ENH-0011: a path outside the backlog card folders is refused and nothing is touched', async () => {
  const { dir, projectPath } = makeProjectFixture();
  const outside = path.join(projectPath, 'outside.md');
  fs.writeFileSync(outside, '---\nid: FEAT-0085\ntitle: Outside\nstatus: Done\n---\n', 'utf8');
  const release = writeRaw(projectPath, 'releases', 'REL-0001.md', '---\nid: REL-0001\nstatus: Backlog\n---\n');
  const before = fs.readFileSync(outside);
  const releaseBefore = fs.readFileSync(release);
  const crypto = await import('node:crypto');
  const hashOf = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  const attempts = [
    { fix: MOVE_FIX, id: 'FEAT-0085', path: 'outside.md', contentHash: hashOf(outside) },
    { fix: MOVE_FIX, id: 'FEAT-0085', path: 'backlog/../outside.md', contentHash: hashOf(outside) },
    { fix: MOVE_FIX, id: 'FEAT-0085', path: outside, contentHash: hashOf(outside) },
    { fix: MOVE_FIX, id: 'FEAT-0085', path: 'backlog/active/../../outside.md', contentHash: hashOf(outside) },
    { fix: REWRITE_FIX, id: 'REL-0001', path: 'backlog/releases/REL-0001.md', contentHash: hashOf(release) },
  ];
  for (const attempt of attempts) {
    const result = await applyValidationFix(attempt, projectPath);
    assert.equal(result.statusCode, 400, `refused: ${attempt.path}`);
  }
  assert.ok(fs.readFileSync(outside).equals(before));
  assert.ok(fs.readFileSync(release).equals(releaseBefore));
  assert.ok(!fs.existsSync(path.join(projectPath, 'backlog', 'completed', 'outside.md')));
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('ENH-0011: a bad request (unknown fix, missing hash) is refused with 400', async () => {
  const { dir, projectPath } = makeProjectFixture();
  const filePath = writeCard(projectPath, 'active', 'FEAT-0086-done.md', { id: 'FEAT-0086', title: 'Done', status: 'Done', priority: 'Medium' });
  const finding = fixFinding(await validateBacklog(projectPath), 'FEAT-0086', MOVE_FIX);
  assert.equal((await applyValidationFix({ ...requestFor(finding), fix: 'delete-card' }, projectPath)).statusCode, 400);
  assert.equal((await applyValidationFix({ ...requestFor(finding), contentHash: '' }, projectPath)).statusCode, 400);
  assert.ok(fs.existsSync(filePath));
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('ENH-0011: a fix that no longer applies (card already right) is refused with 409', async () => {
  const { dir, projectPath } = makeProjectFixture();
  const filePath = writeCard(projectPath, 'active', 'FEAT-0087-fine.md', { id: 'FEAT-0087', title: 'Fine', status: 'Ready', priority: 'Medium' });
  const crypto = await import('node:crypto');
  const contentHash = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  for (const fix of [MOVE_FIX, REWRITE_FIX]) {
    const result = await applyValidationFix({ fix, id: 'FEAT-0087', path: 'backlog/active/FEAT-0087-fine.md', contentHash }, projectPath);
    assert.equal(result.statusCode, 409, fix);
    assert.equal(result.code, 'not-applicable');
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('ENH-0011: duplicate ids, missing title, missing sections and invalid priority get no fix', async () => {
  const { dir, projectPath } = makeProjectFixture();
  writeCard(projectPath, 'active', 'FEAT-0088-one.md', { id: 'FEAT-0088', title: 'One', status: 'Ready', priority: 'Medium' });
  writeCard(projectPath, 'completed', 'FEAT-0088-two.md', { id: 'FEAT-0088', title: 'Two', status: 'Done', priority: 'Medium' });
  writeRaw(projectPath, 'active', 'FEAT-0089-bare.md', '---\nid: FEAT-0089\nstatus: Ready\npriority: Urgent\n---\n\nNo sections.\n');
  const validation = await validateBacklog(projectPath);
  const duplicates = validation.findings.filter((f) => /Duplicate backlog ID FEAT-0088/.test(f.message));
  assert.equal(duplicates.length, 2, 'both copies reported');
  const judgment = validation.findings.filter((f) => f.id === 'FEAT-0089');
  for (const pattern of [/Missing title/, /Invalid priority/, /Missing Summary/, /Missing Acceptance Criteria/]) {
    assert.ok(judgment.some((f) => pattern.test(f.message)), `reported: ${pattern}`);
  }
  for (const finding of [...duplicates, ...judgment]) assert.equal(finding.fix, undefined, `no fix: ${finding.message}`);
  for (const finding of validation.findings) {
    if (finding.fix) assert.ok([MOVE_FIX, REWRITE_FIX].includes(finding.fix), `only the two safe fixes: ${finding.message}`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('ENH-0011: a card in items/ or without front matter can be moved; nothing to rewrite without status:', async () => {
  const { dir, projectPath } = makeProjectFixture();
  fs.mkdirSync(path.join(projectPath, 'backlog', 'items'), { recursive: true });
  const itemsCard = writeCard(projectPath, 'items', 'FEAT-0090-old-layout.md', { id: 'FEAT-0090', title: 'Old layout', status: 'Done', priority: 'Medium' });
  const bareText = '# BUG-0091: No front matter\n\n## Summary\n\nX.\n\n## Acceptance Criteria\n\n- [ ] Y\n';
  writeRaw(projectPath, 'deferred', 'BUG-0091-no-front-matter.md', bareText);
  const itemsBefore = fs.readFileSync(itemsCard);

  let validation = await validateBacklog(projectPath);
  const itemsMove = fixFinding(validation, 'FEAT-0090', MOVE_FIX);
  assert.ok(itemsMove, 'items/ card is in the wrong folder');
  assert.match(itemsMove.message, /items\//);
  assert.match(itemsMove.message, /completed\//);
  const bare = cardFindings(validation, 'BUG-0091-no-front-matter').filter((f) => f.fix);
  assert.deepEqual(bare.map((f) => f.fix), [MOVE_FIX], 'blank status reads as Inbox: a move, no rewrite');

  let result = await applyValidationFix(requestFor(itemsMove), projectPath);
  assert.ok(!result.error, result.error);
  assert.ok(fs.readFileSync(path.join(projectPath, 'backlog', 'completed', 'FEAT-0090-old-layout.md')).equals(itemsBefore));
  result = await applyValidationFix(requestFor(bare[0]), projectPath);
  assert.ok(!result.error, result.error);
  assert.equal(fs.readFileSync(path.join(projectPath, 'backlog', 'active', 'BUG-0091-no-front-matter.md'), 'utf8'), bareText);

  const forcedRewrite = await applyValidationFix({ ...requestFor(bare[0]), fix: REWRITE_FIX, path: 'backlog/active/BUG-0091-no-front-matter.md' }, projectPath);
  assert.equal(forcedRewrite.statusCode, 409, 'nothing to rewrite');
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('ENH-0011: the move creates the status folder when it is missing', async () => {
  const { dir, projectPath } = makeProjectFixture();
  fs.rmSync(path.join(projectPath, 'backlog', 'archived'), { recursive: true, force: true });
  writeCard(projectPath, 'active', 'FEAT-0092-withdrawn.md', { id: 'FEAT-0092', title: 'Withdrawn', status: 'Archived', priority: 'Medium' });
  const finding = fixFinding(await validateBacklog(projectPath), 'FEAT-0092', MOVE_FIX);
  assert.match(finding.message, /archived\//);
  const result = await applyValidationFix(requestFor(finding), projectPath);
  assert.ok(!result.error, result.error);
  assert.ok(fs.existsSync(path.join(projectPath, 'backlog', 'archived', 'FEAT-0092-withdrawn.md')));
  fs.rmSync(dir, { recursive: true, force: true });
});
