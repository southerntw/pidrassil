// Layout: which of the sidebar, the chat and the panel (Trace, Canvas, Files, Terminal, Board) are on screen, and how, for
// the window's width. Loaded by index.html as a plain script (Layout is a global there) and imported by
// test/layout.test.mjs. See GLOSSARY.md and docs/adr/0004.
//
// The form of a window: 'wide' (a computer: three columns, each hidden and resized as saved), 'mid' (a tablet: the
// chat, the sidebar sliding over it, the panel beside it when there is room) or 'narrow' (a phone: one pane at a time).
// The state is { left, right, full, sheet }: left, right and full are what was saved on a computer; sheet is the pane
// brought up over the chat on a smaller screen ('side', 'panel' or null), and is not saved.
// A pane is 'col' (a column), 'over' (slides over the chat), 'full' (fills the window) or 'off'.
(function (root) {
  const WIDE = 1100, MID = 700, BESIDE = 960; // BESIDE: from this width a tablet has room for the panel as a column
  const Layout = root.Layout = {
    form: w => w >= WIDE ? 'wide' : w >= MID ? 'mid' : 'narrow',
    // -> { form, side, panel }. chat: whether a chat is open; without one, a smaller screen shows the chat list
    of(w, s, chat) {
      const form = Layout.form(w);
      if (form === 'wide') return { form, side: s.left ? 'col' : 'off', panel: s.full ? 'full' : s.right ? 'col' : 'off' };
      if (form === 'narrow') {
        if (!chat || s.sheet === 'side') return { form, side: 'full', panel: 'off' };
        return { form, side: 'off', panel: s.sheet === 'panel' ? 'full' : 'off' };
      }
      const side = !chat ? 'col' : s.sheet === 'side' ? 'over' : 'off';
      if (s.full) return { form, side, panel: 'full' };
      if (w >= BESIDE) return { form, side, panel: s.right ? 'col' : 'off' };
      return { form, side, panel: s.sheet === 'panel' ? 'over' : 'off' };
    },
    // the state the page opens with, from what was saved and the Panel setting: 'last' (as you left it, the
    // default), 'shown' or 'hidden'. The first time, the panel is hidden: the chat is what you came for
    opening(saved, panel) {
      const s = { left: true, right: false, ...saved, full: false, sheet: null };
      return panel === 'shown' || panel === 'hidden' ? { ...s, right: panel === 'shown' } : s;
    },
    // the sidebar button ('left'), the panel button ('right') and the full-view button ('full'): the next state
    toggle(w, s, what) {
      const form = Layout.form(w), sheet = p => ({ ...s, sheet: s.sheet === p ? null : p });
      if (what === 'left') return form === 'wide' ? { ...s, left: !s.left } : sheet('side');
      if (what === 'full') return form === 'narrow' ? s : { ...s, full: !s.full, right: true };
      if (s.full) return { ...s, full: false };
      if (form === 'wide' || (form === 'mid' && w >= BESIDE)) return { ...s, right: !s.right, sheet: null };
      return sheet('panel');
    },
    // bring a pane to the front: 'chat' (a chat was opened), 'side' or 'panel'. auto: you did not ask for it (pi made a
    // page, a tool call was picked in the chat), so the panel only comes up where it sits beside the chat
    show(w, s, pane, { auto = false } = {}) {
      const form = Layout.form(w);
      if (auto && pane === 'panel' && !(form === 'wide' || (form === 'mid' && w >= BESIDE))) return s;
      if (form === 'wide') return pane === 'side' ? { ...s, left: true } : pane === 'panel' ? { ...s, right: true } : s;
      if (pane === 'chat') return { ...s, sheet: null };
      if (pane === 'panel' && form === 'mid' && w >= BESIDE) return { ...s, right: true, sheet: null };
      return { ...s, sheet: pane };
    },
    // what the back button does: the next state, or null when there is nothing to close (the app leaves)
    back(w, s, chat) {
      const form = Layout.form(w);
      if (form !== 'narrow' && s.full) return { ...s, full: false };
      if (form === 'wide') return null;
      if (s.sheet === 'panel' || (s.sheet === 'side' && form === 'mid')) return { ...s, sheet: null };
      if (form === 'narrow' && chat && !s.sheet) return { ...s, sheet: 'side' };
      return null;
    },
  };
})(globalThis);
