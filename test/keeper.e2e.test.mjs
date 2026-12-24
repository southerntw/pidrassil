// The whole keeper, started as a program, with a fake pi and a fake ssh on a temp HOME: nothing of yours is
// touched, no model is called, and "the other machine" is this one.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sessionBuilder, tmp } from './helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.dirname(HERE);
const home = tmp(), proj = path.join(home, 'proj'), sessions = path.join(home, 'sessions');
let keeper, base, token, speech;

const call = async (p, body, method = body ? 'POST' : 'GET') => {
  const r = await fetch(base + p, { method, headers: { authorization: 'Bearer ' + token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
  return { status: r.status, headers: r.headers, body: await (r.headers.get('content-type')?.includes('json') ? r.json() : r.text()) };
};
// read a chat's event stream until `until(event)` says stop
async function events(p, until) {
  const ac = new AbortController(), r = await fetch(base + p, { headers: { authorization: 'Bearer ' + token }, signal: ac.signal }), out = [], dec = new TextDecoder();
  let buf = '';
  try {
    for await (const chunk of r.body) {
      buf += dec.decode(chunk, { stream: true });
      for (let i; (i = buf.indexOf('\n\n')) >= 0;) {
        const f = buf.slice(0, i); buf = buf.slice(i + 2);
        const type = f.match(/^event: (.*)$/m)?.[1]; if (!type) continue;
        const e = { type, id: f.match(/^id: (.*)$/m)?.[1], data: JSON.parse(f.match(/^data: (.*)$/m)[1]) };
        out.push(e);
        if (until(e, out)) { ac.abort(); return out; }
      }
    }
  } catch (e) { if (e.name !== 'AbortError') throw e; }
  return out;
}
const freePort = () => new Promise(res => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const waitFor = async (fn, ms = 15000) => { for (const t = Date.now(); Date.now() - t < ms;) { const v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, 150)); } throw new Error('timed out waiting'); };

before(async () => {
  fs.mkdirSync(path.join(home, 'bin'), { recursive: true }); fs.mkdirSync(proj, { recursive: true });
  fs.symlinkSync(path.join(HERE, 'bin/fake-pi.mjs'), path.join(home, 'bin/pi'));
  fs.writeFileSync(path.join(proj, 'a.txt'), 'hello file'); fs.writeFileSync(path.join(proj, 'page.html'), '<html><head><title>x</title></head><body>hi</body></html>');
  const b = sessionBuilder('seed-1', proj);
  b.e('message', { message: { role: 'system', sections: { base: 'You are pi.' }, toolsAdded: [{ name: 'bash', description: 'Run a command' }] } });
  b.user('seeded question'); b.say([{ type: 'text', text: 'seeded answer' }, { type: 'toolCall', id: 'call-1', name: 'bash', arguments: { command: 'ls' } }]); b.result('call-1', 'a.txt');
  b.write(path.join(sessions, 'seed-1.jsonl'));
  // a stand-in Speech service: it answers with how many samples it heard
  speech = await new Promise(r => { const s = http.createServer(async (req, res) => {
    let n = 0; for await (const c of req) n += c.length;
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(req.url === '/health' ? { ok: true } : { text: `heard ${n / 2} samples`, ms: 1 }));
  }).listen(0, '127.0.0.1', () => r(s)); });
  const port = await freePort(), env = { PIDRASSIL_VOICE_URL: `http://127.0.0.1:${speech.address().port}`, ...process.env, HOME: home, XDG_DATA_HOME: path.join(home, 'data'), PATH: `${path.join(home, 'bin')}:${process.env.PATH}`, PIDRASSIL_PORT: String(port),
    PI_BIN: path.join(HERE, 'bin/fake-pi.mjs'), PIDRASSIL_SSH: path.join(HERE, 'bin/fake-ssh.mjs'), PI_CODING_AGENT_SESSION_DIR: sessions, PIDRASSIL_AUTO_TITLE: '0' };
  for (const k of ['PIDRASSIL_TOKEN', 'PIDRASSIL_HOST', 'PIDRASSIL_SOCK', 'PI_REMOTE_CONFIG', 'PI_CODING_AGENT_DIR', 'PI_REMOTE_ANCHOR_DIR']) delete env[k];
  keeper = spawn(process.execPath, [path.join(ROOT, 'keeper.mjs')], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  const url = await new Promise((res, rej) => { let out = ''; keeper.stdout.on('data', c => { out += c; const m = out.match(/(http:\/\/\S+)\/\?token=(\S+)/); if (m) res(m); }); keeper.on('exit', c => rej(new Error('keeper exited ' + c))); });
  base = url[1]; token = url[2];
});
after(async () => {
  speech?.close();
  spawnSync('pkill', ['-f', path.join(home, '.cache/pidrassil/keeper.mjs')]); // the keeper it started "on the other machine"
  if (keeper && keeper.exitCode === null) { const gone = new Promise(r => keeper.once('exit', r)); keeper.kill(); await gone; }
  // both keepers are gone, or going: retry, since one may still be writing its last lines
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test('the page and its scripts load without a token; the API does not', async () => {
  const html = await (await fetch(base + '/')).text();
  for (const [file, global] of [['chat-status.js', 'ChatStatus'], ['pending.js', 'Pending'], ['theme.js', 'Theme'], ['layout.js', 'Layout'], ['swipe.js', 'Swipe'], ['chime.js', 'Chime'], ['unread.js', 'Unread'], ['canvas-files.js', 'CanvasFiles'], ['figma.js', 'Figma'], ['cats.js', 'Cats'], ['reply-details.js', 'ReplyDetails'], ['plan.js', 'Plan'], ['jobs.js', 'Jobs'], ['subagents.js', 'Subagents'], ['extensions.js', 'Extensions'], ['dictation.js', 'Dictation']]) {
    // a query on the address (?v=1) only gets around a cache, as for dictation.js
    const src = html.match(new RegExp(`<script src="(${file.replace('.', '\\.')}(?:\\?v=\\d+)?)"></script>`))?.[1];
    assert.ok(src, file);
    const js = await fetch(base + '/' + src);
    assert.match(js.headers.get('content-type'), /javascript/);
    assert.match(await js.text(), new RegExp(`root\\.${global} =`));
  }
  assert.equal((await fetch(base + '/api/machines')).status, 401);
  assert.equal((await fetch(base + '/keeper.mjs')).status, 404);
});

test('a keeper that nothing would start again says so and refuses to restart', async () => {
  assert.equal((await call('/api/restart')).body.can, false);
  assert.equal((await call('/api/restart', {})).status, 409);
});

test('the keeper tells the page its version, from package.json', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.deepEqual((await call('/api/version')).body, { version: pkg.version });
});

test('no answer may be kept by a proxy: not even a 404 for a script the keeper does not serve', async () => {
  for (const p of ['/not-a-script.js', '/api/version']) {
    const r = await fetch(base + p, { headers: { authorization: 'Bearer ' + token } });
    assert.equal(r.headers.get('cache-control'), 'no-store', p);
  }
});

test('Dictation: the keeper says the Speech service is there, and passes a Phrase to it', async () => {
  assert.deepEqual((await call('/api/voice')).body, { on: true });
  const r = await fetch(base + '/api/voice', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/octet-stream' }, body: new Uint8Array(32000) });
  assert.deepEqual(await r.json(), { text: 'heard 16000 samples', ms: 1 });
  const big = await fetch(base + '/api/voice', { method: 'POST', headers: { authorization: 'Bearer ' + token }, body: new Uint8Array(60 * 32000 + 2) });
  assert.equal(big.status, 413);
});

test('the chat list is built from pi\'s session files', async () => {
  const { body } = await call('/api/tree');
  assert.deepEqual(body.projects.map(p => [p.cwd, p.chats.map(c => [c.id, c.title, c.cost])]), [[proj, [['seed-1', 'seeded question', 0.01]]]]);
  // no pi process of the keeper's has it, so its status is a guess from the file, and never news
  assert.equal(body.projects[0].chats[0].guessed, true);
  assert.deepEqual((await call('/api/machines')).body.machines.map(m => [m.key, m.base, m.treeUrl]), [['', '', '/api/tree']]);
});

test('a saved chat streams its history, and a resumed stream replays nothing', async () => {
  const first = await events('/api/chats/seed-1/events', e => e.type === 'synced');
  assert.deepEqual(first.filter(e => e.type === 'item').map(e => [e.data.id, e.data.k]), [['u1', 'user'], ['a2:0', 'say'], ['call-1', 'tool']]);
  assert.equal(first.find(e => e.data.id === 'call-1').data.out, 'a.txt');
  const again = await events(`/api/chats/seed-1/events?after=${first.at(-1).id}`, e => e.type === 'synced');
  assert.deepEqual(again.at(-1).data, { replayed: 0, resumed: true });
});

test('the keeper\'s settings: the Plan tool is on until you turn it off, and stays as you set it', async () => {
  assert.equal((await call('/api/settings')).body.plan, true);
  assert.equal((await call('/api/settings', { plan: false })).body.plan, false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, '.config/pidrassil/settings.json'), 'utf8')).plan, false);
  assert.equal((await call('/api/settings', { plan: true })).body.plan, true);
});

test('the keeper\'s settings: a default model, picked from the models pi has', async () => {
  assert.deepEqual((await call('/api/models')).body.models, [{ provider: 'fake', id: 'fake-1', name: 'Fake One' }]);
  assert.equal((await call('/api/settings')).body.defaultModel, '');
  assert.equal((await call('/api/settings', { defaultModel: 'fake/fake-1' })).body.defaultModel, 'fake/fake-1');
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, '.config/pidrassil/settings.json'), 'utf8')).defaultModel, 'fake/fake-1');
  await call('/api/settings', { defaultModel: '' });
});

