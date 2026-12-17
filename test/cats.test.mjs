import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/cats.js';

const Cats = globalThis.Cats;

test('a chat always gets the same cat, and chats between them get all ten', () => {
  assert.equal(Cats.ALL.length, 10);
  assert.equal(Cats.of('2f6b3a-chat'), Cats.of('2f6b3a-chat'));
  const seen = new Set(Array.from({length: 400}, (_, i) => Cats.of('chat-' + i).name));
  assert.equal(seen.size, 10);
});

test('the tree\'s lines and the cat\'s own take turns', () => {
  const domino = Cats.ALL.find(c => c.name === 'Domino');
  const lines = [0, 1, 2, 3].map(n => Cats.line(domino, n));
  assert.deepEqual(lines, [Cats.WHIMSY[0], domino.lines[0], Cats.WHIMSY[1], domino.lines[1]]);
  assert.equal(Cats.line(domino, 2 * Cats.WHIMSY.length), Cats.WHIMSY[0]); // wraps around
});

test('the frame follows the clock, so a redraw does not restart a cat', () => {
  const cat = Cats.ALL[0];
  assert.equal(Cats.frameAt(cat, 0), 0);
  assert.equal(Cats.frameAt(cat, cat.ms * 1.5), 1);
  assert.equal(Cats.frameAt(cat, cat.ms * cat.frames.length), 0);
});

test('every frame of every cat shows the cat, and the outline is light on the dark theme', () => {
  for (const cat of Cats.ALL) cat.frames.forEach((_, i) => {
    const px = Cats.pixels(cat, i);
    assert.equal(px.length, Cats.H); assert.ok(px.every(r => r.length === Cats.W));
    assert.ok(px.flat().includes(cat.pal.a), `${cat.name} frame ${i} has no cat`);
  });
  const soot = Cats.ALL.find(c => c.name === 'Soot');
  const ink = theme => Cats.pixels(soot, 0, theme).flat().filter(Boolean);
  const outline = theme => ink(theme).filter(c => !Object.values(soot.pal).includes(c));
  assert.notDeepEqual(new Set(outline('light')), new Set(outline('dark')));
});
