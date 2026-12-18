import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPi, oneShot } from '../lib/pi-process.mjs';
import { tmp } from './helpers.mjs';

const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bin/fake-pi.mjs');
const start = () => { const dir = tmp(); process.env.PI_CODING_AGENT_SESSION_DIR = dir; return startPi({ bin, cwd: dir }); };

test('send resolves with pi\'s answer and rejects when pi refuses', async () => {
  const pi = start();
  assert.equal((await pi.send({ type: 'get_state' })).model.id, 'fake-1');
  await assert.rejects(pi.send({ type: 'no_such_thing' }), /does not know no_such_thing/);
  await pi.close();
});

test('everything that is not an answer arrives as an event, in order', async () => {
  const pi = start(), seen = [];
  const settled = new Promise(r => { pi.onEvent = e => { seen.push(e.type); if (e.type === 'agent_settled') r(); }; });
  await pi.send({ type: 'prompt', message: 'hi' });
  await settled;
  assert.deepEqual(seen, ['agent_start', 'message_start', 'message_end', 'message_start', 'message_update', 'message_update', 'message_update', 'message_end', 'agent_settled']);
  await pi.close();
});

test('close ends pi; onExit fires once and later sends are refused', async () => {
  const pi = start(); let exits = 0;
  pi.onExit = () => { exits++; };
  await pi.send({ type: 'get_state' });
  await pi.close(); await pi.close();
  assert.equal(exits, 1);
  assert.equal(pi.alive, false);
  await assert.rejects(pi.send({ type: 'get_state' }), /pi exited/);
});

test('a pi that dies takes its unanswered commands with it', async () => {
  const pi = start();
  await pi.send({ type: 'get_state' });
  const waiting = assert.rejects(pi.send({ type: 'hang' }), /pi exited/);
  pi.kill();
  await waiting;
});

test('extensions are given to pi with -e, after the rpc mode', () => {
  const seen = [], spawn = (bin, args) => { seen.push(args); const fake = { on() {}, stdout: { on() {} }, stderr: { on() {} }, stdin: { write() {}, end() {}, on() {} } }; return fake; };
  startPi({ bin: 'pi', cwd: '/', extensions: ['/x/plan.mjs'], spawn });
  startPi({ bin: 'pi', cwd: '/', sessionFile: '/s.jsonl', spawn });
  assert.deepEqual(seen, [['--mode', 'rpc', '-e', '/x/plan.mjs'], ['--mode', 'rpc', '--session', '/s.jsonl']]);
});

test('a pi that cannot start reports the error and counts as gone', async () => {
  const pi = startPi({ bin: '/no/such/pi', cwd: tmp() });
  const err = await new Promise(r => { pi.onError = r; });
  assert.match(err.message, /ENOENT/);
  await pi.close();
  assert.equal(pi.alive, false);
  assert.match(pi.stderr, /ENOENT/); // so "could not start" messages can say why
});

test('oneShot returns what a bare pi printed', async () => {
  assert.equal((await oneShot({ bin, system: 's', ask: 'a', input: 'transcript' })).trim(), 'A Fake Title');
});
