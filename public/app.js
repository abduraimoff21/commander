'use strict';
const view = document.getElementById('view');
const search = document.getElementById('search');
const chat = document.getElementById('chat');
const messages = document.getElementById('messages');
const question = document.getElementById('question');

let data = null;
let lastHtml = '';
const extra = {}; // lazily loaded data: recent, usage, project:<name>
let history = [];
let chatProject = '';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(path, body) {
  const res = await fetch(path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Commander': '1' }, body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok || json.error) throw new Error(json.error || res.statusText);
  return json;
}

function ago(t) {
  if (!t) return '';
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}
const num = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const STATE = { 'needs-you': 'Needs you', working: 'Working', done: 'Done', unknown: 'Open' };

function badge(name) {
  const words = name.split(/[-_ .]+/).filter(Boolean);
  const text = (words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 2)).toUpperCase();
  const hue = [...name].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
  return `<span class="badge" style="background:hsl(${hue} 55% 88%);color:hsl(${hue} 55% 30%)">${esc(text)}</span>`;
}

const spark = (weeks) => `<span class="spark" title="Activity, last 12 weeks">${weeks.map((n) => `<i class="${n > 3 ? 'a2' : n ? 'a1' : ''}"></i>`).join('')}</span>`;
const liveOf = (name) => data.sessions.filter((s) => s.project === name);
const sessionLine = (s) => (s.state === 'needs-you' ? s.waitingFor
  : s.state === 'working' ? (s.tool ? `${s.tool.name} ${s.tool.detail}` : s.lastPrompt)
    : 'Waits for your next prompt');

function projectState(p) {
  const live = liveOf(p.name);
  if (live.some((s) => s.state === 'needs-you')) return ['hot', 'Needs you'];
  if (live.length) return ['live', 'Live now'];
  if (p.followUps.length) return ['hot', 'Follow-up'];
  if (p.git && (p.git.uncommitted || p.git.unpushed)) return ['hollow', 'Unsaved'];
  return Date.now() - p.updatedAt < 14 * 86400000 ? ['', 'Recent'] : ['hollow', 'Quiet'];
}

function whereItStands(p) {
  const s = liveOf(p.name)[0];
  if (s) return `<b>${esc(STATE[s.state])} on ${esc(s.host)}.</b> ${esc(s.name)}`;
  if (p.followUps.length) return `<b class="warn">${plural(p.followUps.length, 'follow-up')}:</b> ${esc(p.followUps[0].text)}`;
  if (p.git && p.git.uncommitted) return `<b class="warn">${plural(p.git.uncommitted, 'file')}</b> not committed.`;
  if (p.git && p.git.unpushed) return `<b class="warn">${plural(p.git.unpushed, 'commit')}</b> not pushed.`;
  if (p.git && p.git.commits[0]) return `Last commit: ${esc(p.git.commits[0].subject)}`;
  return 'Nothing pending.';
}

