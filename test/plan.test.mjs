import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/plan.js';

const { of, read } = globalThis.Plan;
const user = id => ({id, k: 'user'});
const say = id => ({id, k: 'say'});
const plan = (id, a, more = {}) => ({id, k: 'tool', tool: 'plan', args: typeof a === 'string' ? a : JSON.stringify(a, null, 2), ...more});
const P1 = {goal: 'Fix the cards', now: 'Reading the session', steps: [{text: 'Find why', done: true}, {text: 'Fix it', done: false}, {text: 'Test it', done: false}]};

test('the latest plan of the working Run is on screen, with the step under way', () => {
  const later = {...P1, now: 'Testing', steps: P1.steps.map((s, i) => ({...s, done: i < 2}))};
  const items = [user('u1'), plan('t1', P1), say('s1'), {id: 't2', k: 'tool', tool: 'bash'}, plan('t3', later), {id: 't4', k: 'tool', tool: 'read'}];
  const p = of(items, {live: true});
  assert.deepEqual([p.goal, p.now, p.done, p.total], ['Fix the cards', 'Testing', 2, 3]);
  assert.deepEqual(p.steps.map(s => [s.text, s.done, s.now]), [['Find why', true, false], ['Fix it', true, false], ['Test it', false, true]]);
});

test('no plan when no Run works, or when this Run made none', () => {
  assert.equal(of([user('u1'), plan('t1', P1)], {live: false}), null); // the Run is over
  assert.equal(of([user('u1'), plan('t1', P1), user('u2'), say('s2')], {live: true}), null); // that plan was the last Run's
  assert.equal(of([], {live: true}), null);
});

test('a call that is not a plan is passed over for the one before it', () => {
  const items = [user('u1'), plan('t1', P1), plan('t2', '{"goal": "cut sh'), plan('t3', {goal: 'x'}), plan('t4', P1, {err: true})];
  assert.equal(of(items, {live: true}).now, 'Reading the session');
});

test('loose shapes the model may send still read as a plan', () => {
  assert.deepEqual(read({goal: ' G ', steps: ['a', {text: 'b', done: 'yes'}, {done: true}]}).steps.map(s => [s.text, s.done, s.now]), [['a', false, true], ['b', false, false]]);
  assert.equal(read({goal: '', steps: []}), null);
  assert.equal(read('not json'), null);
  assert.equal(read({goal: 'Only a goal', steps: []}).total, 0);
});
