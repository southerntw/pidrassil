import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createProjectFolders, relOf, mimeOf } from '../lib/project-folder.mjs';
import { createWorkspaces } from '../lib/workspaces.mjs';
import { fakeSsh, tmp } from './helpers.mjs';

// a home with one remote workspace (box:/srv/app) and a local project folder
function setup(handler) {
  const home = tmp(), ssh = fakeSsh(handler), env = {};
  fs.mkdirSync(path.join(home, '.pi/agent'), { recursive: true });
  fs.writeFileSync(path.join(home, '.pi/agent/remote.json'), JSON.stringify({ workspaces: [{ id: 'box-app', name: 'app', host: 'box', path: '/srv/app' }] }));
  const workspaces = createWorkspaces({ ssh, env, home }), folders = createProjectFolders({ workspaces, ssh });
  const local = path.join(home, 'proj'); fs.mkdirSync(path.join(local, 'src'), { recursive: true });
  fs.writeFileSync(path.join(local, 'src/a.txt'), 'hello world'); fs.writeFileSync(path.join(home, 'secret.txt'), 'no');
  return { home, ssh, workspaces, folders, local, remote: path.join(home, '.pi/remote-workspaces/box-app') };
}

test('a local folder lists and reads its own files', async () => {
  const { folders, local } = setup(), f = await folders.of(local);
  assert.equal(f.where, '');
  assert.deepEqual(await f.list(), ['src/a.txt']);
  const { size, data } = await f.read('src/a.txt', 5);
  assert.deepEqual([size, data.toString()], [11, 'hello']);
});

test('nothing outside the folder can be read: not by .., not through a symlink', async () => {
  const { folders, local, home } = setup(), f = await folders.of(local);
  fs.symlinkSync(path.join(home, 'secret.txt'), path.join(local, 'link.txt'));
  await assert.rejects(f.read('../secret.txt', 100), { code: 400 });
  await assert.rejects(f.read('link.txt', 100), { code: 404 });
  await assert.rejects(f.read('src', 100), { code: 404 });
  await assert.rejects(f.read('nope.txt', 100), { code: 404 });
});

test('a remote workspace\'s folder is listed and read on its machine', async () => {
  const { folders, remote, ssh } = setup((t, script) => script.includes('base64') ? `11\n${Buffer.from('hello').toString('base64')}` : 'src/a.txt\nREADME.md\n');
  const f = await folders.of(remote);
  assert.equal(f.where, 'box:/srv/app');
  assert.deepEqual(await f.list(), ['src/a.txt', 'README.md']);
  const { size, data } = await f.read('src/a.txt', 5);
  assert.deepEqual([size, data.toString()], [11, 'hello']);
  assert.ok(ssh.calls.every(c => c.t.dest === 'box'));
  assert.match(ssh.calls.at(-1).script, /p='\/srv\/app'/);
  await assert.rejects(f.read('../../etc/passwd', 5), { code: 400 });
});

test('an Outside page is read with the files beside it, and nothing above them', async () => {
  const { folders, local, home } = setup(), out = path.join(home, 'diagrams');
  fs.mkdirSync(path.join(out, 'img'), { recursive: true });
  fs.writeFileSync(path.join(out, 'page.html'), '<p>hi'); fs.writeFileSync(path.join(out, 'img/a.png'), 'png');
  const f = (await folders.of(local)).around(path.join(out, 'page.html'));
  assert.deepEqual([f.cwd, f.rel], [out, 'page.html']);
  assert.equal((await f.read('page.html', 100)).data.toString(), '<p>hi');
  assert.equal((await f.read('img/a.png', 100)).data.toString(), 'png');
  await assert.rejects(f.read('../secret.txt', 100), { code: 400 });
});

test('an Outside page right in a home folder or / gets only itself', async () => {
  const { folders, remote, ssh } = setup(() => `3\n${Buffer.from('<p>').toString('base64')}`);
  for (const page of ['/home/bob/page.html', '/page.html', '~/page.html']) {
    const f = (await folders.of(remote)).around(page);
    assert.equal((await f.read('page.html', 100)).data.toString(), '<p>');
    const before = ssh.calls.length;
    await assert.rejects(f.read('.ssh/id_ed25519', 100), { code: 404 });
    assert.equal(ssh.calls.length, before); // refused before asking the machine
  }
  assert.ok(ssh.calls.every(c => c.t.dest === 'box')); // on the workspace's machine
  await assert.rejects(async () => (await folders.of(remote)).around('rel/page.html'), { code: 400 });
});

