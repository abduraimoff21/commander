'use strict';
// Token totals per day and model, from every transcript (including subagents).
// Reads each file once and afterwards only the new bytes.
const fs = require('fs');
const path = require('path');
const { config, DATA, readJson, writeJson } = require('./paths');

const CACHE = path.join(DATA, 'usage-cache.json');
const CHUNK = 4 * 1024 * 1024;
const files = readJson(CACHE, {}); // file -> { offset, rows: { messageId: [day, model, in, out, cacheRead, cacheWrite] } }

function walk(dir, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'memory' && e.name !== 'tool-results') walk(p, out); }
    else if (e.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}

const localDay = (ts) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function take(line, rows) {
  if (!line.includes('"type":"assistant"') || !line.includes('"usage"')) return;
  let j;
  try { j = JSON.parse(line); } catch { return; }
  const m = j.message;
  if (j.type !== 'assistant' || !m || !m.usage || !m.id || !j.timestamp || String(m.model).startsWith('<')) return;
  const u = m.usage;
  // The same message is written once per content block, so key by message id.
  rows[m.id] = [localDay(j.timestamp), m.model, u.input_tokens || 0, u.output_tokens || 0,
    u.cache_read_input_tokens || 0, u.cache_creation_input_tokens || 0];
}

async function readNew(file, size) {
  const state = files[file] && files[file].offset <= size ? files[file] : { offset: 0, rows: {} };
  const handle = await fs.promises.open(file, 'r');
  try {
    let position = state.offset;
    let rest = Buffer.alloc(0);
    const buf = Buffer.alloc(CHUNK);
    while (position < size) {
      const { bytesRead } = await handle.read(buf, 0, Math.min(CHUNK, size - position), position);
      if (!bytesRead) break;
      position += bytesRead;
      const data = Buffer.concat([rest, buf.subarray(0, bytesRead)]);
      let start = 0;
      let nl;
      while ((nl = data.indexOf(10, start)) !== -1) {
        take(data.toString('utf8', start, nl), state.rows);
        start = nl + 1;
      }
      rest = Buffer.from(data.subarray(start));
    }
    state.offset = position - rest.length; // an unfinished line is read again next time
  } finally {
    await handle.close();
  }
  files[file] = state;
}

let scanning = null;
let ready = false;

function refresh() {
  if (scanning) return scanning;
  scanning = (async () => {
    let changed = false;
    for (const file of walk(path.join(config.claudeDir, 'projects'))) {
      try {
        const { size } = await fs.promises.stat(file);
        if (files[file] && files[file].offset === size) continue;
        await readNew(file, size);
        changed = true;
      } catch { /* file in use or gone */ }
    }
    if (changed) writeJson(CACHE, files);
    ready = true;
  })().finally(() => { scanning = null; });
  return scanning;
}

function summary(days = 30) {
  const since = localDay(Date.now() - (days - 1) * 86400000);
  const perDay = {};
  const perModel = {};
  const seen = new Set();
  for (const { rows } of Object.values(files)) {
    for (const [id, [day, model, input, output, read, write]] of Object.entries(rows)) {
      if (day < since || seen.has(id)) continue; // resumed sessions copy old messages
      seen.add(id);
      for (const [bucket, key] of [[perDay, day], [perModel, model]]) {
        const t = bucket[key] || (bucket[key] = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, messages: 0 });
        t.input += input; t.output += output; t.cacheRead += read; t.cacheWrite += write; t.messages++;
      }
    }
  }
  const series = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = localDay(Date.now() - i * 86400000);
    series.push({ day, ...(perDay[day] || { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, messages: 0 }) });
  }
  return { ready, days: series, models: Object.entries(perModel).map(([model, t]) => ({ model, ...t })) };
}

module.exports = { refresh, summary };
