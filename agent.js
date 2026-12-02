'use strict';
// Run on a second computer (Windows, macOS or Linux) to show its sessions in your main Commander.
// Usage: node agent.js http://<main-computer>:4545 <token> [name]
// Sends session names, states, folders and short prompt/reply excerpts. Use a private network
// such as Tailscale, because plain http is not encrypted on its own.
const { config } = require('./lib/paths');
const { liveSessions } = require('./lib/sessions');
const { projectFolders } = require('./lib/projects');

const [hub, token, name] = process.argv.slice(2);
if (!hub || !token) {
  console.error('Usage: node agent.js http://<main-computer>:4545 <token> [name]');
  process.exit(1);
}
const host = name || config.hostName;
let lastError = '';

async function report() {
  try {
    const sessions = liveSessions(projectFolders()).map((s) => ({ ...s, host }));
    const res = await fetch(new URL('/api/ingest', hub), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ host, sessions }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`hub answered ${res.status}`);
    if (lastError) console.log('Connected again.');
    lastError = '';
  } catch (e) {
    if (e.message !== lastError) console.error(`Cannot report: ${e.message}`);
    lastError = e.message;
  }
  setTimeout(report, 3000);
}

console.log(`Reporting sessions of "${host}" to ${hub}`);
report();
