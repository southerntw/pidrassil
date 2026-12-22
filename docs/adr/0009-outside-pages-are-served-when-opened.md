# Outside pages are served when someone opens one, not by what the agent did

The canvas showed only files in the chat's **Project folder**, because a preview link (`/p/<key>/…`) reads that
folder and nothing else. Agents write pages elsewhere too (visual-explainer writes to `~/.agent/diagrams/`), and
those could not be seen.

A preview link carries no token: a page reads its own URL, so the key in the path is the access check. Whatever a key
can read is readable by anyone who has the link. So the keeper does not decide what an **Outside page** may read from
what the agent did. Instead the page asks for one (`GET /api/chats/:id/preview?path=/abs/page.html`, with the token)
when you open it, and gets a key of its own for that page's folder and the folders below it. A page right in `/` or a
home folder gets a key for itself only, since those folders hold everything else (`.ssh` among them).

The keeper keeps no list of allowed paths and does not read the transcript to decide; the token holder could already
read these files through the Terminal. Keys last until the keeper stops, like the Project folder's.

## Considered Options

- **Only files the agent wrote, read from the transcript.** Needs a rule for every tool that writes (`write`,
  `visual_explainer`, scripts in `bash`), and a page written by a script would still not show.
- **One key per chat that reads any absolute path.** Simplest, but a link that leaks would read the whole machine.
