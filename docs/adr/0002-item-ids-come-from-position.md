# Item ids come from position in the branch, not from pi's entry ids

A chat's items are built twice: from the session file, and from pi's rpc events during a run. They must get the
same ids both ways, or re-reading the file after a run resets every client and the harness points at ids the
screen does not have. Session entries have ids, but pi's events do not carry them, so the id an item gets is its
position: `u3` is the third message of the conversation, `a4:0` the first text block of the fourth. Tool calls
keep pi's own tool-call id.

## Consequences

- Both paths must count the same things. `lib/transcript.mjs` is the only place that counts, and its tests replay
  one conversation both ways and compare.
- A different branch of the same shape updates its items in place instead of resetting clients. What is on screen
  is still right, because the session file wins.
- If the two ever disagree (pi starts writing an entry it does not announce, say), the worst case is the reset
  that used to happen every time.
- If pi's events gain entry ids, use them and delete this ADR.
