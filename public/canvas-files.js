// Canvas files: which files the agent made are worth a File card in the chat, and which canvas tabs you closed.
// Loaded by index.html as a plain script (CanvasFiles is a global there) and imported by
// test/canvas-files.test.mjs. See GLOSSARY.md and docs/adr/0004.
//
// A File card stands for a page the agent created in this chat (with `write`, as the first thing that touched the
// path): an .html or .svg file in the Project folder, or a pi-monet page. A Run that wrote or edited it shows one
// card, below the last tool group of that Run that touched it. The Run still under way shows none yet.
(function (root) {
  const WORTH = /\.(html?|svg)$/i;
  const titleOf = args => {
    const m = /<title[^>]*>([^<]{1,200})<\/title>/i.exec(args || '');
    return m ? m[1].replace(/\\"/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim() : '';
  };
  const CanvasFiles = root.CanvasFiles = {
    // the canvas key for an absolute path, or null when the canvas cannot show it as a page
    keyOf(p, {cwd, chatId}) {
      const top = String(cwd || '').replace(/\/+$/, '') + '/';
      if (top === '/' || !p.startsWith(top) || !WORTH.test(p)) return null;
      const rel = p.slice(top.length), monet = '.pi/monet/' + chatId + '/';
      if (chatId && rel.startsWith(monet) && !rel.slice(monet.length).includes('/')) return 'monet:' + rel.slice(monet.length);
      return rel.includes('/.pi/') || rel.startsWith('.pi/') ? null : 'proj:' + rel;
    },
    // item id of a tool group's item -> the cards to show below the group that item is in
    cards(items, {cwd, chatId, live}) {
      const out = new Map(), made = new Map(); // path -> {title}
      let run = [], seen = new Set();
      const close = () => {
        const last = new Map(); // key -> card, in the order of their last touch
        for (const t of run) { last.delete(t.key); last.set(t.key, t); }
        for (const t of last.values()) {
          const card = {key: t.key, path: t.path, label: t.key.slice(t.key.indexOf(':') + 1), title: made.get(t.path).title, kind: t.key.startsWith('monet:') ? 'monet' : 'proj', made: run.some(x => x.path === t.path && x.created) ? 'created' : 'edited'};
          (out.get(t.at) || out.set(t.at, []).get(t.at)).push(card);
        }
        run = [];
      };
      for (const e of items) {
        if (e.k === 'user') { close(); continue; }
        if (e.k !== 'tool' || !e.done || e.err) continue;
        for (const c of [e, ...(e.nested || [])]) {
          if ((c.tool !== 'write' && c.tool !== 'edit') || c.err) continue;
          for (const p of c.paths || []) {
            const first = !seen.has(p); seen.add(p);
            if (first && c.tool === 'write') made.set(p, {title: ''});
            if (!made.has(p)) continue;
            const key = CanvasFiles.keyOf(p, {cwd, chatId});
            if (!key) continue;
            if (c.tool === 'write') made.get(p).title = titleOf(c === e ? e.args : c.args) || made.get(p).title;
            run.push({path: p, key, at: e.id, created: first});
          }
        }
      }
      if (!live) close();
      return out;
    },
    // canvas tabs you closed stay closed until the page changes. closed: key -> the version it had then
    shown: (list, closed) => list.filter(x => !(x.key in (closed || {})) || String(closed[x.key]) !== String(x.ver)),
  };
})(globalThis);
