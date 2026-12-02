# Commander

Dashboard of your projects and Claude Code sessions. It shows which session needs you, and a small mascot runs in from the corner of the screen when one does.

Built for Windows. No packages to install.

## Install

You need [Node.js](https://nodejs.org) 20 or newer, [Git](https://git-scm.com) and [Claude Code](https://claude.com/claude-code).

```powershell
git clone https://github.com/abduraimoff21/commander.git
```

```powershell
.\commander\install.cmd
```

The installer asks which folder holds your projects and whether to start at sign-in, then puts **Commander** on your Desktop. Open it, and keep the minimized "Commander server" window open to get alerts.

Use `git clone` rather than "Download ZIP": Windows blocks the mascot script in downloaded ZIP files.

- **Update:** `git pull` inside the folder, then restart the server window.
- **Remove:** `.\commander\install.cmd --uninstall`, then delete the folder.
- **No questions:** `.\commander\install.cmd --yes --projects D:\code` (add `--autostart` to start at sign-in).

macOS and Linux: `node server.js` and open <http://127.0.0.1:4545>. There is no mascot there, and this is untested.

## What it reads

| Shown | Source |
| --- | --- |
| Live sessions and their state | `~/.claude/sessions/*.json` |
| Last prompt, reply, tool, context size, token usage | `~/.claude/projects/**/*.jsonl` |
| Projects | every folder in your projects folder |
| Commits, uncommitted and unpushed work | `git` |
| Follow-ups | `- [ ]` lines in `TODO.md` / `TODOS.md` / `NOTES.md`, and Claude memory notes that say something is still pending |

It changes none of these and does not edit your Claude settings. The dashboard is reachable only from your own computer. The `sessions` and transcript formats are internal to Claude Code, so a Claude update can require changes in `lib/sessions.js` or `lib/transcripts.js`.

A session is counted under a project by its folder. A session started in the parent folder is counted under the project whose files it touched most recently, which is a guess.

## Alerts

The mascot appears when a session starts waiting for you, or finishes working. Left click opens Commander, right click dismisses. Turn it off under Settings.

## Ask

Needs the command line signed in (`claude auth login`) and the native `claude.exe` install. It runs `claude -p` with only the Read, Glob and Grep tools, no connectors, no project settings, and `.env`, `.key` and `.pem` files blocked. The question, a snapshot of your sessions and projects, and any files it reads go to Claude, and it counts toward your plan.

## Other computers

On the main computer, add these to `config.json`:

```json
{ "listen": "0.0.0.0", "hubToken": "<at least 24 random characters>" }
```

Restart, and allow Node on **private** networks only if Windows asks. Other machines can only send reports with the token; they cannot open the dashboard.

On each other computer, clone this repository and run:

```
node agent.js http://<main-computer>:4545 <token> "Laptop"
```

Reports contain session names, folders and short prompt and reply excerpts. The connection is plain http, so use a private network such as Tailscale.

## Settings in `config.json`

`port`, `projectsDir`, `hostName`, `askModel`, `alerts`, `sound`.

## Credit

The idea comes from screenshots of another developer's Commander app for macOS. This is a separate implementation and contains none of its code. Not affiliated with Anthropic.

## License

[MIT](LICENSE)
