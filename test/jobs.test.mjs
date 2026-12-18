import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/jobs.js';

const { span, state, title, strip } = globalThis.Jobs;
const T = 1_000_000;
const job = (id, more = {}) => ({ id, name: '', cmd: 'npm test', at: T, ...more });

test('a length of time, as the strip writes it', () => {
  assert.deepEqual([0, 41_000, 252_000, 3_600_000, 25_320_000, 183_600_000].map(span), ['0s', '41s', '4m 12s', '1h 00m', '7h 02m', '2d 3h']);
  assert.equal(span(-800), '0s'); // this device's clock is behind the keeper's
});

test('how a job stands: running, done, failed or stopped', () => {
  assert.deepEqual(state(job('bg1')), { kind: 'running', label: '' });
  assert.deepEqual(state(job('bg1', { end: T + 1, how: 'exited', code: 0 })), { kind: 'done', label: 'exit 0' });
  assert.deepEqual(state(job('bg1', { end: T + 1, how: 'exited', code: 137 })), { kind: 'failed', label: 'exit 137' });
  assert.deepEqual(state(job('bg1', { end: T + 1, how: 'killed' })), { kind: 'stopped', label: 'stopped' });
  assert.deepEqual(state(job('bg1', { end: T + 1, how: 'failed' })), { kind: 'failed', label: 'failed' });
});

test('a job is called what pi named it, or else by its command\'s first line', () => {
  assert.equal(title(job('bg1', { name: ' unit tests ' })), 'unit tests');
  assert.equal(title(job('bg1', { cmd: 'cd app && npm test\n# all of them' })), 'cd app && npm test');
  assert.equal(title({ id: 'bg1' }), 'bg1');
});

test('no jobs, no strip', () => {
  assert.equal(strip([], { now: T }), null);
  assert.equal(strip(undefined, { now: T }), null); // a keeper from before jobs were sent
});

test('the strip: a row per job, with how long it has run and what it printed last', () => {
  const s = strip([job('bg1', { name: 'tests' }), job('bg2', { cmd: 'make', at: T - 60_000, end: T - 10_000, how: 'exited', code: 2 })], { now: T + 41_000, last: { bg1: 'ok 3/20' }, open: 'bg2' });
  assert.deepEqual(s.rows.map(r => [r.id, r.title, r.kind, r.label, r.time, r.last]), [['bg1', 'tests', 'running', '', '41s', 'ok 3/20'], ['bg2', 'make', 'failed', 'exit 2', '50s', '']]);
  assert.deepEqual([s.head, s.running, s.lead.id, s.open.id], ['1 job running', 1, 'bg1', 'bg2']);
});

test('folded, the strip shows a job that runs, or else the one that ended last', () => {
  const over = (id, end) => job(id, { end, how: 'exited', code: 0 });
  assert.deepEqual((({ head, lead }) => [head, lead.id])(strip([job('bg1'), over('bg2', T + 5), job('bg3')], { now: T })), ['2 jobs running', 'bg3']);
  assert.deepEqual((({ head, lead }) => [head, lead.id])(strip([over('bg1', T + 9), over('bg2', T + 5)], { now: T })), ['Jobs done', 'bg1']);
  assert.equal(strip([over('bg1', T + 9)], { now: T }).head, 'Job done');
});

test('the job you opened is forgotten once it is gone', () => {
  assert.equal(strip([job('bg2')], { now: T, open: 'bg1' }).open, null);
});
