import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/trace.js';

const { runs, totals, rows, calls, context } = globalThis.Trace;
const use = (o = {}) => ({ in: 1000, out: 50, cache: 800, cw: 100, cost: 0.01, ms: 2000, model: 'm-1', ...o });
const user = (id, txt = 'go') => ({ id, k: 'user', txt });
const say = (id, at, u) => ({ id, k: 'say', txt: 'text', at, use: u });
const tool = (id, at, u, o = {}) => ({ id, k: 'tool', tool: 'bash', arg: 'ls', at, use: u, ...o });

test('a run is what pi did for a message of yours: its model calls, each with the tools it called', () => {
  const items = [user('u1', 'list'), say('a2:0', 1000, use()), tool('c1', 1000, undefined, { ms: 500, end: 3600 }), tool('c2', 1000, undefined, { ms: 100, end: 3800, err: true }),
    say('a5:0', 4000, use({ ms: 1000 })), user('u6'), say('a7:0', 9000, use())];
  const rs = runs(items);
  assert.deepEqual(rs.map(r => [r.id, r.txt, r.calls.length, r.tools, r.errors]), [['u1', 'list', 2, 2, 1], ['u6', 'go', 1, 0, 0]]);
  const [a, b] = rs[0].calls;
  assert.deepEqual([a.id, a.at, a.end, a.ms, a.model, a.tools.map(t => [t.id, t.at, t.end, t.ms, t.err])], ['a2:0', 1000, 3000, 2000, 'm-1', [['c1', 3100, 3600, 500, false], ['c2', 3700, 3800, 100, true]]]);
  assert.deepEqual([b.id, b.at, b.end], ['a5:0', 4000, 5000]);
  assert.deepEqual([rs[0].at, rs[0].end, rs[0].ms, rs[0].in, rs[0].cache, +rs[0].cost.toFixed(2)], [1000, 5000, 4000, 2000, 1600, 0.02]);
});

test('the totals add up every run, and say how much of what was sent came from the cache', () => {
  const t = totals(runs([user('u1'), tool('c1', 10, use(), { nested: [{ tool: 'read', ms: 5 }, { tool: 'grep', ms: 5, err: true }] }), say('a3:0', 20, use()), user('u4'), say('a5:0', 30, use({ cache: 0 }))]));
  assert.deepEqual([t.runs, t.calls, t.tools, t.errors, t.in, t.out, t.cache, +t.cost.toFixed(2)], [2, 3, 3, 1, 3000, 150, 1600, 0.03]);
  assert.equal(+t.hit.toFixed(3), 0.533);
});

test('a reply that is still streaming is a call that has not said what it used, and counts for nothing yet', () => {
  const items = [user('u1'), say('a2:0', 1000, use()), tool('c1', 1000, undefined, { ms: 10, end: 3100 }), { id: 'a4:0', k: 'say', txt: 'so' }, { id: 'c2', k: 'tool', tool: 'read', run: true }];
  const [r] = runs(items);
  assert.deepEqual(r.calls.map(c => [c.id, c.pending, c.tools.length]), [['a2:0', false, 1], ['a4:0', true, 1]]);
  assert.equal(totals([r]).calls, 1);
  assert.deepEqual(calls([r]).map(c => c.id), ['a2:0']);
});

test('without the times pi gives now, a call lasts until its first tool or the next call', () => {
  const old = o => ({ in: 10, out: 1, cache: 0, cost: 0, ...o }); // a session file from before pi said how long things took
  const [r] = runs([user('u1'), tool('c1', 1000, old(), { end: 1500 }), say('a3:0', 2000, old())]);
  assert.deepEqual(r.calls.map(c => [c.at, c.end, c.ms]), [[1000, 2000, 1000], [2000, 2000, null]]);
  assert.deepEqual([r.at, r.end], [1000, 2000]);
});

test('notes, shell commands and a chat with no reply yet are not runs', () => {
  assert.deepEqual(runs([user('u1'), { id: 'n1', k: 'note', txt: 'Context compacted' }, { id: 'b1', k: 'shell', cmd: 'ls' }]), []);
  const [r] = runs([user('u1'), { id: 'a2:x', k: 'note', txt: 'Stopped', bad: true, at: 5, use: use() }]);
  assert.deepEqual([r.calls.length, r.errors], [1, 1]);
});

test('the rows of a run place each call and tool on the run\'s span', () => {
  const [r] = runs([user('u1'), say('a2:0', 1000, use()), tool('c1', 1000, undefined, { ms: 1000, end: 4000, nested: [{ tool: 'read', arg: 'a.js', ms: 400 }, { tool: 'grep', ms: 600 }] }), say('a4:0', 4000, use({ ms: 1000 }))]);
  const rs = rows(r).map(x => [x.kind, x.label, +x.from.toFixed(2), +x.to.toFixed(2)]);
  assert.deepEqual(rs, [['call', 'm-1', 0, 0.5], ['tool', 'bash', 0.5, 0.75], ['nested', 'read', 0.5, 0.6], ['nested', 'grep', 0.6, 0.75], ['call', 'm-1', 0.75, 1]]);
});

test('the context of the next request: its parts and how full the window is', () => {
  const c = context({ system: 2000, tools: 1000, user: 500, assistant: 500, results: 1000, summary: 0 }, 20000);
  assert.deepEqual(c.parts.map(p => [p.key, p.tokens, p.share]), [['system', 2000, 0.4], ['tools', 1000, 0.2], ['user', 500, 0.1], ['assistant', 500, 0.1], ['results', 1000, 0.2]]);
  assert.deepEqual([c.total, c.of, c.full], [5000, 20000, 0.25]);
  assert.ok(context({ summary: 10, user: 10 }).parts.some(p => p.key === 'summary'), 'a compacted chat has a summary part');
  assert.equal(context(undefined).total, 0);
});
