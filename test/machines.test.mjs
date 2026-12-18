import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMachines, keeperSource } from '../lib/machines.mjs';
import { fakeSsh, tmp } from './helpers.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
function setup(handler, remoteHosts = []) {
  const ssh = fakeSsh(handler), file = path.join(tmp(), 'machines.json');
  const workspaces = { read: async () => ({ all: remoteHosts.map(host => ({ host })) }) };
  const machines = createMachines({ ssh, workspaces, file, hostname: 'here', source: async () => ({ 'keeper.mjs': '// keeper', 'lib/x.mjs': '// x' }), freePort: async () => 5555 });
  return { ssh, file, machines };
}
const byKey = async (machines, key) => (await machines.list()).find(m => m.key === key);

test('this machine is always there, online, at the root', async () => {
  const { machines } = setup();
  assert.deepEqual(await machines.list(), [{ key: '', kind: 'local', name: 'here', status: 'online', base: '', treeUrl: '/api/tree' }]);
});

test('a workspace host is checked over ssh; its chats are on this keeper', async () => {
  const { machines, ssh, file } = setup(t => { if (t.dest === 'down') throw new Error('Connection timed out'); return ''; });
  await machines.add({ dest: 'box' }); await machines.add({ dest: 'down' });
  const box = await byKey(machines, 'ws:box'), down = await byKey(machines, 'ws:down');
  assert.deepEqual([box.kind, box.status, box.base, box.treeUrl, box.checked], ['workspace', 'online', '', '/api/tree?host=box', true]);
  assert.deepEqual([down.status, down.err, down.auth], ['offline', 'Connection timed out', false]);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { agents: [], workspaces: ['box', 'down'], hidden: [] });
  assert.ok(ssh.calls.every(c => c.script === 'true'));
});

test('a password is used once, to install this machine\'s key', async () => {
  const { machines, ssh } = setup();
  await machines.add({ dest: 'box', password: 'hunter2' });
  assert.deepEqual(ssh.calls[0], { installKey: 'box', password: 'hunter2' });
  assert.equal(ssh.calls[1].t.password, undefined);
});

test('hosts with workspaces in remote.json appear by themselves, until removed', async () => {
  const { machines } = setup(() => '', ['box']);
  assert.ok(await byKey(machines, 'ws:box'));
  await machines.remove('ws:box');
  assert.equal(await byKey(machines, 'ws:box'), undefined);
  await machines.add({ dest: 'box' });
  assert.ok(await byKey(machines, 'ws:box'));
});

test('an agent machine gets the keeper shipped, started and tunnelled to', async () => {
  const { machines, ssh } = setup(() => 'PIDRASSIL_OK /home/u/.cache/pidrassil/keeper.sock tok123\n');
  await machines.add({ dest: 'me@far', mode: 'agent' });
  await machines.route('me@far').connecting;
  const m = await byKey(machines, 'me@far'), call = ssh.calls[0];
  assert.deepEqual([m.kind, m.status, m.base, m.treeUrl], ['agent', 'online', '/m/me%40far', '/m/me%40far/api/tree']);
  assert.equal(call.opts.login, true);
  assert.deepEqual(Object.keys(JSON.parse(call.opts.input)), ['keeper.mjs', 'lib/x.mjs']);
  assert.deepEqual([ssh.tunnels[0].port, ssh.tunnels[0].sock], [5555, '/home/u/.cache/pidrassil/keeper.sock']);
  assert.deepEqual([machines.route('me@far').port, machines.route('me@far').token], [5555, 'tok123']);
});

test('an agent that cannot start says why; a refused login waits for the user', async () => {
  const { machines } = setup(t => { if (t.dest === 'locked') throw new Error('Permission denied (publickey,password).'); return 'PIDRASSIL_ERR pi is not on the PATH for ssh logins\n'; });
  await machines.add({ dest: 'far', mode: 'agent' }); await machines.add({ dest: 'locked', mode: 'agent' });
  await machines.route('far').connecting; await machines.route('locked').connecting;
  const far = await byKey(machines, 'far'), locked = await byKey(machines, 'locked');
  assert.deepEqual([far.status, far.err, far.auth], ['offline', 'pi is not on the PATH for ssh logins', false]);
  assert.deepEqual([locked.status, locked.auth], ['offline', true]);
});

test('a dropped tunnel takes the agent offline; removing it closes the tunnel', async () => {
  const { machines, ssh } = setup(() => 'PIDRASSIL_OK /s tok\n');
  await machines.add({ dest: 'far', mode: 'agent' });
  await machines.route('far').connecting;
  ssh.tunnels[0].onClose('');
  assert.deepEqual([(await byKey(machines, 'far')).status, (await byKey(machines, 'far')).err], ['offline', 'the ssh link dropped']);
  await machines.remove('far');
  assert.equal(machines.route('far'), undefined);
});

test('what does not look like an ssh destination is refused', async () => {
  const { machines } = setup();
  for (const dest of ['', '-oProxyCommand=x', 'a b', 'a;b']) await assert.rejects(machines.add({ dest }), { code: 400 });
});

test('load brings back what was added before', async () => {
  const a = setup(() => 'PIDRASSIL_OK /s tok\n');
  await a.machines.add({ dest: 'box' }); await a.machines.add({ dest: 'far', mode: 'agent' });
  const b = setup(() => 'PIDRASSIL_OK /s tok\n'); fs.copyFileSync(a.file, b.file);
  await b.machines.load();
  assert.deepEqual((await b.machines.list()).map(m => m.key), ['', 'ws:box', 'far']);
  b.machines.close();
});

test('the shipped source is the keeper, everything in lib/, the rule of what is news and the pi extensions it gives pi', async () => {
  const src = await keeperSource(ROOT);
  assert.ok(src['keeper.mjs'].includes('createMachines'));
  assert.deepEqual(Object.keys(src).filter(f => f.startsWith('lib/')).sort(), fs.readdirSync(path.join(ROOT, 'lib')).map(f => 'lib/' + f).sort());
  assert.match(src['pi-extensions/plan.mjs'], /name: 'plan'/);
  // every import in the keeper resolves inside what is shipped, so the far side can start
  for (const [f, text] of Object.entries(src)) for (const m of text.matchAll(/(?:from|import) '(\.[^']+)'/g)) assert.ok(src[path.posix.join(path.posix.dirname(f), m[1])], `${f} imports ${m[1]}`);
});
