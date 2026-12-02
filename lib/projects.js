'use strict';
// One entry per folder in the projects directory: git state, notes and open follow-ups.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { config } = require('./paths');

const run = promisify(execFile);
const DAY = 86400000;
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.next', 'venv', '.venv', '__pycache__', 'data']);
// Lines in notes that mean something is still waiting on a person.
const PENDING = /(not posted|hidden until|waiting on|waits on|needs your|not updated|not published|question open|reopened)/i;

function projectFolders() {
  try {
    return fs.readdirSync(config.projectsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
      .map((d) => d.name);
  } catch {
    return [];
  }
}

function newestMtime(dir, depth = 0, budget = { left: 600 }) {
  let newest = 0;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    if (budget.left-- <= 0) break;
    if (SKIP_DIRS.has(e.name)) continue;
    const p = path.join(dir, e.name);
    try {
      if (e.isDirectory()) { if (depth < 2) newest = Math.max(newest, newestMtime(p, depth + 1, budget)); }
      else newest = Math.max(newest, fs.statSync(p).mtimeMs);
    } catch { /* unreadable */ }
  }
  return newest;
}

function readSmall(file, max = 40000) {
  try { return fs.readFileSync(file, 'utf8').slice(0, max); } catch { return ''; }
}

const plain = (s) => s.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`>#]/g, '').trim();

function summaryFrom(text) {
  for (const block of text.split(/\r?\n\s*\r?\n/)) {
    const line = block.trim();
    if (!line || /^(#|!|\[!|<|\||```|---|- |\d+\. )/.test(line)) continue;
    const clean = plain(line.replace(/\s+/g, ' '));
    if (clean.length > 25) return clean.slice(0, 220);
  }
  const heading = text.match(/^#\s+(.+)$/m);
  return heading ? plain(heading[1]) : '';
}

/** Claude Code's own memory notes, used for descriptions and follow-ups. */
function memoryNotes() {
  const base = path.join(config.claudeDir, 'projects');
  const notes = [];
  let dirs = [];
  try { dirs = fs.readdirSync(base); } catch { return notes; }
  for (const dir of dirs) {
    const index = readSmall(path.join(base, dir, 'memory', 'MEMORY.md'));
    for (const m of index.matchAll(/^- \[([^\]]+)\]\(([^)]+)\)\s*[—-]\s*(.+)$/gm)) {
      const file = path.join(base, dir, 'memory', path.basename(m[2]));
      notes.push({ title: m[1], slug: path.basename(m[2], '.md'), hook: m[3].trim(), body: readSmall(file, 8000) });
    }
  }
  return notes;
}

function notesFor(name, notes) {
  const lower = name.toLowerCase();
  const direct = notes.filter((n) => {
    const slug = n.slug.toLowerCase();
    return slug === lower || slug.startsWith(`${lower}-`) || lower.startsWith(`${slug}-`);
  });
  if (direct.length) return direct;
  const mention = new RegExp(`(?:\\\\|/)${lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'i');
  return notes.filter((n) => mention.test(n.body));
}

function todosFrom(dir, files) {
  const todos = [];
  for (const name of files.filter((f) => /^(todos?|notes)\.md$/i.test(f))) {
    const text = readSmall(path.join(dir, name));
    for (const m of text.matchAll(/^\s*[-*] \[ \]\s+(.+)$/gm)) todos.push({ text: plain(m[1]).slice(0, 220), source: name });
  }
  return todos;
}

async function git(dir, args) {
  try {
    const { stdout } = await run('git', ['-c', 'core.fsmonitor=false', '--no-optional-locks', '-C', dir, ...args],
      { windowsHide: true, timeout: 8000, maxBuffer: 4 * 1024 * 1024 });
    return stdout.trim();
  } catch {
    return '';
  }
}

async function gitInfo(dir) {
  if (!fs.existsSync(path.join(dir, '.git'))) return null;
  const [log, status, ahead, branch, weeks] = await Promise.all([
    git(dir, ['log', '-15', '--pretty=format:%h%x09%ct%x09%s']),
    git(dir, ['status', '--porcelain']),
    git(dir, ['rev-list', '--count', '@{u}..HEAD']),
    git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']),
    git(dir, ['log', '--since=84.days', '--pretty=format:%ct']),
  ]);
  const commits = log ? log.split('\n').map((l) => {
    const [hash, at, ...subject] = l.split('\t');
    return { hash, at: Number(at) * 1000, subject: subject.join('\t') };
  }) : [];
  return {
    branch,
    commits,
    total: Number(await git(dir, ['rev-list', '--count', 'HEAD'])) || 0,
    uncommitted: status ? status.split('\n').length : 0,
    unpushed: Number(ahead) || 0,
    times: weeks ? weeks.split('\n').map((t) => Number(t) * 1000) : [],
  };
}

function fileTimes(dir) {
  const times = [];
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(e.name)) continue;
      try { times.push(fs.statSync(path.join(dir, e.name)).mtimeMs); } catch { /* skip */ }
    }
  } catch { /* skip */ }
  return times;
}

// 12 weekly buckets, oldest first.
function activity(times) {
  const weeks = new Array(12).fill(0);
  const now = Date.now();
  for (const t of times) {
    const age = Math.floor((now - t) / (7 * DAY));
    if (age >= 0 && age < 12) weeks[11 - age]++;
  }
  return weeks;
}

async function scanProject(name, notes) {
  const dir = path.join(config.projectsDir, name);
  let files = [];
  try { files = fs.readdirSync(dir); } catch { /* skip */ }
  const readme = files.find((f) => /^readme\.md$/i.test(f)) || files.find((f) => /^notes\.md$/i.test(f)) || files.find((f) => /\.md$/i.test(f));
  const memory = notesFor(name, notes);
  const repo = await gitInfo(dir);

  const followUps = todosFrom(dir, files);
  for (const note of memory) {
    // Keep only the clauses that say what is pending.
    const pending = note.hook.split(/;\s*/).filter((part) => PENDING.test(part)).join('; ');
    if (pending) followUps.push({ text: `${note.title}: ${pending}`, source: 'Claude memory' });
  }

  const lastCommit = repo && repo.commits[0] ? repo.commits[0].at : 0;
  const updatedAt = Math.max(lastCommit, newestMtime(dir));
  return {
    name,
    path: dir,
    summary: (readme && /^readme/i.test(readme) && summaryFrom(readSmall(path.join(dir, readme))))
      || (memory[0] && memory[0].hook)
      || (readme && summaryFrom(readSmall(path.join(dir, readme))))
      || 'No notes yet',
    updatedAt,
    git: repo && { ...repo, times: undefined },
    weeks: activity(repo && repo.times.length ? repo.times : fileTimes(dir)),
    followUps,
    notes: memory.map((n) => ({ title: n.title, text: n.hook })),
    docs: files.filter((f) => /\.md$/i.test(f)),
  };
}

let cache = { at: 0, value: [], pending: null };

/** Cached for 30 s; concurrent callers share one scan. */
async function listProjects(force = false) {
  if (!force && Date.now() - cache.at < 30000) return cache.value;
  if (!cache.pending) {
    const notes = memoryNotes();
    cache.pending = Promise.all(projectFolders().map((n) => scanProject(n, notes)))
      .then((value) => {
        cache = { at: Date.now(), value: value.sort((a, b) => b.updatedAt - a.updatedAt), pending: null };
        return cache.value;
      })
      .catch((e) => { cache.pending = null; throw e; });
  }
  return cache.pending;
}

module.exports = { listProjects, projectFolders };