function projectsPage() {
  const { sessions, projects } = data;
  const needs = sessions.filter((s) => s.state === 'needs-you');
  const hosts = new Set(sessions.map((s) => s.host)).size;
  const tiles = sessions.slice(0, 2).map((s) => `
    <a class="tile" href="#/sessions">
      <div class="session-head"><strong>${esc(s.project || 'No folder')}</strong><span class="right muted">${ago(s.since)}</span></div>
      <span class="label${s.state === 'needs-you' ? ' warn' : ''}">${STATE[s.state]}</span>
      <div class="two">${esc(sessionLine(s))}</div>
      <div class="clip mono" title="${esc(s.name)}">${esc(s.name)}</div>
      <small class="muted">${esc(s.host)} · ${esc(s.app)} · ${num(s.contextTokens)} context</small>
    </a>`).join('');

  const follow = projects.filter((p) => p.followUps.length);
  const dirty = projects.filter((p) => p.git && (p.git.uncommitted || p.git.unpushed));
  const followCount = follow.reduce((a, p) => a + p.followUps.length, 0);
  const stat = (n, title, text, warn) => `<div class="stat"><b class="${warn && n ? 'warn' : ''}">${n}</b><div><strong>${title}</strong><div class="muted clip" title="${esc(text)}">${esc(text)}</div></div></div>`;

  const q = search.value.trim().toLowerCase();
  const matches = projects.filter((p) => !q || `${p.name} ${p.summary}`.toLowerCase().includes(q));
  const recent = (p) => liveOf(p.name).length > 0 || Date.now() - p.updatedAt < 14 * 86400000;
  const row = (p) => {
    const [dot, label] = projectState(p);
    return `<a class="row" href="#/project/${encodeURIComponent(p.name)}">
      ${badge(p.name)}
      <span class="name"><strong class="clip">${esc(p.name)}</strong><small class="muted">${p.git ? `${esc(p.git.branch)} · ${plural(p.git.total, 'commit')}` : 'folder'}</small></span>
      <span class="what name"><div class="clip">${esc(p.summary)}</div><div class="clip">${whereItStands(p)}</div></span>
      ${spark(p.weeks)}
      <span><i class="dot ${dot}"></i>${label}</span>
      <span class="right">${ago(p.updatedAt)}</span>
    </a>`;
  };
  const group = (title, list, note) => (list.length ? `<h2>${title}<small>${note} · ${plural(list.length, 'project')}</small></h2><div class="rows">${list.map(row).join('')}</div>` : '');

  return `
    <section class="hero">
      <div class="lead">
        <span class="label">● Now · ${plural(sessions.length, 'session')} live</span>
        <h1>${needs.length ? `${plural(needs.length, 'session')} ${needs.length === 1 ? 'needs' : 'need'} you.` : 'Nothing needs you.'}</h1>
        <span class="muted">${sessions.length ? `Running on ${plural(hosts, 'machine')}.` : 'No Claude Code session is running.'}</span>
      </div>
      ${tiles}
    </section>
    <section class="stats">
      ${stat(followCount, 'follow-ups open', follow.map((p) => `${p.name} ${p.followUps.length}`).join(', ') || 'None found in notes.', true)}
      ${stat(dirty.length, 'repos with unsaved work', dirty.map((p) => p.name).join(', ') || 'All committed and pushed.', true)}
      ${stat(sessions.filter((s) => s.state === 'working').length, 'sessions working', sessions.filter((s) => s.state === 'working').map((s) => s.name).join(', ') || 'All idle.', false)}
    </section>
    ${group('Working on now', matches.filter(recent), 'changed or live in the last two weeks')}
    ${group('Older', matches.filter((p) => !recent(p)), 'untouched for two weeks or more')}
    ${matches.length ? '' : '<p class="muted">No project matches. Press Enter to ask about it instead.</p>'}`;
}

function sessionCard(s) {
  return `<div class="card">
    <div class="session-head">
      <span class="chip ${s.state}">${STATE[s.state]}</span><strong>${esc(s.name)}</strong>
      <span class="chip soft">${esc(s.host)}</span>${s.app ? `<span class="chip soft">${esc(s.app)}</span>` : ''}
      ${s.project ? `<a class="chip soft" href="#/project/${encodeURIComponent(s.project)}">${esc(s.project)}</a>` : ''}
      <span class="right">${ago(s.since)}</span>
    </div>
    <p class="mono${s.state === 'needs-you' ? ' warn' : ''}">${esc(sessionLine(s))}</p>
    ${s.lastPrompt ? `<p class="muted two"><b>You:</b> ${esc(s.lastPrompt)}</p>` : ''}
    ${s.lastReply ? `<p class="muted two"><b>Claude:</b> ${esc(s.lastReply)}</p>` : ''}
    <p class="muted"><small>${esc(s.model)} · ${num(s.contextTokens)} tokens in context</small></p>
  </div>`;
}

function load(key, path) {
  if (!(key in extra)) {
    extra[key] = null;
    api(path).then((v) => { extra[key] = v; render(); }).catch((e) => { extra[key] = { error: e.message }; render(); });
  }
  return extra[key];
}

function sessionsPage() {
  const recent = load('recent', '/api/recent');
  return `<h2>Live<small>${plural(data.sessions.length, 'session')}</small></h2>
    ${data.sessions.map(sessionCard).join('') || '<p class="muted">No Claude Code session is running.</p>'}
    <h2>Earlier<small>not running now</small></h2>
    <ul class="list">${Array.isArray(recent) ? recent.map((s) => `<li><strong>${esc(s.name)}</strong>${s.project ? `<a class="muted" href="#/project/${encodeURIComponent(s.project)}">${esc(s.project)}</a>` : ''}<span class="muted">${ago(s.lastAt)}</span></li>`).join('') : '<li class="muted">Loading…</li>'}</ul>`;
}

