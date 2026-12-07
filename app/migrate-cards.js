#!/usr/bin/env node
// Migrates backlog cards to BACKLOG_STANDARD 1.3.0 (status, condition tags, type from prefix).
//
// Usage:
//   node app/migrate-cards.js --project "C:\path\to\Repo\docs\project" --dry-run   # one repo, preview
//   node app/migrate-cards.js --project "C:\path\to\Repo\docs\project"             # one repo, apply
//   node app/migrate-cards.js --dry-run     # every project in app/pm-tools-config.json except PM Tools
//
// --project may be repeated. Always run --dry-run first and read the report.
//
// Status mapping (BACKLOG_STANDARD 1.3.0 "Legacy Status Mapping"; matched ignoring case and spaces):
//
//   Old status          New status    Tags added   Notes
//   Inbox/Ready/In Progress/Review/Done  (unchanged)
//   Archived            Archived      -            stays in archived/
//   (blank)             Inbox         -            reported as a status change
//   Backlog             Inbox         -
//   Needs Validation    Review        -
//   Ready to Release    Review        -            validation is recorded
//   Blocked             Inbox         blocked      blocked_by kept
//   Deferred            Inbox         deferred     moves deferred/ -> active/
//   Developed           Review        -            implementer delivered; validation pending
//   Dispatched          In Progress   -            in a dispatched work package
//   Dispatched + a `developed:` date  Review       the date is the delivery evidence
//   anything else       NOT CHANGED   -            listed under NEEDS TRIAGE, exit code 2
//
// Unknown statuses are never guessed: the standard says a status follows the item's evidence,
// so a human decides. The card is left byte-for-byte as it was and the run exits non-zero.
//
// Files in the card folders that are not cards (not .md, no front matter, or no `id`) are
// listed under NOT A CARD so they can be moved out of the backlog; they are never edited.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.resolve(__dirname, 'pm-tools-config.json');

// ── Constants ──────────────────────────────────────────────────────────────

const CURRENT_STATUSES = ['Inbox', 'Ready', 'In Progress', 'Review', 'Done', 'Archived'];

// Keys are lower-case. `tag` is the condition tag the standard requires.
const LEGACY_STATUS_MAP = {
  backlog: { status: 'Inbox' },
  'needs validation': { status: 'Review' },
  'ready to release': { status: 'Review' },
  blocked: { status: 'Inbox', tag: 'blocked' },
  deferred: { status: 'Inbox', tag: 'deferred' },
  developed: { status: 'Review' },
  dispatched: { status: 'In Progress', statusIfDeveloped: 'Review' },
};

const PREFIX_TYPE_MAP = {
  FEAT: 'Feature',
  BUG: 'Bug',
  ENH: 'Enhancement',
  REFA: 'Refactor',
  DOC: 'Documentation',
  SPIKE: 'Spike',
  SEC: 'Security',
  TASK: 'Task',
  TEST: 'Task',
  API: 'Task',
  DATA: 'Task',
  OPS: 'Task',
  PERF: 'Task',
  RISK: 'Task',
  AI: 'Task',
  REQ: 'Task',
  PM: 'Task',
  REL: 'Task',
  ARCH: 'Refactor',
  UX: 'Enhancement',
  UI: 'Enhancement',
};

const FOLDER_FOR_STATUS = {
  Inbox: 'active',
  Ready: 'active',
  'In Progress': 'active',
  Review: 'active',
  Done: 'completed',
  Archived: 'archived',
};

// Folders scanned for cards. `deferred/` is legacy: the standard keeps deferred items in active/.
const CARD_FOLDERS = ['active', 'completed', 'deferred', 'archived'];

// ── YAML frontmatter parsing (mirrors server.js) ───────────────────────────

function parseScalar(value) {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed.slice(1, -1).split(',').map((e) => parseScalar(e)).filter(Boolean);
  }
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function splitFrontMatter(markdown) {
  const normalized = markdown.replace(/^﻿/, '');
  if (!normalized.startsWith('---\n') && !normalized.startsWith('---\r\n')) return null;
  const startLength = normalized.match(/^---\r?\n/)[0].length;
  const rest = normalized.slice(startLength);
  const endMatch = rest.match(/\r?\n---\r?\n/);
  if (!endMatch || endMatch.index === undefined) return null;
  return { yaml: rest.slice(0, endMatch.index), body: rest.slice(endMatch.index + endMatch[0].length) };
}

export function parseFrontMatter(markdown) {
  const parts = splitFrontMatter(markdown);
  if (!parts) return { data: {}, body: markdown, hasFrontMatter: false };
  const data = {};
  for (const line of parts.yaml.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const separator = line.indexOf(':');
    if (separator === -1) continue;
    const key = line.slice(0, separator).trim();
    if (key) data[key] = parseScalar(line.slice(separator + 1));
  }
  return { data, body: parts.body, hasFrontMatter: true };
}

