import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/canvas-files.js';

const { cards, keyOf, shown } = globalThis.CanvasFiles;
const at = {cwd: '/w/proj', chatId: 'c1'};
const user = id => ({id, k: 'user'});
const say = id => ({id, k: 'say'});
const tool = (id, name, path, more = {}) => ({id, k: 'tool', tool: name, paths: [path], done: true, ...more});
const flat = m => [...m].map(([id, cs]) => [id, cs.map(c => `${c.key} ${c.made}`)]);

test('a page the agent creates gets a card below its group once the run is done', () => {
  const items = [user('u1'), tool('t1', 'write', '/w/proj/site/index.html', {args: '{"content": "<html><title>Cat &amp; timer</title>"}'}), say('a2')];
  assert.deepEqual(flat(cards(items, {...at, live: true})), []); // still running
  const done = cards(items, {...at, live: false});
  assert.deepEqual(flat(done), [['t1', ['proj:site/index.html created']]]);
  assert.equal(done.get('t1')[0].title, 'Cat & timer');
  assert.equal(done.get('t1')[0].label, 'site/index.html');
});

test('only new pages count: not edits to files that were there, not code, not failed calls', () => {
  const items = [user('u1'), tool('t1', 'edit', '/w/proj/old.html'), tool('t2', 'write', '/w/proj/app.js'), tool('t3', 'write', '/w/proj/x.svg', {err: true}),
    tool('t5', 'write', '/w/proj/.pi/notes.html'), tool('t6', 'write', '/w/proj/b.html', {done: false})];
  assert.deepEqual(flat(cards(items, {...at, live: false})), []);
});

test('a page created outside the Project folder gets a card too, by its whole path', () => {
  const items = [user('u1'), tool('t1', 'write', '/home/me/.agent/diagrams/map.html'), tool('t2', 'write', '/home/me/other/.pi/monet/c9/x.html')];
  const got = cards(items, {...at, live: false});
  assert.deepEqual(flat(got), [['t1', ['out:/home/me/.agent/diagrams/map.html created']]]);
  assert.deepEqual([got.get('t1')[0].kind, got.get('t1')[0].label], ['out', '/home/me/.agent/diagrams/map.html']);
  assert.equal(keyOf('relative/a.html', at), null);
});

test('each run that changes the page shows it once, below the last group that touched it', () => {
  const items = [user('u1'), tool('t1', 'write', '/w/proj/a.html'), tool('t2', 'edit', '/w/proj/a.html'), say('s1'), tool('t3', 'edit', '/w/proj/a.html'),
    user('u2'), say('s2'), user('u3'), tool('t4', 'edit', '/w/proj/a.html')];
  assert.deepEqual(flat(cards(items, {...at, live: false})), [['t3', ['proj:a.html created']], ['t4', ['proj:a.html edited']]]);
  assert.deepEqual(flat(cards(items, {...at, live: true})), [['t3', ['proj:a.html created']]]); // the last run is not done
});

test('pi-monet pages open as canvas pages; calls inside another tool count too', () => {
  const items = [user('u1'), {id: 't1', k: 'tool', tool: 'codemode', done: true, nested: [{tool: 'write', paths: ['/w/proj/.pi/monet/c1/board.html']}]}];
  assert.deepEqual(flat(cards(items, {...at, live: false})), [['t1', ['monet:board.html created']]]);
  assert.equal(keyOf('/w/proj/.pi/monet/other/board.html', at), null);
});

test('a closed canvas tab stays closed until the page changes', () => {
  const list = [{key: 'proj:a.html', ver: 't1'}, {key: 'monet:b.html', ver: 5}];
  assert.deepEqual(shown(list, {}).length, 2);
  assert.deepEqual(shown(list, {'proj:a.html': 't1', 'monet:b.html': '5'}), []);
  assert.deepEqual(shown(list, {'proj:a.html': 't0'}).map(x => x.key), ['proj:a.html', 'monet:b.html']);
});

test('a pi-monet page saved by a script gets a card below the call pi made before the save', () => {
  const call = (id, at, more) => ({id, k: 'tool', tool: 'bash', done: true, at, ...more});
  const items = [user('u1'), call('t1', 100), call('t2', 200, {err: true}), say('s1'), user('u2'), call('t3', 300), user('u3'), call('t4', 400)];
  const pages = [{file: 'board.html', title: 'Racing Wrapped', saves: [150, 250, 350]}, {file: 'old.html', title: '', saves: [50]}];
  const got = cards(items, {...at, live: false, pages});
  assert.deepEqual(flat(got), [['t2', ['monet:board.html created']], ['t3', ['monet:board.html edited']]]); // a call that failed after saving still counts; old.html came before any call
  assert.equal(got.get('t2')[0].title, 'Racing Wrapped');
  assert.equal(got.get('t2')[0].kind, 'monet');
  assert.deepEqual(flat(cards(items, {...at, live: true, pages: [{file: 'board.html', saves: [450]}]})), []); // the run under way shows none yet
});

test('a pi-monet page written with write and saved again by a script shows one card per run', () => {
  const items = [user('u1'), tool('t1', 'write', '/w/proj/.pi/monet/c1/b.html', {at: 100}), {id: 't2', k: 'tool', tool: 'bash', done: true, at: 200}];
  const pages = [{file: 'b.html', title: 'B', saves: [150, 250]}];
  assert.deepEqual(flat(cards(items, {...at, live: false, pages})), [['t2', ['monet:b.html created']]]);
});
