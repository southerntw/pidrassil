import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openSession, adoptBranch, sessionMeta } from '../lib/session-file.mjs';
import { sessionBuilder, tmp } from './helpers.mjs';

// one conversation that splits after the first reply: an older branch (b1) and the current one (b2)
function forked() {
  const b = sessionBuilder('sess-9', '/work');
  b.user('start'); const reply = b.say('ok');
  b.user('old question'); const oldEnd = b.say('old answer');
  b.user('new question', reply); const newEnd = b.say('new answer');
  return { b, reply, oldEnd, newEnd, file: b.write(path.join(tmp(), 's.jsonl')) };
}

test('the current branch is the one the last entry is on', async () => {
  const { file, newEnd } = forked(), s = await openSession(file);
  assert.equal(s.latest, newEnd);
  assert.deepEqual(s.branch().map(e => e.message.content[0].text), ['start', 'ok', 'new question', 'new answer']);
  assert.deepEqual(s.branch('gone').length, 4); // an unknown leaf falls back to the current branch
});

test('branches lists each conversation, newest first, and marks the current one', async () => {
  const { file, oldEnd, newEnd } = forked(), list = (await openSession(file)).branches();
  assert.deepEqual(list.map(x => [x.leaf, x.current, x.own, x.first]), [[newEnd, true, 4, 'start'], [oldEnd, false, 2, 'old question']]);
});

test('a tail of bookkeeping entries is not a branch', async () => {
  const { b, reply, newEnd } = forked();
  b.e('custom', { customType: 'ping' }, reply);
  b.user('carry on', newEnd);
  const s = await openSession(b.write(path.join(tmp(), 's.jsonl')));
  assert.equal(s.branches().filter(x => !x.current).length, 1);
});

test('tip follows a branch someone continued, and is null for the current branch', async () => {
  const { b, oldEnd, newEnd } = forked();
  assert.equal((await openSession(b.write(path.join(tmp(), 'a.jsonl')))).tip(newEnd), null);
  const more = b.e('message', { message: { role: 'user', content: 'more on the old one' } }, oldEnd);
  b.user('and the new one moves on', newEnd);
  const s = await openSession(b.write(path.join(tmp(), 'b.jsonl')));
  assert.equal(s.tip(oldEnd), more);
  assert.equal(s.tip('gone'), null);
});

test('adoptBranch makes an older branch the current one without removing anything', async () => {
  const { file, oldEnd } = forked(), before = fs.readFileSync(file, 'utf8');
  await adoptBranch(file, oldEnd);
  const after = fs.readFileSync(file, 'utf8'), s = await openSession(file);
  assert.ok(after.startsWith(before));
  assert.deepEqual(s.branch().filter(e => e.type === 'message').map(e => e.message.content[0].text), ['start', 'ok', 'old question', 'old answer']);
  assert.equal(s.branches().find(x => x.current).last, 'old question');
});

test('adoptBranch copes with a file that does not end in a newline', async () => {
  const { file, oldEnd } = forked();
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').trimEnd());
  await adoptBranch(file, oldEnd);
  assert.equal((await openSession(file)).branch().at(-1).customType, 'pidrassil.branch');
});

test('sessionMeta: id, folder, title, name and cost, refreshed when the file changes', async () => {
  const { b, file } = forked();
  let m = await sessionMeta(file);
  assert.deepEqual([m.id, m.cwd, m.title, m.name, m.spent.replies], ['sess-9', '/work', 'start', '', 3]);
  assert.ok(Math.abs(m.spent.cost - 0.03) < 1e-9);
  b.e('session_info', { name: 'Named' }); b.write(file);
  m = await sessionMeta(file);
  assert.equal(m.name, 'Named');
});

test('sessionMeta: pi keeping the prompt cache warm costs, but is nothing said and no reply', async () => {
  const { b, file } = forked(), was = await sessionMeta(file);
  b.e('usage', { kind: 'cache_warm', usage: { cacheRead: 1000, cost: { total: 0.05 } } }); b.write(file);
  const m = await sessionMeta(file);
  assert.equal(m.at, was.at);
  assert.equal(m.spent.replies, was.spent.replies);
  assert.ok(Math.abs(m.spent.cost - was.spent.cost - 0.05) < 1e-9);
  b.user('and now?'); b.write(file);
  assert.equal((await sessionMeta(file)).at, Date.parse(b.entries().at(-1).timestamp));
});

test('sessionMeta: the gist of the last reply with text, on one line and cut at a word', async () => {
  const { b, file } = forked();
  assert.equal((await sessionMeta(file)).gist, 'new answer');
  b.user('go on'); b.say([{ type: 'thinking', thinking: 'hmm' }, { type: 'text', text: '## Done\n\nI **fixed** the `parser`\nand  ran the tests.' }]);
  b.say([{ type: 'toolCall', id: 't1', name: 'bash', arguments: {} }]); // no text: the reply before stands
  assert.equal((await sessionMeta(b.write(file))).gist, 'Done I fixed the parser and ran the tests.');
  b.say('word '.repeat(60)); const long = (await sessionMeta(b.write(file))).gist;
  assert.ok(long.length <= 141 && long.endsWith('word…'), long);
});
