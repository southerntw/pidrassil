// Start: the view when no chat is open, or the open one has nothing in it yet. With no chat open you write your first
// message there and pick the project folder it goes to, and sending it starts a chat in that folder; a chat with nothing
// in it shows the same view for its own folder. This says which folders you can pick, which one is picked, and when an
// open chat is still empty.
// Loaded by index.html as a plain script (Start is a global there) and imported by test/start.test.mjs. See
// GLOSSARY.md and docs/adr/0004.
(function (root) {
  const Start = root.Start = {
    // every project folder on an online machine, in sidebar order: {m, machine, cwd, name, label}
    folders: machines => machines.filter(m => m.status === 'online').flatMap(m => (m.tree || []).map(p => ({
      m: m.key, machine: m.name, cwd: p.cwd, name: p.name || p.cwd.split('/').pop() || '/', label: p.label ?? null,
    }))),
    // the folder to start in: the one you picked last while it is still there, else the folder of the chat you had
    // open last, else the first one. null when there is none.
    pick(folders, picked, lastOpen) {
      const find = x => x && folders.find(f => f.m === x.m && f.cwd === x.cwd);
      return find(picked) || find(lastOpen) || folders[0] || null;
    },
    // an open chat shows the Start view while it has nothing in it: its history has arrived and is empty, pi is not
    // working on it, and no message you sent is waiting to show up
    empty: ({items, synced, running, pending}) => !!synced && !running && !pending && !items.length,
  };
})(typeof window !== 'undefined' ? window : globalThis);