test('the Extensions menu: install a package, switch it off, and a folder for your own', async () => {
  assert.deepEqual((await call('/api/extensions')).body.packages, []);
  assert.deepEqual((await call('/api/extensions', { install: 'npm:demo' })).body.packages.map(p => [p.source, p.on]), [['npm:demo', true]]);
  const off = (await call('/api/extensions', { package: 'npm:demo', on: false })).body;
  assert.deepEqual([off.packages[0].on, off.waiting], [false, 0]);
  assert.equal((await call('/api/extensions', { install: '--local' })).status, 400);
  const no = await call('/api/extensions', { install: 'npm:nope' });
  assert.deepEqual([no.status, no.body.error], [500, 'npm:nope is not in the registry']);
  const { cwd } = (await call('/api/extensions/folder', {})).body;
  assert.equal(cwd, path.join(home, '.pi/agent/extensions'));
  assert.ok(fs.statSync(cwd).isDirectory());
  assert.equal((await call('/api/extensions/reload', {})).body.packages.length, 1);
});

test('removing a project folder puts its chats in the trash, and undo brings them back', async () => {
  const old = path.join(home, 'old'), cwds = async () => (await call('/api/tree')).body.projects.map(p => p.cwd);
  fs.mkdirSync(old);
  const o = sessionBuilder('old-1', old); o.user('an old question'); o.write(path.join(sessions, 'old-1.jsonl'));
  assert.ok((await cwds()).includes(old));
  assert.deepEqual((await call('/api/projects/remove', { cwd: old })).body, { ids: ['old-1'], workspace: null });
  assert.ok(!(await cwds()).includes(old));
  assert.ok((await cwds()).includes(proj)); // only that folder
  assert.ok(fs.existsSync(old)); // its files stay
  assert.deepEqual((await call('/api/projects/restore', { ids: ['old-1'], workspace: null })).body, { restored: ['old-1'] });
  assert.ok((await cwds()).includes(old));
  await call('/api/projects/remove', { cwd: old }); // leave the list as the other tests expect it
});

