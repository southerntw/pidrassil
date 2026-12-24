import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/chat-status.js';

const { busy, top, place, byUrgency, change, watcher } = globalThis.ChatStatus;

test('busy: the agent is working or waiting for an answer', () => {
  assert.deepEqual(['idle', 'running', 'needs-you', undefined].map(busy), [false, true, true, false]);
});

test('top: a folder shows its most urgent chat', () => {
  assert.equal(top([{ status: 'idle' }, { status: 'running' }, { status: 'needs-you' }]), 'needs-you');
  assert.equal(top([{ status: 'idle' }, { status: 'running' }]), 'running');
  assert.equal(top([{ status: 'idle' }]), undefined);
});

test('place: a busy chat is in the Running group, unless it is pinned or the group is off', () => {
  for (const setting of ['below', 'above']) {
    assert.equal(place('running', false, setting), 'running');
    assert.equal(place('needs-you', false, setting), 'running');
    assert.equal(place('idle', false, setting), 'folder');
    assert.equal(place('running', true, setting), 'pinned');
  }
  assert.equal(place('running', false, 'off'), 'folder');
  assert.equal(place('running', true, 'off'), 'pinned');
});

test('byUrgency: chats that need you first, then by title whatever their last activity', () => {
  const chats = [{ title: 'b', status: 'running', mtime: 9 }, { title: 'c', status: 'needs-you', mtime: 1 }, { title: 'a', status: 'running', mtime: 2 }];
  assert.deepEqual(chats.sort(byUrgency).map(c => c.title), ['c', 'a', 'b']);
});

test('change: a run that ended by itself is finished', () => {
  assert.equal(change({ status: 'running' }, { status: 'idle', ended: 'done' }), 'finished');
});

test('change: a guessed status is not news, since the keeper did not see that run', () => {
  // another pi writing the session file: a long tool call looks the same as the end of its run
  assert.equal(change({ status: 'running', guessed: true }, { status: 'idle', guessed: true }), null);
  assert.equal(change({ status: 'running', guessed: true }, { status: 'idle', ended: 'done' }), null);
  assert.equal(change({ status: 'running' }, { status: 'idle', guessed: true }), null);
  // a chat the keeper retired, then picked up again
  assert.equal(change({ status: 'idle', guessed: true }, { status: 'needs-you' }), 'needs-you');
});

test('change: a run that was stopped, or whose pi exited, is not news', () => {
  assert.equal(change({ status: 'running' }, { status: 'idle', ended: 'aborted' }), 'stopped');
  assert.equal(change({ status: 'running' }, { status: 'idle', ended: 'exited' }), 'stopped');
});

test('change: a run that ended to wait for its background job is not finished yet', () => {
  assert.equal(change({ status: 'running' }, { status: 'idle', ended: 'waiting' }), 'waiting');
});

test('change: a question is news from any state; answering it is not', () => {
  assert.equal(change({ status: 'running' }, { status: 'needs-you' }), 'needs-you');
  assert.equal(change({ status: 'idle' }, { status: 'needs-you' }), 'needs-you');
  assert.equal(change({ status: 'needs-you' }, { status: 'running' }), null);
  assert.equal(change({ status: 'needs-you' }, { status: 'idle', ended: 'done' }), null);
});

test('watcher: the first look and unchanged chats are not news; a change is', () => {
  const look = watcher(), news = (chats, at) => look(chats, at).map(x => [x.chat.key, x.news]);
  assert.deepEqual(news([{ key: 'a', status: 'running' }, { key: 'b', status: 'running' }], 0), []);
  assert.deepEqual(news([{ key: 'a', status: 'idle', ended: 'done' }, { key: 'b', status: 'running' }], 5000), [['a', 'finished']]);
  assert.deepEqual(news([{ key: 'a', status: 'idle', ended: 'done' }, { key: 'b', status: 'needs-you' }], 10000), [['b', 'needs-you']]);
});

test('watcher: a chat that could not be read is forgotten, and says nothing when it comes back', () => {
  const look = watcher();
  look([{ key: 'a', status: 'running' }], 0);
  look([], 5000); // its machine did not answer
  assert.deepEqual(look([{ key: 'a', status: 'idle', ended: 'done' }], 10000), []);
});

test('watcher: a look long after the one before only takes note', () => {
  const look = watcher(60000);
  look([{ key: 'a', status: 'running' }], 0);
  assert.deepEqual(look([{ key: 'a', status: 'idle', ended: 'done' }], 5 * 3600e3), []); // the computer slept
  assert.deepEqual(look([{ key: 'a', status: 'needs-you' }], 5 * 3600e3 + 5000).map(x => x.news), ['needs-you']);
});

test('change: nothing to say about a chat seen for the first time, or one that did not change', () => {
  assert.equal(change(undefined, { status: 'running' }), null);
  assert.equal(change({ status: 'idle' }, { status: 'idle', ended: 'done' }), null);
});
