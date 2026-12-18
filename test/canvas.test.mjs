import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listPages, snapshotPage } from '../lib/canvas.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pd-canvas-'));

test('a page nobody watched was saved when its file last changed', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'a.html'), '<html><head><title>Lap &amp; time</title></head></html>');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
  const [p, ...rest] = await listPages(dir);
  assert.equal(rest.length, 0);
  assert.equal(p.file, 'a.html');
  assert.equal(p.title, 'Lap & time');
  assert.deepEqual(p.saves, [p.mtime]);
});

test('a watched page was saved at each version, and a baseline is not a save', async () => {
  const dir = tmp(), f = path.join(dir, 'b.html');
  fs.writeFileSync(f, 'one');
  await snapshotPage(dir, 'b.html', 'one', 'baseline');
  assert.deepEqual((await listPages(dir))[0].saves, [fs.statSync(f).mtimeMs]); // only a baseline: when the file changed
  await new Promise(r => setTimeout(r, 5));
  fs.writeFileSync(f, 'two'); await snapshotPage(dir, 'b.html', 'two');
  fs.writeFileSync(f, 'three'); await snapshotPage(dir, 'b.html', 'three');
  const {saves} = (await listPages(dir))[0];
  assert.equal(saves.length, 2);
  assert.ok(saves[0] <= saves[1]);
});

test('a page the keeper saw being made is a save, not a baseline', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'c.html'), 'new');
  await snapshotPage(dir, 'c.html', 'new');
  await snapshotPage(dir, 'c.html', 'new', 'baseline'); // watching again later does not relabel it
  const {saves} = (await listPages(dir))[0];
  assert.equal(saves.length, 1);
});

test('no folder yet: no pages', async () => {
  assert.deepEqual(await listPages(path.join(tmp(), 'missing')), []);
});
