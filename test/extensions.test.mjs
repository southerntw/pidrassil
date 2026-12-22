import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/extensions.js';

const { tabs, tab, parts, ask, change, FEATURES, TABS } = globalThis.Extensions;

test('every tab shows until its Feature is switched off', () => {
  assert.deepEqual(tabs({}), TABS);
  assert.deepEqual(tabs({ board: false, cats: false }), ['trace', 'canvas', 'files', 'terminal']);
  assert.deepEqual(tabs({ board: false, terminal: false }), ['trace', 'canvas', 'files']);
});

test('switching off the tab you are on goes to the first one', () => {
  assert.equal(tab({}, 'board'), 'board');
  assert.equal(tab({ board: false }, 'board'), 'trace');
  assert.equal(tab({ board: false }, 'files'), 'files');
});

test('a Feature that has a tab names a real one', () => {
  for (const f of FEATURES) if (f.tab) assert.ok(TABS.includes(f.tab), f.id);
});

test('parts: how much of a Package is on', () => {
  const p = (type, on) => ({ type, on });
  assert.equal(parts([p('extensions', true), p('skills', true), p('skills', false)]), '1 extension, 1 of 2 skills');
  assert.equal(parts([p('extensions', false)]), '0 of 1 extension');
  assert.equal(parts([]), '');
});

test('the messages carry your idea and the name of the file', () => {
  assert.match(ask('  roll a die '), /^Make a pi extension for me: roll a die\n/);
  assert.equal(change('/home/me/.pi/agent/extensions/dice.ts'), 'Change my pi extension dice.ts: ');
  assert.equal(change('/home/me/.pi/agent/extensions/dice/index.ts'), 'Change my pi extension dice/index.ts: ');
});
