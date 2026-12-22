import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createBoards } from '../lib/board.mjs';
import { tmp } from './helpers.mjs';

const stroke = { t: 'pen', c: 0, w: 0, p: [1, 2, 3, 4] };

test('a board is kept per chat and read back as it was written', async () => {
  const dir = path.join(tmp(), 'boards'), boards = createBoards(dir);
  assert.deepEqual(await boards.read('chat-1'), { v: 1, shapes: [] }, 'a chat nobody drew for has an empty board');
  assert.deepEqual(await boards.write('chat-1', { shapes: [stroke], extra: 'dropped' }), { shapes: 1 });
  assert.deepEqual(await boards.read('chat-1'), { v: 1, shapes: [stroke] });
  assert.deepEqual(await boards.read('chat-2'), { v: 1, shapes: [] });
  assert.deepEqual(fs.readdirSync(dir), ['chat-1.json']);
});

test('an empty board leaves no file behind', async () => {
  const dir = tmp(), boards = createBoards(dir);
  await boards.write('c', { shapes: [stroke] });
  await boards.write('c', { shapes: [] });
  assert.deepEqual(fs.readdirSync(dir), []);
  await boards.write('never-drawn', { shapes: [] }); // nothing to remove is fine
});

test('what is not a board, is too big, or names a file elsewhere is refused', async () => {
  const dir = tmp(), boards = createBoards(dir);
  await assert.rejects(boards.write('c', { shapes: 'no' }), { code: 400 });
  await assert.rejects(boards.write('c', { shapes: [{ t: 'text', txt: 'x'.repeat(5e6) }] }), { code: 413 });
  await assert.rejects(boards.write('../escape', { shapes: [stroke] }), { code: 400 });
  await assert.rejects(boards.read('a/b'), { code: 400 });
  assert.deepEqual(fs.readdirSync(dir), []);
  fs.writeFileSync(boards.file('broken'), '{not json');
  assert.deepEqual(await boards.read('broken'), { v: 1, shapes: [] }, 'a file that cannot be read is an empty board');
});
