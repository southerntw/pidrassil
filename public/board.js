// Board: what is drawn on a Chat's Board, and what each tool does to it. Loaded by index.html as a plain script
// (Board is a global there) and imported by test/board.test.mjs. See GLOSSARY.md and docs/adr/0004.
//
// A board is a list of shapes, in the order they were drawn:
//   { t: 'pen', c, w, p: [x, y, x, y, …] }           a freehand stroke
//   { t: 'line' | 'arrow' | 'box', c, w, p: [x1, y1, x2, y2] }
//   { t: 'text', c, s, x, y, txt }                    text with its top left corner at x, y, s px tall
// c is an index into COLORS (the first is the Theme's ink, whichever theme shows it), w one into WIDTHS.
// A board in use is { shapes, past, future }: every change gives a new one, and remembers the one before for undo.
// A selection is the places of some shapes in that list, lowest first. It is the page's, and is not saved.
// The page paints the shapes and listens to the pointer; the keeper keeps the document (lib/board.mjs).
(function (root) {
  const KEEP = 100; // how many changes undo remembers
  const num = v => Number.isFinite(v) ? Math.round(v * 10) / 10 : 0;
  const step = (b, shapes) => ({ shapes, past: [...b.past, b.shapes].slice(-KEEP), future: [] });
  // how far (x, y) is from the segment a-b
  const toSegment = (x, y, ax, ay, bx, by) => {
    const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy, k = len ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len)) : 0;
    return Math.hypot(x - ax - k * dx, y - ay - k * dy);
  };
  const Board = root.Board = {
    COLORS: ['ink', '#9a988c', '#e0675f', '#e8873a', '#d9a94a', '#6fae5c', '#5aa9d6', '#a98bd6'],
    WIDTHS: [2, 4, 8],
    TOOLS: ['select', 'pen', 'line', 'arrow', 'box', 'text', 'eraser', 'hand'],
    TEXT: 16, // px: the height of text

    open: doc => ({ shapes: Board.clean(doc).shapes, past: [], future: [] }),
    doc: b => ({ v: 1, shapes: b.shapes }),
    // a document from anywhere (the keeper, an older page) as shapes this page can paint: the rest is dropped
    clean(doc) {
      const shapes = [];
      for (const s of Array.isArray(doc?.shapes) ? doc.shapes.slice(0, 5000) : []) {
        const c = Board.COLORS[s?.c] ? s.c : 0, w = Board.WIDTHS[s?.w] ? s.w : 0;
        if (s?.t === 'text' && typeof s.txt === 'string' && s.txt.trim()) shapes.push({ t: 'text', c, s: Math.max(8, Math.min(96, +s.s || Board.TEXT)), x: num(s.x), y: num(s.y), txt: s.txt.slice(0, 2000) });
        else if (s?.t === 'pen' && Array.isArray(s.p) && s.p.length >= 2) shapes.push({ t: 'pen', c, w, p: s.p.slice(0, Math.min(s.p.length, 20000) & ~1).map(num) });
        else if (['line', 'arrow', 'box'].includes(s?.t) && Array.isArray(s.p) && s.p.length === 4) shapes.push({ t: s.t, c, w, p: s.p.map(num) });
      }
      return { v: 1, shapes };
    },

    // a shape a tool starts at (x, y), and the same shape once the pointer is at (x, y)
    start: (tool, c, w, x, y) => tool === 'pen' ? { t: 'pen', c, w, p: [num(x), num(y)] } : ['line', 'arrow', 'box'].includes(tool) ? { t: tool, c, w, p: [num(x), num(y), num(x), num(y)] } : null,
    extend(s, x, y) {
      if (s.t !== 'pen') return { ...s, p: [s.p[0], s.p[1], num(x), num(y)] };
      const n = s.p.length;
      return Math.hypot(x - s.p[n - 2], y - s.p[n - 1]) < 1.5 ? s : { ...s, p: [...s.p, num(x), num(y)] }; // a still hand adds nothing
    },
    text: (c, x, y, txt, s = Board.TEXT) => ({ t: 'text', c, s, x: num(x), y: num(y), txt: String(txt).slice(0, 2000) }),
    // is there anything to it? A line that went nowhere, or text that is only spaces, is not a shape. A tap of the pen is a dot
    real: s => !!s && (s.t === 'text' ? !!s.txt.trim() : s.t === 'pen' ? true : Math.hypot(s.p[2] - s.p[0], s.p[3] - s.p[1]) >= 2),

    add: (b, s) => Board.real(s) ? step(b, [...b.shapes, s]) : b,
    // the shapes left when everything within r of (x, y) is rubbed out: the same list when nothing was
    rub(shapes, x, y, r) { const left = shapes.filter(s => !Board.hit(s, x, y, r)); return left.length === shapes.length ? shapes : left; },
    // the board with these shapes: one change, however many moves of the eraser it took
    put: (b, shapes) => shapes === b.shapes ? b : step(b, shapes),
    erase: (b, x, y, r) => Board.put(b, Board.rub(b.shapes, x, y, r)),

    // -- a selection: places in the list
    // the topmost shape within r of (x, y), or -1
    pick(shapes, x, y, r) { for (let i = shapes.length - 1; i >= 0; i--) if (Board.hit(shapes[i], x, y, r)) return i; return -1; },
    // the shapes a rectangle dragged from one corner to the other touches
    within(shapes, x0, y0, x1, y1) {
      const l = Math.min(x0, x1), r = Math.max(x0, x1), t = Math.min(y0, y1), b = Math.max(y0, y1), out = [];
      shapes.forEach((s, i) => { const k = Board.box(s); if (k.x <= r && k.x + k.w >= l && k.y <= b && k.y + k.h >= t) out.push(i); });
      return out;
    },
    // a selection with these added, or with one taken out when it is the only one given and was in already (shift+click)
    also(sel, more) { return more.length === 1 && sel.includes(more[0]) ? sel.filter(i => i !== more[0]) : [...new Set([...sel, ...more])].sort((a, b) => a - b); },
    // the shapes with the selected ones moved by (dx, dy), given a colour or a width ({ c, w }), or gone: the same
    // list when that changes nothing. Board.put makes it one change
    moved(shapes, sel, dx, dy) {
      if (!sel.length || (!dx && !dy)) return shapes;
      return shapes.map((s, i) => !sel.includes(i) ? s : s.t === 'text' ? { ...s, x: num(s.x + dx), y: num(s.y + dy) } : { ...s, p: s.p.map((v, j) => num(v + (j % 2 ? dy : dx))) });
    },
    styled(shapes, sel, { c, w }) {
      const fits = s => (c == null || s.c === c) && (w == null || s.t === 'text' || s.w === w);
      if (sel.every(i => !shapes[i] || fits(shapes[i]))) return shapes;
      return shapes.map((s, i) => !sel.includes(i) || fits(s) ? s : { ...s, ...(c != null ? { c } : {}), ...(w != null && s.t !== 'text' ? { w } : {}) });
    },
    without: (shapes, sel) => sel.some(i => shapes[i]) ? shapes.filter((s, i) => !sel.includes(i)) : shapes,
    clear: b => b.shapes.length ? step(b, []) : b,
    undo: b => b.past.length ? { shapes: b.past[b.past.length - 1], past: b.past.slice(0, -1), future: [b.shapes, ...b.future] } : b,
    redo: b => b.future.length ? { shapes: b.future[0], past: [...b.past, b.shapes], future: b.future.slice(1) } : b,

    // the box around a shape: { x, y, w, h }. Text is measured roughly: the page's font is not known here
    box(s) {
      if (s.t === 'text') { const lines = s.txt.split('\n'); return { x: s.x, y: s.y, w: Math.max(...lines.map(l => l.length)) * s.s * .6, h: lines.length * s.s * 1.3 }; }
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < s.p.length; i += 2) { x0 = Math.min(x0, s.p[i]); x1 = Math.max(x1, s.p[i]); y0 = Math.min(y0, s.p[i + 1]); y1 = Math.max(y1, s.p[i + 1]); }
      const pad = Board.WIDTHS[s.w] / 2 + (s.t === 'arrow' ? 8 : 0);
      return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
    },
    // the box around everything, or null for an empty board
    bounds(shapes) {
      if (!shapes.length) return null;
      const bs = shapes.map(Board.box), x = Math.min(...bs.map(b => b.x)), y = Math.min(...bs.map(b => b.y));
      return { x, y, w: Math.max(...bs.map(b => b.x + b.w)) - x, h: Math.max(...bs.map(b => b.y + b.h)) - y };
    },
    hit(s, x, y, r) {
      const reach = r + (s.t === 'text' ? 0 : Board.WIDTHS[s.w] / 2);
      if (s.t === 'text') { const b = Board.box(s); return x >= b.x - r && x <= b.x + b.w + r && y >= b.y - r && y <= b.y + b.h + r; }
      if (s.t === 'box') { const [a, b, c, d] = s.p; return [[a, b, c, b], [c, b, c, d], [c, d, a, d], [a, d, a, b]].some(e => toSegment(x, y, ...e) <= reach); }
      if (s.p.length === 2) return Math.hypot(x - s.p[0], y - s.p[1]) <= reach;
      for (let i = 0; i + 3 < s.p.length; i += 2) if (toSegment(x, y, s.p[i], s.p[i + 1], s.p[i + 2], s.p[i + 3]) <= reach) return true;
      return false;
    },
    // the two short lines of an arrow's head, as [x1, y1, x2, y2] each
    head(s) {
      const [ax, ay, bx, by] = s.p, a = Math.atan2(by - ay, bx - ax), k = 8 + Board.WIDTHS[s.w] * 1.5;
      return [-1, 1].map(side => [bx, by, bx - k * Math.cos(a + side * .45), by - k * Math.sin(a + side * .45)]);
    },
    // the picture to send: how big, and where the board's origin goes in it. Everything drawn, a margin around it,
    // scaled so the longer side is at most `max` px
    frame(shapes, { margin = 24, max = 1600, scale = 2 } = {}) {
      const b = Board.bounds(shapes); if (!b) return null;
      const w = b.w + 2 * margin, h = b.h + 2 * margin, k = Math.min(scale, max / Math.max(w, h));
      return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)), scale: k, ox: margin - b.x, oy: margin - b.y };
    },
  };
})(globalThis);
