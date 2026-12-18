# Background jobs are read from what the pi-background extension says

pi's `bash` holds a **Run** until the command ends. For "run the tests overnight and tell me how it went" pi needs to
start a command, end the Run, and be woken when the command exits. The pi-background extension (`pi install
npm:pi-background`) does that, and its wake-up reaches a **pi process** in rpc mode as it does a terminal: a
`background-job` message that starts a new Run.

The keeper retires a pi process that has been idle for ten minutes, and a **Background job** stops with its pi. So the
keeper has to know that a job is running, and pi has no rpc command that says so. `lib/transcript.mjs` reads it from
the extension's own records: a job starts in a `bg_run` result (`details.id`), or in a `bash` result that says the
command "moved to the background as bg3"; it is over when a `background-job` message's `details.headline` reads
"bg3 exited 0", "killed" or "failed". The Chat keeps the ids of the jobs running, and is not retired while it has any.

The strip on the composer, and the **Job card** a job that is over becomes, are built on the same records. A job's name and command are the arguments of the call it
started in, and what it printed is read from the log file the extension names (`details.log`, or the "log:" line of a
moved `bash`): the extension writes it beside pi, so the keeper reads it as a plain file even when the chat's tools run
on another machine. Stopping a job sends pi the prompt `/bg kill bg3`, the extension's own command, which pi takes
even while a Run is under way.

This ties the keeper to wording another project can change (read at pi-background 0.4.19; `test/transcript.test.mjs`
has the records). The two ways it can break are not equal. If an end is missed, a pi process stays up until the keeper
stops: a little memory. If a start is missed, the job is stopped after ten idle minutes, as before this change.

## Considered Options

- **A background tool of pidrassil's own, given to pi with `-e`** like the Plan (ADR 0007). The keeper would define
  the records and nothing could change under it. But it has to run the command where the chat's tools run, follow
  its output, wake pi, and survive `/reload`: pi-background is 1200 lines of that. Worth it if the wording does change.
- **`PI_BACKGROUND_SETTLE_WAIT=1`**, which makes pi-background hold the Run open until the job ends. The chat would
  stay running, so the keeper would need to know nothing. But the wait has a time limit set in pi's settings, and a
  message you send meanwhile waits for the job too.
- **Not retiring a pi process that has child processes.** Needs no extension's wording, but MCP servers and ssh
  connections are child processes as well, so few pi processes would ever be retired.
