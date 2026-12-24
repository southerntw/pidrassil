# pidrassil

A remote-first web UI for the pi coding agent: one page that shows and drives pi chats on this machine and on others.

## Language

### Places

**Keeper**:
The program that runs on a **Machine**, owns its **pi processes**, and serves the page and the **Event stream**.
_Avoid_: server, backend, daemon, hub

**Speech service**:
A small program beside the **Keeper**, on the same machine, that turns spoken audio into text with a speech model
that runs there (Parakeet). The keeper passes it each **Phrase** of a **Dictation**; without it, dictation is off.
_Avoid_: voice server, STT server, transcriber

**Machine**:
A place where a **Chat**'s work happens, as the sidebar lists them. Either this machine, a **Workspace machine**, or an **Agent machine**.
_Avoid_: host, remote, node

**Workspace machine**:
A **Machine** where only the tools run: pi itself runs beside the **Keeper**, with your skills, keys and **Session files**.
_Avoid_: remote workspace host, tools machine

**Agent machine**:
A **Machine** where pi itself runs, under a **Keeper** of its own that this one started and reaches over ssh. Shown as "pi there".
_Avoid_: remote keeper, remote

**Remote workspace**:
A folder on a **Workspace machine** that chats can work in, as the remote-workspaces extension defines it.
_Avoid_: remote folder, mount

**Anchor folder**:
The local folder a **Remote workspace**'s chats run in. It stands in for the remote folder, and is how a **Chat** leads back to its workspace.

**Project folder**:
The folder a **Chat** works in and its files, whichever **Machine** they are on.
_Avoid_: cwd, workspace, repo

### Chats

**Chat**:
One conversation with pi in a **Project folder**. It outlives browsers and **pi processes**; its lasting form is a **Session file**.
_Avoid_: session, conversation, thread

**Session file**:
pi's own record of a **Chat** on disk: a tree of entries. pidrassil reads it and adds to it only to make a **Branch** current.
_Avoid_: log, history file, transcript

**Branch**:
One path through a **Session file**'s tree, from its first entry to an end. A file has several when two programs continued the same **Chat**.
_Avoid_: fork, thread, timeline

**Current branch**:
The **Branch** pi continues from: the one holding the entry written last.
_Avoid_: active branch, main branch, head

**Fork**:
A new **Chat** that starts with another chat's messages up to a chosen one. Unlike a **Branch**, it has a **Session file** of its own.

**pi process**:
A running pi that a **Keeper** started for one **Chat** and talks to. A chat has at most one, started when needed and retired when idle and no **Background job** of its runs.
_Avoid_: agent, worker, proc, session

**Run**:
One stretch of pi working on a **Chat**, from a message until pi will do nothing more by itself. It ends done, stopped by the user, or because its **pi process** went away.
_Avoid_: turn, task, job

**Background job**:
A command pi started in a **Chat** and left running after its **Run** ended, such as a long test run. It belongs to
the **pi process** that started it and stops with it. When it ends, pi starts a new **Run** by itself to say how it went.
pi can do this when the pi-background extension is installed. The chat lists the jobs that run in a strip on the
composer, where you can read what one printed and stop it; one that is over is a **Job card**.
_Avoid_: task, background task, process

**Job card**:
A box in a **Chat** for a **Background job** that is over, where pi reported it: what the job was, how it ended and the
last line it printed. A click opens everything it printed, while the machine still keeps that.
_Avoid_: job note, job result