function projectPage(name) {
  const p = data.projects.find((x) => x.name === name);
  if (!p) return '<p>That project does not exist. <a href="#/projects">Back to projects</a></p>';
  const detail = load(`project:${name}`, `/api/project?name=${encodeURIComponent(name)}`) || {};
  const live = liveOf(name);
  const last = live[0] || (detail.past || [])[0];
  const commit = p.git && p.git.commits[0];
  return `
    <p><a class="pill" href="#/projects">← Projects</a> <button class="pill" data-open="${esc(name)}">Open folder</button></p>
    <div class="session-head">${badge(name)}<h2 style="margin:0">${esc(name)}</h2></div>
    <p>${esc(p.summary)}</p>
    <section class="hero">
      <div class="lead"><span class="label">Where you left off</span><h1>Resume here.</h1><span class="muted">From your notes, the last session and the last change.</span></div>
      <div class="tile"><span class="label">Next</span><div class="two">${esc(p.followUps[0] ? p.followUps[0].text : 'No open follow-up in the notes.')}</div></div>
      <div class="tile"><span class="label">${live[0] ? `Live session · ${STATE[live[0].state]}` : 'Last session'}</span>
        ${last ? `<strong class="two">${esc(last.name)}</strong><div class="two muted">${esc(last.lastReply || last.lastPrompt)}</div><small class="muted">${ago(live[0] ? last.since : last.lastAt)}</small>` : '<div class="muted">No session found for this folder.</div>'}</div>
      <div class="tile"><span class="label">${commit ? 'Last commit' : 'Last change'}</span><strong class="two">${esc(commit ? commit.subject : new Date(p.updatedAt).toLocaleDateString())}</strong><small class="muted">${ago(commit ? commit.at : p.updatedAt)}${p.git ? ` · ${plural(p.git.uncommitted, 'uncommitted file')}` : ''}</small></div>
    </section>
    <div class="cols">
      <div>
        <h2>Follow-ups<small>${p.followUps.length} open</small></h2>
        <ul class="list">${p.followUps.map((f) => `<li>${esc(f.text)}<span class="muted">${esc(f.source)}</span></li>`).join('') || '<li class="muted">None. Add "- [ ] task" lines to a TODO.md in this folder.</li>'}</ul>
        ${live.length ? `<h2>Live sessions</h2>${live.map(sessionCard).join('')}` : ''}
        ${p.git ? `<h2>Recent commits</h2><ul class="list">${p.git.commits.map((c) => `<li><code>${esc(c.hash)}</code>${esc(c.subject)}<span class="muted">${ago(c.at)}</span></li>`).join('')}</ul>` : ''}
      </div>
      <div>
        <h2>Notes</h2>
        ${p.notes.map((n) => `<div class="card"><strong>${esc(n.title)}</strong><p class="muted">${esc(n.text)}</p></div>`).join('')}
        ${detail.readme ? `<h2>${esc(detail.readmeName)}</h2><pre class="readme">${esc(detail.readme)}</pre>` : ''}
      </div>
    </div>`;
}

function usagePage() {
  const u = load('usage', '/api/usage');
  if (!u || u.error) return `<p class="muted">${u ? esc(u.error) : 'Reading your transcripts. The first time can take a minute…'}</p>`;
  const total = (d) => d.input + d.output + d.cacheWrite;
  const max = Math.max(1, ...u.days.map(total));
  const sum = (list) => list.reduce((a, d) => a + total(d), 0);
  const stat = (n, title) => `<div class="stat"><b>${num(n)}</b><div><strong>${title}</strong><div class="muted">tokens</div></div></div>`;
  return `<section class="stats">${stat(sum(u.days.slice(-1)), 'Today')}${stat(sum(u.days.slice(-7)), 'Last 7 days')}${stat(sum(u.days), 'Last 30 days')}</section>
    <p class="muted">Counts input, output and cache writes from Claude Code on this computer. Cache reads are listed separately. This is not your plan limit; check that in Claude's own usage screen.</p>
    <div class="bars">${u.days.map((d) => `<div style="height:${(100 * total(d)) / max}%" title="${d.day}: ${num(total(d))}"></div>`).join('')}</div>
    <p class="muted session-head"><span>${u.days[0].day}</span><span class="right">${u.days[u.days.length - 1].day}</span></p>
    <h2>By model<small>last 30 days</small></h2>
    <table><tr><th>Model</th><th>Replies</th><th>Input</th><th>Output</th><th>Cache write</th><th>Cache read</th></tr>
    ${u.models.map((m) => `<tr><td>${esc(m.model)}</td><td>${m.messages}</td><td>${num(m.input)}</td><td>${num(m.output)}</td><td>${num(m.cacheWrite)}</td><td>${num(m.cacheRead)}</td></tr>`).join('')}</table>`;
}

