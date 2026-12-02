'use strict';
// Reads Claude Code transcript files (*.jsonl) without changing them.
const fs = require('fs');
const path = require('path');
const { config } = require('./paths');

const TAIL_BYTES = 1024 * 1024;

/** All main transcripts: Map sessionId -> { file, mtime, size }. */
function indexTranscripts() {
  const base = path.join(config.claudeDir, 'projects');
  const map = new Map();
  let dirs = [];
  try { dirs = fs.readdirSync(base, { withFileTypes: true }); } catch { return map; }
  for (const dir of dirs) {
    if (!dir.isDirectory()) continue;
    let files = [];
    try { files = fs.readdirSync(path.join(base, dir.name)); } catch { continue; }
    for (const name of files) {
      if (!name.endsWith('.jsonl')) continue;
      const file = path.join(base, dir.name, name);
      try {
        const st = fs.statSync(file);
        map.set(name.slice(0, -6), { file, mtime: st.mtimeMs, size: st.size });
      } catch { /* removed while scanning */ }
    }
  }
  return map;
}

function readTail(file, size) {
  const length = Math.min(size, TAIL_BYTES);
  const buf = Buffer.alloc(length);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, buf, 0, length, size - length); } finally { fs.closeSync(fd); }
  const lines = buf.toString('utf8').split('\n');
  if (size > length) lines.shift(); // first line is cut in half
  return lines;
}

function describeTool(block) {
  const i = block.input || {};
  const detail = i.description || i.command || i.file_path || i.pattern || i.url || i.query || i.prompt || '';
  const name = block.name.startsWith('mcp__') ? block.name.split('__').pop() : block.name;
  return { name, detail: String(detail).replace(/\s+/g, ' ').slice(0, 160) };
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((c) => c.type === 'text').map((c) => c.text).join(' ');
}

// Drop tagged blocks (pasted text, reminders) so only what was typed remains.
const cleanPrompt = (text) => String(text).replace(/<([a-z_-]+)[^>]*>[\s\S]*?<\/\1[^>]*>/g, '').trim().slice(0, 300);

const escapeRe =(s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const detailCache = new Map();

/** Recent activity of one session, read from the end of its transcript. */
function sessionDetail(entry, projectNames) {
  const key = `${entry.file}:${entry.size}:${entry.mtime}:${projectNames.length}`;
  const cached = detailCache.get(entry.file);
  if (cached && cached.key === key) return cached.value;

  const out = {
    title: '', lastPrompt: '', lastReply: '', tool: null, pendingQuestion: null,
    model: '', contextTokens: 0, branch: '', project: '', lastAt: entry.mtime,
  };
  const open = new Map(); // tool_use id -> block still waiting for a result
  const hits = new Map(); // project folder -> weighted mentions
  // A project folder named in a tool input, e.g. Projects\my-app\file.
  const rootName = escapeRe(path.basename(config.projectsDir));
  const mention = projectNames.length
    ? new RegExp(`${rootName}(?:\\\\+|/)(${projectNames.map(escapeRe).join('|')})(?![\\w-])`, 'gi')
    : null;

  let n = 0;
  for (const line of readTail(entry.file, entry.size)) {
    if (!line.startsWith('{') || line.startsWith('{"type":"api-request')) continue;
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    if (j.isSidechain) continue;
    n++;
    if (j.type === 'custom-title') out.title = j.customTitle;
    else if (j.type === 'ai-title' && !out.title) out.title = j.aiTitle;
    else if (j.type === 'last-prompt' && j.lastPrompt) out.lastPrompt = cleanPrompt(j.lastPrompt) || out.lastPrompt;
    else if (j.type === 'assistant' && j.message) {
      const m = j.message;
      if (m.model && !m.model.startsWith('<')) out.model = m.model;
      const u = m.usage;
      if (u) {
        const total = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
        if (total) out.contextTokens = total;
      }
      if (j.gitBranch && j.gitBranch !== 'HEAD') out.branch = j.gitBranch;
      for (const block of m.content || []) {
        if (block.type === 'text' && block.text.trim()) out.lastReply = block.text.trim().slice(0, 600);
        if (block.type !== 'tool_use') continue;
        open.set(block.id, block);
        out.tool = describeTool(block);
        if (!mention) continue;
        // Only where the tool worked, not text it happened to write.
        const { file_path: file, path: dir, command, notebook_path: notebook } = block.input || {};
        for (const found of [file, dir, command, notebook].filter(Boolean).join('\n').matchAll(mention)) {
          const name = projectNames.find((p) => p.toLowerCase() === found[1].toLowerCase());
          hits.set(name, (hits.get(name) || 0) + n); // later work weighs more
        }
      }
    } else if (j.type === 'user' && j.message) {
      const content = j.message.content;
      if (Array.isArray(content)) {
        for (const block of content) if (block.type === 'tool_result') open.delete(block.tool_use_id);
      }
      if (j.origin && j.origin.kind === 'human' && !j.isMeta) {
        const text = cleanPrompt(textOf(content));
        if (text) out.lastPrompt = text;
        open.clear();
      }
    }
    if (j.timestamp) out.lastAt = Date.parse(j.timestamp) || out.lastAt;
  }

  for (const block of open.values()) {
    if (block.name === 'AskUserQuestion') {
      const q = block.input && block.input.questions && block.input.questions[0];
      out.pendingQuestion = q ? q.question.slice(0, 300) : 'Asked you a question';
    } else if (block.name === 'ExitPlanMode') {
      out.pendingQuestion = 'A plan is ready for your approval';
    }
  }
  const best = [...hits.entries()].sort((a, b) => b[1] - a[1])[0];
  out.project = best ? best[0] : '';

  detailCache.set(entry.file, { key, value: out });
  return out;
}

module.exports = { indexTranscripts, sessionDetail };
