import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/reply-details.js';

const { lines, parts, title } = globalThis.ReplyDetails;
const use = (cost = 0.01) => ({ in: 1000, out: 50, cache: 800, cost });
const user = id => ({ id, k: 'user', txt: 'go' });
const say = (id, at, u) => ({ id, k: 'say', txt: 'text', at, use: u });
const tool = (id, at, u) => ({ id, k: 'tool', tool: 'bash', at, use: u });
const sums = m => [...m].map(([id, l]) => [id, l.calls, l.at, +l.cost.toFixed(2)]);

test('one line for all pi did for a message, below the last of it', () => {
  const items = [user('u1'), say('a2:0', 10, use()), tool('c1', 10), tool('c2', 20, use()), say('a4:0', 30, use()), tool('c3', 30), say('a6:0', 40, use())];
  assert.deepEqual(sums(lines(items)), [['a6:0', 4, 40, 0.04]]);
  const l = lines(items).get('a6:0');
  assert.deepEqual([l.in, l.out, l.cache], [4000, 200, 3200]);
});

test('each message of yours starts a new line, and the lines on screen add up to what the branch cost', () => {
  const items = [user('u1'), tool('c1', 10, use(0.1)), say('a3:0', 20, use(0.2)), user('u4'), say('a5:0', 30, use(0.3)), tool('c2', 30), say('a7:0', 40, use(0.4))];
  assert.deepEqual(sums(lines(items)), [['a3:0', 2, 20, 0.3], ['a7:0', 2, 40, 0.7]]);
});

test('a run that ended on a tool call, or was stopped before pi said anything, has its line there', () => {
  const stopped = { id: 'a5:x', k: 'note', bad: true, txt: 'Stopped', at: 30, use: use() };
  const items = [user('u1'), say('a2:0', 10, use()), tool('c1', 10), tool('c2', 20, use()), user('u4'), stopped, user('u6'), say('a7:0', 40, use())];
  assert.deepEqual(sums(lines(items)), [['c2', 2, 20, 0.02], ['a5:x', 1, 30, 0.01], ['a7:0', 1, 40, 0.01]]);
});

test('the run under way has no line yet', () => {
  const items = [user('u1'), say('a2:0', 10, use()), user('u3'), tool('c1', 20, use()), { id: 'a5:0', k: 'say', txt: 'so f' }];
  assert.deepEqual(sums(lines(items, { live: true })), [['a2:0', 1, 10, 0.01]]);
  assert.deepEqual(sums(lines(items)), [['a2:0', 1, 10, 0.01], ['c1', 1, 20, 0.01]]);
});

test('a keeper that does not say what pi used gives no lines', () => {
  assert.equal(lines([user('u1'), { id: 'a2:0', k: 'say', txt: 'hi' }, { id: 'c1', k: 'tool' }]).size, 0);
});

test('a line shows only what the settings ask for', () => {
  const line = { at: 5, in: 120228, out: 390, cache: 110787, cost: 0.128, calls: 2 }, clock = t => 'T' + t;
  assert.deepEqual(parts(line, { time: true, tokens: true, cost: true }, clock), ['T5', '120k in', '390 out', '$0.13']);
  assert.deepEqual(parts(line, { time: true }, clock), ['T5']);
  assert.deepEqual(parts(line, { cost: true }, clock), ['$0.13']);
  assert.deepEqual(parts(line, {}, clock), []);
  assert.match(title(line), /2 model calls.*111k of the tokens in came from the cache/);
});
