import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { Chat } from '../lib/chat.mjs';
import { openSession } from '../lib/session-file.mjs';
import { sessionBuilder, chatDeps, listen, turn, tmp } from './helpers.mjs';

const texts = chat => [...chat.items.values()].map(it => it.txt ?? it.tool);
// a saved chat with one exchange, in a temp folder
function saved(deps = chatDeps()) {
  const b = sessionBuilder('sess-1', '/work'); b.user('hello'); b.say('hi there');
  const file = b.write(path.join(tmp(), 'sess-1.jsonl'));
  deps.state.sessionId = 'sess-1'; deps.state.sessionFile = file;
  return { b, file, deps, chat: new Chat('sess-1', '/work', file, deps) };
}
// what pi does for a turn: say it, and write it to the session file
function play(chat, b, t) {
  for (const r of t.events) chat.pi.emit(r);
  b.e('message', { message: t.user }); b.e('message', { message: t.message }); for (const r of t.results) b.e('message', { message: r });
  b.write(chat.file);
}

test('opening a saved chat shows its history without starting pi', async () => {
  const { chat, deps } = saved();
  await chat.ensureLoaded();
  assert.deepEqual(texts(chat), ['hello', 'hi there']);
  assert.equal(deps.pis.length, 0);
  assert.equal(chat.status, 'idle');
  assert.equal(chat.model, 'fake-1');
  assert.equal(chat.spent.replies, 1);
});

test('a prompt starts pi on the session file and the run shows up as items', async () => {
  const { chat, deps, b } = saved();
  await chat.prompt('what now?');
  assert.equal(deps.pis.length, 1);
  assert.equal(deps.pis[0].opts.sessionFile, chat.file);
  assert.deepEqual(chat.pi.sent.map(c => c.type), ['get_state', 'prompt']);
  chat.pi.emit({ type: 'agent_start' });
  assert.equal(chat.status, 'running');
  play(chat, b, turn('what now?', ['Reading.', { id: 'call-1', tool: 'read', args: { path: '/work/a' }, out: 'A' }]));
  assert.deepEqual(texts(chat), ['hello', 'hi there', 'what now?', 'Reading.', 'read']);
  assert.equal(chat.items.get('call-1').out, 'A');
  assert.deepEqual([chat.status, chat.ended], ['idle', 'done']);
  assert.equal(chat.spent.replies, 2);
});

test('while the agent works, a message steers it or waits, as asked', async () => {
  const { chat } = saved();
  await chat.prompt('go');
  chat.pi.emit({ type: 'agent_start' });
  await chat.prompt('also this', [], 'followUp');
  await chat.prompt('no, this');
  assert.deepEqual(chat.pi.sent.filter(c => c.type === 'prompt').map(c => c.streamingBehavior), [undefined, 'followUp', 'steer']);
});

test('reading the file again after a live run changes nothing for clients that kept up', async () => {
  const { chat, b } = saved();
  await chat.prompt('what now?');
  play(chat, b, turn('what now?', ['Reading.', { id: 'call-1', tool: 'read', args: { path: '/work/a' }, out: 'A' }, 'Done.']));
  chat.note('a note only this keeper knows');
  const before = [...chat.items.keys()], epoch = chat.epoch;
  await chat.stopPi();
  const events = listen(chat);
  chat.loaded = false;
  await chat.ensureLoaded();
  assert.equal(chat.epoch, epoch);
  assert.deepEqual([...chat.items.keys()], before);
  assert.deepEqual(events.filter(e => e.type === 'reset'), []);
  assert.deepEqual(events.filter(e => e.type === 'item' && e.data.k === 'user'), []);
});

