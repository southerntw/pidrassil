import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/layout.js';

const { form, of, toggle, show, back, opening } = globalThis.Layout;
const PHONE = 390, TABLET = 800, TABLET_WIDE = 1024, COMPUTER = 1440;
const saved = (over = {}) => ({ left: true, right: true, full: false, sheet: null, ...over });
const panes = (w, s, chat = true) => { const l = of(w, s, chat); return [l.side, l.panel]; };

test('the form follows the width: a phone, a tablet, a computer', () => {
  assert.deepEqual([PHONE, 699, 700, TABLET, TABLET_WIDE, 1099, 1100, COMPUTER].map(form), ['narrow', 'narrow', 'mid', 'mid', 'mid', 'mid', 'wide', 'wide']);
});

test('the page opens with the panel as you left it, unless the Panel setting says shown or hidden; the first time, hidden', () => {
  const first = opening({}, 'last');
  assert.deepEqual([first.left, first.right, first.full, first.sheet], [true, false, false, null]);
  assert.equal(opening({ right: true, lw: 300 }, 'last').right, true);
  assert.equal(opening({ right: true }, 'hidden').right, false);
  assert.equal(opening({ right: false }, 'shown').right, true);
  assert.equal(opening({ lw: 300 }, 'hidden').lw, 300); // widths are kept
  assert.deepEqual(opening({ sheet: 'side', full: true }, 'last').sheet, null); // never saved, but never trusted
});

test('on a computer: three columns, each hidden as saved, and the panel can fill the window', () => {
  assert.deepEqual(panes(COMPUTER, saved()), ['col', 'col']);
  assert.deepEqual(panes(COMPUTER, saved({ left: false, right: false })), ['off', 'off']);
  assert.deepEqual(panes(COMPUTER, saved({ full: true })), ['col', 'full']);
  assert.deepEqual(panes(COMPUTER, saved({ sheet: 'side' })), ['col', 'col']); // a sheet left over from a smaller window
});

test('on a phone: one pane at a time, and the chat list when no chat is open', () => {
  assert.deepEqual(panes(PHONE, saved()), ['off', 'off']);
  assert.deepEqual(panes(PHONE, saved(), false), ['full', 'off']);
  assert.deepEqual(panes(PHONE, saved({ sheet: 'side' })), ['full', 'off']);
  assert.deepEqual(panes(PHONE, saved({ sheet: 'panel' })), ['off', 'full']);
});

test('on a tablet: the sidebar slides over the chat, and the panel sits beside it when there is room', () => {
  assert.deepEqual(panes(TABLET, saved()), ['off', 'off']);
  assert.deepEqual(panes(TABLET, saved(), false), ['col', 'off']);
  assert.deepEqual(panes(TABLET, saved({ sheet: 'side' })), ['over', 'off']);
  assert.deepEqual(panes(TABLET, saved({ sheet: 'panel' })), ['off', 'over']);
  assert.deepEqual(panes(TABLET_WIDE, saved()), ['off', 'col']);
  assert.deepEqual(panes(TABLET_WIDE, saved({ right: false })), ['off', 'off']);
  assert.deepEqual(panes(TABLET_WIDE, saved({ full: true })), ['off', 'full']);
});

test('the sidebar and panel buttons change what was saved on a computer, and only bring up a sheet on smaller screens', () => {
  assert.deepEqual(toggle(COMPUTER, saved(), 'left'), saved({ left: false }));
  assert.deepEqual(toggle(COMPUTER, saved(), 'right'), saved({ right: false }));
  assert.deepEqual(toggle(COMPUTER, saved({ full: true }), 'right'), saved()); // closing the full view leaves the panel
  assert.deepEqual(toggle(COMPUTER, saved({ right: false }), 'full'), saved({ full: true }));
  assert.deepEqual(toggle(PHONE, saved(), 'left'), saved({ sheet: 'side' }));
  assert.deepEqual(toggle(PHONE, saved({ sheet: 'side' }), 'left'), saved());
  assert.deepEqual(toggle(PHONE, saved({ sheet: 'side' }), 'right'), saved({ sheet: 'panel' }));
  assert.deepEqual(toggle(PHONE, saved({ sheet: 'panel' }), 'right'), saved());
  assert.deepEqual(toggle(TABLET, saved(), 'right'), saved({ sheet: 'panel' }));
  assert.deepEqual(toggle(TABLET_WIDE, saved(), 'right'), saved({ right: false }));
  assert.deepEqual(toggle(TABLET_WIDE, saved({ sheet: 'side' }), 'right'), saved({ right: false }));
});

test('showing a pane: a chat comes to the front on smaller screens; on a computer the sidebar or panel is shown', () => {
  assert.deepEqual(show(PHONE, saved({ sheet: 'side' }), 'chat'), saved());
  assert.deepEqual(show(PHONE, saved(), 'panel'), saved({ sheet: 'panel' }));
  assert.deepEqual(show(TABLET_WIDE, saved({ right: false }), 'panel'), saved());
  assert.deepEqual(show(TABLET, saved(), 'side'), saved({ sheet: 'side' }));
  assert.deepEqual(show(COMPUTER, saved({ left: false, right: false }), 'side'), saved({ right: false }));
  assert.deepEqual(show(COMPUTER, saved({ left: false, right: false }), 'panel'), saved({ left: false }));
  assert.deepEqual(show(COMPUTER, saved({ sheet: 'side' }), 'chat'), saved({ sheet: 'side' }));
});

test('a panel you did not ask for comes up only where it sits beside the chat, not over it', () => {
  assert.deepEqual(show(PHONE, saved(), 'panel', { auto: true }), saved());
  assert.deepEqual(show(TABLET, saved(), 'panel', { auto: true }), saved());
  assert.deepEqual(show(TABLET_WIDE, saved({ right: false }), 'panel', { auto: true }), saved());
  assert.deepEqual(show(COMPUTER, saved({ right: false }), 'panel', { auto: true }), saved());
});

test('back closes what is on top, goes from a chat to the list on a phone, and otherwise leaves', () => {
  assert.deepEqual(back(PHONE, saved({ sheet: 'panel' }), true), saved());
  assert.deepEqual(back(PHONE, saved(), true), saved({ sheet: 'side' }));
  assert.equal(back(PHONE, saved({ sheet: 'side' }), true), null);
  assert.equal(back(PHONE, saved(), false), null);
  assert.deepEqual(back(TABLET, saved({ sheet: 'side' }), true), saved());
  assert.equal(back(TABLET, saved(), true), null);
  assert.deepEqual(back(TABLET_WIDE, saved({ full: true }), true), saved());
  assert.deepEqual(back(COMPUTER, saved({ full: true }), true), saved());
  assert.equal(back(COMPUTER, saved(), true), null);
});
