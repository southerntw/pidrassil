// Chat status: what a chat's status means and which changes are news. Loaded by index.html as a plain script
// (ChatStatus is a global there) and imported by test/chat-status.test.mjs. See GLOSSARY.md and docs/adr/0004.
//
// A status is 'idle' | 'running' | 'needs-you'. A snapshot is { status, ended }, where the keeper sets `ended`
// to how the last run finished: 'done', 'aborted' (the user stopped it) or 'exited' (its pi went away).
(function (root) {
  const BUSY = ['needs-you', 'running']; // most urgent first
  root.ChatStatus = {
    // the agent has the chat: working, or waiting for an answer
    busy: status => BUSY.includes(status),
    // the most urgent status among some chats, for the one dot a folder gets; undefined when all are idle
    top: chats => BUSY.find(s => chats.some(c => c.status === s)),
    // what going from one snapshot to the next means: 'needs-you', 'finished' (a run ended by itself: worth a
    // chime and a notification), 'stopped' (it was stopped or its pi exited: not news), or null
    change(was, now) {
      if (!was || !now || was.status === now.status) return null;
      if (now.status === 'needs-you') return 'needs-you';
      if (was.status === 'running' && now.status === 'idle') return ['aborted', 'exited'].includes(now.ended) ? 'stopped' : 'finished';
      return null;
    },
  };
})(globalThis);