test('a different branch under the chat: clients are reset when its shape differs, updated in place when it does not', async () => {
  const { chat, file } = saved();
  await chat.ensureLoaded();
  const epoch = chat.epoch, events = listen(chat);
  const rewrite = (...build) => { const b = sessionBuilder('sess-1', '/work'); for (const f of build) f(b); b.write(file); const t = new Date(Date.now() + 5000 * (events.length + 1)); fs.utimesSync(file, t, t); };
  rewrite(b => b.user('another question'), b => b.say('another answer'));
  await chat.ensureLoaded();
  assert.equal(chat.epoch, epoch);
  assert.deepEqual(texts(chat), ['another question', 'another answer']);
  assert.deepEqual(events.filter(e => e.type === 'item').map(e => e.data.txt), ['another question', 'another answer']);
  rewrite(b => b.user('one'), b => b.user('two'), b => b.say('three'));
  await chat.ensureLoaded();
  assert.notEqual(chat.epoch, epoch);
  assert.ok(events.some(e => e.type === 'reset'));
  assert.deepEqual(texts(chat), ['one', 'two', 'three']);
});

test('a stopped run ends as aborted; a pi that dies mid-run ends as exited, with a note', async () => {
  const { chat, b } = saved();
  await chat.prompt('go');
  play(chat, b, turn('go', ['Part'], { stopReason: 'aborted' }));
  assert.deepEqual([chat.status, chat.ended], ['idle', 'aborted']);
  chat.pi.emit({ type: 'agent_start' });
  const pi = chat.pi; pi.stderr = 'boom\n'; pi.exit(1);
  assert.deepEqual([chat.status, chat.ended, chat.live], ['idle', 'exited', false]);
  assert.match(texts(chat).at(-1), /pi exited \(1\)\. boom/);
});

test('a question from an extension makes the chat need you until it is answered', async () => {
  const { chat } = saved();
  await chat.prompt('go');
  chat.pi.emit({ type: 'extension_ui_request', id: 'q1', method: 'confirm', title: 'Delete it?' });
  assert.equal(chat.status, 'needs-you');
  chat.pi.emit({ type: 'extension_ui_request', id: 'n1', method: 'notify', message: 'fyi' });
  assert.equal(chat.asks.size, 1);
  assert.equal(chat.answer('q1', { confirmed: true }), true);
  assert.deepEqual(chat.pi.told, [{ type: 'extension_ui_response', id: 'q1', confirmed: true }]);
  assert.equal(chat.items.get('ask:q1').res, 'Yes');
  assert.equal(chat.status, 'idle');
  assert.equal(chat.answer('q1', { confirmed: true }), false);
});

test('clients get every change with a position, and meta when the status changes', async () => {
  const { chat } = saved();
  await chat.ensureLoaded();
  const events = listen(chat);
  await chat.prompt('go');
  for (const r of turn('go', ['Okay.']).events) chat.pi.emit(r);
  const kinds = events.map(e => e.type);
  assert.ok(kinds.includes('delta') && kinds.includes('item') && kinds.includes('meta'));
  assert.deepEqual(events.filter(e => e.type === 'meta').map(e => e.data.status).filter((s, i, a) => s !== a[i - 1]), ['idle', 'running', 'idle']);
  assert.equal(events.at(-1).id.split('.')[0], chat.epoch);
});

test('viewing an older branch is read-only; replying on it makes it the current one', async () => {
  const deps = chatDeps(), b = sessionBuilder('sess-1', '/work');
  b.user('start'); const reply = b.say('ok');
  b.user('old question'); const oldEnd = b.say('old answer');
  b.user('new question', reply); b.say('new answer');
  const file = b.write(path.join(tmp(), 's.jsonl')), chat = new Chat('sess-1', '/work', file, deps);
  await chat.ensureLoaded();
  assert.deepEqual(texts(chat), ['start', 'ok', 'new question', 'new answer']);
  assert.equal(chat.meta().branches.length, 2);
  assert.deepEqual(await chat.viewBranch(oldEnd), { viewing: oldEnd });
  assert.deepEqual(texts(chat), ['start', 'ok', 'old question', 'old answer']);
  assert.equal(deps.pis.length, 0);
  await chat.prompt('continue the old one');
  assert.equal(chat.leaf, null);
  assert.equal((await openSession(file)).branches().find(x => x.current).last, 'old question');
  await assert.rejects(chat.viewBranch('gone'), /not in this chat/);
});

test('a title comes from a bare pi and is saved through the chat\'s own pi', async () => {
  const { chat } = saved();
  assert.deepEqual(await chat.generateTitle(), { name: 'A Fake Title' });
  assert.deepEqual(chat.pi.sent.at(-1), { type: 'set_session_name', name: 'A Fake Title' });
  await assert.rejects(new Chat('x', '/work', null, chatDeps()).generateTitle(), /Nothing to name yet/);
});

