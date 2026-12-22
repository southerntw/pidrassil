# pi answers for its own packages, through a helper extension

The Extensions menu lists what pi has installed and switches parts of it on and off. pi has commands to install, update
and remove a **Package**, but only a terminal screen (`pi config`) for the parts, and nothing that prints the list for a
program. The keeper could read and write pi's `settings.json` itself, but then it would need its own copy of how pi finds
a package's files, how the patterns in that file are read, and how the file is locked, and each would go wrong quietly
when pi changes. Importing pi's code from its install folder needs that folder, which differs per install.

So the keeper runs a short pi with one extension, `pi-extensions/packages.mjs`, and nothing else loaded. It imports pi's own
package manager and settings (pi gives every extension those, however it was installed), answers one question into a
file, and exits: about half a second. It works on **Agent machines** as well, since `keeperSource` ships the folder. The
import has to be a static one, so the rules worth testing are apart, in `package-rules.mjs`.

pi reads its extensions when it starts, so after a change the keeper lets the pi of each idle chat go and the next message
starts a new one. A chat that works, or has a **Background job**, follows later. pi has no switch for a whole Package, so
off means loading none of its parts, and the keeper keeps the line it replaced (`~/.config/pidrassil/packages-off.json`)
to put your choices back.

Extensions of your own are pi extensions, for the agent. Adding panels or buttons to the page is not possible this way:
code in the page could use the keeper's token, so that needs an interface and a sandbox of its own.