test('a remote file that cannot be read is simply not there', async () => {
  const { folders, remote } = setup(() => { throw new Error('ssh exited with 4'); });
  await assert.rejects((await folders.of(remote)).read('x', 5), { code: 404 });
});

test('the file list is kept for a while, unless a fresh one is asked for', async () => {
  let n = 0;
  const { folders, remote, ssh } = setup(() => `file${++n}\n`), f = await folders.of(remote);
  assert.deepEqual(await f.list(), ['file1']);
  assert.deepEqual(await (await folders.of(remote)).list(), ['file1']);
  assert.deepEqual(await f.list(true), ['file2']);
  assert.equal(ssh.calls.length, 2);
});

test('relOf and mimeOf', () => {
  assert.equal(relOf('/a/./b/../c.txt'), 'a/c.txt');
  for (const p of ['', '.', '..', '../x', 'a/../../x']) assert.throws(() => relOf(p), { code: 400 });
  assert.deepEqual(['x.HTML', 'x.svg', 'x'].map(mimeOf), ['text/html', 'image/svg+xml', 'application/octet-stream']);
});

test('workspaces: a chat folder leads back to its workspace or its machine', async () => {
  const { workspaces, remote, local, home } = setup(), ws = await workspaces.read();
  assert.equal(ws.at(remote).id, 'box-app');
  assert.equal(ws.owner(remote).host, 'box');
  assert.deepEqual(ws.owner(ws.loose('box')), { host: 'box' });
  assert.equal(ws.owner(local), null);
  assert.equal(ws.loose('box'), path.join(home, '.pi/remote-workspaces/@box'));
});

test('workspaces.add checks the folder there, records it once, and makes its anchor folder', async () => {
  const { workspaces, home } = setup((t, script) => script.includes('/srv/missing') ? 'PIDRASSIL_ERR no folder /srv/missing on box' : 'PIDRASSIL_DIR_OK');
  const a = await workspaces.add('me@box', '/srv/site/');
  assert.deepEqual(a.ws, { id: 'box-site', name: 'site', host: 'me@box', path: '/srv/site' });
  assert.ok(fs.statSync(a.cwd).isDirectory());
  assert.equal((await workspaces.add('me@box', '/srv/site')).ws.id, 'box-site');
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, '.pi/agent/remote.json'), 'utf8')).workspaces.length, 2);
  await assert.rejects(workspaces.add('box', '/srv/missing'), { code: 400, message: 'no folder /srv/missing on box' });
});

test('workspaces.remove unbinds one and restore binds it again, at the same anchor folder', async () => {
  const { workspaces, remote, home } = setup(), file = path.join(home, '.pi/agent/remote.json');
  const w = await workspaces.remove('box-app');
  assert.deepEqual(w, { id: 'box-app', name: 'app', host: 'box', path: '/srv/app' });
  assert.equal((await workspaces.read()).at(remote), undefined);
  assert.equal(await workspaces.remove('box-app'), null);
  await workspaces.restore(w); await workspaces.restore(w);
  assert.equal((await workspaces.read()).at(remote).id, 'box-app');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).workspaces.length, 1);
  await assert.rejects(workspaces.restore({ id: '../x', host: 'box', path: '/' }), { code: 400 });
});

test('a shell in the folder: here a login shell, for a remote workspace one on its machine over ssh', async () => {
  const { folders, local, home, ssh } = setup();
  const here = (await folders.of(local)).shell();
  assert.deepEqual([here.cwd, here.args], [local, ['-l']]);
  const there = (await folders.of(path.join(home, '.pi/remote-workspaces/box-app'))).shell();
  assert.equal(there.file, 'sh'); // what the fake ssh gives
  assert.match(there.args[1], /p='\/srv\/app'.*cd "\$p" \|\| exit 1; exec "\$\{SHELL:-sh\}" -l/s);
  assert.equal(ssh.calls.length, 0); // nothing runs until a Terminal starts it
});
