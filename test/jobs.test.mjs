import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/jobs.js';

const { span, title, strip, card } = globalThis.Jobs;
const T = 1_000_000;
const job = (id, more = {}) => ({ id, name: '', cmd: 'npm test', at: T, ...more });

test('a length of time, as the strip writes it', () => {
  assert.deepEqual([0, 41_000, 252_000, 3_600_000, 25_320_000, 183_600_000].map(span), ['0s', '41s', '4m 12s', '1h 00m', '7h 02m', '2d 3h']);
  assert.equal(span(-800), '0s'); // this device's clock is behind the keeper's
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

test('the strip: a row per job that runs, with how long it has run and what it printed last', () => {
  const s = strip([job('bg1', { name: 'tests' }), job('bg2', { cmd: 'make', at: T - 60_000 })], { now: T + 41_000, last: { bg1: 'ok 3/20' }, open: 'bg2' });
  assert.deepEqual(s.rows.map(r => [r.id, r.title, r.time, r.last]), [['bg1', 'tests', '41s', 'ok 3/20'], ['bg2', 'make', '1m 41s', '']]);
  assert.deepEqual([s.head, s.lead.id, s.open.id], ['2 jobs running', 'bg2', 'bg2']);
  assert.equal(strip([job('bg1')], { now: T }).head, '1 job running');
});

test('a job that is over is not in the strip: it is a Job card', () => {
  assert.equal(strip([job('bg1', { end: T + 5 })], { now: T }), null); // from a keeper that still sent them
});

test('the job you opened is forgotten once it is gone', () => {
  assert.equal(strip([job('bg2')], { now: T, open: 'bg1' }).open, null);
});

test('a Job card: how the job ended, and the line under its title', () => {
  const it = more => ({ k: 'job', job: 'bg2', name: 'android build', cmd: './gradlew assemble', how: 'exited', code: 0, time: '6s', last: 'BUILD OK', ...more });
  assert.deepEqual(card(it()), { kind: 'done', title: 'android build', sub: 'bg2 · Exit 0 · 6s · BUILD OK' });
  assert.deepEqual(card(it({ code: 1, last: 'BUILD FAILED' })), { kind: 'failed', title: 'android build', sub: 'bg2 · Exit 1 · 6s · BUILD FAILED' });
  assert.deepEqual(card(it({ how: 'killed', code: undefined, last: '' })), { kind: 'stopped', title: 'android build', sub: 'bg2 · Stopped · 6s' });
  assert.deepEqual(card(it({ how: 'failed', code: undefined, time: '', name: '' })), { kind: 'failed', title: './gradlew assemble', sub: 'bg2 · Failed · BUILD OK' });
});
