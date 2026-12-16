# The UI stays one HTML file; rules that need tests move to plain scripts beside it

`public/index.html` is the whole UI, with no build step, so the keeper can serve it from disk and a change shows
on reload. It cannot be tested as it is. Rules that have gone wrong before (what counts as a finished run) are
moved into small scripts under `public/`, loaded with a `<script src>` before the page's own script.

Such a script is a classic script that puts one object on `globalThis` (`ChatStatus`), which lets the same file
run in the page and be imported by a node test with nothing in between. ES modules were the obvious choice and
were not taken: a module script runs after the page's inline script, which would need the page's start-up
reordered around it.

Each script is listed in `PAGES` in `keeper.mjs`; the keeper serves nothing else from `public/`.