test('harness, files and previews of a chat', async () => {
  const h = (await call('/api/chats/seed-1/harness')).body;
  assert.deepEqual([h.tools.map(t => t.name), h.sections, h.cwd], [['bash'], [{ name: 'base', len: 11 }], proj]);
  assert.deepEqual([h.context.sections, h.context.compacted], [[{ name: 'base', tokens: 3 }], false]); // what the next request would carry, for the Trace
  assert.ok(h.context.tools > 0 && h.context.messages > 0);
  assert.deepEqual((await call('/api/chats/seed-1/skills')).body.skills, [{ name: 'demo', desc: 'A demo skill', dir: '/skills/demo' }]);
  assert.deepEqual((await call('/api/chats/seed-1/files')).body.files.sort(), ['a.txt', 'page.html']);
  assert.equal((await call('/api/chats/seed-1/file?path=a.txt')).body.text, 'hello file');
  assert.equal((await call('/api/chats/seed-1/file?path=../sessions/seed-1.jsonl')).status, 400);
  const dl = await call('/api/chats/seed-1/download?path=a.txt');
  assert.deepEqual([dl.status, dl.body, dl.headers.get('content-type')], [200, 'hello file', 'application/octet-stream']);
  assert.match(dl.headers.get('content-disposition'), /^attachment; filename="a\.txt"/);
  assert.equal((await call('/api/chats/seed-1/download?path=../sessions/seed-1.jsonl')).status, 400);
  assert.equal((await call('/api/chats/seed-1/download?path=nope.txt')).status, 404);
  const { base: pv } = (await call('/api/chats/seed-1/preview')).body, page = await fetch(base + pv + 'page.html');
  assert.match(page.headers.get('content-security-policy'), /^sandbox/);
  assert.match(await page.text(), /__pidrassil/);
  assert.equal((await fetch(base + pv + '../a.txt')).status, 404);
  // an Outside page: a link for its folder is made when it is opened, and reads nothing above it
  const out = path.join(home, 'diagrams'); fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'map.html'), '<p>map</p>'); fs.writeFileSync(path.join(out, 'map.png'), 'png');
  const op = (await call('/api/chats/seed-1/preview?path=' + encodeURIComponent(path.join(out, 'map.html')))).body;
  assert.equal(op.rel, 'map.html');
  assert.match(await (await fetch(base + op.base + 'map.html')).text(), /<p>map<\/p>/);
  assert.equal(await (await fetch(base + op.base + 'map.png')).text(), 'png');
  assert.equal((await fetch(base + op.base + '..%2Fproj%2Fa.txt')).status, 404);
  assert.equal((await call('/api/chats/seed-1/preview?path=diagrams/map.html')).status, 400);
});

