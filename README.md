# pidrassil

**Alpha.** A remote-first web UI for the [pi](https://github.com/earendil-works/pi) coding agent.
It works and is tested, and it will still change under you. Live state is in memory; the UI is one HTML file.

## Run

```bash
node keeper.mjs          # prints a URL with a token; open it
```

The *keeper* reads pi's own session files, owns the `pi --mode rpc`
processes, and serves the UI. Needs Node 22+ and `pi` on the PATH. No dependencies.

To reach a machine over Tailscale, keep the keeper on localhost and publish it to the tailnet:

```bash
tailscale serve --bg 4747
# then open https://<machine>.<tailnet>.ts.net/?token=<token>
```

Without root, bind the keeper to the machine's tailnet address instead (plain HTTP inside the tailnet):

```bash
PIDRASSIL_HOST=$(tailscale ip -4) node keeper.mjs
```

## Other machines

Click **+ Add machine**, pick a tailnet machine or type an ssh destination (`host` or `user@host`), and choose
where pi runs:

- **Run pi here, tools on that machine** (default). pi runs on this machine with your skills, API keys and
  sessions; the [remote-workspaces](https://github.com/southerntw/agent-stuffs/tree/main/extensions/remote-workspaces)
  extension runs `read`, `edit`, `bash` and the other tools on the remote over ssh. Folders are the
  extension's workspaces in `~/.pi/agent/remote.json` (hosts already there appear automatically), and
  "+ open folder" adds one after checking the folder exists. Needs that extension installed in pi, key-based
  ssh (the extension uses `BatchMode`), and bash plus python 3 on the remote. If you enter a password,
  it is used once to add `~/.ssh/id_ed25519.pub` (created if missing) to the remote account, then discarded.
- **Run pi on that machine** (shown with a `pi there` tag). The keeper copies itself to
  `~/.cache/pidrassil/` there, starts on a unix socket and is reached through an ssh tunnel. It uses that
  machine's pi, skills and keys, and keeps working if this machine goes down. Needs `node` and `pi` on the
  remote's login PATH. A password is held in memory only and asked for again after a restart.

Added machines are remembered in `~/.config/pidrassil/machines.json`.

| Variable | Default | |
|---|---|---|
| `PIDRASSIL_PORT` | `4747` | |
| `PIDRASSIL_HOST` | `127.0.0.1` | bind address |
| `PIDRASSIL_TOKEN` | generated, stored in `~/.config/pidrassil/token` | required for everything under `/api` |
| `PI_BIN` | `pi` | |
| `PIDRASSIL_SSH` | `ssh` | ssh binary used to reach other machines |

## What works

- A sign-in screen when the page has no token or the keeper rejects it (remember on this device, or only for the tab), and Sign out in the sidebar.
- Machine > project folder > chats, built from `~/.pi/agent/sessions`, with chat search.
  Only the project of the chat you opened last lists its chats; other folders show a count and a status dot until you
  open them (opening a chat elsewhere moves the focus there). A search lists matches from every folder.
- Open any existing chat, continue it, or start a new one in a folder.
- Chats keep running on the machine when the browser goes away. The event stream is resumable,
  so a dropped link replays only what was missed.
- Tool calls collapse into one summary line per stretch of work; a whimsical status shows while the agent works.
- Images the agent reads show up inline.
- Harness panel, per chat: the system prompt sections, tools (built-in, extension, MCP) and skills the agent was given,
  and the files it touched, with lines from each tool to the folders it used. Recent use glows and fades over the next
  steps; a timeline replays the chat. Click a node for every use, or a tool line in the chat for its arguments and
  output. The keeper reads the harness from the session file (`/api/chats/<id>/harness`); paths come with each step.
- A short marimba run plays when the open chat finishes (after you have clicked or typed once in the page), but not
  when the run was stopped or its pi exited; the same goes for the "Chat finished" notification.
- Canvas panel: shows pi-monet artifacts from `<project>/.pi/monet/<chat-id>/`. pi-monet's own viewer only runs on the
  keeper's machine, so the canvas brings its useful parts along, and they work over Tailscale or a tunnel too:
  - **Comments:** press A (or Comment, or Alt+click in the page), click an element, say what should change, and it goes
    to pi with the file, a CSS selector and the element's HTML. Alt+↑/↓ widen or narrow the pick.
  - **Errors:** runtime errors and failed loads in the page show up as a red chip; one click sends them to pi.
  - **Versions:** undo and history for pi-monet pages, in pi-monet's own `.history/` format. The keeper records a version
    on every save while the chat is open (pi-monet's daemon does it too, when it runs), and pages reload at once.
  The keeper adds a small script to each page it shows for this; pages stay sandboxed and talk to pidrassil only
  through postMessage.
- The sidebar and the Harness/Canvas panel can be hidden (Ctrl+B, Ctrl+Alt+B) and resized by dragging their edge
  (double-click the edge to reset, drag it nearly shut to hide). The panel can also fill the window (Esc closes).
- Model picker under the message box: every model pi has credentials for on that machine, plus the thinking
  level. Starts the chat's pi process if it is not running. The choice is saved in the session, like `/model` in pi.
- Attach images with the paperclip, by pasting, or by dropping them on the chat. Images over 2000 px or 4.5 MB
  are scaled down in the browser before they are sent. Unsent text and images are kept per chat until reload.
- Sessions driven by a pi running in a terminal are followed read-only as their file changes.
- Mouse-free: everything is in a command palette (Ctrl+K) and most of it has a shortcut; `?` shows them all.
  Ctrl+P jumps to any chat on any machine (recent first). Ctrl+E flips to the previous chat; hold Ctrl and tap E
  to walk further back. Ctrl+J goes to the next chat that needs you, Alt+↑/↓ steps through the sidebar, and
  Ctrl+Shift+E puts the keyboard in the chat list (arrows, Enter, N new chat, P pin, Del delete, F2 rename).
  Esc leaves the message box so single keys work: `1`–`9` / `Y` `N` answer the agent's questions, `I` or `/` come back.
- Chats get a title generated after their first reply (`PIDRASSIL_AUTO_TITLE=0` turns that off), and can be renamed
  (F2, or click the title) or re-titled (the wand button, or `/title`).
- Deleting a chat stops its pi and moves its session file and canvas pages to `~/.local/share/pidrassil/trash`;
  Undo (Ctrl+Z) puts them back. The trash is emptied after 30 days.
- Message box: `/` lists commands (`/model`, `/think`, `/rename`, `/fork`, `/compact`, `/export`, ...; anything else,
  like `/skill:name`, goes to pi as typed), `@` completes file paths from the chat's folder (on the remote, for remote
  workspaces), ↑ recalls your earlier messages. While the agent works, Enter queues a message for when it is done and
  Alt+Enter steers it now; queued messages show above the box and can be taken back to edit. Esc twice stops the agent.
- Fork from any of your messages (hover it, or `/fork` for the last one): a new chat with everything before it, and
  that message in the box to edit. Pinned chats get their own section above the machines; a dot marks chats that changed since you
  last looked; a context meter next to the model compacts on click. Copy buttons on replies and code blocks;
  export a chat as Markdown.
- Browser notifications when a chat finishes or needs you while the tab is in the background, and a `(n)` count in the
  tab title. Browsers only allow them over https or on localhost (use `tailscale serve`); the desktop app sends its own.
- Extension dialogs (confirm, select, input) are forwarded to the UI.
- Canvas: besides pi-monet pages, it shows HTML pages, SVG, images and Markdown the agent writes or edits in the chat,
  and switches to a new one as soon as it is written (the setting can make that a quiet listing, or turn it off).
  Pages are served from the chat's folder at `/p/<key>/...`, so their CSS, scripts and images load by relative path;
  the key is per chat and per keeper run, and every response carries a sandbox CSP, so a page cannot reach the keeper.
- Files tab (Ctrl+3, or Ctrl+O to search): the chat's folder as a tree (arrows to move and fold, `/` to filter).
  Markdown is rendered, code shown with line numbers, images displayed; `@` mentions the file in your message and
  Canvas opens a page there. Reading is limited to the chat's folder (symlinks out of it are refused).
- `!command` in the message box runs it in the chat's folder (on the remote, for remote workspaces), like `!` in pi:
  the output shows in the chat and goes to the model with your next message; `!!command` keeps it from the model.
  Not while the agent works; Stop (or Esc twice) ends a command.
- Terminal tab (Ctrl+4): a shell in the chat's folder, one per chat, on the workspace machine for remote workspaces.
  The keeper keeps it running when the page closes, and a page that opens later sees the screen as it was. Every key
  goes to the shell while it has focus. Needs `python3` on the machine (see `docs/adr/0005`).
- What a chat cost, from the usage pi records per reply: next to the context meter (hover for tokens), and on hover in
  the chat list. Optional one-line summaries under the chat title, rewritten every few messages by the title model.
- Settings (Ctrl+, or the gear in the sidebar): interface and chat text size, send with Enter or Ctrl+Enter,
  thinking level for new chats, canvas behaviour, chime, notifications, tab count, cost and summaries. They are saved
  in the browser, except automatic titles and the title model, which the keeper saves in
  `~/.config/pidrassil/settings.json` (the `PIDRASSIL_AUTO_TITLE` and `PIDRASSIL_TITLE_MODEL` env vars are the defaults).
- Branches: a session file is a tree, and a chat continued from two programs at once (pi-web and pidrassil, or a
  terminal pi) splits into branches; so does `/tree` in pi. pi continues the newest one. When a chat has more than
  one, the header says "N branches"; pick one there or with Switch branch in Ctrl+K to read it. Replying on an older
  branch makes it the newest: the keeper appends a `custom` entry (`pidrassil.branch`, not part of the model's
  context) under that branch's last entry, which is where pi resumes. Nothing is ever removed.

## Known gaps

- Do not send a message to a chat that is also open in pi-web or a terminal pi: both write the same session file,
  and the chat splits into branches (see above; nothing is lost, but each program shows only one of them).
  Renaming, titling and forking such a chat start a keeper pi for it too.
- Pins, drafts, recent chats and what you have seen are kept per browser (localStorage), not on the keeper.
- A keeper already running on another machine is not replaced when the keeper's code changes; stop it there to update.
- The keeper forgets live state on restart (chats reload from their session files).
- No diff views, no canvas annotations, no thinking display. Branches can be read and continued, but not created
  from the UI (fork makes a new chat instead).
- The token travels in the URL; anyone who has it can run agents on the machine.

## Development

```bash
npm test                              # no pi, no model, no network: fakes stand in for pi and ssh
PIDRASSIL_PORT=4848 node keeper.mjs   # a second keeper to try changes on
```

Restarting a keeper ends the chats it is running, so try changes on a second one.

| | |
|---|---|
| `keeper.mjs` | wiring: configuration, the chat list, the trash, http routes |
| `lib/chat.mjs` | one chat: which branch is shown, when pi is needed, who is listening |
| `lib/transcript.mjs` | pi's session entries and rpc events, as the items the UI shows |
| `lib/session-file.mjs` | pi's session files: the tree, branches, making a branch current |
| `lib/pi-process.mjs` | starting pi and speaking its rpc protocol |
| `lib/project-folder.mjs` | a chat folder's files, on this machine or over ssh |
| `lib/machines.mjs`, `lib/ssh.mjs`, `lib/workspaces.mjs` | other machines, and the remote-workspaces extension's `remote.json` |
| `lib/canvas.mjs` | the script added to canvas pages, and page versions |
| `public/index.html`, `public/chat-status.js` | the UI |

[GLOSSARY.md](GLOSSARY.md) has the vocabulary, [docs/adr/](docs/adr/) the decisions behind the less obvious
parts, and [AGENTS.md](AGENTS.md) the rules for changing the code.
