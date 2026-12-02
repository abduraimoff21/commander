'use strict';
// Sets up Commander: checks what is needed, writes config.json and creates shortcuts.
//   install.cmd                      asks two questions
//   install.cmd --yes                no questions, no start at sign-in
//   install.cmd --projects D:\code   choose the projects folder
//   install.cmd --autostart          also start when you sign in to Windows
//   install.cmd --no-shortcut        write config.json only
//   install.cmd --uninstall          remove the shortcuts
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { execFileSync } = require('child_process');
const { ROOT, config, saveConfig } = require('./lib/paths');

const args = process.argv.slice(2);
const has = (name) => args.includes(name);
const valueOf = (name) => (has(name) ? args[args.indexOf(name) + 1] : undefined);
const windows = process.platform === 'win32';

function run(command, commandArgs, env = process.env) {
  try {
    return execFileSync(command, commandArgs, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env, windowsHide: true }).trim();
  } catch (e) {
    return e.stdout ? String(e.stdout).trim() : null;
  }
}

// Values go through environment variables, so paths are never read as code.
function powershell(script, vars = {}) {
  const env = { ...process.env, ...vars };
  delete env.PSExecutionPolicyPreference; // report the policy a normal window would have
  return run('powershell.exe', ['-NoProfile', '-Command', script], env);
}

function createShortcut(folder, targetArgs) {
  const result = powershell(
    "$p = Join-Path ([Environment]::GetFolderPath($env:CMDR_FOLDER)) 'Commander.lnk';"
    + '$s = (New-Object -ComObject WScript.Shell).CreateShortcut($p);'
    + '$s.TargetPath = $env:CMDR_TARGET; $s.Arguments = $env:CMDR_ARGS; $s.WorkingDirectory = $env:CMDR_DIR;'
    + '$s.WindowStyle = 7; $s.Save(); $p',
    { CMDR_FOLDER: folder, CMDR_TARGET: path.join(ROOT, 'start.cmd'), CMDR_ARGS: targetArgs, CMDR_DIR: ROOT },
  );
  console.log(result ? `  Created ${result}` : `  Could not create the ${folder} shortcut.`);
}

function removeShortcuts() {
  for (const folder of ['Desktop', 'Startup']) {
    const removed = powershell(
      "$p = Join-Path ([Environment]::GetFolderPath($env:CMDR_FOLDER)) 'Commander.lnk';"
      + 'if (Test-Path $p) { Remove-Item $p; $p }',
      { CMDR_FOLDER: folder },
    );
    if (removed) console.log(`  Removed ${removed}`);
  }
}

function defaultProjectsDir() {
  const home = os.homedir();
  const parent = path.dirname(ROOT);
  const broad = parent === home || parent === path.parse(parent).root;
  const saved = fs.existsSync(path.join(ROOT, 'config.json')) ? config.projectsDir : null;
  return [saved, broad ? null : parent, path.join(home, 'Desktop', 'Projects'), path.join(home, 'Projects'), parent]
    .find((dir) => dir && fs.existsSync(dir));
}

// Reads answers line by line, so it works both typed and piped.
function asker() {
  const rl = readline.createInterface({ input: process.stdin });
  const lines = rl[Symbol.asyncIterator]();
  return {
    async ask(question) {
      process.stdout.write(question);
      const { value = '' } = await lines.next();
      return value.trim();
    },
    close: () => rl.close(),
  };
}

function checkRequirements() {
  const problems = [];
  if (!run('git', ['--version'])) problems.push('Git was not found. Commit information will be missing: https://git-scm.com');
  if (!fs.existsSync(config.claudeDir)) problems.push('Claude Code has not been used on this computer yet, so no sessions will show.');

  const claude = run('claude', ['auth', 'status']);
  if (claude === null) problems.push('The "claude" command was not found. The Ask box needs it.');
  else if (!/"loggedIn":\s*true/.test(claude)) problems.push('The "claude" command is signed out. For the Ask box, run: claude auth login');

  if (windows) {
    const policy = powershell('Get-ExecutionPolicy');
    if (policy === 'Restricted' || policy === 'AllSigned') {
      problems.push(`PowerShell's script policy is "${policy}", which blocks the mascot. If you want the mascot, run this yourself:\n      Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`);
    }
  }
  return problems;
}

async function main() {
  if (Number(process.versions.node.split('.')[0]) < 20) {
    console.error(`Node.js 20 or newer is required. You have ${process.version}.`);
    process.exit(1);
  }
  if (has('--uninstall')) {
    if (windows) removeShortcuts();
    console.log('Shortcuts removed. Close the "Commander server" window, then delete this folder.');
    return;
  }

  console.log('Setting up Commander\n');
  const input = has('--yes') ? null : asker();

  let projects = valueOf('--projects');
  if (!projects) {
    const fallback = defaultProjectsDir();
    projects = (input && await input.ask(`Which folder holds your projects?\n  [${fallback}] > `)) || fallback;
  }
  projects = path.resolve(projects.replace(/^"|"$/g, ''));
  if (!fs.existsSync(projects) || !fs.statSync(projects).isDirectory()) {
    console.error(`That folder does not exist: ${projects}`);
    process.exit(1);
  }
  saveConfig({ projectsDir: projects });
  console.log(`  Projects folder: ${projects}`);

  let autostart = has('--autostart');
  if (!autostart && input && windows && !has('--no-shortcut')) {
    autostart = /^y/i.test(await input.ask('\nStart Commander when you sign in to Windows? [y/N] > '));
  }
  if (input) input.close();

  if (windows && !has('--no-shortcut')) {
    createShortcut('Desktop', '');
    if (autostart) createShortcut('Startup', '/background');
  }

  const problems = checkRequirements();
  if (problems.length) console.log(`\nPlease note:\n${problems.map((p) => `  - ${p}`).join('\n')}`);

  console.log(windows
    ? `\nDone. ${has('--no-shortcut') ? 'Run start.cmd' : 'Open "Commander" on your Desktop'} to start.`
    : '\nDone. Run "node server.js" and open http://127.0.0.1:' + config.port);
}

main();
