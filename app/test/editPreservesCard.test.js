// BUG-0029: saving a card from the edit form must change only what the form edits.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readBacklogItems, updateBacklogItem } from '../server.js';

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL ${name}`);
    console.error(error);
    process.exitCode = 1;
  }
}

function makeProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-tools-edit-'));
  const projectPath = path.join(dir, 'project');
  for (const folder of ['active', 'completed', 'archived']) {
    fs.mkdirSync(path.join(projectPath, 'backlog', folder), { recursive: true });
  }
  return { dir, projectPath };
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// A detailed card like BUG-0028: optional front matter and sections the form does not edit.
const RICH_CARD = `---
id: BUG-0101
type: Bug
prefix: BUG
number: 0101
title: Rich card
status: Review
priority: Medium
effort: S
tags: [data-loss]
blocked_by: []
created: 2026-11-01
updated: 2026-11-02
release: v2.0.0
developed: 2026-11-03
tested: 2026-11-04
sprint:
---

# BUG-0101: Rich card

## User Story

As a user I want things kept.

## Summary

Original summary.

## Acceptance Criteria

- [ ] First
- [ ] Second

## Edge Cases

- Edge one

## Implementation Notes

Some notes.

## Testing Notes

npm test: 30/30.

## Human Testing Plan

\`\`\`text
TC-1 do the thing
\`\`\`

## Changed Files

- app/server.js

## Notes

Keep me.
`;

// What the edit form sends when the user changes nothing but the priority.
function formPayload(overrides = {}) {
  return {
    type: 'Bug',
    title: 'Rich card',
    status: 'Review',
    priority: 'Medium',
    effort: 'S',
    tags: 'data-loss',
    blocked_by: '',
    summary: 'Original summary.',
    acceptanceCriteria: '- [ ] First\n- [ ] Second',
    implementationNotes: 'Some notes.',
    ...overrides,
  };
}

function writeRich(projectPath, text = RICH_CARD, folder = 'active') {
  const filePath = path.join(projectPath, 'backlog', folder, 'BUG-0101-rich-card.md');
  fs.writeFileSync(filePath, text, 'utf8');
  return filePath;
}

