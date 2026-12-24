import test from 'node:test';
import assert from 'node:assert/strict';
import { createNews } from '../lib/news.mjs';

// a chat as the keeper has it: what news needs to know of it
const chat = (id, status, { ended = '', live = true } = {}) => ({ id, status, ended, live });
const make = (over = {}) => createNews({ boot: 'b1', describe: async c => ({ machine: '', title: 'Title of ' + c.id, gist: 'Gist of ' + c.id }), ...over });
const what = r => r.news.map(n => [n.news, n.chat, n.machine, n.title, n.gist]);

test('a run that ends by itself is news, and so is a chat that needs you', async () => {
  const news = make(), { cursor } = news.since('');
  await news.saw(chat('a', 'running'));
  await news.saw(chat('a', 'idle', { ended: 'done' }));
  await news.saw(chat('b', 'running'));
  await news.saw(chat('b', 'needs-you'));
  const r = news.since(cursor);
  assert.deepEqual(what(r), [['finished', 'a', '', 'Title of a', 'Gist of a'], ['needs-you', 'b', '', 'Title of b', 'Gist of b']]);
  assert.ok(r.news.every(n => typeof n.at === 'number'));
  assert.deepEqual(news.since(r.cursor).news, []);
});

test('a stopped run, a pi that exited, a first look and a chat no pi of ours has are not news', async () => {
  const news = make(), { cursor } = news.since('');
  await news.saw(chat('first', 'needs-you')); // nothing to compare with
  for (const ended of ['aborted', 'exited', 'waiting']) { await news.saw(chat(ended, 'running')); await news.saw(chat(ended, 'idle', { ended })); }
  await news.saw(chat('far', 'running', { live: false }));
  await news.saw(chat('far', 'idle', { live: false }));
  await news.saw(chat('a', 'running')); await news.saw(chat('a', 'running')); // the same status again
  assert.deepEqual(news.since(cursor).news, []);
});

test('without a cursor, or with one from before the keeper restarted, there is no old news, only a cursor', async () => {
  const news = make();
  await news.saw(chat('a', 'running')); await news.saw(chat('a', 'idle'));
  const first = news.since('');
  assert.deepEqual(first.news, []);
  assert.match(first.cursor, /^b1\./);
  assert.deepEqual(news.since('old-boot.1'), first);
  assert.deepEqual(what(news.since('b1.0')), [['finished', 'a', '', 'Title of a', 'Gist of a']]);
});

test('only the latest news is kept', async () => {
  const news = make({ keep: 2 });
  for (const id of ['a', 'b', 'c']) { await news.saw(chat(id, 'running')); await news.saw(chat(id, 'idle')); }
  assert.deepEqual(news.since('b1.0').news.map(n => n.chat), ['b', 'c']);
});

test('waiting for news answers as soon as there is some, or with none when the time is up', async () => {
  const news = make(), { cursor } = news.since('');
  const t = Date.now(), none = await news.wait(cursor, 50);
  assert.deepEqual([none.news, none.cursor], [[], cursor]);
  assert.ok(Date.now() - t >= 45);
  const soon = news.wait(cursor, 5000);
  await news.saw(chat('a', 'running')); await news.saw(chat('a', 'needs-you'));
  assert.deepEqual(what(await soon), [['needs-you', 'a', '', 'Title of a', 'Gist of a']]);
  // no cursor yet: no waiting, just the cursor
  assert.deepEqual((await news.wait('', 5000)).news, []);
});

test('news from another keeper is followed and carries that machine\'s name, until it cannot be reached', async () => {
  const news = make(), { cursor } = news.since(''), asked = [];
  const far = [{ cursor: 'f.1', news: [] }, { cursor: 'f.2', news: [{ at: 1, news: 'finished', machine: '', chat: 'x', title: 'X', gist: 'done it' }] }];
  await news.follow('far', async p => { asked.push(p); if (!far.length) throw new Error('gone'); return far.shift(); }).catch(() => {});
  assert.deepEqual(what(news.since(cursor)), [['finished', 'x', 'far', 'X', 'done it']]);
  assert.deepEqual(asked, ['/api/news?wait=25', '/api/news?wait=25&after=f.1', '/api/news?wait=25&after=f.2']);
  // followed again later: it carries on from where it was, so nothing in between is missed
  far.push({ cursor: 'f.3', news: [] });
  await news.follow('far', async p => { asked.push(p); if (!far.length) throw new Error('gone'); return far.shift(); }).catch(() => {});
  assert.equal(asked[3], '/api/news?wait=25&after=f.2');
});