// ── YAML serialization ─────────────────────────────────────────────────────

function serializeValue(value) {
  if (Array.isArray(value)) {
    if (!value.length) return '[]';
    return `[${value.map((v) => String(v)).join(', ')}]`;
  }
  const s = String(value ?? '');
  if (s.includes(':') || s.includes('#') || s.includes('"') || s.includes("'") ||
      s.startsWith('{') || s.startsWith('[')) {
    return `"${s.replace(/"/g, '\\"')}"`;
  }
  return s;
}

function serializeFrontMatter(data, body) {
  const lines = ['---'];
  for (const [key, value] of Object.entries(data)) lines.push(`${key}: ${serializeValue(value)}`);
  lines.push('---');
  lines.push('');
  return lines.join('\n') + body;
}

// ── Migration logic ────────────────────────────────────────────────────────

export function inferType(prefix) {
  if (!prefix) return 'Task';
  return PREFIX_TYPE_MAP[String(prefix).toUpperCase()] || 'Task';
}

function prefixOf(data) {
  if (data.prefix) return data.prefix;
  const match = String(data.id || '').match(/^([A-Za-z]+)-/);
  return match ? match[1] : '';
}

const asList = (value) => (Array.isArray(value) ? value : value ? [value] : []);

// Returns { status, tag } for a known status, or null for one the standard does not define.
function mapStatus(rawStatus, data) {
  const raw = String(rawStatus ?? '').trim();
  if (!raw) return { status: 'Inbox' };
  const current = CURRENT_STATUSES.find((s) => s.toLowerCase() === raw.toLowerCase());
  if (current) return { status: current };
  const legacy = LEGACY_STATUS_MAP[raw.toLowerCase()];
  if (!legacy) return null;
  const hasDeliveryEvidence = Boolean(String(data.developed ?? '').trim());
  const status = hasDeliveryEvidence && legacy.statusIfDeveloped ? legacy.statusIfDeveloped : legacy.status;
  return { status, tag: legacy.tag };
}

export function migrateData(data) {
  const mapped = mapStatus(data.status, data);
  if (!mapped) {
    return { updated: data, statusChanged: false, needsTriage: true, reason: `unknown status "${data.status}"` };
  }

  const updated = { ...data, status: mapped.status };

  if (!updated.type) updated.type = inferType(prefixOf(updated));

  const tags = asList(updated.tags);
  if (mapped.tag && !tags.includes(mapped.tag)) tags.push(mapped.tag);
  updated.tags = tags;
  updated.blocked_by = asList(updated.blocked_by);

  if (!updated.release) updated.release = 'Unassigned';

  // Optional standard fields (BACKLOG_STANDARD "Optional front matter"), added empty when missing.
  for (const f of ['developed', 'tested', 'deployed', 'archive_reason']) {
    if (updated[f] === undefined) updated[f] = '';
  }

  return { updated, statusChanged: data.status !== updated.status, needsTriage: false };
}

function targetFolder(status) {
  return FOLDER_FOR_STATUS[status] || 'active';
}

// ── File processing ────────────────────────────────────────────────────────

async function processFile(filePath, sourceFolder) {
  const raw = await fs.readFile(filePath, 'utf8');
  const { data, body, hasFrontMatter } = parseFrontMatter(raw);

  if (!hasFrontMatter) return { action: 'not-a-card', reason: 'no front matter' };
  if (!data.id) return { action: 'not-a-card', reason: 'front matter has no id' };

  const result = migrateData(data);
  if (result.needsTriage) return { action: 'triage', reason: result.reason };

  const { updated, statusChanged } = result;
  const destFolder = targetFolder(updated.status);
  const needsMove = destFolder !== sourceFolder;
  const newContent = serializeFrontMatter(updated, body);

  if (newContent === raw && !needsMove) return { action: 'unchanged' };

  const changes = [];
  if (statusChanged) changes.push(`status: ${data.status || '(blank)'} → ${updated.status}`);
  const addedTags = updated.tags.filter((t) => !asList(data.tags).includes(t));
  if (addedTags.length) changes.push(`tags +${addedTags.join(', +')}`);
  if (needsMove) changes.push(`folder: ${sourceFolder}/ → ${destFolder}/`);
  const addedFields = Object.keys(updated).filter((f) => data[f] === undefined);
  if (addedFields.length) changes.push(`added: ${addedFields.join(', ')}`);

  return { action: needsMove ? 'move' : 'update', changes, destFolder, newContent };
}

async function pathExists(p) {
  try { await fs.access(p); return true; } catch { return false; }
}