test('a new chat runs a turn; afterwards the live items and the session file agree', async () => {
  const { body: chat } = await call('/api/chats', { cwd: proj });
  assert.ok(chat.id && chat.live);
  // done when the reply is there and the run has ended, whichever is seen last
  const stream = events(`/api/chats/${chat.id}/events`, (e, all) => all.some(x => x.data.id === 'a2:0') && all.findLast(x => x.type === 'meta').data.ended === 'done');
  await new Promise(r => setTimeout(r, 100));
  assert.equal((await call(`/api/chats/${chat.id}/prompt`, { message: 'hi' })).status, 200);
  const seen = await stream, items = new Map();
  for (const e of seen) { if (e.type === 'item') items.set(e.data.id, e.data); else if (e.type === 'delta') items.get(e.data.id).txt += e.data.d; }
  assert.deepEqual([...items.values()].map(i => [i.id, i.txt]), [['u1', 'hi'], ['a2:0', 'You said: hi']]);
  assert.deepEqual((await call(`/api/chats/${chat.id}/name`, { name: '  My   chat ' })).body, { name: 'My chat' });
  assert.equal((await call(`/api/chats/${chat.id}/title`, {})).body.name, 'A Fake Title');
  // the same chat as a keeper that only has the file would show it
  const { Transcript } = await import('../lib/transcript.mjs'), { openSession } = await import('../lib/session-file.mjs');
  const saved = new Transcript({ cwd: proj }).replay((await openSession(path.join(sessions, chat.id + '.jsonl'))).branch());
  assert.deepEqual([...saved.items.values()].map(i => [i.id, i.txt]), [['u1', 'hi'], ['a2:0', 'You said: hi']]);
  assert.equal(saved.set.name, 'A Fake Title');
  const listed = (await call('/api/tree')).body.projects[0].chats.find(c => c.id === chat.id);
  assert.deepEqual([listed.title, listed.status, listed.ended, listed.guessed, listed.gist], ['A Fake Title', 'idle', 'done', undefined, 'You said: hi']);
});

