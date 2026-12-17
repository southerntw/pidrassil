import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/theme.js';

const { Theme } = globalThis;

test('light and dark are what they say, whatever the system prefers', () => {
  for (const systemDark of [false, true]) {
    assert.equal(Theme.resolve('light', systemDark), 'light');
    assert.equal(Theme.resolve('dark', systemDark), 'dark');
  }
});

test('match system follows the system', () => {
  assert.equal(Theme.resolve('system', true), 'dark');
  assert.equal(Theme.resolve('system', false), 'light');
});

test('a missing or unknown choice, as from an older saved pref, follows the system', () => {
  assert.equal(Theme.resolve(undefined, true), 'dark');
  assert.equal(Theme.resolve('sepia', false), 'light');
});

test('the Android app hears the background of each palette applied', () => {
  const sent = [];
  globalThis.pidrassilTheme = { postMessage: c => sent.push(c) };
  Theme.apply('dark'); Theme.apply('light');
  delete globalThis.pidrassilTheme;
  assert.deepEqual(sent, [Theme.BG.dark, Theme.BG.light]);
  assert.match(Theme.BG.dark, /^#[0-9a-f]{6}$/);
});

test('applying a choice tells those listening which palette is on screen', () => {
  const seen = [];
  Theme.onChange(t => seen.push(t));
  Theme.apply('dark');
  Theme.apply('light');
  Theme.apply('nonsense'); // follows the system, which has no preference here
  assert.deepEqual(seen, ['dark', 'light', 'light']);
  assert.equal(Theme.current, 'light');
});
