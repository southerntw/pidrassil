import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/pending.js';

const { add, ack, drop, settle, label, GRACE } = globalThis.Pending;

test('a message sent to an idle agent is pending until its user item shows up', () => {
  const { list, p } = add([], { text: 'hi', users: 2 });
  assert.equal(p.into, 'chat');
  assert.deepEqual(settle(list, 2), list);
  assert.deepEqual(settle(ack(list, p.id, 1000), 2, 1500).map(x => x.id), [p.id], 'taken, but its item is not here yet');
  assert.deepEqual(settle(list, 3), []);
});

test('two quick sends: the first item to arrive is the first message', () => {
  let { list, p: a } = add([], { text: 'a', users: 1 });
  const r = add(list, { text: 'b', users: 1 }); list = r.list;
  assert.deepEqual(settle(list, 2).map(x => x.text), ['b']);
  assert.deepEqual(settle(list, 3), []);
  assert.equal(a.after, 1);
});

test('a message sent while the agent works is pending until the keeper takes it into the queue', () => {
  const { list, p } = add([], { text: 'next', busy: true, users: 4 });
  assert.equal(p.into, 'queue');
  assert.equal(settle(list, 4).length, 1);
  assert.deepEqual(settle(ack(list, p.id), 4), []);
});

test('a queued message does not hold back a later one sent to the chat', () => {
  let { list } = add([], { text: 'q', busy: true, users: 1 });
  const { list: l2, p } = add(list, { text: 'c', users: 1 });
  assert.equal(p.after, 1);
  assert.deepEqual(settle(l2, 2).map(x => x.text), ['q']);
});

test('a message taken that never becomes an item stops being pending after a grace period', () => {
  const { list, p } = add([], { text: '/reload', users: 0 }), taken = ack(list, p.id, 1000);
  assert.equal(settle(taken, 0, 1000 + GRACE - 1).length, 1);
  assert.deepEqual(settle(taken, 0, 1000 + GRACE), []);
});

test('a refused message is dropped', () => {
  const { list, p } = add([], { text: 'x' });
  assert.deepEqual(drop(list, p.id), []);
});

test('label: starting pi when the chat has no pi process yet', () => {
  const { p } = add([], { text: 'x' }), { p: q } = add([], { text: 'y', busy: true });
  assert.equal(label(p, false), 'starting pi…');
  assert.equal(label(p, true), 'sending…');
  assert.equal(label(q, false), 'sending…');
  assert.equal(label({ ...p, acked: 1 }, true), 'sent');
});