test('a finished first run names the chat when the setting is on', async () => {
  const deps = chatDeps(); deps.settings.autoTitle = true;
  const { chat } = saved(deps);
  await chat.prompt('go');
  for (const r of turn('go', ['Okay.']).events) chat.pi.emit(r);
  await chat.titling;
  assert.equal(chat.name, 'A Fake Title');
});

test('summaries are kept through the store the chat was given', async () => {
  const { chat, deps } = saved();
  const s = await chat.summarize();
  assert.deepEqual([s.text, s.turns], ['A Fake Title', 1]);
  assert.equal(deps.summaries.get('sess-1'), s);
  assert.equal(chat.meta().summary, s);
});

test('fork: another pi makes the new chat and stays with it; this chat is untouched', async () => {
  const forkedFile = path.join(tmp(), 'fork.jsonl');
  const fb = sessionBuilder('fork-1', '/work'); fb.user('hello'); fb.say('hi there'); fb.write(forkedFile);
  const deps = chatDeps({ answers: {
    get_fork_messages: { messages: [{ entryId: 'e1', text: 'hello' }, { entryId: 'e3', text: 'second' }] },
    fork: (cmd, pi) => { pi.forkedAt = cmd.entryId; return { text: 'second' }; },
  } });
  const { chat } = saved(deps);
  deps.pi.start = (start => o => { const pi = start(o); if (deps.pis.length === 1) pi.send = (send => async cmd => cmd.type === 'get_state' ? { ...deps.state, sessionId: 'fork-1', sessionFile: forkedFile } : send(cmd))(pi.send); return pi; })(deps.pi.start);
  const r = await chat.fork(1, 'second');
  assert.deepEqual(r, { id: 'fork-1', text: 'second' });
  assert.equal(deps.pis[0].forkedAt, 'e3');
  const c = deps.registered[0];
  assert.deepEqual([c.id, c.file, c.live], ['fork-1', forkedFile, true]);
  assert.deepEqual(texts(c), ['hello', 'hi there']);
  assert.equal(chat.live, false);
  await assert.rejects(new Chat('x', '/work', null, chatDeps()).fork(0, ''), /nothing saved to fork/);
});

test('a new chat asks pi for its id, and says so when pi cannot start', async () => {
  const c = await Chat.create('/work', chatDeps());
  assert.deepEqual([c.id, c.live, c.loaded], ['new-1', true, true]);
  const failing = chatDeps({ answers: { get_state: new Error('no credentials') } });
  await assert.rejects(Chat.create('/work', failing), /no credentials/);
  assert.equal(failing.pis[0].alive, false);
});

test('harness: a new chat has no file yet, so its skills come from pi', async () => {
  const c = await Chat.create('/work', chatDeps({ answers: { get_commands: { commands: [{ name: 'skill:demo', source: 'skill', description: 'Demo', sourceInfo: { path: '/s/demo/SKILL.md' } }, { name: 'model', source: 'builtin' }] } } }));
  const h = await c.harness();
  assert.deepEqual(h.skills, [{ name: 'demo', desc: 'Demo', dir: '/s/demo' }]);
  assert.equal(h.cwd, '/work');
});

test('skills: a saved chat asks a short-lived pi, so skills only you can call are listed too', async () => {
  const commands = [{ name: 'skill:statechart', source: 'skill', description: 'Draw it', sourceInfo: { path: '/s/statechart/SKILL.md' } }, { name: 'model', source: 'builtin' }];
  const { chat, deps } = saved(chatDeps({ answers: { get_commands: { commands } } }));
  assert.deepEqual(await chat.skills(), [{ name: 'statechart', desc: 'Draw it', dir: '/s/statechart' }]);
  assert.equal(deps.pis.length, 1);
  assert.deepEqual([deps.pis[0].opts.sessionFile, deps.pis[0].alive, chat.live], [null, false, false]); // not the chat's pi, and gone
  await chat.prompt('go'); // a chat with its own pi asks that one
  await chat.skills();
  assert.equal(deps.pis.length, 2);
  assert.ok(chat.pi.sent.some(c => c.type === 'get_commands'));
});

