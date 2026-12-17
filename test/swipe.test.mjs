import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/layout.js';
import '../public/swipe.js';

const { next, starts, commits } = globalThis.Swipe;
const PHONE = 390, TABLET = 800, TABLET_WIDE = 1024, COMPUTER = 1440;
const s = (over = {}) => ({ left: true, right: true, full: false, sheet: null, ...over });
// what a swipe does: [the pane that moves, whether it comes in, the sheet afterwards], or null
const does = (w, state, dir, chat = true) => { const n = next(w, state, chat, dir); return n && [n.pane, n.opening, n.state.sheet]; };

test('on a phone a swipe moves along list, chat, panel, and the pane coming in or going out follows it', () => {
  assert.deepEqual(does(PHONE, s(), 'right'), ['side', true, 'side']);
  assert.deepEqual(does(PHONE, s(), 'left'), ['panel', true, 'panel']);
  assert.deepEqual(does(PHONE, s({ sheet: 'side' }), 'left'), ['side', false, null]);
  assert.deepEqual(does(PHONE, s({ sheet: 'panel' }), 'right'), ['panel', false, null]);
  assert.equal(does(PHONE, s({ sheet: 'side' }), 'right'), null); // the list is the first
  assert.equal(does(PHONE, s({ sheet: 'panel' }), 'left'), null); // the panel is the last
  assert.equal(does(PHONE, s(), 'left', false), null); // no chat: only the list
});

test('on a tablet a swipe slides the sidebar, and the panel only where it slides over the chat', () => {
  assert.deepEqual(does(TABLET, s(), 'right'), ['side', true, 'side']);
  assert.deepEqual(does(TABLET, s({ sheet: 'side' }), 'left'), ['side', false, null]);
  assert.deepEqual(does(TABLET, s(), 'left'), ['panel', true, 'panel']);
  assert.deepEqual(does(TABLET, s({ sheet: 'panel' }), 'right'), ['panel', false, null]);
  assert.deepEqual(does(TABLET_WIDE, s(), 'right'), ['side', true, 'side']);
  assert.equal(does(TABLET_WIDE, s(), 'left'), null); // the panel is a column here: a swipe does not hide it
  assert.equal(does(TABLET, s(), 'right', false), null); // no chat: the sidebar is a column already
});

test('on a computer a swipe does nothing', () => {
  assert.equal(does(COMPUTER, s(), 'right'), null);
  assert.equal(does(COMPUTER, s(), 'left'), null);
});

test('a swipe starts once the finger has gone sideways, not from the edges where back is, and not on what scrolls sideways', () => {
  const at = (x, dx, dy, o = {}) => starts({ x, width: PHONE, dx, dy, scrollsSideways: false, ...o });
  assert.equal(at(200, 4, 1), null); // not far enough to tell yet
  assert.equal(at(200, 30, 4), 'right');
  assert.equal(at(200, -30, 4), 'left');
  assert.equal(at(200, 12, 30), false); // scrolling: not a swipe, however it goes on
  assert.equal(at(10, 40, 0), false); // Android's back gesture
  assert.equal(at(PHONE - 10, -40, 0), false);
  assert.equal(at(200, 40, 0, { scrollsSideways: true }), false);
});

test('let go, the swipe goes through when it went far enough or was quick, and springs back otherwise', () => {
  assert.equal(commits({ dir: 'right', dx: 160, vx: 0, width: PHONE }), true);
  assert.equal(commits({ dir: 'right', dx: 60, vx: 0.1, width: PHONE }), false);
  assert.equal(commits({ dir: 'right', dx: 60, vx: 0.8, width: PHONE }), true); // a flick
  assert.equal(commits({ dir: 'left', dx: -160, vx: 0, width: PHONE }), true);
  assert.equal(commits({ dir: 'left', dx: -160, vx: 0.9, width: PHONE }), false); // flicked back the other way
  assert.equal(commits({ dir: 'left', dx: 20, vx: 0, width: PHONE }), false);
});
