import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createPiPackages, sourceOf } from '../lib/pi-packages.mjs';
import { switchPart, partName, packageName, aboutOf } from '../pi-extensions/package-rules.mjs';
import { tmp } from './helpers.mjs';

// a pi with packages in memory; `line` is what its settings say about each
function fakePackages(lines) {
  const pi = {
    lines, commands: [], asked: [],
    async ask(q) {
      pi.asked.push(q);
      if (q.op === 'list') return { dir: pi.dir, packages: Object.keys(lines).map(source => ({ source, on: lines[source] !== 'off' })), own: [] };
      const entry = lines[q.source]; lines[q.source] = q.on ? q.entry || q.source : 'off';
      return { entry };
    },
    async command(args) { pi.commands.push(args); if (args[0] === 'install') lines[args[1]] = args[1]; if (args[0] === 'remove') delete lines[args[1]]; },
  };
  return pi;
}

test('a source is what pi can install, also pasted with the command around it', () => {
  assert.equal(sourceOf(' npm:@me/tools@1.0 '), 'npm:@me/tools@1.0');
  assert.equal(sourceOf('pi install git:github.com/me/tools'), 'git:github.com/me/tools');
  assert.equal(sourceOf('https://github.com/me/tools'), 'https://github.com/me/tools');
  assert.equal(sourceOf('~/tools'), '~/tools');
  for (const no of ['', 'tools', '--local', '-l', 'npm:', 'npm:a --local', 'npm:-g', './tools']) assert.throws(() => sourceOf(no), /Start with npm:/, no);
});

test('installing and removing go to pi, and answer with the list after it', async () => {
  const pi = fakePackages({}), p = createPiPackages({ pi, file: path.join(tmp(), 'off.json') });
  assert.deepEqual((await p.change({ install: 'npm:a' })).packages.map(x => x.source), ['npm:a']);
  assert.deepEqual((await p.change({ remove: 'npm:a' })).packages, []);
  assert.deepEqual(pi.commands, [['install', 'npm:a'], ['remove', 'npm:a']]);
});

test('only an installed package can be updated or removed, so no other word reaches pi', async () => {
  const pi = fakePackages({ 'npm:a': 'npm:a' }), p = createPiPackages({ pi, file: path.join(tmp(), 'off.json') });
  await assert.rejects(p.change({ update: 'self' }), /not installed/);
  await assert.rejects(p.change({ remove: '--all' }), /not installed/);
  await assert.rejects(p.change({}), /Nothing to change/);
  assert.deepEqual(pi.commands, []);
});

test('a package that is a folder here goes to pi by its full path', async () => {
  const pi = fakePackages({ '../tools': '../tools' }), ask = pi.ask, p = createPiPackages({ pi, file: '' });
  pi.ask = async q => { const r = await ask(q); r.packages?.forEach(x => { x.folder = '/home/me/tools'; }); return r; };
  await p.change({ remove: '../tools' });
  assert.deepEqual(pi.commands, [['remove', '/home/me/tools']]);
});

test('a package switched off and on again has the parts you had chosen, also after a keeper restart', async () => {
  const chosen = { source: 'npm:a', skills: ['skills/one'] }, pi = fakePackages({ 'npm:a': chosen }), file = path.join(tmp(), 'x/off.json');
  assert.equal((await createPiPackages({ pi, file }).change({ package: 'npm:a', on: false })).packages[0].on, false);
  assert.equal((await createPiPackages({ pi, file }).change({ package: 'npm:a', on: true })).packages[0].on, true);
  assert.deepEqual(pi.lines['npm:a'], chosen);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {});
});

test('changes made at once happen one after the other, and one that fails does not stop the next', async () => {
  const pi = fakePackages({}), p = createPiPackages({ pi, file: path.join(tmp(), 'off.json') }), order = [];
  pi.command = async args => { order.push('start ' + args[1]); await new Promise(r => setTimeout(r, 5)); order.push('end ' + args[1]); if (args[1] === 'npm:a') throw new Error('no such package'); };
  const [a, b] = await Promise.allSettled([p.change({ install: 'npm:a' }), p.change({ install: 'npm:b' })]);
  assert.deepEqual([a.status, b.status], ['rejected', 'fulfilled']);
  assert.deepEqual(order, ['start npm:a', 'end npm:a', 'start npm:b', 'end npm:b']);
});

test('the folder for your own extensions is made when it is not there', async () => {
  const pi = fakePackages({}); pi.dir = path.join(tmp(), 'agent/extensions');
  assert.equal(await createPiPackages({ pi, file: '' }).folder(), pi.dir);
  assert.ok(fs.statSync(pi.dir).isDirectory());
});

test('switchPart: one file, without changing what the rest of the list means', () => {
  // no list is everything
  assert.deepEqual(switchPart(undefined, 'a.ts', false), ['-a.ts']);
  assert.equal(switchPart(['-a.ts'], 'a.ts', true), undefined);
  // a list of names: the name stays, so an all-off list never becomes "everything but these"
  assert.deepEqual(switchPart(['a.ts'], 'a.ts', false), ['a.ts', '-a.ts']);
  assert.deepEqual(switchPart(['a.ts', '-a.ts'], 'a.ts', true), ['a.ts']);
  assert.deepEqual(switchPart(['a.ts'], 'b.ts', true), ['a.ts', '+b.ts']);
  // an empty list is nothing: switching one on is that one only
  assert.deepEqual(switchPart([], 'a.ts', true), ['a.ts']);
  // an exclusion of others stays
  assert.deepEqual(switchPart(['!old/*'], 'old/a.ts', true), ['!old/*', '+old/a.ts']);
  // a skill also goes by its folder
  assert.deepEqual(switchPart(['skills/uv', '-skills/uv'], 'skills/uv/SKILL.md', true), ['skills/uv']);
});

test('names and descriptions come from the file', () => {
  assert.deepEqual(['extensions/answer.ts', 'extensions/remote-workspaces/src/extension.ts', 'plugins/visual-explainer/extension.ts', 'skills/uv/SKILL.md', 'index.ts'].map(partName),
    ['answer', 'remote-workspaces', 'visual-explainer', 'uv', 'index']);
  assert.deepEqual(['../my/tools', 'npm:pi-monet', 'npm:@me/tools@1.2', 'git:github.com/me/tools@v1', 'https://github.com/me/tools.git', 'git:git@github.com:me/tools'].map(packageName),
    ['tools', 'pi-monet', '@me/tools', 'github.com/me/tools', 'github.com/me/tools', 'github.com:me/tools']);
  assert.equal(aboutOf('/**\n * Says hello.\n * More here.\n */\nexport default 1'), 'Says hello.');
  assert.equal(aboutOf('// Counts the words\n// in a file\nimport x'), 'Counts the words in a file');
  assert.equal(aboutOf('import x'), '');
});
