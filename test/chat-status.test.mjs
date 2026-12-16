import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/chat-status.js';

const { busy, top, change } = globalThis.ChatStatus;

test('busy: the agent is working or waiting for an answer', () => {
  assert.deepEqual(['idle', 'running', 'needs-you', undefined].map(busy), [false, true, true, false]);
});

test('top: a folder shows its most urgent chat', () => {
  assert.equal(top([{ status: 'idle' }, { status: 'running' }, { status: 'needs-you' }]), 'needs-you');
  assert.equal(top([{ status: 'idle' }, { status: 'running' }]), 'running');
  assert.equal(top([{ status: 'idle' }]), undefined);
});

test('change: a run that ended by itself is finished', () => {
  assert.equal(change({ status: 'running' }, { status: 'idle', ended: 'done' }), 'finished');
  assert.equal(change({ status: 'running' }, { status: 'idle' }), 'finished'); // a terminal pi: the keeper never saw it end
});

test('change: a run that was stopped, or whose pi exited, is not news', () => {
  assert.equal(change({ status: 'running' }, { status: 'idle', ended: 'aborted' }), 'stopped');
  assert.equal(change({ status: 'running' }, { status: 'idle', ended: 'exited' }), 'stopped');
});

test('change: a question is news from any state; answering it is not', () => {
  assert.equal(change({ status: 'running' }, { status: 'needs-you' }), 'needs-you');
  assert.equal(change({ status: 'idle' }, { status: 'needs-you' }), 'needs-you');
  assert.equal(change({ status: 'needs-you' }, { status: 'running' }), null);
  assert.equal(change({ status: 'needs-you' }, { status: 'idle', ended: 'done' }), null);
});

test('change: nothing to say about a chat seen for the first time, or one that did not change', () => {
  assert.equal(change(undefined, { status: 'running' }), null);
  assert.equal(change({ status: 'idle' }, { status: 'idle', ended: 'done' }), null);
});
