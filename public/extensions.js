// The Extensions menu: which parts of pidrassil you can switch off (Features), which panel tabs that leaves, and what
// pi is asked when you have it make an extension. Loaded by index.html as a plain script (Extensions is a global
// there) and imported by test/extensions.test.mjs. What pi has installed comes from the keeper (lib/pi-packages.mjs).
//
// A Feature is { id, name, about, tab? }: id is also the setting in this browser that switches it (on unless false),
// tab the panel tab that goes with it.
(function (root) {
  const TABS = ['trace', 'canvas', 'files', 'terminal', 'board'];
  const FEATURES = [
    {id: 'figma', name: 'Figma designs', about: 'Paste a Figma link in the Canvas to see the design beside the chat.'},
    {id: 'board', name: 'Board', about: 'Draw an idea and send it to the chat as a picture.', tab: 'board'},
    {id: 'terminal', name: 'Terminal', about: 'A shell in the chat\'s folder.', tab: 'terminal'},
    {id: 'planBar', name: 'Plan above the chat', about: 'What the agent is doing now in work with several steps, and every step when you click it.'},
    {id: 'cats', name: 'Cats', about: 'The pixel cat, and what it says, while pi works.'},
    {id: 'voice', name: 'Dictation', about: 'A microphone in the message box: speak, and the text goes in at each pause. Needs the Speech service beside the keeper.'},
  ];
  const Extensions = root.Extensions = {
    TABS, FEATURES,
    // the panel tabs to show, in their order
    tabs: prefs => TABS.filter(t => !FEATURES.some(f => f.tab === t && prefs[f.id] === false)),
    // the tab to be on: the one you were on, or the first when that one was switched off
    tab: (prefs, now) => Extensions.tabs(prefs).includes(now) ? now : TABS[0],
    // the parts of a Package in a few words: "2 extensions, 1 of 6 skills"
    parts(list) {
      return ['extensions', 'skills', 'prompts', 'themes'].map(type => {
        const all = list.filter(p => p.type === type), on = all.filter(p => p.on).length, n = all.length;
        return n && `${on === n ? n : `${on} of ${n}`} ${n === 1 ? type.slice(0, -1) : type}`;
      }).filter(Boolean).join(', ');
    },
    // the first message of the chat that makes an extension
    ask: idea => `Make a pi extension for me: ${idea.trim()}

This folder is where pi looks for my own extensions, so write it here, as one .ts file with a clear name (or a folder with an index.ts if it needs more). Before you write it, read pi's documentation on extensions, and an example close to this one.

- Start the file with a one-line // comment that says what it does: the Extensions menu shows it.
- Leave the other files in this folder alone.
- I use pi through a web page, over its rpc mode: tools, commands, and questions (confirm, select, input) work there; drawing in the terminal does not.
- If it needs a key or another choice of mine, ask me first.
- Check that it loads, with: pi -ne -e ./<file> --list-models

When it works, tell me in a few lines what it does and how to try it. It loads after I press Reload in the Extensions menu, or in any new chat.`,
    // the start of a message about one you have, for you to finish
    change: file => `Change my pi extension ${file.split('/').slice(/\/index\.[jt]s$/.test(file) ? -2 : -1).join('/')}: `,
  };
})(globalThis);
