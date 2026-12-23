import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/subagents.js';

const { is, card, row } = globalThis.Subagents;
const agent = (status, more = {}) => ({ agent: 'scout', task: 'count files\nin agents', status, model: 'claude-haiku-4-5', turns: 2, use: { in: 100, out: 10, cost: 0.004 }, calls: [], ...more });
const call = (sub, more = {}) => ({ id: 'c1', k: 'tool', tool: 'subagent', run: false, done: true, sub, ...more });

test('only a subagent tool call is a Subagent card', () => {
  assert.equal(is(call()), true);
  assert.equal(is({ k: 'tool', tool: 'bash' }), false);
  assert.equal(is({ k: 'say', tool: 'subagent' }), false);
});

test('before pi reports on it, the card says it is starting', () => {
  assert.deepEqual(card({ k: 'tool', tool: 'subagent', run: true }), { kind: 'running', title: 'Subagent', sub: 'Starting…', rows: [] });
});

test('a running Subagent shows its last tool call; a waiting one nothing yet', () => {
  const c = card(call({ mode: 'parallel', agents: [agent('running', { calls: [{ tool: 'ls', arg: 'a' }, { tool: 'bash', arg: 'wc -l' }] }), agent('pending', { turns: 0, use: {} })] }, { run: true, done: false }));
  assert.deepEqual([c.kind, c.title, c.sub], ['running', '2 subagents in parallel', '0 of 2 done · 2 turns · <$0.01']);
  assert.deepEqual(c.rows.map(r => [r.state, r.task, r.line, r.meta]), [['running', 'count files', 'bash wc -l', '2 turns · claude-haiku-4-5 · <$0.01'], ['waiting', 'count files', '', 'claude-haiku-4-5']]);
});

test('a finished call: done says what each said first, a failure why', () => {
  const ok = card(call({ mode: 'single', agents: [agent('completed', { said: '**4 files**\nplanner…', use: { cost: 0.0123 } })] }));
  assert.deepEqual([ok.kind, ok.title, ok.sub, ok.rows[0].line], ['done', 'scout', 'Done · 2 turns · $0.01', '4 files']);
  const chain = card(call({ mode: 'chain', agents: [agent('completed', { said: 'found it' }), agent('failed', { agent: 'planner', err: 'Model not found\nmore' })] }, { err: true }));
  assert.deepEqual([chain.kind, chain.title, chain.sub], ['failed', 'Chain: scout → planner', '1/2 done · 4 turns · <$0.01']);
  assert.deepEqual(chain.rows.map(r => r.line), ['found it', 'Model not found']);
  assert.equal(row(agent('aborted')).line, 'Stopped');
  assert.equal(card(call({ mode: 'single', agents: [agent('aborted')] })).kind, 'stopped');
});

test('what a Subagent said is one line of plain text when folded', () => {
  const line = said => row(agent('completed', { said })).line;
  assert.deepEqual(['## Found `read` in [tools](src/tools.ts)', '- **3 files** in `a/`', 'plain'].map(line), ['Found read in tools', '3 files in a/', 'plain']);
});
