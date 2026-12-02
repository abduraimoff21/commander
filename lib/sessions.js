'use strict';
// Live sessions come from ~/.claude/sessions/<pid>.json, which Claude Code keeps up to date.
// Only the .json files are read. The .key files next to them hold secrets and are never opened.
const fs = require('fs');
const path = require('path');
const { config, readJson } = require('./paths');
const { indexTranscripts, sessionDetail } = require('./transcripts');

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

function folderFromCwd(cwd, projectNames) {
  const rel = path.relative(config.projectsDir, cwd || '');
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return '';
  const first = rel.split(path.sep)[0];
  return projectNames.includes(first) ? first : '';
}

function stateOf(reg, detail) {
  // An unanswered question left behind by an interrupted turn must not count once idle.
  if (reg.status === 'waiting' || (reg.status === 'busy' && detail.pendingQuestion)) return 'needs-you';
  if (reg.status === 'busy') return 'working';
  if (reg.status === 'idle') return 'done';
  return 'unknown';
}

function liveSessions(projectNames, transcripts = indexTranscripts()) {
  const dir = path.join(config.claudeDir, 'sessions');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { return []; }

  const out = [];
  for (const file of files) {
    const reg = readJson(path.join(dir, file), null);
    if (!reg || !reg.sessionId || !alive(reg.pid)) continue;
    if (reg.kind && reg.kind !== 'interactive') continue; // headless runs, e.g. our own Ask
    const entry = transcripts.get(reg.sessionId);
    const detail = entry ? sessionDetail(entry, projectNames) : {};
    const state = stateOf(reg, detail);
    out.push({
      id: reg.sessionId,
      host: config.hostName,
      name: reg.name || detail.title || path.basename(reg.cwd || 'session'),
      cwd: reg.cwd,
      project: folderFromCwd(reg.cwd, projectNames) || detail.project || '',
      app: reg.entrypoint === 'claude-desktop' ? 'Desktop app' : reg.entrypoint === 'cli' ? 'Terminal' : reg.entrypoint || '',
      state,
      waitingFor: state === 'needs-you' ? detail.pendingQuestion || reg.waitingFor || 'Your answer' : '',
      since: reg.statusUpdatedAt || reg.updatedAt || reg.startedAt,
      startedAt: reg.startedAt,
      tool: detail.tool || null,
      lastPrompt: detail.lastPrompt || '',
      lastReply: detail.lastReply || '',
      model: detail.model || '',
      contextTokens: detail.contextTokens || 0,
      branch: detail.branch || '',
    });
  }
  const order = { 'needs-you': 0, working: 1, done: 2, unknown: 3 };
  return out.sort((a, b) => order[a.state] - order[b.state] || b.since - a.since);
}

/** Past (not running) sessions, newest first. */
function recentSessions(projectNames, liveIds, limit = 30, transcripts = indexTranscripts()) {
  return [...transcripts.entries()]
    .filter(([id]) => !liveIds.has(id))
    .sort((a, b) => b[1].mtime - a[1].mtime)
    .slice(0, limit)
    .map(([id, entry]) => {
      const d = sessionDetail(entry, projectNames);
      return {
        id, host: config.hostName, name: d.title || d.lastPrompt.slice(0, 60) || 'Untitled session',
        project: d.project, lastAt: d.lastAt, lastPrompt: d.lastPrompt, lastReply: d.lastReply, model: d.model,
      };
    });
}

module.exports = { liveSessions, recentSessions };
