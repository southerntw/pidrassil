<p align="center">
  <img src="docs/images/logo.png" alt="pidrassil" width="112">
</p>

<h1 align="center">pidrassil</h1>

<p align="center">
  A web UI for the <a href="https://github.com/earendil-works/pi">pi</a> coding agent, built for working on other machines.
</p>

![A chat on lab-gpu: pi runs on this machine, and its tools run in ~/work/trainer on lab-gpu](docs/images/chat.png)

**Alpha.** It works and has tests, but it will still change under you.

## Why I made this

My job has me working on remote machines: GPU boxes, lab servers, cloud instances. I like working that way.
What I didn't like was leaving my own pi setup behind. Running pi on each remote meant copying my skills,
extensions and API keys to machines that aren't mine, and the copies drifted apart.

pidrassil keeps pi on my machine, with my skills, keys and sessions. The tools pi calls, like `read`, `edit` and
`bash`, run on the remote over ssh. One page lists every machine, its project folders and their chats.
A chat keeps running on the machine after I close the tab.

I have used Codex, Claude Code and opencode before. pidrassil is my daily driver, and I built it by mixing the
parts I liked most from each of them.

## What you get

- Every chat on every machine in one sidebar, read from pi's own session files. Chats you started in a
  terminal pi show up too.
- Chats that keep running on the machine when the browser goes away. A dropped connection replays only what
  was missed.
- A Files tab and a Terminal tab for the chat's folder, on the remote when the chat works there.
- A Trace panel: the system prompt, tools, skills and files each chat used, step by step; every model call with its
  tokens, cache, time and cost; and what the next request carries.
- A Board to draw an idea on, and send to the chat as a picture.
- A Canvas panel for the HTML pages, images and Markdown the agent writes.
- An Extensions menu: install pi packages and switch their parts on and off on each machine, switch off parts of
  pidrassil you do not use, or say what pi should be able to do and have it write the extension.
- A command palette (Ctrl+K) and a shortcut for most things. Press `?` for the list.

[docs/features.md](docs/features.md) lists everything, and what is still missing.

## Run

```bash
node keeper.mjs          # prints a URL with a token; open it
```

The keeper reads pi's session files, owns the `pi --mode rpc` processes and serves the UI.
It needs Node 22 or later and `pi` on the PATH. It has no npm dependencies.

To reach the keeper from your other devices over Tailscale, keep it on localhost and publish it to the tailnet:

```bash
tailscale serve --bg 4747
# then open https://<machine>.<tailnet>.ts.net/?token=<token>
```

Without root, bind the keeper to the machine's tailnet address instead. This is plain HTTP inside the tailnet:

```bash
PIDRASSIL_HOST=$(tailscale ip -4) node keeper.mjs
```

### Dictation

The microphone button in the message box turns what you say into text, a sentence at a time: the text of each
phrase goes into the box when you pause, for you to read and send. A speech model (Parakeet) does it on the
keeper's machine, so no key or account is needed and nothing leaves your machines. It needs the Speech service
beside the keeper, started once:

```bash
npm install --prefix voice
npm start --prefix voice   # downloads the model (about 640 MB) on the first start; listens on 127.0.0.1:4749
```

The button shows once the keeper can reach the service (`PIDRASSIL_VOICE_URL` if it runs elsewhere). Browsers
only give a page the microphone on https or localhost, so open pidrassil through `tailscale serve`, not a plain
http tailnet address.

## Other machines

Click **+ Add machine**, pick a tailnet machine or type an ssh destination (`host` or `user@host`), and choose
where pi runs:

- **Run pi here, tools on that machine.** This is the default, and the reason pidrassil exists. pi runs on
  this machine with your skills, API keys and sessions. The
  [remote-workspaces](https://github.com/southerntw/agent-stuffs/tree/main/extensions/remote-workspaces)
  extension runs `read`, `edit`, `bash` and the other tools on the remote over ssh. Folders are the
  extension's workspaces in `~/.pi/agent/remote.json`, so hosts already listed there appear on their own.
  "+ Open folder" adds one after checking that the folder exists. You need that extension installed in pi,
  key-based ssh, and bash and python 3 on the remote. If you enter a password, the keeper uses it once to add
  `~/.ssh/id_ed25519.pub` to the remote account, creating the key if it is missing, then discards it.
- **Run pi on that machine.** The sidebar tags these `pi there`. The keeper copies itself to
  `~/.cache/pidrassil/` on the remote, starts there on a unix socket and is reached through an ssh tunnel.
  Chats use that machine's pi, skills and keys, and keep working if this machine goes down. You need `node` and
  `pi` on the remote's login PATH. A password stays in memory only, and the keeper asks for it again after a
  restart.

The keeper remembers added machines in `~/.config/pidrassil/machines.json`.

| Variable | Default | |
|---|---|---|
| `PIDRASSIL_PORT` | `4747` | |
| `PIDRASSIL_HOST` | `127.0.0.1` | bind address |
| `PIDRASSIL_RESTART` | unset | `1` when something starts the keeper again after it exits |
| `PIDRASSIL_TOKEN` | generated, stored in `~/.config/pidrassil/token` | required for everything under `/api` |
| `PI_BIN` | `pi` | |
| `PIDRASSIL_SSH` | `ssh` | ssh binary used to reach other machines |

The token travels in the URL. Anyone who has it can run agents on the machine.

## Skills and extensions

The skills and pi extensions I use with pidrassil, including remote-workspaces, are in
[southerntw/agent-stuffs](https://github.com/southerntw/agent-stuffs).

## Desktop app

[desktop/](desktop/) has a Windows app that opens your keeper's page in its own window, with a tray icon and
native notifications.

## Android app

[android/](android/) has an app for phones and tablets: the keeper's page laid out for the screen, and
notifications when a chat needs you or finishes, even with the app in the background. The APK is attached to each
GitHub release.

## Development

```bash
npm test                              # no pi, no model, no network: fakes stand in for pi and ssh
PIDRASSIL_PORT=4848 node keeper.mjs   # a second keeper to try changes on
```

Restarting a keeper ends the chats it is running, so try changes on a second one.

To restart from the page (Settings → Restart the keeper), run the keeper under something that starts it again
and set `PIDRASSIL_RESTART=1` there, such as a systemd user service with `Restart=always`.

| | |
|---|---|
| `keeper.mjs` | wiring: configuration, the chat list, the trash, http routes |
| `lib/chat.mjs` | one chat: which branch is shown, when pi is needed, who is listening |
| `lib/transcript.mjs` | pi's session entries and rpc events, as the items the UI shows |
| `lib/session-file.mjs` | pi's session files: the tree, branches, making a branch current |
| `lib/pi-process.mjs` | starting pi and speaking its rpc protocol |
| `lib/project-folder.mjs` | a chat folder's files, on this machine or over ssh |
| `lib/terminal.mjs` | a chat's terminal: the pseudo-terminal and its screen |
| `lib/machines.mjs`, `lib/ssh.mjs`, `lib/workspaces.mjs` | other machines, and the remote-workspaces extension's `remote.json` |
| `lib/canvas.mjs` | the script added to canvas pages, and page versions |
| `public/index.html`, `public/chat-status.js`, `public/pending.js` | the UI |

[GLOSSARY.md](GLOSSARY.md) has the vocabulary, [docs/adr/](docs/adr/) the decisions behind the less obvious
parts, and [AGENTS.md](AGENTS.md) the rules for changing the code.