test('dispose stops pi quietly and hangs up on clients', async () => {
  const { chat } = saved();
  await chat.prompt('go'); chat.pi.emit({ type: 'agent_start' });
  const pi = chat.pi, res = { write() {}, end() { res.ended = true; } }; chat.subs.add(res);
  const n = chat.items.size;
  await chat.dispose();
  assert.deepEqual([pi.alive, res.ended, chat.subs.size, chat.items.size], [false, true, 0, n]);
});

test('a `!` command runs through pi and shows its output; Stop aborts it, and it is refused during a run', async () => {
  let finish, started;
  const running = new Promise(r => { started = r; });
  const deps = chatDeps({ answers: { bash: (cmd, pi) => new Promise(res => { pi.emit({ type: 'bash_execution_update', delta: 'a.txt\n' }); finish = res; started(); }) } });
  const { chat } = saved(deps), events = listen(chat);
  assert.deepEqual(await chat.bash('  ls  ', true), {});
  await running;
  assert.deepEqual(chat.pi.sent.at(-1), { type: 'bash', command: 'ls', excludeFromContext: true });
  assert.equal(chat.meta().shell, true);
  assert.equal(chat.items.get('b1').txt, 'a.txt\n');
  assert.ok(events.some(e => e.type === 'delta' && e.data.id === 'b1'));
  await assert.rejects(chat.bash('pwd'), /already running/);
  assert.equal(chat.retirable(0), false);
  await chat.abort();
  assert.equal(chat.pi.sent.at(-1).type, 'abort_bash');
  finish({ output: 'a.txt\n', exitCode: null, cancelled: true });
  await new Promise(r => setImmediate(r));
  assert.deepEqual([chat.items.get('b1').run, chat.items.get('b1').err, chat.meta().shell], [false, true, false]);

  chat.pi.emit({ type: 'agent_start' });
  await assert.rejects(chat.bash('ls'), /Wait for the agent/);
  await assert.rejects(chat.bash('  '), /Type a command/);
});

test('a `!` command pi could not run ends stopped, with a note saying why', async () => {
  const { chat } = saved(chatDeps({ answers: { bash: new Error('no shell') } }));
  await chat.bash('ls');
  await new Promise(r => setImmediate(r));
  assert.deepEqual([chat.items.get('b1').run, chat.items.get('b1').cancelled, chat.shelling], [false, true, false]);
  assert.match([...chat.items.values()].at(-1).txt, /The command failed: no shell/);
});

test('a pi process with a background job running is not retired for being idle', async () => {
  const { chat } = saved();
  await chat.prompt('run the tests overnight');
  const pi = chat.pi, soon = -1; // idle for longer than this already
  pi.emit({ type: 'agent_start' });
  pi.emit({ type: 'tool_execution_end', toolCallId: 'call-1', toolName: 'bg_run', result: { content: [{ type: 'text', text: 'Started bg1' }], details: { id: 'bg1', log: '/tmp/pi-bg/41-bg1.log' } } });
  pi.emit({ type: 'agent_settled' });
  assert.equal(chat.status, 'idle');
  assert.equal(chat.retirable(soon), false); // retiring pi would stop the job, and nothing would report it
  pi.emit({ type: 'agent_start' });
  pi.emit({ type: 'message_start', message: { role: 'custom', customType: 'background-job', display: true, content: 'Background job finished: bg1', details: { headline: 'bg1 exited 0 · 7h 2m' } } });
  assert.equal(chat.retirable(soon), false); // pi is telling you about it
  pi.emit({ type: 'agent_settled' });
  assert.equal(chat.retirable(soon), true);
});

test('when what pi loads changes, an idle chat drops its pi at once and a busy one before its next message', async () => {
  const { chat, deps } = saved();
  assert.equal(await chat.refreshPi(), false); // no pi: nothing to do
  await chat.prompt('one');
  chat.pi.emit({ type: 'agent_start' });
  assert.equal(await chat.refreshPi(), true);
  assert.equal(chat.live, true); // it works on
  chat.pi.emit({ type: 'agent_settled' });
  const before = deps.pis.length;
  await chat.prompt('two');
  assert.equal(deps.pis.length, before + 1);
  await chat.prompt('three');
  assert.equal(deps.pis.length, before + 1); // once is enough
  assert.equal(await chat.refreshPi(), false);
  assert.equal(chat.live, false);
});

