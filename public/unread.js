// Unread: where the "New messages" line goes in a chat, above what arrived since you last had it on screen.
// Loaded by index.html as a plain script (Unread is a global there) and imported by test/unread.test.mjs. See
// GLOSSARY.md and docs/adr/0004.
//
// What you have seen is kept as the id of the chat's last item while it was on screen. Item ids come from their
// position in the branch (docs/adr/0002), so the id still points at the same place when you come back; when it is
// not there (another branch is on screen), there is no line. Notes from the keeper are not news, so they are
// neither seen nor new.
(function (root) {
  const counts = e => e.k !== 'note';
  const Unread = root.Unread = {
    // the mark for what is on screen now: the id of the last item, or null
    mark: items => items.findLast(counts)?.id ?? null,
    // the id of the first item after the mark: the line goes above it. null: nothing new, or no mark to go by
    since(items, mark) {
      if (!mark) return null;
      const i = items.findIndex(e => e.id === mark);
      if (i < 0) return null;
      return items.slice(i + 1).find(counts)?.id ?? null;
    },
  };
})(globalThis);