// projectPath is a repo's docs/project folder (the one holding backlog/).
export async function migrateProject(projectPath, { dryRun = false } = {}) {
  const backlogRoot = path.join(projectPath, 'backlog');
  const report = { updated: 0, moved: 0, unchanged: 0, log: [], needsTriage: [], notCards: [], conflicts: [] };

  for (const folder of CARD_FOLDERS) {
    const folderPath = path.join(backlogRoot, folder);
    let entries;
    try {
      entries = await fs.readdir(folderPath, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const dirent of entries) {
      const entry = dirent.name;
      const rel = `${folder}/${entry}`;
      if (!dirent.isFile()) { report.notCards.push(`${rel} — not a file`); continue; }
      if (!entry.toLowerCase().endsWith('.md')) { report.notCards.push(`${rel} — not markdown`); continue; }

      const filePath = path.join(folderPath, entry);
      const result = await processFile(filePath, folder);

      if (result.action === 'not-a-card') {
        report.notCards.push(`${rel} — ${result.reason}`);
      } else if (result.action === 'triage') {
        report.needsTriage.push(`${rel} — ${parseFrontMatter(await fs.readFile(filePath, 'utf8')).data.id}: ${result.reason}`);
      } else if (result.action === 'unchanged') {
        report.unchanged++;
      } else if (result.action === 'update') {
        report.updated++;
        report.log.push(`  UPDATE ${rel} — ${result.changes.join('; ')}`);
        if (!dryRun) await fs.writeFile(filePath, result.newContent, 'utf8');
      } else if (result.action === 'move') {
        const destDir = path.join(backlogRoot, result.destFolder);
        const destPath = path.join(destDir, entry);
        if (await pathExists(destPath)) {
          report.conflicts.push(`${rel} → ${result.destFolder}/${entry} — destination already exists; nothing changed`);
          continue;
        }
        report.moved++;
        report.log.push(`  MOVE  ${rel} → ${result.destFolder}/${entry} — ${result.changes.join('; ')}`);
        if (!dryRun) {
          await fs.mkdir(destDir, { recursive: true });
          await fs.writeFile(destPath, result.newContent, { encoding: 'utf8', flag: 'wx' });
          await fs.unlink(filePath);
        }
      }
    }
  }

  return report;
}

// ── Main ───────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const args = { dryRun: false, projects: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dry-run') args.dryRun = true;
    else if (argv[i] === '--project') {
      const value = argv[++i];
      if (!value) throw new Error('--project needs a path to a docs/project folder');
      args.projects.push({ label: path.basename(path.resolve(value, '..', '..')), path: path.resolve(value) });
    } else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  return args;
}

async function loadConfigProjects() {
  let config;
  try {
    config = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));
  } catch {
    throw new Error(`Could not read config at ${CONFIG_PATH}. Pass --project <docs/project path> instead.`);
  }
  return (config.projects || []).filter((p) => p.label !== 'PM Tools');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const projects = args.projects.length ? args.projects : await loadConfigProjects();

  if (args.dryRun) console.log('DRY RUN — no files will be changed\n');

  const totals = { updated: 0, moved: 0, triage: 0, notCards: 0, conflicts: 0 };

  for (const project of projects) {
    console.log(`\n── ${project.label} (${project.path})`);
    if (!(await pathExists(path.join(project.path, 'backlog')))) {
      console.log('  MISSING backlog/ folder — project skipped');
      totals.conflicts++;
      continue;
    }
    const r = await migrateProject(project.path, { dryRun: args.dryRun });
    for (const line of r.log) console.log(line);
    for (const line of r.needsTriage) console.log(`  NEEDS TRIAGE ${line}`);
    for (const line of r.notCards) console.log(`  NOT A CARD ${line}`);
    for (const line of r.conflicts) console.log(`  CONFLICT ${line}`);
    console.log(`  → ${r.updated} updated, ${r.moved} moved, ${r.unchanged} unchanged, ` +
      `${r.needsTriage.length} need triage, ${r.notCards.length} not cards, ${r.conflicts.length} conflicts`);
    totals.updated += r.updated;
    totals.moved += r.moved;
    totals.triage += r.needsTriage.length;
    totals.notCards += r.notCards.length;
    totals.conflicts += r.conflicts.length;
  }

  console.log(`\n${'─'.repeat(60)}`);
  console.log(`Total: ${totals.updated} updated, ${totals.moved} moved, ${totals.triage} need triage, ` +
    `${totals.notCards} not cards, ${totals.conflicts} conflicts`);
  if (totals.notCards) console.log('Move NOT A CARD files out of the backlog folders (they are not cards).');
  if (totals.triage || totals.conflicts) {
    console.log('Set the status of NEEDS TRIAGE cards by hand (Inbox/Ready/In Progress/Review/Done) and re-run.');
    process.exitCode = 2;
  }
  if (args.dryRun) console.log('\nRe-run without --dry-run to apply changes.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(err.message || err); process.exit(1); });
}
