# Two seams: pi and ssh. Everything else is imported directly

A chat needs pi, and reaching another machine needs ssh; neither can run in a test. Those two are given to the
code that uses them (`deps.pi` for a chat, `ssh` for machines, workspaces and project folders), and each has two
adapters: the real one, and a fake in `test/helpers.mjs`. Session files, the trash, settings and the canvas are
plain files on disk, so the modules that own them use the filesystem directly and their tests use a temp folder.

This is deliberate: a seam with one adapter is only indirection. Add a third seam when something else varies for
real, and bring its second adapter with it.

The whole keeper is also tested as a program, with a fake `pi` and a fake `ssh` binary (`test/bin/`) on a temp
HOME, so the wiring in `keeper.mjs` is covered without a model, a network, or your own files.
