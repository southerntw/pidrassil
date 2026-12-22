import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRestart } from '../lib/restart.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restart-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const script = (name, code) => { const f = path.join(dir, name); fs.writeFileSync(f, code); return f; };
const make = (o = {}) => {
  let exits = 0;
  const r = createRestart({ entry: script('ok.mjs', 'process.exit(process.env.PIDRASSIL_CHECK ? 0 : 1)'), supervised: true, chats: () => [], exit: () => exits++, ...o });
  return { r, exits: () => exits };
};
const later = () => new Promise(res => setTimeout(res, 300));

test('exits once the code on disk is seen to start', async () => {
  const { r, exits } = make();
  await Promise.all([r.restart(), r.restart()]);
  await later();
  assert.equal(exits(), 1);
});

test('stays up when the new code does not start, and can be asked again', async () => {
  const entry = script('broken.mjs', 'const =');
  const { r, exits } = make({ entry });
  await assert.rejects(r.restart(), e => e.code === 409 && /SyntaxError/.test(e.message));
  fs.writeFileSync(entry, '');
  await r.restart(); await later();
  assert.equal(exits(), 1);
});

test('stays up when the new code hangs, or nothing would start it again', async () => {
  const hung = make({ entry: script('hang.mjs', 'setInterval(() => {}, 1000)'), timeout: 300 });
  await assert.rejects(hung.r.restart(), /did not start in time/);
  const alone = make({ supervised: false });
  await assert.rejects(alone.r.restart(), e => e.code === 409);
  assert.equal(alone.r.info().can, false);
  await later();
  assert.equal(hung.exits() + alone.exits(), 0);
});

test('says what a restart would end', () => {
  const chat = o => ({ status: 'idle', jobs: new Map(), ...o });
  assert.match(make().r.info().warning, /Nothing is running/);
  const chats = () => [chat({ status: 'running', term: { alive: true } }), chat({ status: 'needs-you' }), chat({ jobs: new Map([['bg1', {}]]) }), chat({ term: { alive: false } })];
  assert.match(make({ chats }).r.info().warning, /ends 2 working chats, 1 Background job, 1 terminal\./);
});
