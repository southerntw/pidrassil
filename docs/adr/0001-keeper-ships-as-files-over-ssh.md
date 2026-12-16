# The keeper is several files, shipped to an agent machine as JSON on stdin

The keeper started as one file so that "copy yourself to the other machine" was a single `cat`. It is now
`keeper.mjs` plus `lib/`, because one file could not be tested or changed in one place at a time. To keep
"nothing has to be installed by hand", the files travel as one JSON object on ssh's stdin and a `node -e`
one-liner on the far side writes them out; node has to be there anyway.

This puts three rules on everything under `lib/`: static relative imports only, no npm dependencies, and
nothing outside `keeper.mjs` and `lib/` is needed to run a keeper (`public/` stays behind: an agent machine's
keeper serves no pages). `test/machines.test.mjs` checks that every import resolves inside what is shipped.

## Considered Options

- **Stay one file.** The simplest shipping, and the reason the first review found the same rule written twice
  in several places.
- **Bundle into one file before shipping.** Needs a bundler, or a hand-rolled one; the project has no dependencies.
- **`tar` over ssh.** Works, but adds a tool that must exist on both sides when node already does.
