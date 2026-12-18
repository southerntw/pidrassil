# The Plan is a tool from a pi extension the keeper gives pi

pi has nothing that says what it is doing across a task, so for a **Plan** to show above the chat the model has to
report one. It could write it in its reply, as a fenced block the page finds; that costs no tool and works in any pi,
but the model writes it when it likes and in the shape it likes, and the page would have to hunt for it in text. A
tool call has arguments with a schema, arrives as its own item in history and in a live run alike (`lib/transcript.mjs`
already carries a call's arguments), and the model can be told when to make it. So the Plan is the `plan` tool.

The tool lives in `pi-extensions/plan.mjs`, and the keeper adds it with `pi -e` to each pi it starts for a chat, rather
than asking you to install a package in pi. pidrassil works without your pi settings changing, the tool goes to agent
machines with the rest of the keeper (ADR 0001: `keeperSource` ships `pi-extensions/` too), and the keeper's "Plan"
setting turns it off. It has no imports, so it loads the same anywhere. The cost is that a chat you run in a terminal
has no `plan` tool unless you load the file there yourself, and that the tool is in the prompt of every chat while
the setting is on, a few hundred tokens. Smaller models use it less: they judge most tasks too short for a plan.