test('a chat with nothing saved yet keeps its pi: another one would start another chat', async () => {
  const chat = await Chat.create('/work', chatDeps());
  assert.equal(await chat.refreshPi(), true);
  assert.equal(chat.live, true);
});

test('background jobs go with their pi process: the next one starts with none', async () => {
  const { chat } = saved();
  await chat.prompt('run the tests');
  chat.pi.emit({ type: 'tool_execution_end', toolCallId: 'call-1', toolName: 'bg_run', result: { content: [], details: { id: 'bg1', log: '/tmp/x.log' } } });
  chat.pi.exit(1);
  await chat.prompt('again');
  assert.equal(chat.retirable(-1), true);
});

// what pi-background sends when a job starts and when it is over
const bgStart = (id, args, log) => [{ type: 'tool_execution_start', toolCallId: 'call-' + id, toolName: 'bg_run', args }, { type: 'tool_execution_end', toolCallId: 'call-' + id, toolName: 'bg_run', result: { content: [{ type: 'text', text: 'Started ' + id }], details: { id, log } } }];
const bgOver = headline => ({ type: 'message_start', message: { role: 'custom', customType: 'background-job', display: true, content: 'Background job finished', details: { headline } } });

test('a chat tells its clients about the background jobs that run; one that is over is a Job card', async () => {
  const { chat } = saved(), events = listen(chat);
  await chat.prompt('run the tests');
  for (const r of bgStart('bg1', { command: 'npm test', name: 'tests' }, '/tmp/x-bg1.log')) chat.pi.emit(r);
  const [job] = chat.meta().jobs;
  assert.deepEqual({ ...job, at: 0 }, { id: 'bg1', name: 'tests', cmd: 'npm test', at: 0 }); // not where its log is: that is the keeper's to read
  assert.ok(Date.now() - job.at < 5000);
  assert.deepEqual(events.filter(e => e.type === 'meta').at(-1).data.jobs, [job]);
  chat.pi.emit(bgOver('bg1 exited 1 · 12s'));
  assert.deepEqual(events.filter(e => e.type === 'meta').at(-1).data.jobs, []);
  assert.deepEqual((({ k, job, how, code }) => [k, job, how, code])([...chat.items.values()].at(-1)), ['job', 'bg1', 'exited', 1]);
});

test('a Job card\'s history: what the job printed, read from pi-background\'s log while the machine keeps it', async () => {
  const { chat } = saved(), dir = path.join(tmp(), 'pi-bg'), log = path.join(dir, '41-bg1.log');
  fs.mkdirSync(dir); fs.writeFileSync(log, 'ok 1/2\nok 2/2\ntests done\n'); fs.writeFileSync(path.join(dir, 'secret.txt'), 'no');
  await chat.prompt('go');
  const report = (id, file) => ({ type: 'message_start', message: { role: 'custom', customType: 'background-job', display: true, content: `Background job finished: ${id} [exit 0, 1s] npm test\n  log: ${file}\nLast lines:\nx`, details: { headline: `${id} exited 0 · 1s` } } });
  chat.pi.emit(report('bg1', log)); chat.pi.emit(report('bg2', path.join(dir, '41-bg2.log'))); chat.pi.emit(report('bg3', path.join(dir, 'secret.txt')));
  assert.deepEqual(await chat.jobHistory('j1'), { text: 'ok 1/2\nok 2/2\ntests done\n', gone: false });
  assert.deepEqual(await chat.jobHistory('j2'), { text: '', gone: true }); // the machine restarted since
  assert.deepEqual(await chat.jobHistory('j3'), { text: '', gone: true }); // not a log of pi-background's
  assert.deepEqual(await chat.jobHistory('u1'), { text: '', gone: true });
});

