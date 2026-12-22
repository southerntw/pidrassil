import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/board.js';

const B = globalThis.Board;
const line = (x1, y1, x2, y2, t = 'line') => ({ t, c: 0, w: 0, p: [x1, y1, x2, y2] });

test('a pen stroke follows the pointer, and a still hand adds nothing', () => {
  let s = B.start('pen', 2, 1, 10, 10);
  s = B.extend(s, 10.5, 10.5); s = B.extend(s, 20, 10); s = B.extend(s, 30, 15);
  assert.deepEqual(s, { t: 'pen', c: 2, w: 1, p: [10, 10, 20, 10, 30, 15] });
  assert.deepEqual(B.extend(B.extend(B.start('arrow', 0, 0, 1, 1), 5, 5), 9, 2).p, [1, 1, 9, 2]); // a line keeps its start
  assert.equal(B.start('eraser', 0, 0, 1, 1), null);
});

test('only real shapes are added: a line that went nowhere and blank text are not', () => {
  let b = B.open();
  b = B.add(b, line(5, 5, 5.5, 5)); b = B.add(b, B.text(0, 1, 1, '   ')); b = B.add(b, null);
  assert.equal(b.shapes.length, 0);
  b = B.add(b, B.start('pen', 0, 0, 3, 3)); // a tap of the pen is a dot
  b = B.add(b, B.text(1, 40, 40, 'cache here'));
  assert.deepEqual(b.shapes.map(s => s.t), ['pen', 'text']);
});

test('undo and redo walk through the changes; a new change forgets what was undone', () => {
  let b = B.open();
  b = B.add(b, line(0, 0, 10, 0)); b = B.add(b, line(0, 5, 10, 5)); b = B.clear(b);
  assert.equal(b.shapes.length, 0);
  b = B.undo(b); assert.equal(b.shapes.length, 2);
  b = B.undo(b); assert.equal(b.shapes.length, 1);
  b = B.redo(b); assert.equal(b.shapes.length, 2);
  b = B.undo(b); b = B.add(b, line(0, 9, 10, 9));
  assert.deepEqual([b.shapes.length, b.future.length], [2, 0]);
  assert.equal(B.redo(b), b);
  assert.equal(B.undo(B.open()).shapes.length, 0);
});

test('the eraser rubs out what it touches, and nothing else', () => {
  let b = B.open();
  for (const s of [line(0, 0, 100, 0), line(0, 50, 100, 50, 'box'), B.text(0, 200, 200, 'note'), { t: 'pen', c: 0, w: 2, p: [0, 300, 50, 300, 50, 350] }]) b = B.add(b, s);
  const same = B.erase(b, 50, 25, 6);
  assert.equal(same, b, 'inside a box is not on it, and a miss is not a change');
  b = B.erase(b, 50, 3, 6); assert.deepEqual(b.shapes.map(s => s.t), ['box', 'text', 'pen']);
  b = B.erase(b, 100, 51, 6); assert.deepEqual(b.shapes.map(s => s.t), ['text', 'pen']);
  b = B.erase(b, 210, 210, 6); b = B.erase(b, 50, 330, 6);
  assert.equal(b.shapes.length, 0);
  assert.equal(B.undo(b).shapes.length, 1);
});

test('a drag of the eraser is one change to undo, however much it rubbed out', () => {
  let b = B.open();
  for (const y of [0, 20, 40]) b = B.add(b, line(0, y, 100, y));
  let left = b.shapes;
  for (const y of [0, 10, 20, 30, 40]) left = B.rub(left, 50, y, 4);
  const after = B.put(b, left);
  assert.deepEqual([after.shapes.length, B.undo(after).shapes.length], [0, 3]);
  assert.equal(B.put(b, B.rub(b.shapes, 500, 500, 4)), b);
});

test('the picture to send holds everything drawn, with a margin, and is never huge', () => {
  assert.equal(B.frame([]), null);
  const shapes = [line(100, 100, 300, 100), line(100, 100, 100, 200)];
  assert.deepEqual(B.bounds(shapes), { x: 99, y: 99, w: 202, h: 102 });
  assert.deepEqual(B.frame(shapes), { width: 500, height: 300, scale: 2, ox: -75, oy: -75 });
  const wide = B.frame([line(0, 0, 4000, 0)]);
  assert.equal(wide.width, 1600);
  assert.ok(wide.scale < 1);
});

test('a document from elsewhere is cleaned: unknown shapes go, colours and widths are ones this page has', () => {
  const doc = B.clean({ shapes: [{ t: 'pen', c: 99, w: -1, p: [1, 2, 3.14159, 4, 5] }, { t: 'star', p: [1, 2] }, { t: 'line', c: 1, w: 1, p: [1, 2, 3] }, { t: 'text', c: 2, x: 'a', y: 3, txt: 'hi' }, null] });
  assert.deepEqual(doc, { v: 1, shapes: [{ t: 'pen', c: 0, w: 0, p: [1, 2, 3.1, 4] }, { t: 'text', c: 2, s: 16, x: 0, y: 3, txt: 'hi' }] });
  assert.deepEqual(B.clean(undefined), { v: 1, shapes: [] });
  const b = B.add(B.open(doc), line(0, 0, 9, 9));
  assert.deepEqual(B.clean(B.doc(b)), B.doc(b), 'what the page saves reads back the same');
});
