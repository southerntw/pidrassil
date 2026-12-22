# pidrassil

A web UI for the pi coding agent. `GLOSSARY.md` has the words to use (Keeper, Chat, Item, Run, Machine…);
use them in code, comments, commits and UI text. `docs/adr/` says why the odd-looking parts are the way they are;
read the relevant one before changing item ids, how the keeper reaches another machine, how the page loads scripts,
or how the terminal works.

## Before you run anything

You may be running inside this keeper. It owns the pi processes, so restarting `node keeper.mjs` ends every
running chat, yours included, and it serves `public/index.html` from disk, so an edit there is live on the next
reload. Try changes on a second keeper: `PIDRASSIL_PORT=4848 node keeper.mjs`, from a git worktree if the change
touches `public/` and `keeper.mjs` together.

`npm test` needs no pi, no model and no network. Leave it green.

## Where a change goes

Each kind of knowledge has one home. Put new behaviour in its home and keep it out of the others:

- What pi's entries and events look like as items: `lib/transcript.mjs`. History and a live run are two inputs
  to this one module; change both in the same commit and extend the test that compares them.
- How pi stores a chat on disk (the tree, branches, the one write): `lib/session-file.mjs`.
- Starting pi and its rpc protocol: `lib/pi-process.mjs`. A chat reaches pi through `deps.pi`.
- A chat's terminal (the pseudo-terminal and its screen): `lib/terminal.mjs`. What shell it runs, and where, comes from
  `folders.of(cwd).shell()`.
- A chat's files, here or on another machine: `lib/project-folder.mjs`, through `folders.of(cwd)`.
- Other machines: `lib/machines.mjs`; anything that runs over ssh goes through `lib/ssh.mjs`.
- What a chat means (branch on screen, when pi is needed, who is listening): `lib/chat.mjs`.
- What a chat status means, which changes are news, and which chats go in the Running group: `public/chat-status.js`. The page loads it, and the keeper
  uses it through `lib/news.mjs`, which keeps the news an app asks for (`GET /api/news`).
- When a message you sent stops being pending, in the page: `public/pending.js`.
- Where the line above what is new in a chat goes: `public/unread.js`.
- Which folders the Start view offers, which one a first message goes to, and when an open chat still shows it:
  `public/start.js`.
- Which pages get a File card, and which canvas tabs you closed stay hidden: `public/canvas-files.js`.
- Which links are Figma designs, what the canvas calls them, and the address that shows one: `public/figma.js`.
- Which Cat a chat gets, what it does, and the line beside it: `public/cats.js`.
- Where the Reply details of a Run go and what they add up: `public/reply-details.js`.
- What a Run's model calls and tool calls are, how long each took and what the Trace adds up: `public/trace.js`. What
  each item knows of its model call (tokens, time, model) and the estimate of the next request's context (`contextOf`)
  come from `lib/transcript.mjs`.
- What is on a Board and what each drawing tool does to it: `public/board.js`. Where the keeper keeps a chat's Board:
  `lib/board.mjs`.
- Which Plan is on screen: `public/plan.js`. The `plan` tool pi calls to make one: `pi-extensions/plan.mjs`, which the
  keeper gives the pi it starts (`-e`) while its Plan setting is on. Change the tool's arguments and `Plan.read` together.
- What pi has installed, and switching it on and off: `lib/pi-packages.mjs`. pi itself answers, through
  `pi-extensions/packages.mjs` (ADR 0010); how its settings name a part is in `package-rules.mjs` beside it.
- Which Features can be switched off, which tabs that leaves, and what pi is asked when it makes an extension:
  `public/extensions.js`.
- Which Background jobs the strip on the composer lists, and what a Job card says: `public/jobs.js`. When a job starts
  and ends, and the Job card item, are read from what the pi-background extension says, in `lib/transcript.mjs` (ADR 0008).
- Which panes are on screen for the window's width, and what back does: `public/layout.js`; what a swipe does with
  them: `public/swipe.js`.
- Dictation: where a Phrase ends and the sound it is sent as, `public/dictation.js`; passing it to the Speech service,
  `lib/voice.mjs`; the Speech service itself (its own npm package, never copied to other machines), `voice/` (ADR 0011).
- The Android app (the WebView, the Watcher, notifications): `android/`, built with `android/build-android.sh`, which
  runs its own tests in Docker. It shows the keeper's page, so most phone work is a page change, not an app change.
- `keeper.mjs` is wiring: configuration, the chat list, the trash, and http routes that each call one method.
  A route that grows logic has found a module that wants it.

When you are about to write the same rule a second time, stop and move it to its home.

## How to add things

- Test through a module's interface, the way its callers use it. A test that needs a module's insides means the
  interface is the wrong shape: fix the shape.
- A new behaviour comes with a test. Use `fakePi`, `fakeSsh`, `chatDeps` and `sessionBuilder` from
  `test/helpers.mjs`; reach for `test/keeper.e2e.test.mjs` when the behaviour is in the wiring.
- A new seam (something passed in so a test can replace it) needs two real adapters. Files on disk are tested
  with a temp folder, not a seam.
- `lib/` has static relative imports and no npm dependencies, because the keeper copies itself to other machines.
- UI logic that makes a decision goes in a plain script under `public/` with a node test, and is added to `PAGES`.
- A new concept gets a name in `GLOSSARY.md` first. A decision that is hard to undo, surprising, and had a real
  alternative gets a short ADR.

For a larger restructure, use the `codebase-design` vocabulary (module, interface, seam, adapter, depth) and the
`improve-codebase-architecture` skill.
