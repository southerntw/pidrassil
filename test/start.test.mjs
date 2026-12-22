import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/start.js';

const { folders, pick, empty } = globalThis.Start;
const machines = [
  { key: '', name: 'laptop', status: 'online', tree: [{ cwd: '/home/me/app' }, { cwd: '/home/me/site', name: 'Site' }] },
  { key: 'box', name: 'box', status: 'offline', tree: [{ cwd: '/srv/x' }] },
  { key: 'ws:dev', name: 'dev', status: 'online', tree: [{ cwd: '/a/anchor', label: 'dev:~/api' }] },
];

test('you can start in any project folder of an online machine, in sidebar order', () => {
  assert.deepEqual(folders(machines).map(f => [f.m, f.cwd, f.name, f.label]), [
    ['', '/home/me/app', 'app', null], ['', '/home/me/site', 'Site', null], ['ws:dev', '/a/anchor', 'anchor', 'dev:~/api'],
  ]);
  assert.deepEqual(folders([{ key: '', status: 'online' }]), []);
});

test('the folder you picked last wins while it is there, then the last open chat\'s, then the first', () => {
  const fs = folders(machines);
  assert.equal(pick(fs, { m: 'ws:dev', cwd: '/a/anchor' }, { m: '', cwd: '/home/me/site' }).cwd, '/a/anchor');
  assert.equal(pick(fs, { m: 'box', cwd: '/srv/x' }, { m: '', cwd: '/home/me/site' }).cwd, '/home/me/site');
  assert.equal(pick(fs, null, null).cwd, '/home/me/app');
  assert.equal(pick([], { m: '', cwd: '/x' }, null), null);
});

test('an open chat shows the Start view only while it is known to have nothing in it', () => {
  const fresh = { items: [], synced: true, running: false, pending: 0 };
  assert.equal(empty(fresh), true);
  assert.equal(empty({ ...fresh, synced: false }), false); // its history has not arrived yet
  assert.equal(empty({ ...fresh, running: true }), false);
  assert.equal(empty({ ...fresh, pending: 1 }), false); // your first message is on its way
  assert.equal(empty({ ...fresh, items: [{ id: 'n1', k: 'note' }] }), false); // a note from the keeper is shown
});
