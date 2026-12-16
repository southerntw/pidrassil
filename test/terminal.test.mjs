import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { startTerminal } from '../lib/terminal.mjs';
import { tmp } from './helpers.mjs';

const noPython = spawnSync('python3', ['-c', '']).status !== 0 && 'needs python3';
// resolves with the terminal's output once it contains `want`
const printed = (term, want) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error(`never printed ${want}: ${JSON.stringify(term.backlog)}`)), 5000);
  const fn = () => { if (term.backlog.includes(want)) { clearTimeout(t); term.subs.delete(fn); res(term.backlog); } };
  term.subs.add(fn); fn();
});
const exited = term => new Promise(res => { if (!term.alive) res({ code: term.code, error: term.error }); term.subs.add((type, d) => type === 'exit' && res(d)); });

test('a terminal runs a shell on a terminal of its own, in the folder, at the size asked for', { skip: noPython }, async t => {
  const dir = tmp(), term = startTerminal({ file: 'sh', cwd: dir }, { cols: 100, rows: 30 });
  t.after(() => term.kill());
  term.write('stty size; tty; pwd\n');
  const out = await printed(term, dir);
  assert.match(out, /30 100/);
  assert.match(out, /\/dev\/(pts\/|tty)/);
  term.resize(120, 40); term.write('stty size\n');
  await printed(term, '40 120');
  term.write('exit 4\n');
  assert.deepEqual(await exited(term), { code: 4, error: '' });
  assert.equal(term.alive, false);
});

test('the backlog keeps what was printed for a page that connects later; kill ends it', { skip: noPython }, async t => {
  const term = startTerminal({ file: 'sh', cwd: tmp() });
  t.after(() => term.kill());
  term.write('echo one-$((1+1))\n');
  await printed(term, 'one-2');
  term.kill();
  await exited(term);
  assert.match(term.backlog, /one-2/);
  term.write('ignored\n'); // a gone terminal takes no keys and does not throw
});

test('a machine without python says so', async () => {
  const term = startTerminal({ file: 'sh', cwd: tmp() }, { python: 'no-such-python-here' });
  assert.deepEqual(await exited(term), { code: null, error: 'The terminal needs no-such-python-here on this machine' });
});