await runTest('priority-only save changes only the priority and updated lines', async () => {
  const { dir, projectPath } = makeProject();
  const filePath = writeRich(projectPath);
  const result = await updateBacklogItem('BUG-0101', formPayload({ priority: 'High' }), projectPath);
  assert.ok(!result.error, result.error);
  const expected = RICH_CARD.replace('priority: Medium', 'priority: High').replace('updated: 2026-11-02', `updated: ${today()}`);
  assert.equal(fs.readFileSync(filePath, 'utf8'), expected);
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('extra front matter (release, developed, tested, v1 keys) keeps its values', async () => {
  const { dir, projectPath } = makeProject();
  writeRich(projectPath);
  await updateBacklogItem('BUG-0101', formPayload({ priority: 'Low' }), projectPath);
  const item = (await readBacklogItems(projectPath)).items.find((i) => i.id === 'BUG-0101');
  assert.equal(item.frontMatter.release, 'v2.0.0');
  assert.equal(item.frontMatter.developed, '2026-11-03');
  assert.equal(item.frontMatter.tested, '2026-11-04');
  assert.equal(item.frontMatter.prefix, 'BUG');
  assert.equal(item.frontMatter.number, '0101');
  assert.ok(Object.hasOwn(item.frontMatter, 'sprint'));
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('sections the form does not edit survive in order with their text', async () => {
  const { dir, projectPath } = makeProject();
  writeRich(projectPath);
  const before = (await readBacklogItems(projectPath)).items[0];
  await updateBacklogItem('BUG-0101', formPayload({ priority: 'High' }), projectPath);
  const after = (await readBacklogItems(projectPath)).items[0];
  assert.deepEqual(after.otherSections, before.otherSections);
  assert.deepEqual(after.otherSections.map((s) => s.title),
    ['User Story', 'Edge Cases', 'Testing Notes', 'Human Testing Plan', 'Changed Files']);
  assert.equal(after.sections.Notes.content, 'Keep me.');
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('editing the Summary changes only the Summary text', async () => {
  const { dir, projectPath } = makeProject();
  const filePath = writeRich(projectPath);
  await updateBacklogItem('BUG-0101', formPayload({ summary: 'A new summary,\nover two lines.' }), projectPath);
  const expected = RICH_CARD
    .replace('updated: 2026-11-02', `updated: ${today()}`)
    .replace('## Summary\n\nOriginal summary.\n', '## Summary\n\nA new summary,\nover two lines.\n');
  assert.equal(fs.readFileSync(filePath, 'utf8'), expected);
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('editing Acceptance Criteria or Implementation Notes changes only that section', async () => {
  const { dir, projectPath } = makeProject();
  const filePath = writeRich(projectPath);
  await updateBacklogItem('BUG-0101', formPayload({ acceptanceCriteria: '- [ ] Only one', implementationNotes: 'Better notes.' }), projectPath);
  const expected = RICH_CARD
    .replace('updated: 2026-11-02', `updated: ${today()}`)
    .replace('- [ ] First\n- [ ] Second\n', '- [ ] Only one\n')
    .replace('Some notes.', 'Better notes.');
  assert.equal(fs.readFileSync(filePath, 'utf8'), expected);
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('a CRLF card keeps CRLF line endings and its extra sections', async () => {
  const { dir, projectPath } = makeProject();
  const crlf = RICH_CARD.replace(/\n/g, '\r\n');
  const filePath = writeRich(projectPath, crlf);
  // Browsers send textarea text with LF line breaks.
  await updateBacklogItem('BUG-0101', formPayload({ priority: 'High' }), projectPath);
  const text = fs.readFileSync(filePath, 'utf8');
  assert.equal((text.match(/[^\r]\n/g) || []).length, 0, 'no bare LF line endings');
  assert.equal(text, crlf.replace('priority: Medium', 'priority: High').replace('updated: 2026-11-02', `updated: ${today()}`));
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('a status change still moves the card, with nothing lost', async () => {
  const { dir, projectPath } = makeProject();
  writeRich(projectPath);
  const result = await updateBacklogItem('BUG-0101', formPayload({ status: 'Done' }), projectPath);
  assert.ok(!result.error, result.error);
  const moved = path.join(projectPath, 'backlog', 'completed', 'BUG-0101-rich-card.md');
  assert.ok(fs.existsSync(moved));
  assert.ok(!fs.existsSync(path.join(projectPath, 'backlog', 'active', 'BUG-0101-rich-card.md')));
  assert.equal(fs.readFileSync(moved, 'utf8'),
    RICH_CARD.replace('status: Review', 'status: Done').replace('updated: 2026-11-02', `updated: ${today()}`));
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('a title change renames the file and the heading, nothing else', async () => {
  const { dir, projectPath } = makeProject();
  writeRich(projectPath);
  const result = await updateBacklogItem('BUG-0101', formPayload({ title: 'Renamed card' }), projectPath);
  assert.ok(!result.error, result.error);
  const renamed = path.join(projectPath, 'backlog', 'active', 'BUG-0101-renamed-card.md');
  assert.equal(fs.readFileSync(renamed, 'utf8'), RICH_CARD
    .replace('title: Rich card', 'title: Renamed card')
    .replace('# BUG-0101: Rich card', '# BUG-0101: Renamed card')
    .replace('updated: 2026-11-02', `updated: ${today()}`));
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('a legacy status is rewritten on save; everything else stays', async () => {
  const { dir, projectPath } = makeProject();
  const legacy = RICH_CARD.replace('status: Review', 'status: Needs Validation');
  const filePath = writeRich(projectPath, legacy);
  const item = (await readBacklogItems(projectPath)).items[0];
  assert.equal(item.status, 'Review');
  // The form shows the normalized status and sends it back.
  await updateBacklogItem('BUG-0101', formPayload({ status: item.status }), projectPath);
  assert.equal(fs.readFileSync(filePath, 'utf8'),
    legacy.replace('status: Needs Validation', 'status: Review').replace('updated: 2026-11-02', `updated: ${today()}`));
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('tags and blocked_by edits rewrite only their lines', async () => {
  const { dir, projectPath } = makeProject();
  const filePath = writeRich(projectPath);
  await updateBacklogItem('BUG-0101', formPayload({ tags: 'data-loss, urgent', blocked_by: 'feat-0001' }), projectPath);
  assert.equal(fs.readFileSync(filePath, 'utf8'), RICH_CARD
    .replace('tags: [data-loss]', 'tags: [data-loss, urgent]')
    .replace('blocked_by: []', 'blocked_by: [FEAT-0001]')
    .replace('updated: 2026-11-02', `updated: ${today()}`));
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('an empty section the user did not touch is kept', async () => {
  const { dir, projectPath } = makeProject();
  const card = RICH_CARD.replace('## Implementation Notes\n\nSome notes.\n', '## Implementation Notes\n\n');
  const filePath = writeRich(projectPath, card);
  await updateBacklogItem('BUG-0101', formPayload({ priority: 'High', implementationNotes: '' }), projectPath);
  assert.equal(fs.readFileSync(filePath, 'utf8'),
    card.replace('priority: Medium', 'priority: High').replace('updated: 2026-11-02', `updated: ${today()}`));
  fs.rmSync(dir, { recursive: true, force: true });
});

await runTest('a missing Summary typed into the form is added as a section', async () => {
  const { dir, projectPath } = makeProject();
  const card = RICH_CARD.replace('## Summary\n\nOriginal summary.\n\n', '');
  const filePath = writeRich(projectPath, card);
  await updateBacklogItem('BUG-0101', formPayload({ summary: 'Now there is one.' }), projectPath);
  const after = (await readBacklogItems(projectPath)).items[0];
  assert.equal(after.sections.Summary.content, 'Now there is one.');
  assert.equal(after.otherSections.length, 5);
  assert.ok(fs.readFileSync(filePath, 'utf8').includes('## Testing Notes\n\nnpm test: 30/30.'));
  fs.rmSync(dir, { recursive: true, force: true });
});

console.log(`\n${passed} passed, ${failed} failed`);
