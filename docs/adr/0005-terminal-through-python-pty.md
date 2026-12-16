# The terminal holds its pseudo-terminal with python, and talks to the page over SSE

A Terminal needs a pseudo-terminal, which node does not have. The usual answer is `node-pty`, a native npm package,
but `lib/` takes no npm packages because the keeper copies itself to agent machines as plain files (ADR 0001), and
a native build there would mean a compiler on every machine. So `lib/terminal.mjs` runs a few lines of python's
`pty` module: keys go in on its stdin, the screen comes out on stdout, and sizes go in on a third pipe. python3 is
the one thing a machine needs for this; without it the Terminal tab says so and everything else works.

The page sees the screen as an event stream (`GET /api/chats/<id>/terminal`, which first sends what the shell
printed so far) and sends keys with one POST at a time, in order. The keeper already streams chats this way, and the
`/m/<machine>/` proxy and the token in the URL work for it unchanged. xterm.js is copied into `public/vendor/` and
loaded when the tab is first shown, so the page keeps its no-build rule (ADR 0004).

A remote workspace's terminal is `ssh -tt` on that same pseudo-terminal, so window sizes reach the far shell.

## Considered Options

- **node-pty.** The best terminal, and a native dependency on every machine that runs a keeper.
- **`script(1)`.** No python needed, but it cannot be resized, and it differs between Linux and macOS.
- **A WebSocket.** Faster for typing, but node has no WebSocket server built in, so the keeper would carry a
  hand-written one. Keys over POST are fast enough on a tailnet; revisit if they are not.
