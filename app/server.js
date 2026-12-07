import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { exec } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = __dirname;
export const APP_CONFIG_PATH = path.resolve(APP_ROOT, 'pm-tools-config.json');
const DEFAULT_PROJECT_COLOR = '#253858';

function readStartupAppConfig() {
  try {
    return JSON.parse(fsSync.readFileSync(APP_CONFIG_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function resolveDefaultProjectPath() {
  const savedConfig = readStartupAppConfig();
  if (Array.isArray(savedConfig.projects) && savedConfig.projects.length) {
    const active = savedConfig.projects.find((p) => p.id === savedConfig.activeProjectId) || savedConfig.projects[0];
    if (active?.path) return path.resolve(active.path);
  }
  if (savedConfig.projectPath) return path.resolve(savedConfig.projectPath);
  const projectArgIndex = process.argv.indexOf('--project');
  const cliProjectPath = projectArgIndex !== -1 ? process.argv[projectArgIndex + 1] : '';
  if (process.env.PM_TOOLS_PROJECT_PATH) return path.resolve(process.env.PM_TOOLS_PROJECT_PATH);
  if (cliProjectPath) return path.resolve(cliProjectPath);
  const standaloneExamplePath = path.resolve(APP_ROOT, '..', 'examples', 'project');
  if (fsSync.existsSync(standaloneExamplePath)) return standaloneExamplePath;
  return path.resolve(APP_ROOT, '..', '..', 'project');
}

const DEFAULT_PROJECT_PATH = resolveDefaultProjectPath();
const _startupConfig = readStartupAppConfig();

// ── Constants ──────────────────────────────────────────────────────────────

export const TYPE_PREFIX_MAP = {
  Feature: 'FEAT',
  Bug: 'BUG',
  Enhancement: 'ENH',
  Refactor: 'REFA',
  Documentation: 'DOC',
  Spike: 'SPIKE',
  Security: 'SEC',
  Task: 'TASK',
};
const PREFIX_TYPE_MAP = Object.fromEntries(Object.entries(TYPE_PREFIX_MAP).map(([t, p]) => [p, t]));
const APPROVED_PREFIXES = Object.values(TYPE_PREFIX_MAP);
const PRIORITIES = ['Critical', 'High', 'Medium', 'Low', 'Someday'];
const EFFORTS = ['XS', 'S', 'M', 'L', 'XL', 'Unknown'];
// The five lifecycle statuses (board lanes, edit form). BACKLOG_STANDARD 1.3.0 "Status".
const STATUSES = ['Inbox', 'Ready', 'In Progress', 'Review', 'Done'];
// `Archived` is kept as written: it marks an explicitly withdrawn item and lives in archived/ (it is not Done).
const ARCHIVED = 'Archived';
const VALID_STATUSES = [...STATUSES, ARCHIVED];

// BACKLOG_STANDARD 1.3.0 "Legacy Status Mapping". Keys are lower-case; values are matched ignoring case and
// repeated spaces. `tag` is the condition tag the standard adds; `statusIfDeveloped` applies when the card has a
// `developed:` date (the delivery evidence). Same table as app/migrate-cards.js.
const LEGACY_STATUS_MAP = {
  backlog: { status: 'Inbox' },
  'needs validation': { status: 'Review' },
  'ready to release': { status: 'Review' },
  blocked: { status: 'Inbox', tag: 'blocked' },
  deferred: { status: 'Inbox', tag: 'deferred' },
  developed: { status: 'Review' },
  dispatched: { status: 'In Progress', statusIfDeveloped: 'Review' },
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const KNOWN_SECTION_TITLES = ['Summary', 'Acceptance Criteria', 'Implementation Notes', 'Notes'];

// ── Parsing ────────────────────────────────────────────────────────────────

function parseScalar(value) {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed.slice(1, -1).split(',').map((e) => parseScalar(e)).filter(Boolean);
  }
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function parseFrontMatter(markdown) {
  const normalized = markdown.replace(/^﻿/, '');
  if (!normalized.startsWith('---\n') && !normalized.startsWith('---\r\n')) return { data: {}, body: markdown };
  const delimiterMatch = normalized.match(/^---\r?\n/);
  const startLength = delimiterMatch?.[0]?.length ?? 4;
  const rest = normalized.slice(startLength);
  const endMatch = rest.match(/\r?\n---\r?\n/);
  if (!endMatch || endMatch.index === undefined) return { data: {}, body: markdown };
  const yaml = rest.slice(0, endMatch.index);
  const body = rest.slice(endMatch.index + endMatch[0].length);
  const data = {};
  for (const line of yaml.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const separator = line.indexOf(':');
    if (separator === -1) continue;
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1);
    if (key) data[key] = parseScalar(value);
  }
  return { data, body };
}

function normalizeSectionTitle(title) {
  return title.trim().replace(/\s+/g, ' ');
}

function sectionKey(title) {
  return normalizeSectionTitle(title).toLowerCase();
}

export function parseBodySections(body) {
  const sections = {};
  const otherSections = [];
  const knownKeys = new Map(KNOWN_SECTION_TITLES.map((t) => [sectionKey(t), t]));
  const headingPattern = /^##\s+(.+?)\s*#*\s*$/gm;
  const headings = [];
  let match;
  while ((match = headingPattern.exec(body)) !== null) {
    headings.push({ title: normalizeSectionTitle(match[1]), start: match.index, contentStart: headingPattern.lastIndex });
  }
  for (let i = 0; i < headings.length; i++) {
    const heading = headings[i];
    const next = headings[i + 1];
    const rawContent = body.slice(heading.contentStart, next ? next.start : body.length);
    const content = rawContent.replace(/^\r?\n/, '').replace(/\s+$/, '');
    const knownTitle = knownKeys.get(sectionKey(heading.title));
    if (knownTitle) {
      sections[knownTitle] = { title: heading.title, content };
    } else {
      otherSections.push({ title: heading.title, content });
    }
  }
  return { rawBody: body, sections, otherSections };
}

// ── Utilities ──────────────────────────────────────────────────────────────

function publicItemPath(projectPath, filePath) {
  return path.relative(projectPath, filePath).split(path.sep).join('/');
}

function todayIsoDate() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function currentIsoTimestamp() {
  return new Date().toISOString();
}

export function prefixFromType(type) {
  return TYPE_PREFIX_MAP[String(type ?? '').trim()] || '';
}

export function typeFromPrefix(prefix) {
  return PREFIX_TYPE_MAP[String(prefix ?? '').trim().toUpperCase()] || 'Unknown';
}

function isValidIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value ?? ''))) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function slugifyTitle(title) {
  return String(title ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 72) || 'untitled';
}

function extractItemNumber(id) {
  const match = String(id ?? '').match(/^[A-Z]+-(\d{4})$/);
  return match ? Number(match[1]) : null;
}

function yamlLine(key, value = '') {
  if (Array.isArray(value)) {
    return `${key}: [${value.map((e) => String(e ?? '').replace(/[\r\n,[\]]/g, ' ').trim()).filter(Boolean).join(', ')}]`;
  }
  return `${key}: ${String(value ?? '').replace(/[\r\n]/g, ' ').trim()}`;
}

function normalizeTokenList(value) {
  if (Array.isArray(value)) return [...new Set(value.map((e) => String(e ?? '').trim()).filter(Boolean))];
  return [...new Set(String(value ?? '').split(/[\n,]+/).map((e) => e.trim()).filter(Boolean))];
}

function normalizeItemIdList(value) {
  return normalizeTokenList(value).map((e) => e.toUpperCase());
}

function normalizeText(value) {
  return String(value ?? '').trim();
}

function criteriaLines(value) {
  const lines = normalizeText(value).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.map((line) => {
    const clean = line.replace(/^[-*]\s+/, '').replace(/^\[[ xX]\]\s+/, '');
    return `- [ ] ${clean}`;
  }).join('\n');
}

function optionalSection(title, content) {
  const normalized = normalizeText(content);
  return normalized ? `\n## ${title}\n\n${normalized}\n` : '';
}

function sectionBlock(title, content) {
  return `\n## ${title}\n\n${String(content ?? '').trim()}\n`;
}

function normalizeProjectColor(value) {
  const color = String(value ?? '').trim();
  return /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : DEFAULT_PROJECT_COLOR;
}

function projectIdFromPath(projectPath) {
  const resolved = path.resolve(String(projectPath || DEFAULT_PROJECT_PATH));
  const hash = crypto.createHash('sha1').update(resolved.toLowerCase()).digest('hex').slice(0, 16);
  return `project-${hash || 'default'}`;
}

function idIsSafe(id) {
  return /^[A-Z]+-\d{4}$/.test(String(id ?? ''));
}

function releaseIdIsSafe(id) {
  return /^REL-\d{4}$/.test(String(id ?? ''));
}

function assertWithin(parent, child) {
  const relative = path.relative(parent, child);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('Resolved file path is outside the allowed project directory.');
  }
}