**Subagent**:
A separate pi that pi starts during a **Run**, through the `subagent` tool, to do one task in a context of its own:
an agent such as scout, planner, reviewer or worker (`~/.pi/agent/agents`). One call starts one, several in parallel,
or a chain where each gets the last one's answer. It ends before the call does and is not a **pi process** of the chat.
pi can do this when pi's subagent extension is installed (`~/.pi/agent/extensions/subagent`).
_Avoid_: child agent, sub-chat, worker (that is one agent's name)

**Subagent card**:
A box in a **Chat** for a `subagent` call, in place of its line among the tool calls: a row per **Subagent** with what
it was asked and how it stands, live while it runs. A click opens each one's tool calls and what it said.
_Avoid_: agent card, nested run

**Chat status**:
What a **Chat** is doing now: idle, running (a **Run** is under way), or needs you (pi is waiting for an answer).
When no **pi process** of the **Keeper**'s has the chat, its status is guessed from when something was last said in the **Session file** (another pi may be writing it), and a change in a guessed status is never news.
_Avoid_: state

**Extension**:
Code pi loads when it starts, that gives the agent new abilities: tools, commands, questions. It comes in a **Package**,
or is one of your own, a file in pi's extensions folder.
_Avoid_: plugin, add-on, integration

**Package**:
Something installed in pi, from npm, git or a folder, that carries **Extensions**, skills, prompts and themes. Each of
those parts can be on or off.
_Avoid_: plugin, bundle

**Feature**:
A part of pidrassil itself that you can switch off in this browser, such as the **Board** or the **Cat**. pi knows
nothing of it. The Extensions menu lists Features beside Packages and Extensions of your own.
_Avoid_: extension, plugin, module

**Running group**:
The part of the sidebar that lists every **Chat**, from any **Machine**, that is running or needs you. A setting puts it
below or above the pinned chats, or leaves it out. A pinned chat stays with the pinned ones.
_Avoid_: active chats, in progress

**Start**:
What the page shows when no **Chat** is open: the message box in the middle, under the project folder it will work in.
Sending the first message starts a **Chat** in that folder. An open **Chat** with nothing in it yet shows it too, for its
own folder. Such a chat, once you leave it, leaves the sidebar, and the **Keeper** lets it go.
_Avoid_: home, landing, welcome screen

### What a chat shows

**Chat transcript**:
The **Items** of a **Chat**'s **Branch** in order: what is on screen. The same whether it was read from the **Session file** or watched during a **Run**.
_Avoid_: history, messages, log

**Gist**:
The start of pi's last reply in a **Chat**, on one line without markdown marks: what a notification about the chat says.
_Avoid_: preview, snippet, excerpt

**File card**:
A box in a **Chat** for a page the agent created there (an .html or .svg file, or a pi-monet page), below the tool
group of the **Run** that made or changed it, shown once that run is done. It opens the page in the canvas.
_Avoid_: artifact card, attachment

**Unread**:
What was said in a **Chat** since you last had it on screen on this device. What pi writes to the **Session file** by
itself, such as keeping an idle chat's prompt cache warm, is not something said. The sidebar marks such a chat, and
the chat shows a line, "New since you last looked", above its first unread **Item**.
_Avoid_: unseen, new messages

**Plan**:
What pi says it is doing in a **Run** with several steps: the goal in one sentence, every step with the finished ones
marked, and what it is doing now. pi sends the whole of it with its `plan` tool, again after each step; the latest
one of the **Run** that is working shows in a bar above the chat, and goes when the run is over.
_Avoid_: todo, checklist, task list, progress

**Reply details**:
One small line below what pi did for a message of yours, for what you chose in the settings: when it finished, the
tokens in and out, and what it cost. It adds up the whole **Run**, tool calls included, and shows once the run is
over, so the lines of a **Branch** add up to what that branch cost.
_Avoid_: stats, usage line, footer, metadata

**Item**:
One thing in a **Chat transcript**: a message of yours, a passage of pi's reply, a tool call, a note, or a question.
_Avoid_: message, entry, event, row

**`!` command**:
A shell command you run in a **Chat** by starting a message with `!`. pi runs it in the **Project folder** and saves it in the **Session file**; its output goes to the model with your next message, unless you wrote `!!`.
_Avoid_: bash item, user bash

**Pending message**:
A message you sent that the **Keeper** has not shown back yet. The page shows it dimmed, in the **Chat transcript** or the queue, until its **Item** arrives or the keeper takes it into pi's queue. It exists only in the page.
_Avoid_: optimistic message, draft

**Live-only item**:
An **Item** that exists only while the **Keeper** remembers it and is never in the **Session file**: a note from the keeper, or a question from an extension.

**Harness**:
What pi was given for a **Chat**: the sections of its system prompt, its tools and its skills, and when they changed.
_Avoid_: context, config, setup

**Trace**:
The panel that says what a **Chat** did and what it took, in three views. Lanes: the **Harness** and the files pi
touched, a dot for each use, step by step. Requests: every model call of every **Run**, with its tokens, how much of
them came from the provider's cache, how long it took and what it cost. Context: what the next request to the model
would carry, by kind, as an estimate, beside what the provider counted for the last one.
_Avoid_: session info, stats, usage, telemetry, Harness panel

**Board**:
A place in the panel to draw an idea for a **Chat**: a pen, lines, arrows, boxes, text. It is yours: the **Keeper**
keeps one per chat, outside the **Session file** and the **Project folder**, and pi sees it only when you send it,
which attaches it to your next message as a picture.
_Avoid_: whiteboard, blackboard, sketch, drawing, canvas (the **Canvas** shows what the agent made)

**News**:
A change in a **Chat status** worth telling you about: a chat that needs you, or a **Run** that ended by itself. A Run
that leaves a **Background job** it started running is not news: pi is waiting, and the Run that follows is. The
**Keeper** that sees the run decides it and keeps the latest, so an app that was away asks for what it missed. A
notification is how an app shows news.
_Avoid_: alert, event, update

**Watcher**:
The part of the Android app that waits on the **Keeper** for **News** while the app is in the background, and shows
it as notifications. Android only lets it run with a quiet notification of its own.
_Avoid_: daemon, poller, background service

**Event stream**:
The resumable feed of changes to one **Chat** that the page follows. A dropped link replays only what was missed. A long
chat you open sends its latest **Items** first, so the end is on screen while the older ones still come in.
_Avoid_: socket, feed, subscription

**Terminal**:
A shell in a **Chat**'s **Project folder**, shown in the panel beside Files and Canvas. One per chat; the **Keeper** owns it, so it outlives browsers and the chat's **pi process**, and it goes when the chat does.
_Avoid_: console, pty, shell tab

**Canvas**:
The panel that shows pages and images the agent made in the **Project folder**, **Outside pages**, and the **Figma designs** you put there.
_Avoid_: preview, artifact viewer

**Outside page**:
A page, Markdown file or image on the **Chat**'s machine but not in its **Project folder**, such as a diagram in
`~/.agent/diagrams/`. The **Canvas** shows one the agent wrote, or one named in the chat that you click; the
**Keeper** serves it, and the files beside it, only once someone with the token has opened it.
_Avoid_: external file, artifact

**Figma design**:
A Figma file, or one frame of it, shown in the **Canvas** from a link you pasted: the design alone, without Figma's
own bars and lists, to look at while you write. It belongs to the **Chat** and is kept in the browser you pasted it
in; the **Keeper** and pi know nothing of it. Closing its tab forgets it.
_Avoid_: Figma extension, embed, Figma tab, mockup

**Layout**:
Which of the sidebar, the **Chat transcript** and the panel (**Trace**, Canvas, Files, **Terminal**, **Board**) are on screen, and
how, for the window's width: three columns on a computer, the chat with the sidebar sliding over it on a tablet, one
at a time on a phone, where the back button goes from a chat to the chat list. On a touch screen a sideways swipe
shows and hides the sidebar and the panel, as their buttons do.
_Avoid_: responsive mode, view

**Theme**:
The page's palette: Light, Dark, or Match system, which follows the operating system. A setting saved in the browser; shell items, code blocks and the **Terminal** stay dark in both.
_Avoid_: dark mode, skin, color scheme

**Dictation**:
Typing into the message box by speaking: the microphone button listens until you press it again or send, and the
text of each **Phrase** goes into the box as it is ready, for you to read and send. Sending waits for the last
**Phrase**, so what you said just before goes with the message. Two short notes, up and down, say when it starts and
stops listening. It goes through the **Keeper** the page
came from, whichever **Machine** the **Chat** is on.
_Avoid_: voice mode, voice input, speech-to-text, transcription

**Phrase**:
What you say in a **Dictation** between two pauses. The page hears the pause and sends the phrase, so its text arrives
while you keep talking.
_Avoid_: utterance, segment, chunk

**Chime**:
The short sound the page plays when the open chat finishes, picked in the settings (or none). Synthesized in the page, no audio files. A stopped run gets no chime.
_Avoid_: beep, ding, notification sound (a notification is the system's, not the page's)

**Cat**:
The pixel cat beside the line that says pi is working in a **Chat** during a **Run**. There are ten, each with a coat and a
personality that decides what it does (Soot naps, Domino fishes); a chat always gets the same one, picked from its id.
Its lines ("Fishing for answers") take turns with the tree's ("Watering the roots").
_Avoid_: kitty, mascot, spinner, loader
