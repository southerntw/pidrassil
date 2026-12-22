# What pidrassil does

Everything the UI does today, and what it does not do yet. The [README](../README.md) has the short version.

## What works

- A sign-in screen when the page has no token or the keeper rejects it (remember on this device, or only for the tab), and Sign out in the sidebar.
- Machine > project folder > chats, built from `~/.pi/agent/sessions`, with chat search.
  Only the project of the chat you opened last lists its chats; other folders show a count and a status dot until you
  open them (opening a chat elsewhere moves the focus there). A search lists matches from every folder.
- Open any existing chat, continue it, or start a new one in a folder.
- With no chat open, the Start view: write the first message in the middle of the page, pick the project folder above
  it (or type another), and sending it starts the chat there. A new chat shows the same view until its first message.
- Chats keep running on the machine when the browser goes away. The event stream is resumable,
  so a dropped link replays only what was missed.
- Tool calls collapse into one summary line per stretch of work; a whimsical status shows while the agent works.
- Images the agent reads show up inline.
- Trace panel, per chat, in three views. Lanes: the system prompt sections, tools (built-in, extension, MCP) and skills the agent was given,
  and the files it touched, with lines from each tool to the folders it used. Recent use glows and fades over the next
  steps; a timeline replays the chat. Click a node for every use, or a tool line in the chat for its arguments and
  output. The keeper reads the harness from the session file (`/api/chats/<id>/harness`); paths come with each step.
  Requests: runs, model calls, tool calls, errors, tokens in and out, cache hit and cost for the chat; a bar per model
  call for what it sent (the darker part came from the provider's cache); and each run as a waterfall of its model
  calls and tool calls. Context: an estimate of what the next request carries (system prompt, tools, your messages,
  pi's, tool results), from characters at about 4 a token, beside the provider's own count for the last request.
- Board panel, per chat: a pen, lines, arrows, boxes, text, an eraser, eight colours, undo. The keeper keeps it
  (`/api/chats/<id>/board`), so it is there after a reload and on your phone, and it goes to the trash with the chat.
  "Send to chat" attaches it to your next message as a picture; pi does not see it otherwise.
- Dictation: the microphone button beside Send (or Ctrl+Shift+Space; Esc stops) listens, with a strip on the message
  box that draws your voice as a wave and says whether it hears you or is reading what you said. Two short notes say when it starts and stops
  listening (Settings → Dictation sounds). Sending the message stops it, and waits the
  moment it takes for what you said last, so that goes too. The text of each phrase goes into the box when you pause, in the order you said it, for the chat you started in. Parakeet TDT
  0.6B v3 reads it on the keeper's machine through the Speech service in `voice/` (`/api/voice`); 25 languages,
  with punctuation. The button only shows while the keeper can reach the service, and needs an https or localhost
  page. It can be switched off in the Extensions menu (docs/adr/0011).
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
- The sidebar and the Trace/Canvas panel can be hidden (Ctrl+B, Ctrl+Alt+B) and resized by dragging their edge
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
- Figma designs in the canvas: "+ Figma" takes a link to a Figma file or frame and shows the design alone (Figma's
  embed, without its footer and page list). Kept per chat in the browser; a private file asks you to log in to Figma
  inside the frame. Looking only: the agent does not see it.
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
- Running chats sit together in the sidebar, below the pinned ones (a setting moves them above, or back to their folders).
- Extensions menu (the puzzle piece in the sidebar). Packages installed in pi on the machine you pick: install, update,
  remove, and switch a whole one or any extension, skill, prompt or theme in it. Your own extensions: say what pi should
  be able to do and it writes one in a new chat. Parts of pidrassil: Figma, Board, Terminal, the plan bar and the cats.
  Open chats follow a change from their next message.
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