async function atomicWriteFile(filePath, content) {
  const directory = path.dirname(filePath);
  const basename = path.basename(filePath).replace(/^\.+/, '') || 'file';
  const tempPath = path.join(directory, `${basename}.${process.pid}.${Date.now()}.tmp`);
  await fs.writeFile(tempPath, content, 'utf8');
  await fs.rename(tempPath, filePath);
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw.trim()) return {};
  return JSON.parse(raw);
}

// ── Folder / status mapping ────────────────────────────────────────────────

function statusFolder(status) {
  if (status === 'Done') return 'completed';
  if (status === ARCHIVED) return 'archived';
  if (['Inbox', 'Ready', 'In Progress', 'Review'].includes(status)) return 'active';
  throw new Error(`Unsupported status: ${status}`);
}

/**
 * Reads a card's status the way BACKLOG_STANDARD 1.3.0 says to.
 * Returns { status, known, tag? }:
 *   - a current status (or Archived) is returned as is (case fixed); blank reads as Inbox;
 *   - a legacy status is mapped, with its condition tag when the standard adds one;
 *   - anything else is NOT guessed: `status` is the card's own value, untouched, and `known` is false so the
 *     item is flagged (validation error) until a person sets it.
 */
export function normalizeStatus(raw, data = {}) {
  const original = String(raw ?? '').trim();
  const key = original.replace(/\s+/g, ' ').toLowerCase();
  if (!key) return { status: 'Inbox', known: true };
  const current = VALID_STATUSES.find((s) => s.toLowerCase() === key);
  if (current) return { status: current, known: true };
  const legacy = LEGACY_STATUS_MAP[key];
  if (!legacy) return { status: original, known: false };
  const hasDeliveryEvidence = Boolean(String(data.developed ?? '').trim());
  const status = hasDeliveryEvidence && legacy.statusIfDeveloped ? legacy.statusIfDeveloped : legacy.status;
  return legacy.tag ? { status, known: true, tag: legacy.tag } : { status, known: true };
}

function normalizeLegacyTags(existingTags, statusInfo) {
  const tags = normalizeTokenList(existingTags);
  if (statusInfo.tag && !tags.includes(statusInfo.tag)) tags.push(statusInfo.tag);
  return tags;
}

// ── Backlog reading ────────────────────────────────────────────────────────

const READ_FOLDERS = ['active', 'completed', 'archived', 'deferred', 'items'];

async function readBacklogItemFile(projectPath, folder, fileName) {
  const filePath = path.join(projectPath, 'backlog', folder, fileName);
  const markdown = await fs.readFile(filePath, 'utf8');
  const { data, body } = parseFrontMatter(markdown);
  const { sections, otherSections } = parseBodySections(body);
  const statusInfo = normalizeStatus(data.status, data);
  const status = statusInfo.status;
  const tags = normalizeLegacyTags(data.tags, statusInfo);
  const prefix = data.prefix || String(data.id ?? '').split('-')[0] || '';
  return {
    id: data.id || fileName.replace(/\.md$/i, ''),
    type: data.type || typeFromPrefix(prefix) || 'Task',
    prefix,
    title: data.title || '',
    status,
    // True when the card's status is neither current nor a standard legacy value: shown as written, never
    // rewritten by PM Tools, and reported by validation until a person picks a status.
    statusUnknown: !statusInfo.known,
    priority: data.priority || 'Medium',
    effort: data.effort || 'Unknown',
    tags,
    blocked_by: normalizeItemIdList(data.blocked_by || data.blocks || []),
    created: data.created || '',
    updated: data.updated || '',
    folder: folder === 'items' ? 'active' : folder,
    fileName,
    path: publicItemPath(projectPath, filePath),
    rawBody: body,
    sections,
    otherSections,
    frontMatter: data,
  };
}

