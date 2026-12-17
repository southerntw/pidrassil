// Swipe: what a sideways swipe on a touch screen means for the Layout. Loaded by index.html as a plain script after
// layout.js (Swipe is a global there) and imported by test/swipe.test.mjs. See GLOSSARY.md and docs/adr/0004.
//
// A swipe shows or hides a pane, as the sidebar and panel buttons do: on a phone it moves along list, chat, panel;
// on a tablet it slides the sidebar, and the panel where it slides over the chat. A computer has no swipes.
// The page follows the finger with the pane that comes in or goes out, and asks here what to do when it lets go.
(function (root) {
  const EDGE = 24, SURE = 10; // px: Android's back gesture starts at the edges; a finger this far has a direction
  const Layout = root.Layout;
  const Swipe = root.Swipe = {
    // a finger that went (dx, dy) from x: 'right' or 'left' (a swipe), false (not a swipe: leave it be), or null (too
    // early to tell). scrollsSideways: it started on something that scrolls sideways (code, a table, the terminal)
    starts({ x, width, dx, dy, scrollsSideways }) {
      if (Math.abs(dx) < SURE && Math.abs(dy) < SURE) return null;
      if (scrollsSideways || x < EDGE || x > width - EDGE || Math.abs(dx) < Math.abs(dy) * 1.5) return false;
      return dx > 0 ? 'right' : 'left';
    },
    // a swipe of the finger to 'right' or 'left': { state, pane, opening }, the state it leads to, and the pane that
    // follows the finger ('side' or 'panel') coming in or going out; null when it does nothing
    next(w, s, chat, dir) {
      if (Layout.form(w) === 'wide' || !chat) return null;
      const now = Layout.of(w, s, chat), order = ['side', 'chat'];
      if (now.panel !== 'col' && Layout.show(w, s, 'panel').sheet === 'panel') order.push('panel'); // over the chat
      const at = order.indexOf(s.sheet || 'chat'), to = order[at + (dir === 'right' ? -1 : 1)];
      if (at < 0 || !to) return null;
      const state = { ...s, sheet: to === 'chat' ? null : to }, pane = to === 'chat' ? s.sheet : to;
      return { state, pane, opening: to !== 'chat' };
    },
    // let go after dx px, at vx px/ms: does the swipe go through? Far enough, or a flick its way; not a flick back
    commits({ dir, dx, vx, width }) {
      const way = dir === 'right' ? 1 : -1;
      if (vx * way < -0.3) return false;
      return dx * way > width * 0.35 || vx * way > 0.5;
    },
  };
})(globalThis);
