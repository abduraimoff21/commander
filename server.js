'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { config, saveConfig, ROOT } = require('./lib/paths');
const { liveSessions, recentSessions } = require('./lib/sessions');
const { listProjects, projectFolders } = require('./lib/projects');
const usage = require('./lib/usage');
const alerts = require('./lib/alerts');
const { ask } = require('./lib/ask');

const PUBLIC = path.join(ROOT, 'public');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const STATES = ['needs-you', 'working', 'done', 'unknown'];

const remote = new Map(); // host name -> { at, sessions }
let sessions = [];

function allSessions() {
  const others = [];
  for (const [host, r] of remote) {
    if (Date.now() - r.at > 30000) remote.delete(host);
    else others.push(...r.sessions);
  }
  const order = (s) => STATES.indexOf(s.state);
  return [...liveSessions(projectFolders()), ...others].sort((a, b) => order(a) - order(b) || b.since - a.since);
}

function tick() {
  try {
    sessions = allSessions();
    alerts.watch(sessions);
  } catch (e) {
    console.error(`session scan failed: ${e.message}`);
  }
}

const settings = () => ({ alerts: config.alerts, sound: config.sound, askModel: config.askModel, projectsDir: config.projectsDir, listen: config.listen, hub: Boolean(config.hubToken) });

async function state() {
  const projects = await listProjects();
  return { host: config.hostName, sessions, projects, settings: settings() };
}

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, {
    'Content-Type': `${type}; charset=utf-8`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
  });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('Request too large')); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new Error('Bad JSON')); }
    });
    req.on('error', reject);
  });
}

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

/** Sessions reported by agent.js on another machine. */
function ingest(body) {
  const host = str(body.host, 60);
  if (!host || host === config.hostName || !Array.isArray(body.sessions)) throw new Error('Bad report');
  if (!remote.has(host) && remote.size >= 10) throw new Error('Too many hosts');
  remote.set(host, {
    at: Date.now(),
    sessions: body.sessions.slice(0, 50).map((s) => ({
      id: str(s.id, 60), host, name: str(s.name, 120), cwd: str(s.cwd, 300), project: str(s.project, 120),
      app: str(s.app, 40), state: STATES.includes(s.state) ? s.state : 'unknown', waitingFor: str(s.waitingFor, 300),
      since: Number(s.since) || Date.now(), startedAt: Number(s.startedAt) || 0,
      tool: s.tool ? { name: str(s.tool.name, 60), detail: str(s.tool.detail, 160) } : null,
      lastPrompt: str(s.lastPrompt, 300), lastReply: str(s.lastReply, 600), model: str(s.model, 60),
      contextTokens: Number(s.contextTokens) || 0, branch: str(s.branch, 80),
    })),
  });
}