test('news: a run that ends by itself is news, with the chat\'s title and the gist of pi\'s reply', async () => {
  const { cursor } = (await call('/api/news')).body;
  const { body: chat } = await call('/api/chats', { cwd: proj });
  const waiting = call(`/api/news?after=${cursor}&wait=10`);
  await call(`/api/chats/${chat.id}/prompt`, { message: 'any news?' });
  const { body } = await waiting;
  assert.deepEqual(body.news.map(n => [n.news, n.machine, n.chat, n.title, n.gist]), [['finished', '', chat.id, 'any news?', 'You said: any news?']]);
  assert.deepEqual((await call(`/api/news?after=${body.cursor}`)).body.news, []);
});

test('a `!` command runs through pi, streams its output, and is saved in the chat', async () => {
  const { body: chat } = await call('/api/chats', { cwd: proj });
  const stream = events(`/api/chats/${chat.id}/events`, (e, all) => all.some(x => x.type === 'item' && x.data.id === 'b1' && x.data.run === false));
  await new Promise(r => setTimeout(r, 100));
  assert.equal((await call(`/api/chats/${chat.id}/bash`, { command: 'hello there' })).status, 200);
  const seen = await stream;
  assert.ok(seen.some(e => e.type === 'delta' && e.data.id === 'b1'));
  const { Transcript } = await import('../lib/transcript.mjs'), { openSession } = await import('../lib/session-file.mjs');
  const saved = new Transcript({ cwd: proj }).replay((await openSession(path.join(sessions, chat.id + '.jsonl'))).branch());
  const { seq, ...last } = seen.findLast(e => e.type === 'item' && e.data.id === 'b1').data;
  assert.deepEqual(last, JSON.parse(JSON.stringify(saved.items.get('b1'))));
});

test('a background job: listed with the chat, its output read, and stopped', async () => {
  const { body: chat } = await call('/api/chats', { cwd: proj });
  const jobsOf = all => all.findLast(x => x.type === 'meta')?.data.jobs || [];
  const started = events(`/api/chats/${chat.id}/events`, (e, all) => jobsOf(all).length === 1 && all.findLast(x => x.type === 'meta').data.status === 'idle');
  await new Promise(r => setTimeout(r, 100));
  await call(`/api/chats/${chat.id}/prompt`, { message: 'bg make all' });
  const [job] = jobsOf(await started);
  assert.deepEqual([job.id, job.name, job.cmd, job.end, job.log], ['bg1', 'a job', 'make all', undefined, undefined]);
  assert.deepEqual((await call(`/api/chats/${chat.id}/jobs?open=bg1`)).body, { last: { bg1: 'make all' }, text: 'make all\n' });
  const stopped = events(`/api/chats/${chat.id}/events`, (e, all) => all.some(x => x.type === 'item' && x.data.k === 'job'));
  await new Promise(r => setTimeout(r, 100));
  assert.equal((await call(`/api/chats/${chat.id}/stopjob`, { id: 'bg1' })).status, 200);
  const seen = await stopped;
  assert.equal((await call(`/api/chats/${chat.id}/stopjob`, { id: 'bg1' })).status, 400);
  const card = seen.findLast(e => e.type === 'item' && e.data.k === 'job').data;
  assert.deepEqual([card.job, card.how], ['bg1', 'killed']);
  assert.deepEqual((await call(`/api/chats/${chat.id}/jobs?card=${card.id}`)).body, { text: 'make all\n', gone: false });
});

