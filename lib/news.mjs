// News: the changes in chat status worth a notification (a chat needs you, a run ended by itself), decided by the
// keeper that sees the runs, and kept for a while so an app can ask for what it missed. See GLOSSARY.md.
//
//   createNews({ boot, describe, keep }) -> { saw, since, wait, follow }
//     describe(chat) -> { machine, title, gist }   what a notification says about a chat; asked only for news
//   saw(chat)              a chat's status changed or was said again: chat = { id, status, ended, live }
//   since(cursor)          -> { cursor, news: [{ at, news, machine, chat, title, gist }] }, news after the cursor.
//                          Without a cursor, or with one from before the keeper started, only the cursor: old
//                          news is not news.
//   wait(cursor, ms)       since(), but waits up to ms for news to arrive first
//   follow(machine, get)   copies another keeper's news into this one, under that machine's key, until get throws.
//                          get(path) -> that keeper's JSON answer. Followed again, it carries on where it stopped.
//
// What counts as news is ChatStatus.change, the same rule the page uses (public/chat-status.js).
import '../public/chat-status.js';

const { change } = globalThis.ChatStatus;

export function createNews({ boot, describe, keep = 200, now = Date.now }) {
  const last = new Map(), log = [], waiters = new Set(), cursors = new Map();
  let seq = 0;
  const cursor = () => `${boot}.${seq}`;
  function add(entry) {
    log.push({ seq: ++seq, entry: { at: now(), ...entry } });
    if (log.length > keep) log.splice(0, log.length - keep);
    for (const w of waiters) w();
  }
  const news = {
    async saw(chat) {
      const snap = { status: chat.status, ended: chat.ended, guessed: !chat.live };
      const kind = change(last.get(chat.id), snap);
      last.set(chat.id, snap);
      if (kind !== 'needs-you' && kind !== 'finished') return;
      const about = await describe(chat).catch(() => ({}));
      add({ news: kind, machine: about.machine || '', chat: chat.id, title: about.title || 'A chat', gist: about.gist || '' });
    },
    since(after) {
      const [b, n] = String(after || '').split('.');
      if (!after || b !== boot) return { cursor: cursor(), news: [] };
      return { cursor: cursor(), news: log.filter(x => x.seq > +n).map(x => x.entry) };
    },
    wait(after, ms) {
      const r = news.since(after);
      if (r.news.length || !after || !after.startsWith(boot + '.')) return Promise.resolve(r);
      return new Promise(res => {
        const done = () => { clearTimeout(t); waiters.delete(done); res(news.since(after)); };
        const t = setTimeout(done, ms);
        waiters.add(done);
      });
    },
    async follow(machine, get) {
      for (;;) {
        const c = cursors.get(machine), r = await get(`/api/news?wait=25${c ? '&after=' + encodeURIComponent(c) : ''}`);
        for (const n of r.news || []) add({ news: n.news, machine, chat: n.chat, title: n.title, gist: n.gist });
        cursors.set(machine, r.cursor);
      }
    },
  };
  return news;
}
