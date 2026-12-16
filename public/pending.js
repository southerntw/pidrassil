// Pending messages: what you sent that the keeper has not shown back yet. Loaded by index.html as a plain script
// (Pending is a global there) and imported by test/pending.test.mjs. See GLOSSARY.md and docs/adr/0004.
//
// Sending to another machine takes a while: the keeper may have to start pi first, and your message only comes
// back as an Item on the Event stream after that. Until it does, the page shows it as pending, so it does not look
// lost. A pending message is { id, text, imgs, into, after, acked }: `into` says where it will show up, 'chat' (the
// agent was idle, so it becomes the next user Item) or 'queue' (the agent was working, so it waits in pi's queue);
// `after` is how many user Items the chat must show before this one is among them; `acked` is when the keeper
// took it (0 until then).
(function (root) {
  // a message the keeper took but that never shows up as an Item (a command pi ran by itself, say) stops being
  // pending this long after
  const GRACE = 5000;
  let n = 0;
  const Pending = root.Pending = {
    GRACE,
    // send pressed: users is how many user Items the chat shows now, busy whether the agent is working
    add(list, { text = '', imgs = [], busy = false, users = 0 }) {
      const ahead = list.filter(p => p.into === 'chat').length; // sent before this one, so they show up first
      const p = { id: `p${++n}`, text, imgs, into: busy ? 'queue' : 'chat', after: users + ahead, acked: 0 };
      return { list: [...list, p], p };
    },
    // the keeper took it
    ack: (list, id, at = Date.now()) => list.map(p => p.id === id ? { ...p, acked: at } : p),
    // the keeper refused it: it goes back to the message box
    drop: (list, id) => list.filter(p => p.id !== id),
    // whether it can stop being pending. A queued one: once the keeper took it, as the queue shows it from then on
    // (its Item comes when the run ends, and an Item before that is someone else's). One for the chat: once its
    // Item is on screen, or the keeper took it a while ago and no Item came.
    delivered: (p, users, at = Date.now()) => p.into === 'queue' ? !!p.acked : users > p.after || (!!p.acked && at - p.acked >= GRACE),
    // the ones still pending, given how many user Items the chat shows now
    settle: (list, users, at = Date.now()) => list.filter(p => !Pending.delivered(p, users, at)),
    // what it says while it waits: before a chat has a pi process, the keeper has to start one first
    label: (p, live) => p.acked ? 'sent' : p.into === 'chat' && !live ? 'starting pi…' : 'sending…',
  };
})(globalThis);
