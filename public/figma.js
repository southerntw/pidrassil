// Figma designs: which Figma links the canvas can show, what the canvas calls them, and the address that shows one
// with nothing around it. Loaded by index.html as a plain script (Figma is a global there) and imported by
// test/figma.test.mjs. See GLOSSARY.md (Figma design).
//
// A Figma design is {kind, key, node, name}: the kind of file, its file key, the frame the link pointed at (or '')
// and the name in the link (or ''). Figma shows it in a frame of its own (embed.figma.com), which follows the file's
// sharing settings: a private file asks you to log in inside the frame.
(function (root) {
  const KINDS = {file: 'design', design: 'design', board: 'board', proto: 'proto', slides: 'slides', deck: 'deck'};
  const HOSTS = /^(www\.|embed\.)?figma\.com$/i;
  const Figma = root.Figma = {
    // the design a pasted link points at, or null when it is not a link to a Figma file
    parse(input) {
      let s = String(input || '').trim(), u;
      if (/^(www\.|embed\.)?figma\.com\//i.test(s)) s = 'https://' + s;
      try { u = new URL(s); } catch { return null; }
      const m = /^\/(file|design|board|proto|slides|deck)\/([A-Za-z0-9]{6,})(?:\/([^/]*))?/.exec(u.pathname);
      if (!/^https?:$/.test(u.protocol) || !HOSTS.test(u.hostname) || !m) return null;
      const node = (u.searchParams.get('node-id') || '').replace(/:/g, '-');
      let name = ''; try { name = decodeURIComponent(m[3] || ''); } catch {}
      return {kind: KINDS[m[1]], key: m[2], node: /^[\w-]+$/.test(node) ? node : '', name: name.replace(/[-_]+/g, ' ').trim().slice(0, 80)};
    },
    // its canvas key, and the design a canvas key stands for
    keyOf: d => `figma:${d.kind}/${d.key}${d.node ? '/' + d.node : ''}`,
    is: key => String(key || '').startsWith('figma:'),
    label: d => d.name || 'Figma ' + d.kind,
    // the address of the frame: the design alone, without Figma's footer and page list
    embedUrl(d, {theme} = {}) {
      const q = new URLSearchParams({'embed-host': 'pidrassil', footer: 'false'});
      if (d.kind !== 'proto') q.set('page-selector', 'false');
      if (d.node) q.set('node-id', d.node);
      if (theme === 'dark' || theme === 'light') q.set('theme', theme);
      return `https://embed.figma.com/${d.kind}/${d.key}?${q}`;
    },
    // a chat's designs with one more: the same link twice is one design, and the newest name wins
    add: (list, d) => [...(list || []).filter(x => Figma.keyOf(x) !== Figma.keyOf(d)), d],
    remove: (list, key) => (list || []).filter(x => Figma.keyOf(x) !== key),
  };
})(globalThis);