function settingsPage() {
  const s = data.settings;
  return `<h2>Settings</h2>
    <label class="setting"><input type="checkbox" data-setting="alerts" ${s.alerts ? 'checked' : ''}>Mascot alerts when a session needs you or finishes</label>
    <label class="setting"><input type="checkbox" data-setting="sound" ${s.sound ? 'checked' : ''}>Play a sound with the alert</label>
    <p><button class="pill dark" data-test>Show a test alert</button></p>
    <ul class="list">
      <li>This computer<span>${esc(data.host)}</span></li>
      <li>Projects folder<span class="mono">${esc(s.projectsDir)}</span></li>
      <li>Model used for Ask<span>${esc(s.askModel)}</span></li>
      <li>Other computers<span>${s.hub && s.listen !== '127.0.0.1' ? 'Accepting reports' : 'Off (see README.md)'}</span></li>
    </ul>`;
}

function route() {
  const [, page = 'projects', arg = ''] = location.hash.split('/');
  return { page, arg: decodeURIComponent(arg) };
}

function render() {
  if (!data) return;
  const { page, arg } = route();
  const html = page === 'project' ? projectPage(arg) : page === 'sessions' ? sessionsPage()
    : page === 'usage' ? usagePage() : page === 'settings' ? settingsPage() : projectsPage();
  if (html !== lastHtml) { view.innerHTML = html; lastHtml = html; }
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('on', a.dataset.tab === (page === 'project' ? 'projects' : page)));
  const needs = data.sessions.filter((s) => s.state === 'needs-you').length;
  document.title = needs ? `(${needs}) Commander` : 'Commander';
  const project = page === 'project' ? arg : '';
  if (project !== chatProject) { chatProject = project; resetChat(); }
}

async function refresh() {
  try {
    data = await api('/api/state');
    render();
  } catch {
    view.innerHTML = '<p>Commander is not reachable. Start it again with start.cmd.</p>';
    lastHtml = '';
  }
}

function resetChat() {
  history = [];
  messages.innerHTML = '';
  document.getElementById('chat-title').textContent = chatProject ? `Ask about ${chatProject}` : 'Ask about everything';
  const ideas = chatProject ? ['Where did I leave off?', 'What is still waiting on someone?', 'What changed this week?']
    : ['What needs me right now?', 'Which follow-ups are still open?', 'What did I work on this week?'];
  document.getElementById('suggestions').innerHTML = ideas.map((i) => `<button class="pill" type="button">${esc(i)}</button>`).join('');
}

function say(text, kind) {
  const el = document.createElement('div');
  el.className = `msg ${kind || ''}`;
  el.textContent = text;
  messages.appendChild(el);
  messages.scrollTop = messages.scrollHeight;
  return el;
}

let busy = false;
async function send(text) {
  const q = text.trim();
  if (!q || busy) return;
  busy = true;
  chat.hidden = false;
  question.value = '';
  say(q, 'me');
  const reply = say('Reading…');
  try {
    const { answer } = await api('/api/ask', { question: q, project: chatProject, history });
    reply.textContent = answer;
    history.push({ q, a: answer });
  } catch (e) {
    reply.textContent = e.message;
    reply.classList.add('error');
  }
  busy = false;
  messages.scrollTop = messages.scrollHeight;
}

document.getElementById('chat-toggle').onclick = () => { chat.hidden = !chat.hidden; if (!chat.hidden) question.focus(); };
document.getElementById('chat-new').onclick = resetChat;
document.getElementById('suggestions').onclick = (e) => { if (e.target.tagName === 'BUTTON') send(e.target.textContent); };
document.getElementById('ask-form').onsubmit = (e) => { e.preventDefault(); send(question.value); };
question.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(question.value); } };

search.oninput = () => { if (route().page !== 'projects') location.hash = '#/projects'; render(); };
search.onkeydown = (e) => {
  if (e.key !== 'Enter' || !search.value.trim()) return;
  const q = search.value;
  search.value = '';
  render();
  send(q);
};
document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'k') { e.preventDefault(); search.focus(); } });

view.addEventListener('click', (e) => {
  const open = e.target.closest('[data-open]');
  if (open) api('/api/open', { project: open.dataset.open }).catch((err) => alert(err.message));
  if (e.target.closest('[data-test]')) api('/api/test-alert', {}).catch((err) => alert(err.message));
});
view.addEventListener('change', async (e) => {
  const key = e.target.dataset.setting;
  if (key) { data.settings = await api('/api/settings', { [key]: e.target.checked }); render(); }
});

window.addEventListener('hashchange', () => {
  for (const key of Object.keys(extra)) delete extra[key]; // reload lazy data on each visit
  render();
  window.scrollTo(0, 0);
});

resetChat();
refresh();
setInterval(refresh, 3000);
