'use strict';
// Watches session state changes and shows one mascot at a time.
const path = require('path');
const { spawn } = require('child_process');
const { config, ROOT } = require('./paths');

const SCRIPT = path.join(ROOT, 'mascot', 'notify.ps1');
const previous = new Map(); // host/session -> state
const queue = [];
let showing = false;
let primed = false;

function next() {
  if (showing || !queue.length) return;
  const alert = queue.shift();
  if (process.platform !== 'win32') return next();
  showing = true;
  const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-File', SCRIPT], {
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe'],
    env: {
      ...process.env,
      CMDR_KIND: alert.kind,
      CMDR_TITLE: alert.title,
      CMDR_MESSAGE: alert.message,
      CMDR_URL: `http://127.0.0.1:${config.port}/#/sessions`,
      CMDR_SOUND: config.sound ? '1' : '0',
    },
  });
  child.stderr.on('data', (d) => console.error(`mascot: ${String(d).trim()}`));
  const done = () => { showing = false; next(); };
  child.on('error', done);
  child.on('exit', done);
}

function show(kind, title, message) {
  if (queue.length >= 3) queue.shift();
  queue.push({ kind, title: String(title).slice(0, 80), message: String(message).slice(0, 160) });
  next();
}

/** Call with every fresh session list. Alerts on "needs you" and on "finished working". */
function watch(sessions) {
  const live = new Set();
  for (const s of sessions) {
    const key = `${s.host}/${s.id}`;
    live.add(key);
    const before = previous.get(key);
    previous.set(key, s.state);
    if (!primed || !config.alerts || before === s.state) continue;
    const where = [s.project || 'session', s.host !== config.hostName ? s.host : ''].filter(Boolean).join(' on ');
    if (s.state === 'needs-you') show('needs-you', s.name, `${where}: ${s.waitingFor}`);
    else if (s.state === 'done' && before === 'working') show('done', s.name, `${where}: waiting for your next prompt`);
  }
  for (const key of previous.keys()) if (!live.has(key)) previous.delete(key);
  primed = true;
}

module.exports = { watch, show };
