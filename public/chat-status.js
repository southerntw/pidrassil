// Chat status: what a chat's status means and which changes are news. Loaded by index.html as a plain script
// (ChatStatus is a global there), imported by test/chat-status.test.mjs, and used by the keeper to decide News
// (lib/news.mjs, shipped to agent machines with it). See GLOSSARY.md and docs/adr/0004, 0006.
// The desktop app (desktop/src-tauri/src/main.rs, `news` and `watch`) still copies the rules of `change` and
// `watcher`: change both together, until it asks the keeper (GET /api/news) instead.
//
// A status is 'idle' | 'running' | 'needs-you'. A snapshot is { status, ended, guessed }, where the keeper sets
// `ended` to how the last run finished: 'done', 'waiting' (it left a Background job it started running, and pi goes on
// when that ends), 'aborted' (the user stopped it) or 'exited' (its pi went away), and
// `guessed` when no pi process of its own has the chat, so the status is only a guess from the session file's last
// write (another pi, in a terminal, may be writing it; a long tool call looks like the end of its run).
(function (root) {
  const BUSY = ['needs-you', 'running']; // most urgent first
  const ChatStatus = root.ChatStatus = {
    // the agent has the chat: working, or waiting for an answer
    busy: status => BUSY.includes(status),
    // the most urgent status among some chats, for the one dot a folder gets; undefined when all are idle
    top: chats => BUSY.find(s => chats.some(c => c.status === s)),
    // which part of the sidebar lists a chat: 'pinned', 'running' or 'folder'. A pinned chat stays where you pinned it.
    // `setting` says where the Running group goes: 'below' or 'above' the pinned chats, or 'off' for no such group.
    place: (status, pinned, setting) => pinned ? 'pinned' : setting !== 'off' && ChatStatus.busy(status) ? 'running' : 'folder',
    // the order in the Running group: chats that need you first, then by title, because sorting by the last
    // activity would shuffle the rows while several chats work
    byUrgency: (a, b) => BUSY.indexOf(a.status) - BUSY.indexOf(b.status) || a.title.localeCompare(b.title),
    // what going from one snapshot to the next means: 'needs-you', 'finished' (a run ended by itself: worth a
    // chime and a notification), 'waiting' (it ended to wait for a Background job: not news, the run that follows is),
    // 'stopped' (it was stopped or its pi exited: not news), or null. A guessed status
    // is never news: the keeper did not see that run, so it cannot say when it ended.
    change(was, now) {
      if (!was || !now || now.guessed || was.status === now.status) return null;
      if (now.status === 'needs-you') return 'needs-you';
      if (was.status === 'running' && now.status === 'idle' && !was.guessed) return ['aborted', 'exited'].includes(now.ended) ? 'stopped' : now.ended === 'waiting' ? 'waiting' : 'finished';
      return null;
    },
    // follows looks at many chats and returns the news in each: a function (chats, at) -> [{ chat, news }], where
    // chats are { key, status, ended, guessed } and at is the time of the look. Pass only chats whose status was
    // just read: one left out is forgotten, so a machine that could not be reached says nothing when it comes back.
    // A look long after the one before (the computer slept) only takes note, so old runs are not news.
    watcher(gapMs = 120000) {
      let last = null, lastAt = 0;
      return (chats, at = Date.now()) => {
        const was = at - lastAt > gapMs ? null : last;
        last = new Map(chats.map(c => [c.key, c])); lastAt = at;
        return was ? chats.map(chat => ({ chat, news: ChatStatus.change(was.get(chat.key), chat) })).filter(x => x.news) : [];
      };
    },
  };
})(globalThis);