test('a background job\'s output: the end of what it printed, and its last line', async () => {
  const { chat } = saved(), dir = tmp(), log = path.join(dir, 'bg1.log');
  fs.writeFileSync(log, 'x'.repeat(100000) + '\nok 1/3\n\x1b[32mok 2/3\x1b[0m\n 10%\r 50%\r 90%\n\n');
  fs.writeFileSync(path.join(dir, 'bg2.log'), '');
  await chat.prompt('go');
  for (const r of [...bgStart('bg1', { command: 'npm test' }, log), ...bgStart('bg2', { command: 'make' }, path.join(dir, 'bg2.log')), ...bgStart('bg3', { command: 'x' }, path.join(dir, 'gone.log'))]) chat.pi.emit(r);
  const out = await chat.jobsOutput('bg1');
  assert.deepEqual(out.last, { bg1: '90%', bg2: '', bg3: '' });
  assert.ok(out.text.endsWith('ok 1/3\nok 2/3\n 90%\n\n'), JSON.stringify(out.text.slice(-40)));
  assert.ok(out.text.length < 70000 && out.text.startsWith('…')); // only the end of a long log
  assert.equal((await chat.jobsOutput()).text, '');
  assert.equal((await chat.jobsOutput('bg9')).text, ''); // not a job of this chat
});

test('stopping a background job asks pi-background for it, with its /bg command', async () => {
  const { chat } = saved();
  await assert.rejects(chat.stopJob('bg1'), { code: 400 });
  await chat.prompt('go');
  for (const r of bgStart('bg1', { command: 'npm test' }, '/tmp/x.log')) chat.pi.emit(r);
  await chat.stopJob('bg1');
  assert.deepEqual(chat.pi.sent.at(-1), { type: 'prompt', message: '/bg kill bg1' });
  chat.pi.emit(bgOver('bg1 killed · 3s'));
  assert.deepEqual(chat.meta().jobs, []);
  await assert.rejects(chat.stopJob('bg1'), { code: 400 }); // it is over
  await assert.rejects(chat.stopJob('bg1; rm -rf /'), { code: 400 });
});

test('a chat\'s terminal: started in its folder when first opened, resized after, gone with the chat', async t => {
  if (spawnSync('python3', ['-c', '']).status !== 0) return t.skip('needs python3');
  const dir = tmp(), deps = chatDeps();
  const chat = new Chat('sess-1', dir, null, deps);
  t.after(() => chat.closeTerminal()); // a failed check must not leave a shell keeping the tests alive
  assert.throws(() => chat.typeInTerminal('ls\n'), { code: 409 });
  assert.deepEqual(await chat.openTerminal({ cols: 90, rows: 20 }), { alive: true });
  const term = chat.term;
  await chat.openTerminal({ cols: 91, rows: 21 });
  assert.equal(chat.term, term); // the same shell, at a new size
  chat.typeInTerminal('stty size; pwd\n');
  await new Promise((res, rej) => { const t0 = Date.now(); const tick = () => term.backlog.includes(dir) && term.backlog.includes('21 91') ? res() : Date.now() - t0 > 5000 ? rej(new Error(term.backlog)) : setTimeout(tick, 50); tick(); });
  assert.equal(deps.pis.length, 0); // pi is not needed for a terminal
  const gone = new Promise(r => term.subs.add(type => type === 'exit' && r()));
  await chat.dispose();
  await gone;
  assert.equal(term.alive, false);
});

test('a new chat left empty is abandoned once no one has had it open for a while; one with a message is not', async () => {
  const chat = await Chat.create('/work', chatDeps()), res = { write() {}, end() {} };
  chat.join(res);
  assert.equal(chat.abandoned(0), false); // open
  chat.leave(res);
  assert.equal(chat.abandoned(60000), false); // just left: a reload may still come back for it
  chat.seen = chat.active = Date.now() - 61000;
  assert.equal(chat.abandoned(60000), true);
  await chat.prompt('hello'); chat.pi.emit({ type: 'agent_start' });
  chat.seen = chat.active = Date.now() - 61000;
  assert.equal(chat.abandoned(60000), false);
  const { chat: old } = saved(); old.seen = old.active = 0;
  assert.equal(old.abandoned(60000), false); // saved on disk
});