export async function readBacklogItems(projectPath = DEFAULT_PROJECT_PATH) {
  const backlogRoot = path.resolve(projectPath, 'backlog');
  const items = [];
  for (const folder of READ_FOLDERS) {
    const folderPath = path.join(backlogRoot, folder);
    let entries;
    try {
      entries = await fs.readdir(folderPath, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue;
      try {
        const item = await readBacklogItemFile(projectPath, folder, entry.name);
        items.push(item);
      } catch {
        // skip malformed files
      }
    }
  }
  // deduplicate by id (prefer first occurrence)
  const seen = new Set();
  const deduped = items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
  return { items: deduped, itemCount: deduped.length };
}

export async function getNextSequenceNumber(projectPath = DEFAULT_PROJECT_PATH) {
  const backlog = await readBacklogItems(projectPath);
  const numbers = backlog.items.map((item) => extractItemNumber(item.id)).filter((n) => Number.isInteger(n));
  const max = numbers.length ? Math.max(...numbers) : -1;
  if (max >= 9999) throw new Error('No backlog ID numbers remain in the supported 0000-9999 range.');
  return max + 1;
}

// ── pm-meta ────────────────────────────────────────────────────────────────

async function readPmMeta(projectPath = DEFAULT_PROJECT_PATH) {
  const metaPath = path.join(projectPath, '.pm-meta.json');
  try {
    return JSON.parse(await fs.readFile(metaPath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

async function updatePmMeta(projectPath, date) {
  const metaPath = path.join(projectPath, '.pm-meta.json');
  let meta = {};
  try { meta = JSON.parse(await fs.readFile(metaPath, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  meta.lastIndexRegeneration = date;
  await atomicWriteFile(metaPath, `${JSON.stringify(meta, null, 2)}\n`);
}

// ── App config ─────────────────────────────────────────────────────────────

function normalizeProjectRecord(project = {}, fallback = {}) {
  const rawPath = String(project.path || project.projectPath || fallback.path || '').trim();
  const resolvedPath = rawPath ? path.resolve(rawPath) : '';
  const label = String(project.label || project.projectLabel || fallback.label || (resolvedPath ? path.basename(resolvedPath) : '') || 'Project').trim();
  return {
    id: String(project.id || fallback.id || projectIdFromPath(resolvedPath || label)).trim(),
    label,
    path: resolvedPath,
    color: normalizeProjectColor(project.color || fallback.color),
    lastUsedAt: project.lastUsedAt || fallback.lastUsedAt || '',
  };
}

function dedupeProjects(projects = []) {
  const byPath = new Map();
  for (const p of projects) {
    const normalized = normalizeProjectRecord(p);
    if (!normalized.path) continue;
    const key = path.resolve(normalized.path).toLowerCase();
    byPath.set(key, { ...(byPath.get(key) || {}), ...normalized });
  }
  return [...byPath.values()];
}

export function normalizeAppConfig(cfg = {}) {
  const projects = [];
  if (Array.isArray(cfg.projects)) projects.push(...cfg.projects);
  if (cfg.projectPath) {
    projects.push({ id: cfg.activeProjectId || projectIdFromPath(cfg.projectPath), label: cfg.projectLabel || '', path: cfg.projectPath, color: cfg.projectColor || DEFAULT_PROJECT_COLOR, lastUsedAt: cfg.lastUsedAt || '' });
  }
  if (Array.isArray(cfg.recentProjects)) {
    for (const r of cfg.recentProjects) projects.push({ label: r.label || '', path: r.path || '', color: r.color || DEFAULT_PROJECT_COLOR, lastUsedAt: r.lastUsed || r.lastUsedAt || '' });
  }
  const normalizedProjects = dedupeProjects(projects);
  const activeProject = normalizedProjects.find((p) => p.id === cfg.activeProjectId)
    || normalizedProjects.find((p) => cfg.projectPath && path.resolve(p.path).toLowerCase() === path.resolve(cfg.projectPath).toLowerCase())
    || normalizedProjects[0] || null;
  return {
    activeProjectId: activeProject?.id || '',
    projects: normalizedProjects,
    activeProject,
    projectPath: activeProject?.path || '',
    projectLabel: activeProject?.label || '',
    recentProjects: normalizedProjects.filter((p) => p.id !== activeProject?.id).map((p) => ({ path: p.path, label: p.label, lastUsed: p.lastUsedAt || '' })),
  };
}

export async function readAppConfig(configPath = APP_CONFIG_PATH) {
  try {
    const raw = await fs.readFile(configPath, 'utf8');
    return normalizeAppConfig(JSON.parse(raw));
  } catch (error) {
    if (error.code === 'ENOENT') return normalizeAppConfig({});
    throw error;
  }
}

export async function writeAppConfig(patch, configPath = APP_CONFIG_PATH) {
  const current = await readAppConfig(configPath);
  const nextConfig = Array.isArray(patch.projects)
    ? { activeProjectId: patch.activeProjectId ?? current.activeProjectId, projects: patch.projects }
    : { ...current, ...patch };
  const updated = normalizeAppConfig(nextConfig);
  await atomicWriteFile(configPath, `${JSON.stringify({ activeProjectId: updated.activeProjectId, projects: updated.projects }, null, 2)}\n`);
  return updated;
}

export const runtimeConfig = normalizeAppConfig({ ..._startupConfig, projectPath: _startupConfig.projectPath || DEFAULT_PROJECT_PATH });

// ── Backlog item create ────────────────────────────────────────────────────

export function validateCreateBacklogInput(input = {}) {
  const errors = [];
  const type = String(input.type ?? '').trim();
  const derivedPrefix = prefixFromType(type);
  const prefix = derivedPrefix || String(input.prefix ?? '').trim().toUpperCase();
  const title = String(input.title ?? '').trim();
  const summary = String(input.summary ?? '').trim();
  const acceptanceCriteria = normalizeText(input.acceptanceCriteria);
  const priority = String(input.priority ?? 'Medium').trim() || 'Medium';
  const effort = String(input.effort ?? 'Unknown').trim() || 'Unknown';

  if (!type && !input.prefix) errors.push('type is required');
  if (type && !derivedPrefix) errors.push(`type must be one of: ${Object.keys(TYPE_PREFIX_MAP).join(', ')}`);
  if (!APPROVED_PREFIXES.includes(prefix)) errors.push('prefix must be an approved value');
  if (!title) errors.push('title is required');
  if (!summary) errors.push('summary is required');
  if (!acceptanceCriteria) errors.push('at least one acceptance criterion is required');
  if (!PRIORITIES.includes(priority)) errors.push('priority must be an approved value');
  if (!EFFORTS.includes(effort)) errors.push('effort must be an approved value');

  return {
    ok: errors.length === 0,
    errors,
    value: {
      prefix,
      type: type || typeFromPrefix(prefix),
      title,
      summary,
      acceptanceCriteria,
      priority,
      effort,
      implementationNotes: normalizeText(input.implementationNotes),
      notes: normalizeText(input.notes),
      tags: normalizeTokenList(input.tags),
      blocked_by: normalizeItemIdList(input.blocked_by ?? input.blockedBy),
    },
  };
}

export function buildBacklogItemMarkdown(input, { id, date }) {
  const frontMatter = [
    '---',
    yamlLine('id', id),
    yamlLine('type', input.type),
    yamlLine('title', input.title),
    yamlLine('status', 'Inbox'),
    yamlLine('priority', input.priority),
    yamlLine('effort', input.effort),
    yamlLine('tags', input.tags || []),
    yamlLine('blocked_by', input.blocked_by || []),
    yamlLine('created', date),
    yamlLine('updated', date),
    '---',
  ].join('\n');

  return `${frontMatter}\n\n# ${id}: ${input.title}\n`
    + `\n## Summary\n\n${input.summary}\n`
    + `\n## Acceptance Criteria\n\n${criteriaLines(input.acceptanceCriteria)}\n`
    + optionalSection('Implementation Notes', input.implementationNotes)
    + optionalSection('Notes', input.notes);
}

export async function createBacklogItem(input, projectPath = DEFAULT_PROJECT_PATH) {
  const validation = validateCreateBacklogInput(input);
  if (!validation.ok) return { error: validation.errors.join('; '), statusCode: 400 };

  const activePath = path.resolve(projectPath, 'backlog', 'active');
  assertWithin(path.resolve(projectPath, 'backlog'), activePath);
  await fs.mkdir(activePath, { recursive: true });

  const sequence = await getNextSequenceNumber(projectPath);
  const number = String(sequence).padStart(4, '0');
  const id = `${validation.value.prefix}-${number}`;
  const slug = slugifyTitle(validation.value.title);
  const fileName = `${id}-${slug}.md`;
  const filePath = path.resolve(activePath, fileName);
  assertWithin(activePath, filePath);

  try {
    await fs.access(filePath);
    return { error: `Backlog item file already exists: ${fileName}`, statusCode: 409 };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const currentBacklog = await readBacklogItems(projectPath);
  if (currentBacklog.items.some((item) => item.id === id)) {
    return { error: `Backlog item ID already exists: ${id}`, statusCode: 409 };
  }

  const date = todayIsoDate();
  const markdown = buildBacklogItemMarkdown(validation.value, { id, date });
  await fs.writeFile(filePath, markdown, { encoding: 'utf8', flag: 'wx' });

  let updatedBacklog;
  try {
    updatedBacklog = await readBacklogItems(projectPath);
    await updatePmMeta(projectPath, date);
  } catch (error) {
    await fs.unlink(filePath).catch(() => {});
    throw error;
  }

  const created = updatedBacklog.items.find((item) => item.id === id);
  return { item: created, id, filePath: created?.path || publicItemPath(projectPath, filePath), backlog: updatedBacklog };
}

// ── Backlog item update ────────────────────────────────────────────────────

function validateEditBacklogInput(input = {}, original = {}) {
  const errors = [];
  const status = String(input.status ?? original.status ?? '').trim();
  const priority = String(input.priority ?? original.priority ?? '').trim();
  const effort = String(input.effort ?? original.effort ?? '').trim();
  const title = String(input.title ?? original.title ?? '').trim();

  // A card with an unknown status may still be edited as long as its status is sent back unchanged.
  const keepsUnknownStatus = Boolean(original.statusUnknown) && status === original.status;

  if (!title) errors.push('title is required');
  if (!VALID_STATUSES.includes(status) && !keepsUnknownStatus) errors.push(`status must be one of: ${VALID_STATUSES.join(', ')}`);
  if (!PRIORITIES.includes(priority)) errors.push('priority must be an approved value');
  if (!EFFORTS.includes(effort)) errors.push('effort must be an approved value');

  const value = { title, status, priority, effort, keepsUnknownStatus };
  if (Object.hasOwn(input, 'tags')) value.tags = normalizeTokenList(input.tags);
  if (Object.hasOwn(input, 'blocked_by')) value.blocked_by = normalizeItemIdList(input.blocked_by);
  if (Object.hasOwn(input, 'blockedBy')) value.blocked_by = normalizeItemIdList(input.blockedBy);
  if (Object.hasOwn(input, 'summary')) value.summary = normalizeText(input.summary);
  if (Object.hasOwn(input, 'acceptanceCriteria')) value.acceptanceCriteria = normalizeText(input.acceptanceCriteria);
  if (Object.hasOwn(input, 'implementationNotes')) value.implementationNotes = normalizeText(input.implementationNotes);
  if (Object.hasOwn(input, 'notes')) value.notes = normalizeText(input.notes);

  return { ok: errors.length === 0, errors, value };
}

// Sets `key: value` in a list of front-matter lines, in place. A key that is already there keeps its position
// (its old value and any indented continuation lines are replaced); a missing key is appended.
function setFrontMatterLine(lines, key, value) {
  const keyPattern = new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:`);
  const index = lines.findIndex((line) => keyPattern.test(line));
  if (index === -1) { lines.push(yamlLine(key, value)); return; }
  let end = index + 1;
  while (end < lines.length && /^(\s+\S|-\s)/.test(lines[end])) end++;
  lines.splice(index, end - index, yamlLine(key, value));
}

// Replaces the text of one `## Title` section in a body, leaving every other byte as it was. The section
// boundaries match parseBodySections, so the text replaced is exactly the text the edit form was shown.
function replaceBodySection(body, title, content, { removeWhenEmpty = false } = {}) {
  const headingPattern = /^##\s+(.+?)\s*#*\s*$/gm;
  const headings = [];
  let match;
  while ((match = headingPattern.exec(body)) !== null) {
    // The pattern's trailing \s* can run past the heading's line break, so the content starts at that break.
    const lineEnd = body.indexOf('\n', match.index);
    headings.push({ title: normalizeSectionTitle(match[1]), start: match.index, contentStart: lineEnd === -1 ? body.length : lineEnd });
  }
  const at = headings.findIndex((h) => sectionKey(h.title) === sectionKey(title));
  const text = String(content ?? '').trim();
  if (at === -1) {
    if (!text) return body;
    return `${body.replace(/\s+$/, '')}\n\n## ${title}\n\n${text}\n`;
  }
  const next = headings[at + 1];
  const end = next ? next.start : body.length;
  if (!text && removeWhenEmpty) {
    return body.slice(0, headings[at].start) + body.slice(end);
  }
  const replacement = next ? `\n\n${text}\n\n` : `\n\n${text}\n`;
  return body.slice(0, headings[at].contentStart) + replacement + body.slice(end);
}

// BUG-0029: the edit form changes only what it edits. Every other front-matter line (release, developed, old v1
// keys) and every other body section (Testing Notes, Changed Files, ...) stays as it was, in its place, and the
// file keeps its line endings. Removing non-standard fields is migrate-cards.js's job, not the edit form's.
function buildEditedBacklogMarkdown(original, input, date, rawMarkdown = '') {
  const crlf = /\r\n/.test(rawMarkdown);
  const text = String(rawMarkdown).replace(/^﻿/, '').replace(/\r\n/g, '\n');

  let fmLines = [];
  let body = text;
  const fmMatch = text.match(/^---\n([\s\S]*?)\n---\n/);
  if (fmMatch) {
    fmLines = fmMatch[1].split('\n');
    body = text.slice(fmMatch[0].length);
  }

  const fm = original.frontMatter || {};
  const hasKey = (key) => fmLines.some((l) => new RegExp(`^${key}\\s*:`).test(l));
  const asText = (value) => (Array.isArray(value) ? value.join(',') : String(value ?? '').trim());
  // A key is rewritten only when its value changes (or it is missing), so an untouched line keeps its exact text.
  const setIfChanged = (key, value) => {
    if (hasKey(key) && asText(fm[key]) === asText(value)) return;
    setFrontMatterLine(fmLines, key, value);
  };
  if (!hasKey('id')) fmLines.unshift(yamlLine('id', original.id));
  if (!hasKey('type')) setFrontMatterLine(fmLines, 'type', original.type || typeFromPrefix(original.prefix));
  setIfChanged('title', input.title);
  setIfChanged('status', input.status);
  setIfChanged('priority', input.priority);
  setIfChanged('effort', input.effort);
  setIfChanged('tags', input.tags ?? normalizeTokenList(fm.tags));
  if (input.blocked_by || !hasKey('blocked_by')) setIfChanged('blocked_by', input.blocked_by ?? normalizeItemIdList(fm.blocked_by));
  if (!hasKey('created')) setFrontMatterLine(fmLines, 'created', fm.created || date);
  setFrontMatterLine(fmLines, 'updated', date);

  // The card heading follows the title.
  const headingPattern = new RegExp(`^# ${String(original.id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b.*$`, 'm');
  if (headingPattern.test(body)) {
    body = body.replace(headingPattern, () => `# ${original.id}: ${input.title}`);
  } else if (!/^#\s/m.test(body)) {
    body = `\n# ${original.id}: ${input.title}\n${body}`;
  }

  // Only sections whose text the form changed are rewritten; unchanged text keeps its exact bytes.
  const edits = [
    ['Summary', 'summary', { removeWhenEmpty: false }],
    ['Acceptance Criteria', 'acceptanceCriteria', { removeWhenEmpty: false, emptyText: '- [ ] Not specified yet.' }],
    ['Implementation Notes', 'implementationNotes', { removeWhenEmpty: true }],
    ['Notes', 'notes', { removeWhenEmpty: true }],
  ];
  for (const [title, key, options] of edits) {
    if (!Object.hasOwn(input, key)) continue;
    // Textareas send LF line breaks; compare without line-ending noise so an untouched section stays as it was.
    const before = String(original.sections?.[title]?.content ?? '').replace(/\r\n/g, '\n').trim();
    const after = String(input[key] ?? '').replace(/\r\n/g, '\n').trim() || options.emptyText || '';
    if (after === before) continue;
    body = replaceBodySection(body, title, after, options);
  }

  const out = `---\n${fmLines.join('\n')}\n---\n${body}`;
  return crlf ? out.replace(/\n/g, '\r\n') : out;
}

async function replaceOrMoveFile({ oldPath, targetPath, content }) {
  const tempPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  const samePath = oldPath === targetPath;
  await fs.writeFile(tempPath, content, { encoding: 'utf8', flag: 'wx' });
  if (samePath) { await fs.rename(tempPath, targetPath); return; }
  try {
    await fs.access(targetPath);
    await fs.unlink(tempPath).catch(() => {});
    throw new Error('Target backlog filename already exists.');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await fs.rename(tempPath, targetPath);
  try {
    await fs.unlink(oldPath);
  } catch (error) {
    await fs.unlink(targetPath).catch(() => {});
    throw error;
  }
}

export async function updateBacklogItem(id, input, projectPath = DEFAULT_PROJECT_PATH) {
  if (!idIsSafe(id)) return { error: 'Invalid backlog item ID.', statusCode: 400 };
  const backlogRoot = path.resolve(projectPath, 'backlog');
  const backlog = await readBacklogItems(projectPath);
  const original = backlog.items.find((item) => item.id === id);
  if (!original) return { error: `Backlog item not found: ${id}`, statusCode: 404 };

  const validation = validateEditBacklogInput(input, original);
  if (!validation.ok) return { error: validation.errors.join('; '), statusCode: 400 };

  const oldPath = path.resolve(projectPath, original.path);
  assertWithin(backlogRoot, oldPath);

  // An unknown status has no folder of its own: the card stays where it is.
  const targetFolderPath = validation.value.keepsUnknownStatus
    ? path.dirname(oldPath)
    : path.resolve(backlogRoot, statusFolder(validation.value.status));
  assertWithin(backlogRoot, targetFolderPath);
  await fs.mkdir(targetFolderPath, { recursive: true });
  const targetFileName = `${original.id}-${slugifyTitle(validation.value.title)}.md`;
  const targetPath = path.resolve(targetFolderPath, targetFileName);
  assertWithin(backlogRoot, targetPath);

  const date = todayIsoDate();
  const rawMarkdown = await fs.readFile(oldPath, 'utf8');
  const markdown = buildEditedBacklogMarkdown(original, validation.value, date, rawMarkdown);
  try {
    await replaceOrMoveFile({ oldPath, targetPath, content: markdown });
  } catch (error) {
    if (/Target backlog filename already exists/.test(error.message)) return { error: error.message, statusCode: 409 };
    throw error;
  }

  const updatedBacklog = await readBacklogItems(projectPath);
  await updatePmMeta(projectPath, date);

  const item = updatedBacklog.items.find((c) => c.id === id);
  return {
    id,
    item,
    oldPath: original.path,
    newPath: item?.path || publicItemPath(projectPath, targetPath),
    moved: original.path !== (item?.path || publicItemPath(projectPath, targetPath)),
    backlog: updatedBacklog,
  };
}

export async function deleteBacklogItem(id, projectPath = DEFAULT_PROJECT_PATH) {
  if (!idIsSafe(id)) return { error: 'Invalid backlog item ID.', statusCode: 400 };
  const backlog = await readBacklogItems(projectPath);
  const item = backlog.items.find((i) => i.id === id);
  if (!item) return { error: `Backlog item not found: ${id}`, statusCode: 404 };
  const filePath = path.resolve(projectPath, item.path);
  assertWithin(path.resolve(projectPath, 'backlog'), filePath);
  await fs.unlink(filePath);
  const updatedBacklog = await readBacklogItems(projectPath);
  await updatePmMeta(projectPath, todayIsoDate());
  return { id, deleted: true, backlog: updatedBacklog };
}

// ── Releases ───────────────────────────────────────────────────────────────

function releaseNextId(existing) {
  const nums = existing.map((r) => {
    const m = String(r.id).match(/^REL-(\d{4})$/);
    return m ? Number(m[1]) : null;
  }).filter((n) => n !== null);
  const max = nums.length ? Math.max(...nums) : -1;
  return `REL-${String(max + 1).padStart(4, '0')}`;
}

function buildReleaseMarkdown(release) {
  const fm = [
    '---',
    yamlLine('id', release.id),
    yamlLine('title', release.title),
    yamlLine('status', release.status || 'Draft'),
    yamlLine('created', release.created),
    yamlLine('dispatched', release.dispatched || ''),
    yamlLine('items', release.items || []),
    '---',
  ].join('\n');
  return `${fm}\n\n# Release: ${release.title}\n`;
}

async function readReleaseFiles(projectPath) {
  const releasesPath = path.resolve(projectPath, 'backlog', 'releases');
  let entries = [];
  try {
    entries = await fs.readdir(releasesPath, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const releases = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue;
    if (entry.name.includes('-work-package')) continue;
    const filePath = path.join(releasesPath, entry.name);
    const markdown = await fs.readFile(filePath, 'utf8');
    const { data } = parseFrontMatter(markdown);
    const id = data.id || entry.name.replace(/\.md$/i, '');
    const wpPath = path.join(releasesPath, `${id}-work-package.md`);
    const hasWorkPackage = fsSync.existsSync(wpPath);
    releases.push({
      id,
      title: data.title || `Release ${id}`,
      status: data.status || 'Draft',
      created: data.created || '',
      dispatched: data.dispatched || '',
      items: normalizeItemIdList(data.items || []),
      path: publicItemPath(projectPath, filePath),
      fileName: entry.name,
      workPackagePath: hasWorkPackage ? publicItemPath(projectPath, wpPath) : null,
    });
  }
  return releases.sort((a, b) => a.id.localeCompare(b.id));
}

export async function getReleases(projectPath = DEFAULT_PROJECT_PATH) {
  const releases = await readReleaseFiles(projectPath);
  const backlog = await readBacklogItems(projectPath);
  const itemById = new Map(backlog.items.map((item) => [item.id, item]));
  return releases.map((release) => ({
    ...release,
    itemDetails: release.items.map((id) => {
      const item = itemById.get(id);
      return item ? { id, title: item.title, status: item.status, priority: item.priority, effort: item.effort } : { id, title: '(missing)', status: 'Missing', priority: '', effort: '' };
    }),
  }));
}

export async function createRelease(input = {}, projectPath = DEFAULT_PROJECT_PATH) {
  const title = String(input.title ?? '').trim();
  if (!title) return { error: 'title is required', statusCode: 400 };
  const itemIds = normalizeItemIdList(input.items || []);
  const releasesPath = path.resolve(projectPath, 'backlog', 'releases');
  await fs.mkdir(releasesPath, { recursive: true });
  const existing = await readReleaseFiles(projectPath);
  const id = releaseNextId(existing);
  const date = todayIsoDate();
  const release = { id, title, status: 'Draft', created: date, dispatched: '', items: itemIds };
  const filePath = path.resolve(releasesPath, `${id}.md`);
  assertWithin(releasesPath, filePath);
  await fs.writeFile(filePath, buildReleaseMarkdown(release), { encoding: 'utf8', flag: 'wx' });
  return { release, path: publicItemPath(projectPath, filePath) };
}

export async function updateRelease(id, input = {}, projectPath = DEFAULT_PROJECT_PATH) {
  const releaseId = String(id ?? '').trim();
  if (!releaseIdIsSafe(releaseId)) return { error: 'Invalid release ID.', statusCode: 400 };
  const releasesPath = path.resolve(projectPath, 'backlog', 'releases');
  const filePath = path.resolve(releasesPath, `${releaseId}.md`);
  assertWithin(releasesPath, filePath);
  let existing;
  try {
    const markdown = await fs.readFile(filePath, 'utf8');
    const { data } = parseFrontMatter(markdown);
    existing = { id: releaseId, title: data.title || `Release ${releaseId}`, status: data.status || 'Draft', created: data.created || todayIsoDate(), dispatched: data.dispatched || '', items: normalizeItemIdList(data.items || []) };
  } catch (error) {
    if (error.code === 'ENOENT') return { error: `Release not found: ${releaseId}`, statusCode: 404 };
    throw error;
  }
  const updated = {
    ...existing,
    title: input.title ?? existing.title,
    status: input.status ?? existing.status,
    items: Object.hasOwn(input, 'items') ? normalizeItemIdList(input.items) : existing.items,
  };
  await atomicWriteFile(filePath, buildReleaseMarkdown(updated));
  return { release: updated, path: publicItemPath(projectPath, filePath) };
}

export async function deleteRelease(id, projectPath = DEFAULT_PROJECT_PATH) {
  const releaseId = String(id ?? '').trim();
  if (!releaseIdIsSafe(releaseId)) return { error: 'Invalid release ID.', statusCode: 400 };
  const releasesPath = path.resolve(projectPath, 'backlog', 'releases');
  const filePath = path.resolve(releasesPath, `${releaseId}.md`);
  assertWithin(releasesPath, filePath);
  try {
    await fs.unlink(filePath);
  } catch (error) {
    if (error.code === 'ENOENT') return { error: `Release not found: ${releaseId}`, statusCode: 404 };
    throw error;
  }
  return { id: releaseId, deleted: true };
}

function generateWorkPackage(release, items) {
  const date = todayIsoDate();
  const header = `# Release: ${release.title}
# Dispatched: ${date}

## Instructions for Claude Code

Work through each item below in order. For each item:
1. Read the Acceptance Criteria carefully before writing any code.
2. Implement until all criteria are met.
3. After completing ALL items, update each item's \`status\` field in its frontmatter to \`Review\`.

Do not commit or push changes — the project owner will handle version control.

---
`;
  const sections = items.map((item, index) => {
    const { sections } = parseBodySections(item.rawBody || '');
    const summary = sections['Summary']?.content || '';
    const ac = sections['Acceptance Criteria']?.content || '';
    const implNotes = sections['Implementation Notes']?.content || '';
    let block = `## Item ${index + 1} of ${items.length}: ${item.id} — ${item.title}\n\n`;
    block += `**Type:** ${item.type} | **Priority:** ${item.priority} | **Effort:** ${item.effort}\n\n`;
    if (summary) block += `### Summary\n\n${summary}\n\n`;
    if (ac) block += `### Acceptance Criteria\n\n${ac}\n\n`;
    if (implNotes) block += `### Implementation Notes\n\n${implNotes}\n\n`;
    return block.trimEnd();
  });
  return `${header}\n${sections.join('\n\n---\n\n')}\n`;
}

export async function dispatchRelease(id, projectPath = DEFAULT_PROJECT_PATH) {
  const releaseId = String(id ?? '').trim();
  if (!releaseIdIsSafe(releaseId)) return { error: 'Invalid release ID.', statusCode: 400 };
  const releasesPath = path.resolve(projectPath, 'backlog', 'releases');
  const filePath = path.resolve(releasesPath, `${releaseId}.md`);
  assertWithin(releasesPath, filePath);

  let release;
  try {
    const markdown = await fs.readFile(filePath, 'utf8');
    const { data } = parseFrontMatter(markdown);
    release = { id: releaseId, title: data.title || `Release ${releaseId}`, status: data.status || 'Draft', created: data.created || todayIsoDate(), dispatched: data.dispatched || '', items: normalizeItemIdList(data.items || []) };
  } catch (error) {
    if (error.code === 'ENOENT') return { error: `Release not found: ${releaseId}`, statusCode: 404 };
    throw error;
  }

  if (!release.items.length) return { error: 'Release has no items to dispatch.', statusCode: 400 };

  const backlog = await readBacklogItems(projectPath);
  const itemsToDispatch = release.items.map((itemId) => backlog.items.find((i) => i.id === itemId)).filter(Boolean);
  const missing = release.items.filter((itemId) => !backlog.items.find((i) => i.id === itemId));

  const workPackage = generateWorkPackage(release, itemsToDispatch);

  // Save work package file
  const packageFileName = `${releaseId}-work-package.md`;
  const packagePath = path.resolve(releasesPath, packageFileName);
  assertWithin(releasesPath, packagePath);
  await atomicWriteFile(packagePath, workPackage);

  // Mark items In Progress
  const date = todayIsoDate();
  for (const item of itemsToDispatch) {
    if (['Inbox', 'Ready'].includes(item.status)) {
      await updateBacklogItem(item.id, { title: item.title, status: 'In Progress', priority: item.priority, effort: item.effort, tags: item.tags, blocked_by: item.blocked_by }, projectPath);
    }
  }

  // Update release status
  const dispatched = { ...release, status: 'Dispatched', dispatched: date };
  await atomicWriteFile(filePath, buildReleaseMarkdown(dispatched));

  return {
    release: dispatched,
    workPackage,
    packagePath: publicItemPath(projectPath, packagePath),
    dispatchedCount: itemsToDispatch.length,
    missingItems: missing,
  };
}

// ── Project config management ──────────────────────────────────────────────

async function hasBacklogFolder(projectPath) {
  try {
    const stat = await fs.stat(path.join(projectPath, 'backlog'));
    return stat.isDirectory();
  } catch {
    return false;
  }
}

async function resolveProjectDataPath(inputPath) {
  const requested = path.resolve(String(inputPath ?? '').trim());
  const candidates = [
    { path: requested, inferred: false },
    { path: path.join(requested, 'project'), inferred: true },
    { path: path.join(requested, 'docs', 'project'), inferred: true },
  ];
  for (const candidate of candidates) {
    if (await hasBacklogFolder(candidate.path)) return { requested, resolved: candidate.path, inferred: candidate.inferred };
  }
  return { requested, resolved: requested, inferred: false };
}

export async function addProjectToConfig(input = {}, configPath = APP_CONFIG_PATH) {
  const current = await readAppConfig(configPath);
  const { resolved } = await resolveProjectDataPath(input.path);
  const project = normalizeProjectRecord({ label: input.label, path: resolved, color: input.color, lastUsedAt: currentIsoTimestamp() });
  const projects = dedupeProjects([...current.projects.filter((p) => path.resolve(p.path).toLowerCase() !== project.path.toLowerCase()), project]);
  const updated = normalizeAppConfig({ activeProjectId: current.activeProjectId || project.id, projects });
  await atomicWriteFile(configPath, `${JSON.stringify({ activeProjectId: updated.activeProjectId, projects: updated.projects }, null, 2)}\n`);
  return { config: updated, project };
}

export async function updateProjectInConfig(id, input = {}, configPath = APP_CONFIG_PATH) {
  const current = await readAppConfig(configPath);
  const existing = current.projects.find((p) => p.id === id);
  if (!existing) return { error: `Project not found: ${id}`, statusCode: 404 };
  const updatedProject = normalizeProjectRecord({ ...existing, label: input.label ?? existing.label, path: input.path ?? existing.path, color: input.color ?? existing.color }, existing);
  const projects = current.projects.map((p) => (p.id === id ? updatedProject : p));
  const updated = normalizeAppConfig({ activeProjectId: current.activeProjectId, projects });
  await atomicWriteFile(configPath, `${JSON.stringify({ activeProjectId: updated.activeProjectId, projects: updated.projects }, null, 2)}\n`);
  return { config: updated, project: updatedProject };
}

export async function removeProjectFromConfig(id, configPath = APP_CONFIG_PATH) {
  const current = await readAppConfig(configPath);
  const project = current.projects.find((p) => p.id === id);
  if (!project) return { error: `Project not found: ${id}`, statusCode: 404 };
  const projects = current.projects.filter((p) => p.id !== id);
  const updated = normalizeAppConfig({ activeProjectId: current.activeProjectId === id ? projects[0]?.id || '' : current.activeProjectId, projects });
  await atomicWriteFile(configPath, `${JSON.stringify({ activeProjectId: updated.activeProjectId, projects: updated.projects }, null, 2)}\n`);
  return { config: updated, removedProject: project };
}

export async function setActiveProjectInConfig(id, configPath = APP_CONFIG_PATH) {
  const current = await readAppConfig(configPath);
  const project = current.projects.find((p) => p.id === id);
  if (!project) return { error: `Project not found: ${id}`, statusCode: 404 };
  const projects = current.projects.map((p) => (p.id === id ? { ...p, lastUsedAt: currentIsoTimestamp() } : p));
  const updated = normalizeAppConfig({ activeProjectId: id, projects });
  await atomicWriteFile(configPath, `${JSON.stringify({ activeProjectId: updated.activeProjectId, projects: updated.projects }, null, 2)}\n`);
  return { config: updated, activeProject: updated.activeProject };
}

// ── Inline validation ──────────────────────────────────────────────────────

export async function validateBacklog(projectPath = DEFAULT_PROJECT_PATH) {
  const backlog = await readBacklogItems(projectPath);
  // Every card file, duplicates included (readBacklogItems keeps only the first copy of an id, which hid
  // duplicate ids from this check). Each card carries its real folder and a hash of its bytes (ENH-0011).
  const cards = await readBacklogCardFiles(projectPath);
  const findings = [];
  const ids = new Map();

  for (const { item } of cards) {
    if (!ids.has(item.id)) ids.set(item.id, []);
    ids.get(item.id).push(item);
  }

  for (const [id, matches] of ids.entries()) {
    if (id && matches.length > 1) {
      for (const item of matches) {
        findings.push({ severity: 'Error', id, path: item.path, message: `Duplicate backlog ID ${id}.` });
      }
    }
  }

  for (const card of cards) {
    const { item } = card;
    findings.push(...safeFixFindings(card));
    if (!item.id) findings.push({ severity: 'Error', id: '', path: item.path, message: 'Missing id field.' });
    if (!item.title) findings.push({ severity: 'Error', id: item.id, path: item.path, message: 'Missing title field.' });
    if (item.statusUnknown) {
      findings.push({
        severity: 'Error',
        id: item.id,
        path: item.path,
        message: `Unknown status "${item.status}": not a BACKLOG_STANDARD status or legacy value. PM Tools leaves the card as written; set its status by hand (${STATUSES.join(', ')}).`,
      });
    } else if (!VALID_STATUSES.includes(item.status)) {
      findings.push({ severity: 'Error', id: item.id, path: item.path, message: `Invalid status: ${item.status}` });
    }
    if (!PRIORITIES.includes(item.priority)) findings.push({ severity: 'Warning', id: item.id, path: item.path, message: `Invalid priority: ${item.priority}` });
    if (!item.sections?.Summary?.content) findings.push({ severity: 'Warning', id: item.id, path: item.path, message: 'Missing Summary section.' });
    if (!item.sections?.['Acceptance Criteria']?.content) findings.push({ severity: 'Warning', id: item.id, path: item.path, message: 'Missing Acceptance Criteria section.' });
  }

  return { validatedAt: currentIsoTimestamp(), itemCount: backlog.itemCount, findings };
}

// ── Validation safe fixes (ENH-0011) ───────────────────────────────────────
// Two deterministic fixes for BACKLOG_STANDARD 1.3.0: move a card into the folder its status belongs to (file
// unchanged, byte for byte) and rewrite a legacy `status:` value (only the status:, updated: and, for
// Blocked/Deferred, tags: lines change). Every other finding needs a person and gets no fix.

export const VALIDATION_FIXES = { move: 'move-to-status-folder', rewrite: 'rewrite-legacy-status' };
const CARD_FOLDERS = READ_FOLDERS;

function contentHashOf(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

async function readBacklogCardFiles(projectPath) {
  const backlogRoot = path.resolve(projectPath, 'backlog');
  const cards = [];
  for (const folder of CARD_FOLDERS) {
    let entries;
    try {
      entries = await fs.readdir(path.join(backlogRoot, folder), { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue;
      try {
        const bytes = await fs.readFile(path.join(backlogRoot, folder, entry.name));
        const item = await readBacklogItemFile(projectPath, folder, entry.name);
        cards.push({ item, folder, contentHash: contentHashOf(bytes) });
      } catch {
        // skip unreadable files, as readBacklogItems does
      }
    }
  }
  return cards;
}

function legacyStatusKey(raw) {
  const key = String(raw ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  return Object.hasOwn(LEGACY_STATUS_MAP, key) ? key : '';
}

// What a card needs, read from its front matter and its real folder (`folder` is the directory on disk;
// item.folder reports items/ as active, so it is not used here).
function cardFixPlan(data, folder) {
  const statusInfo = normalizeStatus(data.status, data);
  const plan = { statusInfo };
  if (statusInfo.known) {
    const target = statusFolder(statusInfo.status);
    if (target !== folder) plan.move = { from: folder, to: target };
  }
  if (legacyStatusKey(data.status)) plan.rewrite = { from: String(data.status).trim(), to: statusInfo.status, tag: statusInfo.tag || '' };
  return plan;
}

function safeFixFindings({ item, folder, contentHash }) {
  const plan = cardFixPlan(item.frontMatter || {}, folder);
  const base = { severity: 'Warning', id: item.id, path: item.path, contentHash };
  const findings = [];
  if (plan.rewrite) {
    const { from, to, tag } = plan.rewrite;
    findings.push({
      ...base,
      message: `Legacy status "${from}": BACKLOG_STANDARD 1.3.0 reads it as ${to}${tag ? ` with tag ${tag}` : ''}. The fix rewrites the status: line.`,
      fix: VALIDATION_FIXES.rewrite,
      fixLabel: 'Rewrite status',
    });
  }
  if (plan.move) {
    findings.push({
      ...base,
      message: `Wrong folder: the card is in ${plan.move.from}/ but status ${plan.statusInfo.status} belongs in ${plan.move.to}/.`,
      fix: VALIDATION_FIXES.move,
      fixLabel: `Move to ${plan.move.to}/`,
    });
  }
  return findings;
}

function frontMatterKey(line) {
  if (line.trimStart().startsWith('#')) return '';
  const separator = line.indexOf(':');
  return separator === -1 ? '' : line.slice(0, separator).trim();
}

/**
 * Rewrites a legacy status in the raw card text. Only these lines change: `status:` (to the mapped value),
 * `updated:` (to `date`; added after status: when missing) and, when the mapping adds a condition tag that the
 * card lacks, `tags:` (added after status: when missing). Line endings, other fields and the body are kept as is.
 * Returns null when the text has no front matter.
 */
export function rewriteLegacyStatusText(text, { status, tag }, date) {
  const bom = text.startsWith('﻿') ? '﻿' : '';
  const source = text.slice(bom.length);
  const open = source.match(/^---(\r?\n)/);
  if (!open) return null;
  const rest = source.slice(open[0].length);
  const close = rest.match(/\r?\n---\r?\n/);
  if (!close || close.index === undefined) return null;
  const eol = open[1];
  // Even indexes are lines, odd indexes the line break after each (kept as found).
  const parts = rest.slice(0, close.index).split(/(\r?\n)/);
  const lineIndexes = () => parts.map((_, i) => i).filter((i) => i % 2 === 0);
  const lastIndexOf = (key) => lineIndexes().filter((i) => frontMatterKey(parts[i]) === key).pop() ?? -1;
  const indentOf = (line) => line.match(/^\s*/)[0];
  const insertAfter = (index, line) => parts.splice(index + 1, 0, eol, line);

  const statusIndex = lastIndexOf('status');
  if (statusIndex === -1) return null;
  parts[statusIndex] = `${indentOf(parts[statusIndex])}status: ${status}`;
  let insertAt = statusIndex;

  if (tag) {
    const tagsIndex = lastIndexOf('tags');
    if (tagsIndex === -1) {
      insertAfter(insertAt, yamlLine('tags', [tag]));
      insertAt += 2;
    } else {
      const line = parts[tagsIndex];
      const inline = line.slice(line.indexOf(':') + 1).trim();
      if (inline) {
        const tags = normalizeTokenList(parseScalar(inline));
        if (!tags.some((t) => t.toLowerCase() === tag)) parts[tagsIndex] = `${indentOf(line)}${yamlLine('tags', [...tags, tag])}`;
      } else {
        // YAML block list (`tags:` then `  - a` lines) or an empty `tags:`.
        const listIndexes = [];
        for (let i = tagsIndex + 2; i < parts.length && /^\s*-\s/.test(parts[i]); i += 2) listIndexes.push(i);
        const tags = listIndexes.map((i) => String(parseScalar(parts[i].replace(/^\s*-\s*/, ''))));
        if (!tags.some((t) => t.toLowerCase() === tag)) {
          if (listIndexes.length) {
            const last = listIndexes[listIndexes.length - 1];
            insertAfter(last, `${parts[last].match(/^\s*-\s*/)[0]}${tag}`);
            if (last < insertAt) insertAt += 2;
          } else {
            parts[tagsIndex] = `${indentOf(line)}${yamlLine('tags', [tag])}`;
          }
        }
      }
    }
  }

  const updatedIndex = lastIndexOf('updated');
  if (updatedIndex === -1) insertAfter(insertAt, `updated: ${date}`);
  else parts[updatedIndex] = `${indentOf(parts[updatedIndex])}updated: ${date}`;

  return `${bom}${open[0]}${parts.join('')}${rest.slice(close.index)}`;
}

function fixRefusal(statusCode, code, error) {
  return { statusCode, code, error };
}

const CARD_CHANGED = 'The card changed on disk since validation ran (moved, edited or removed). Nothing was changed; re-run validation.';

/**
 * Applies one safe fix that validateBacklog offered. `input` is { fix, id, path, contentHash } from the finding.
 * The card must still be at `path` with the same id and the same bytes (sha-256 `contentHash`), else 409.
 * Returns { fix, id, oldPath, newPath, validation } or { statusCode, code, error }.
 */
export async function applyValidationFix(input = {}, projectPath = DEFAULT_PROJECT_PATH) {
  const fix = String(input.fix ?? '');
  const id = String(input.id ?? '').trim();
  const publicPath = String(input.path ?? '').trim();
  const contentHash = String(input.contentHash ?? '').trim().toLowerCase();
  if (!Object.values(VALIDATION_FIXES).includes(fix)) return fixRefusal(400, 'bad-request', `Unknown fix: ${fix || '(none)'}`);
  if (!id || !publicPath || !contentHash) return fixRefusal(400, 'bad-request', 'fix, id, path and contentHash are required.');

  const backlogRoot = path.resolve(projectPath, 'backlog');
  const filePath = path.resolve(projectPath, publicPath);
  try {
    assertWithin(backlogRoot, filePath);
  } catch (error) {
    return fixRefusal(400, 'outside-backlog', error.message);
  }
  const folder = path.relative(backlogRoot, path.dirname(filePath));
  if (!CARD_FOLDERS.includes(folder) || !filePath.toLowerCase().endsWith('.md')) {
    return fixRefusal(400, 'outside-backlog', 'The path is not a card in a backlog card folder.');
  }

  let bytes;
  try {
    bytes = await fs.readFile(filePath);
  } catch (error) {
    if (error.code === 'ENOENT') return fixRefusal(409, 'card-changed', CARD_CHANGED);
    throw error;
  }
  const text = bytes.toString('utf8');
  const { data } = parseFrontMatter(text);
  const cardId = data.id || path.basename(filePath).replace(/\.md$/i, '');
  if (contentHashOf(bytes) !== contentHash || cardId !== id) return fixRefusal(409, 'card-changed', CARD_CHANGED);

  const plan = cardFixPlan(data, folder);
  let targetPath = filePath;
  if (fix === VALIDATION_FIXES.move) {
    if (!plan.move) return fixRefusal(409, 'not-applicable', 'The card is already in the folder its status belongs to; re-run validation.');
    const targetFolderPath = path.resolve(backlogRoot, plan.move.to);
    targetPath = path.resolve(targetFolderPath, path.basename(filePath));
    assertWithin(backlogRoot, targetPath);
    await fs.mkdir(targetFolderPath, { recursive: true });
    try {
      // The bytes as read (a Buffer), so the moved file is identical; refuses to overwrite.
      await replaceOrMoveFile({ oldPath: filePath, targetPath, content: bytes });
    } catch (error) {
      if (/Target backlog filename already exists/.test(error.message)) {
        return fixRefusal(409, 'target-exists', `${plan.move.to}/${path.basename(filePath)} already exists. Nothing was moved; resolve the two files by hand.`);
      }
      throw error;
    }
  } else {
    const rewritten = plan.rewrite ? rewriteLegacyStatusText(text, { status: plan.rewrite.to, tag: plan.rewrite.tag }, todayIsoDate()) : null;
    if (rewritten === null) return fixRefusal(409, 'not-applicable', 'The card has no legacy status to rewrite; re-run validation.');
    await atomicWriteFile(filePath, rewritten);
  }

  return {
    fix,
    id,
    oldPath: publicItemPath(projectPath, filePath),
    newPath: publicItemPath(projectPath, targetPath),
    validation: await validateBacklog(projectPath),
  };
}

// ── HTTP server ────────────────────────────────────────────────────────────

let _projectPath = runtimeConfig.projectPath || DEFAULT_PROJECT_PATH;

function getProjectPath() {
  return _projectPath;
}

function setProjectPath(p) {
  _projectPath = p;
}

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function sendError(res, statusCode, message) {
  sendJson(res, statusCode, { error: message });
}

async function serveStaticFile(res, filePath) {
  try {
    const content = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': contentType });
    res.end(content);
  } catch (error) {
    if (error.code === 'ENOENT') { res.writeHead(404); res.end('Not found'); } else throw error;
  }
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  const url = new URL(req.url, `http://localhost`);
  const pathname = url.pathname;
  const method = req.method;

  try {
    // ── Static files ─────────────────────────────────────────────────────
    if (!pathname.startsWith('/api/')) {
      const filePath = pathname === '/' || pathname === '/index.html'
        ? path.join(APP_ROOT, 'index.html')
        : path.join(APP_ROOT, pathname.slice(1));
      await serveStaticFile(res, filePath);
      return;
    }

    // ── Config ────────────────────────────────────────────────────────────
    if (pathname === '/api/config' && method === 'GET') {
      const config = await readAppConfig();
      sendJson(res, 200, { ...config, constants: { statuses: STATUSES, priorities: PRIORITIES, efforts: EFFORTS, types: Object.keys(TYPE_PREFIX_MAP) } });
      return;
    }

    if (pathname === '/api/config/active-project' && method === 'PUT') {
      const body = await readJsonBody(req);
      const result = await setActiveProjectInConfig(body.activeProjectId || body.id);
      if (result.error) { sendError(res, result.statusCode || 400, result.error); return; }
      setProjectPath(result.activeProject?.path || getProjectPath());
      sendJson(res, 200, result);
      return;
    }

    if (pathname === '/api/config' && method === 'PUT') {
      const body = await readJsonBody(req);
      const updated = await writeAppConfig(body);
      sendJson(res, 200, updated);
      return;
    }

    // ── Projects ──────────────────────────────────────────────────────────
    if (pathname === '/api/projects' && method === 'POST') {
      const body = await readJsonBody(req);
      const result = await addProjectToConfig(body);
      if (result.error) { sendError(res, result.statusCode || 400, result.error); return; }
      sendJson(res, 201, result);
      return;
    }

    const projectIdMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
    if (projectIdMatch) {
      const projectId = decodeURIComponent(projectIdMatch[1]);
      if (method === 'PUT') {
        const body = await readJsonBody(req);
        const result = await updateProjectInConfig(projectId, body);
        if (result.error) { sendError(res, result.statusCode || 400, result.error); return; }
        sendJson(res, 200, result);
        return;
      }
      if (method === 'DELETE') {
        const result = await removeProjectFromConfig(projectId);
        if (result.error) { sendError(res, result.statusCode || 404, result.error); return; }
        sendJson(res, 200, result);
        return;
      }
    }

    // ── Folder picker ─────────────────────────────────────────────────────
    if (pathname === '/api/folder-picker' && method === 'GET') {
      const tmpScript = path.join(APP_ROOT, '_folder-picker.ps1');
      const psScript = [
        'Add-Type -AssemblyName System.Windows.Forms',
        '$f = New-Object System.Windows.Forms.FolderBrowserDialog',
        "$f.Description = 'Select project folder'",
        '$f.RootFolder = [System.Environment+SpecialFolder]::MyComputer',
        'if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $f.SelectedPath }',
      ].join('\r\n');
      await fs.writeFile(tmpScript, psScript, 'utf8');
      exec(`powershell -NoProfile -STA -ExecutionPolicy Bypass -File "${tmpScript}"`, (err, stdout) => {
        fs.unlink(tmpScript).catch(() => {});
        const selected = stdout.trim();
        sendJson(res, 200, { path: selected || null });
      });
      return;
    }

    // ── Backlog ────────────────────────────────────────────────────────────
    if (pathname === '/api/backlog' && method === 'GET') {
      const projectPath = getProjectPath();
      const backlog = await readBacklogItems(projectPath);
      sendJson(res, 200, backlog);
      return;
    }

    if (pathname === '/api/backlog/items' && method === 'POST') {
      const body = await readJsonBody(req);
      const result = await createBacklogItem(body, getProjectPath());
      if (result.error) { sendError(res, result.statusCode || 400, result.error); return; }
      sendJson(res, 201, result);
      return;
    }

    if (pathname === '/api/backlog/validate' && method === 'GET') {
      const result = await validateBacklog(getProjectPath());
      sendJson(res, 200, result);
      return;
    }

    // ENH-0011: apply one safe fix offered by validation. Body { fix, id, path, contentHash } (from the finding).
    if (pathname === '/api/backlog/fix' && method === 'POST') {
      let body;
      try { body = await readJsonBody(req); } catch { sendJson(res, 400, { error: 'Invalid JSON body.', code: 'bad-request' }); return; }
      const result = await applyValidationFix(body, getProjectPath());
      if (result.error) { sendJson(res, result.statusCode || 400, { error: result.error, code: result.code }); return; }
      sendJson(res, 200, result);
      return;
    }


    const itemIdMatch = pathname.match(/^\/api\/backlog\/items\/([^/]+)$/);
    if (itemIdMatch) {
      const itemId = decodeURIComponent(itemIdMatch[1]);
      if (method === 'PUT') {
        const body = await readJsonBody(req);
        const result = await updateBacklogItem(itemId, body, getProjectPath());
        if (result.error) { sendError(res, result.statusCode || 400, result.error); return; }
        sendJson(res, 200, result);
        return;
      }
      if (method === 'DELETE') {
        const result = await deleteBacklogItem(itemId, getProjectPath());
        if (result.error) { sendError(res, result.statusCode || 404, result.error); return; }
        sendJson(res, 200, result);
        return;
      }
    }

    // ── Releases ──────────────────────────────────────────────────────────
    if (pathname === '/api/releases' && method === 'GET') {
      const releases = await getReleases(getProjectPath());
      sendJson(res, 200, { releases });
      return;
    }

    if (pathname === '/api/releases' && method === 'POST') {
      const body = await readJsonBody(req);
      const result = await createRelease(body, getProjectPath());
      if (result.error) { sendError(res, result.statusCode || 400, result.error); return; }
      sendJson(res, 201, result);
      return;
    }

    const releaseIdMatch = pathname.match(/^\/api\/releases\/([^/]+)$/);
    if (releaseIdMatch) {
      const releaseId = decodeURIComponent(releaseIdMatch[1]);
      if (method === 'PUT') {
        const body = await readJsonBody(req);
        const result = await updateRelease(releaseId, body, getProjectPath());
        if (result.error) { sendError(res, result.statusCode || 400, result.error); return; }
        sendJson(res, 200, result);
        return;
      }
      if (method === 'DELETE') {
        const result = await deleteRelease(releaseId, getProjectPath());
        if (result.error) { sendError(res, result.statusCode || 404, result.error); return; }
        sendJson(res, 200, result);
        return;
      }
    }

    const workPackageMatch = pathname.match(/^\/api\/releases\/([^/]+)\/work-package$/);
    if (workPackageMatch && method === 'GET') {
      const releaseId = decodeURIComponent(workPackageMatch[1]);
      if (!releaseIdIsSafe(releaseId)) { sendError(res, 400, 'Invalid release ID.'); return; }
      const releasesPath = path.resolve(getProjectPath(), 'backlog', 'releases');
      const packagePath = path.resolve(releasesPath, `${releaseId}-work-package.md`);
      assertWithin(releasesPath, packagePath);
      try {
        const content = await fs.readFile(packagePath, 'utf8');
        sendJson(res, 200, { content });
      } catch (e) {
        if (e.code === 'ENOENT') { sendError(res, 404, 'Work package not found.'); return; }
        throw e;
      }
      return;
    }

    const dispatchMatch = pathname.match(/^\/api\/releases\/([^/]+)\/dispatch$/);
    if (dispatchMatch && method === 'POST') {
      const releaseId = decodeURIComponent(dispatchMatch[1]);
      const result = await dispatchRelease(releaseId, getProjectPath());
      if (result.error) { sendError(res, result.statusCode || 400, result.error); return; }
      sendJson(res, 200, result);
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  } catch (err) {
    console.error('Server error:', err);
    sendError(res, 500, 'Internal server error');
  }
});

const PORT = parseInt(process.env.PORT || '3000', 10);
// Only listen when run directly (not when imported by tests)
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  server.listen(PORT, () => {
    console.log(`PM Tools server running at http://localhost:${PORT}`);
    console.log(`Project path: ${getProjectPath()}`);
  });
}

export default server;
