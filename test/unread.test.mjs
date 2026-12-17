import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/unread.js';

const { mark, since } = globalThis.Unread;
const it = (id, k = 'say') => ({ id, k });
const before = [it('u1', 'user'), it('a2:0'), it('call-1', 'tool')];

test('what you have seen of a chat is its last item; a note from the keeper is not something to have seen', () => {
  assert.equal(mark(before), 'call-1');
  assert.equal(mark([...before, it('n1', 'note')]), 'call-1');
  assert.equal(mark([]), null);
});

test('the line goes before the first item after what you saw', () => {
  const now = [...before, it('a3:0'), it('call-2', 'tool'), it('u4', 'user')];
  assert.equal(since(now, 'call-1'), 'a3:0');
  assert.equal(since(now, 'u4'), null); // seen it all
  assert.equal(since([...before, it('n1', 'note'), it('a3:0')], 'call-1'), 'a3:0'); // notes are not news
  assert.equal(since([...before, it('n1', 'note')], 'call-1'), null);
});

test('no line for a chat never opened here, or when what you saw is gone (another branch is on screen)', () => {
  assert.equal(since(before, null), null);
  assert.equal(since(before, 'a9:0'), null);
});