test('a chat\'s terminal: opened, typed in and watched over http, and it says when the shell is gone', async t => {
  if (spawnSync('python3', ['-c', '']).status !== 0) return t.skip('needs python3');
  const { body: chat } = await call('/api/chats', { cwd: proj }), p = `/api/chats/${chat.id}`;
  const none = await events(`${p}/terminal`, e => e.type === 'exit');
  assert.deepEqual(none.map(e => e.type), ['exit']);
  assert.equal((await call(`${p}/keys`, { data: 'ls\n' })).status, 409);
  assert.deepEqual((await call(`${p}/terminal`, { cols: 80, rows: 24 })).body, { alive: true });
  const screen = events(`${p}/terminal`, e => e.type === 'exit');
  await new Promise(r => setTimeout(r, 200));
  await call(`${p}/keys`, { data: 'cat a.txt; exit 3\n' });
  const seen = await screen;
  assert.equal(seen[0].type, 'reset');
  assert.match(seen.filter(e => e.type === 'out').map(e => e.data.data).join(''), /hello file/);
  assert.deepEqual(seen.at(-1).data, { code: 3, error: '' });
});

test('a chat\'s Board is kept by the keeper, and goes to the trash and back with the chat', async () => {
  const stroke = { t: 'pen', c: 0, w: 0, p: [1, 2, 3, 4] };
  assert.deepEqual((await call('/api/chats/seed-1/board')).body, { v: 1, shapes: [] });
  assert.deepEqual((await call('/api/chats/seed-1/board', { shapes: [stroke] })).body, { shapes: 1 });
  assert.deepEqual((await call('/api/chats/seed-1/board')).body, { v: 1, shapes: [stroke] });
  assert.equal((await call('/api/chats/seed-1/board', { shapes: 'no' })).status, 400);
});

test('deleting a chat moves it to the trash, and it can be put back', async () => {
  const file = path.join(sessions, 'seed-1.jsonl');
  assert.deepEqual((await call('/api/chats/seed-1/delete', {})).body, { id: 'seed-1' });
  assert.equal(fs.existsSync(file), false);
  assert.equal((await call('/api/chats/seed-1/harness')).status, 404);
  assert.equal((await call('/api/chats/seed-1/board')).status, 404);
  assert.deepEqual((await call('/api/trash/restore', { id: 'seed-1' })).body, { id: 'seed-1', cwd: proj });
  assert.equal(fs.existsSync(file), true);
  assert.equal((await call('/api/chats/seed-1/board')).body.shapes.length, 1); // its Board came back with it
});

test('"pi there": the keeper ships itself over ssh, starts, and is reached through a tunnel', async () => {
  assert.equal((await call('/api/machines', { dest: 'bad dest', mode: 'agent' })).status, 400);
  await call('/api/machines', { dest: 'far', mode: 'agent' });
  const m = await waitFor(async () => { const x = (await call('/api/machines')).body.machines.find(m => m.key === 'far'); if (x.status === 'offline') throw new Error(x.err); return x.status === 'online' && x; });
  assert.deepEqual(fs.readdirSync(path.join(home, '.cache/pidrassil/lib')).sort(), fs.readdirSync(path.join(ROOT, 'lib')).sort());
  const far = await call(m.treeUrl);
  assert.equal(far.status, 200, JSON.stringify(far.body));
  assert.ok(far.body.projects[0].chats.some(c => c.id === 'seed-1'));
  const hist = await events(`${m.base}/api/chats/seed-1/events`, e => e.type === 'synced');
  assert.deepEqual(hist.filter(e => e.type === 'item').map(e => e.data.id), ['u1', 'a2:0', 'call-1']);
  // its keeper decides its news, and this one passes it on under the machine's key. Following starts on its own
  // time, and a run before that is not news, so keep making runs until one is
  let { cursor } = (await call('/api/news')).body, heard = [];
  const { body: farChat } = await call(`${m.base}/api/chats`, { cwd: proj });
  for (const t = Date.now(); !heard.length && Date.now() - t < 20000;) {
    await call(`${m.base}/api/chats/${farChat.id}/prompt`, { message: 'from far' });
    const r = (await call(`/api/news?after=${cursor}&wait=2`)).body;
    heard = r.news.filter(n => n.chat === farChat.id); cursor = r.cursor;
  }
  assert.deepEqual(heard.map(n => [n.news, n.machine, n.gist])[0], ['finished', 'far', 'You said: from far']);
  await call('/api/machines', { remove: 'far' });
  assert.equal((await call(m.treeUrl)).status, 404);
});