function tokenMatches(header) {
  if (!config.hubToken || config.hubToken.length < 24) return false;
  const a = Buffer.from(String(header || ''));
  const b = Buffer.from(`Bearer ${config.hubToken}`);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

let asking = 0;

async function handleAsk(body) {
  const question = str(body.question, 2000).trim();
  if (!question) throw new Error('Type a question first.');
  const projects = await listProjects();
  const project = projects.find((p) => p.name === body.project);
  const slimSession = (s) => ({ name: s.name, host: s.host, project: s.project, state: s.state, waitingFor: s.waitingFor, lastPrompt: s.lastPrompt, lastReply: s.lastReply, since: new Date(s.since).toISOString() });
  const snapshot = project
    ? {
      now: new Date().toISOString(),
      project: { ...project, weeks: undefined },
      liveSessions: sessions.filter((s) => s.project === project.name).map(slimSession),
      pastSessions: recentSessions(projectFolders(), new Set(sessions.map((s) => s.id)), 40).filter((s) => s.project === project.name).slice(0, 5),
    }
    : {
      now: new Date().toISOString(),
      liveSessions: sessions.map(slimSession),
      projects: projects.map((p) => ({ name: p.name, summary: p.summary, updated: new Date(p.updatedAt).toISOString(), followUps: p.followUps.map((f) => f.text), uncommitted: p.git ? p.git.uncommitted : undefined, unpushed: p.git ? p.git.unpushed : undefined })),
    };
  if (asking >= 2) throw new Error('Two questions are already running. Wait for one to finish.');
  asking++;
  try {
    const history = Array.isArray(body.history) ? body.history.map((h) => ({ q: str(h.q, 2000), a: str(h.a, 4000) })) : [];
    return { answer: await ask({ question, history, snapshot, cwd: project ? project.path : config.projectsDir }) };
  } finally {
    asking--;
  }
}

const routes = {
  'GET /api/state': () => state(),
  'GET /api/recent': () => recentSessions(projectFolders(), new Set(sessions.map((s) => s.id))),
  'GET /api/usage': async () => { await usage.refresh(); return usage.summary(); },
  'GET /api/project': async (req, url) => {
    const project = (await listProjects()).find((p) => p.name === url.searchParams.get('name'));
    if (!project) return { error: 'Unknown project' };
    let readme = '';
    const file = project.docs.find((d) => /^readme\.md$/i.test(d)) || project.docs.find((d) => /^notes\.md$/i.test(d));
    if (file) readme = fs.readFileSync(path.join(project.path, file), 'utf8').slice(0, 6000);
    const past = recentSessions(projectFolders(), new Set(sessions.map((s) => s.id)), 40).filter((s) => s.project === project.name);
    return { readme, readmeName: file || '', past: past.slice(0, 6) };
  },
  'POST /api/ask': async (req) => handleAsk(await readBody(req)),
  'POST /api/settings': async (req) => {
    const body = await readBody(req);
    const patch = {};
    for (const key of ['alerts', 'sound']) if (typeof body[key] === 'boolean') patch[key] = body[key];
    saveConfig(patch);
    return settings();
  },
  'POST /api/test-alert': () => { alerts.show('needs-you', 'Test alert', 'This is how Commander tells you a session is waiting.'); return { ok: true }; },
  'POST /api/open': async (req) => {
    const body = await readBody(req);
    if (!projectFolders().includes(body.project)) throw new Error('Unknown project');
    const dir = path.join(config.projectsDir, body.project);
    spawn(process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open', [dir], { detached: true }).unref();
    return { ok: true };
  },
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const from = req.socket.remoteAddress || '';
    const local = from === '127.0.0.1' || from === '::1' || from === '::ffff:127.0.0.1';

    if (req.method === 'POST' && url.pathname === '/api/ingest') {
      if (!tokenMatches(req.headers.authorization)) return send(res, 401, { error: 'Bad token' });
      ingest(await readBody(req));
      return send(res, 200, { ok: true });
    }
    // Everything else is for this computer only. The Host check stops DNS rebinding.
    if (!local || ![`127.0.0.1:${config.port}`, `localhost:${config.port}`].includes(req.headers.host)) {
      return send(res, 403, { error: 'Forbidden' });
    }
    // Other web pages cannot set this header without a CORS preflight, which is never granted.
    if (req.method === 'POST' && req.headers['x-commander'] !== '1') return send(res, 403, { error: 'Forbidden' });

    const route = routes[`${req.method} ${url.pathname}`];
    if (route) return send(res, 200, await route(req, url));

    const file = path.join(PUBLIC, url.pathname === '/' ? 'index.html' : path.basename(url.pathname));
    if (req.method === 'GET' && TYPES[path.extname(file)] && fs.existsSync(file)) {
      return send(res, 200, fs.readFileSync(file), TYPES[path.extname(file)]);
    }
    return send(res, 404, { error: 'Not found' });
  } catch (e) {
    return send(res, 400, { error: e.message });
  }
});

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${config.port} is busy. Is Commander already running?` : e.message);
  process.exit(1);
});

server.listen(config.port, config.listen, () => {
  console.log(`Commander is running at http://127.0.0.1:${config.port}`);
  tick();
  setInterval(tick, 2000);
  usage.refresh();
});
