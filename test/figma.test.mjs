import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/figma.js';

const { parse, keyOf, is, label, embedUrl, add, remove } = globalThis.Figma;

test('a link to a Figma file is a design: its kind, file key, frame and name', () => {
  assert.deepEqual(parse('https://www.figma.com/design/BAZsTPbh6W1r66Bdo/Example-design-file?node-id=12-345&t=abc'),
    {kind: 'design', key: 'BAZsTPbh6W1r66Bdo', node: '12-345', name: 'Example design file'});
  assert.deepEqual(parse('https://www.figma.com/file/BAZsTPbh6W1r66Bdo/Old%20link'), {kind: 'design', key: 'BAZsTPbh6W1r66Bdo', node: '', name: 'Old link'}); // what links looked like before
  assert.equal(parse('https://www.figma.com/board/BAZsTPbh6W1r66Bdo/Jam').kind, 'board');
  assert.equal(parse('https://www.figma.com/proto/AZBcScMePxSpiX9j/Flow?node-id=2654%3A15').node, '2654-15');
  assert.equal(parse('  figma.com/design/BAZsTPbh6W1r66Bdo  ').key, 'BAZsTPbh6W1r66Bdo'); // pasted without the https
  assert.equal(parse('https://embed.figma.com/slides/BAZsTPbh6W1r66Bdo').kind, 'slides');
});

test('anything else is not a design', () => {
  for (const s of ['', 'hello', 'BAZsTPbh6W1r66Bdo', 'https://www.figma.com/', 'https://www.figma.com/community/file/123456789', 'https://figma.com.evil.example/design/BAZsTPbh6W1r66Bdo',
    'https://example.com/design/BAZsTPbh6W1r66Bdo', 'javascript://www.figma.com/design/BAZsTPbh6W1r66Bdo', 'https://www.figma.com/design/a"b/x'])
    assert.equal(parse(s), null, s);
  assert.equal(parse('https://www.figma.com/design/BAZsTPbh6W1r66Bdo/x?node-id="><script>').node, ''); // a frame id is only ever letters, digits and dashes
});

test('the frame shows the design alone: no footer, no page list, in the page\'s theme', () => {
  const u = new URL(embedUrl({kind: 'design', key: 'KEY123', node: '1-2', name: 'x'}, {theme: 'dark'}));
  assert.equal(u.origin + u.pathname, 'https://embed.figma.com/design/KEY123');
  assert.deepEqual(Object.fromEntries(u.searchParams), {'embed-host': 'pidrassil', footer: 'false', 'page-selector': 'false', 'node-id': '1-2', theme: 'dark'});
  const p = new URL(embedUrl({kind: 'proto', key: 'KEY123', node: ''}));
  assert.deepEqual(Object.fromEntries(p.searchParams), {'embed-host': 'pidrassil', footer: 'false'});
});

test('a design has a canvas key and a label; two frames of one file are two designs', () => {
  const a = parse('https://www.figma.com/design/KEY123/Shop-app'), b = parse('https://www.figma.com/design/KEY123/Shop-app?node-id=1-2');
  assert.equal(keyOf(a), 'figma:design/KEY123');
  assert.equal(keyOf(b), 'figma:design/KEY123/1-2');
  assert.ok(is(keyOf(a)) && !is('proj:figma.html') && !is(null));
  assert.equal(label(a), 'Shop app');
  assert.equal(label(parse('https://www.figma.com/board/KEY123')), 'Figma board');
});

test('a chat keeps each design once, and a closed one is gone', () => {
  const a = parse('https://www.figma.com/design/KEY123/Shop-app'), b = parse('https://www.figma.com/board/KEY456/Jam');
  const renamed = parse('https://www.figma.com/design/KEY123/Shop-app-v2');
  let list = add(add(add(undefined, a), b), renamed);
  assert.deepEqual(list.map(label), ['Jam', 'Shop app v2']);
  list = remove(list, keyOf(a));
  assert.deepEqual(list.map(keyOf), ['figma:board/KEY456']);
  list = add(list, a); // closing is not for ever: paste the link again and it is back
  assert.deepEqual(list.map(keyOf), ['figma:board/KEY456', 'figma:design/KEY123']);
  assert.deepEqual(remove(undefined, 'figma:x'), []);
});
