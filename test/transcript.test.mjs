import test from 'node:test';
import assert from 'node:assert/strict';
import { Transcript, harnessOf } from '../lib/transcript.mjs';
import { sessionBuilder, turn } from './helpers.mjs';

const fresh = () => new Transcript({ cwd: '/work', exists: () => true });
// what an item says, without the fields that only describe progress
const core = it => ({ id: it.id, k: it.k, txt: it.txt, tool: it.tool, arg: it.arg, out: it.out, done: it.done, bad: it.bad });
// carry out ops the way a Chat does, into a plain map
function collect(items, ops) {
  for (const op of ops) {
    if (op.put) items.set(op.put, { ...(items.get(op.put) || { id: op.put }), ...op.patch });
    else if (op.append) items.get(op.append).txt += op.d;
  }
  return items;
}

test('history: a branch becomes user, say and tool items in order', () => {
  const b = sessionBuilder();
  b.user('list the files');
  b.say([{ type: 'text', text: 'Looking.' }, { type: 'toolCall', id: 'call-1', name: 'bash', arguments: { command: 'ls src/a.js' } }]);
  b.result('call-1', 'a.js');
  b.say('One file.');
  const { items, set } = fresh().replay(b.entries());
  assert.deepEqual([...items.keys()], ['u1', 'a2:0', 'call-1', 'a3:0']);
  assert.equal(items.get('u1').txt, 'list the files');
  assert.deepEqual(core(items.get('call-1')), { id: 'call-1', k: 'tool', txt: undefined, tool: 'bash', arg: 'ls src/a.js', out: 'a.js', done: true, bad: undefined });
  assert.deepEqual(items.get('call-1').paths, ['/work/src/a.js']);
  assert.deepEqual(set, { model: 'fake-1', provider: 'fake', tok: 15 });
});

test('a live run and the session file it leaves behind give the same items with the same ids', () => {
  const blocks = ['Looking.', { id: 'call-1', tool: 'read', args: { path: '/work/a.js' }, out: 'content' }, 'Done.'];
  const first = turn('read a.js', blocks), second = turn('thanks', ['Welcome.']);

  const live = new Map(), t = fresh();
  for (const r of [...first.events, ...second.events]) collect(live, t.apply(r));

  const b = sessionBuilder();
  for (const x of [first, second]) { b.e('message', { message: x.user }); b.e('message', { message: x.message }); for (const r of x.results) b.e('message', { message: r }); }
  const { items: saved } = fresh().replay(b.entries());

  assert.deepEqual([...live.keys()], [...saved.keys()]);
  assert.deepEqual([...live.values()].map(core), [...saved.values()].map(core));
  // and each learns the same from its reply: when pi wrote it, and on the reply's first item only, what it used
  const learnt = it => ({ id: it.id, tok: it.tok, at: it.at, use: it.use });
  assert.deepEqual([...live.values()].map(learnt), [...saved.values()].map(learnt));
  const use = { in: 130, out: 5, cache: 100, cost: 0.01 }, at = Date.UTC(2026, 0, 1, 9, 30);
  assert.deepEqual(['a2:0', 'call-1', 'a2:2', 'a4:0'].map(id => learnt(live.get(id))),
    [{ id: 'a2:0', tok: 15, at, use }, { id: 'call-1', tok: 15, at, use: undefined }, { id: 'a2:2', tok: 15, at, use: undefined }, { id: 'a4:0', tok: 15, at, use }]);
});

test('live continues the numbering of the history it was loaded from', () => {
  const b = sessionBuilder(); b.user('one'); b.say('two');
  const t = fresh(); t.replay(b.entries());
  const ids = turn('three', ['four']).events.flatMap(r => t.apply(r)).filter(op => op.put).map(op => op.put);
  assert.deepEqual([...new Set(ids)], ['u3', 'a4:0']);
});

test('text that is only whitespace never becomes an item, live or saved', () => {
  const t = fresh(), items = new Map();
  for (const r of turn('go', ['\n\n', { id: 'call-1', tool: 'bash', args: { command: 'true' } }]).events) collect(items, t.apply(r));
  assert.deepEqual([...items.keys()], ['u1', 'call-1']);
});

test('a reply that never streamed still appears, from its final message', () => {
  const t = fresh(), items = new Map(), { user, message } = turn('hi', ['Hello.']);
  for (const r of [{ type: 'message_start', message: user }, { type: 'message_start', message: { role: 'assistant', content: [] } }, { type: 'message_end', message }]) collect(items, t.apply(r));
  assert.equal(items.get('a2:0').txt, 'Hello.');
});

test('an invoked skill shows as what you typed, not the skill file, live and saved', () => {
  const block = '<skill name="unslop" location="/s/unslop/SKILL.md">\nReferences are relative to /s/unslop.\n\n# Unslop\nlots of rules\n</skill>';
  const withAsk = turn(`${block}\n\nfix README.md`, ['Done.']), bare = turn(block, ['Ok.']);
  const live = new Map(), t = fresh();
  for (const r of [...withAsk.events, ...bare.events]) collect(live, t.apply(r));
  const b = sessionBuilder();
  for (const x of [withAsk, bare]) { b.e('message', { message: x.user }); b.e('message', { message: x.message }); }
  const { items: saved } = fresh().replay(b.entries());
  for (const items of [live, saved]) {
    assert.deepEqual([items.get('u1').txt, items.get('u1').skill], ['/skill:unslop fix README.md', 'unslop']);
    assert.deepEqual([items.get('u3').txt, items.get('u3').skill], ['/skill:unslop', 'unslop']);
  }
});

test('a stopped reply leaves the same error note live and saved', () => {
  const x = turn('go', ['Part'], { stopReason: 'aborted' }), t = fresh(), live = new Map();
  for (const r of x.events) collect(live, t.apply(r));
  const b = sessionBuilder(); b.e('message', { message: x.user }); b.e('message', { message: x.message });
  const { items } = fresh().replay(b.entries());
  assert.deepEqual(core(live.get('a2:x')), core(items.get('a2:x')));
  assert.equal(items.get('a2:x').bad, true);
  assert.ok(t.apply({ type: 'message_end', message: x.message }).some(op => op.set?.lastStop === 'aborted'));
  assert.equal(items.get('a2:x').use, undefined); // the text it did say carries what the reply used
});

test('a reply stopped before it said anything still counts: its error note carries what it used, live and saved', () => {
  const x = turn('go', [], { stopReason: 'aborted' }), t = fresh(), live = new Map();
  for (const r of x.events) collect(live, t.apply(r));
  const b = sessionBuilder(); b.e('message', { message: x.user }); b.e('message', { message: x.message });
  const { items } = fresh().replay(b.entries());
  assert.deepEqual(live.get('a2:x'), items.get('a2:x'));
  assert.deepEqual(items.get('a2:x').use, { in: 130, out: 5, cache: 100, cost: 0.01 });
});

test('notes and questions are live-only; everything from the file is durable', () => {
  const t = fresh();
  const [note] = t.note('pi exited', true);
  const [ask] = t.apply({ type: 'extension_ui_request', id: 'q1', method: 'confirm', title: 'Sure?' });
  const [user] = t.apply({ type: 'message_start', message: { role: 'user', content: 'hi' } });
  assert.equal(t.durable(note.put), false);
  assert.equal(t.durable(ask.put), false);
  assert.equal(t.durable(user.put), true);
  assert.equal(ask.patch.k, 'ask');
  assert.deepEqual(t.answered('q1', 'Yes'), [{ put: 'ask:q1', patch: { res: 'Yes' } }]);
});

test('images are handed over beside the item that shows them', () => {
  const ops = fresh().apply({ type: 'message_start', message: { role: 'user', content: [{ type: 'text', text: 'see' }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }] } });
  assert.deepEqual(ops[0], { image: 'u1/0', mime: 'image/png', data: 'AAAA' });
  assert.equal(ops[1].patch.img, 1);
});

test('harness: changes point at item ids the transcript gives', () => {
  const b = sessionBuilder();
  const sys = (sections, toolsAdded = [], toolsRemoved = []) => b.e('message', { message: { role: 'system', sections, toolsAdded, toolsRemoved } });
  sys({ base: 'abc', skills: '<name>demo</name><description>A &amp; B</description><location>/skills/demo/SKILL.md</location>' }, [{ name: 'bash', description: 'Run\nmore' }, { name: 'mcp__x', description: '' }]);
  b.user('hi'); b.say('hello');
  sys({ base: 'abcdef' }, [{ name: 'canvas', description: 'Draw' }], [{ name: 'mcp__x' }]);
  const h = harnessOf(b.entries()), { items } = fresh().replay(b.entries());
  assert.deepEqual(h.skills, [{ name: 'demo', desc: 'A & B', dir: '/skills/demo' }]);
  assert.deepEqual(h.tools.map(t => [t.name, t.src]), [['bash', 'built-in'], ['canvas', 'extension']]);
  assert.deepEqual(h.changes, [{ after: 'a2:0', added: ['canvas'], removed: ['mcp__x'] }]);
  assert.equal(h.sections.find(s => s.name === 'base').changedAfter, 'a2:0');
  assert.ok(items.has(h.changes[0].after));
});

test('a `!` command: the same item live and saved, numbered among the others', () => {
  const t = fresh(), live = new Map();
  for (const r of turn('hi', ['Hello.']).events) collect(live, t.apply(r));
  collect(live, t.shell('ls', false));
  assert.equal(live.get('b1').run, true);
  collect(live, t.apply({ type: 'bash_execution_update', id: 'r9', delta: 'a.txt\n' }));
  assert.equal(live.get('b1').txt, 'a.txt\n');
  collect(live, t.shellDone({ output: 'a.txt\n', exitCode: 2, cancelled: false, truncated: false }));
  collect(live, t.shell('pwd', true)); collect(live, t.shellDone({ output: '/work\n', exitCode: 0 }));

  const b = sessionBuilder(), x = turn('hi', ['Hello.']);
  b.e('message', { message: x.user }); b.e('message', { message: x.message });
  b.e('message', { message: { role: 'bashExecution', command: 'ls', output: 'a.txt\n', exitCode: 2, cancelled: false, truncated: false } });
  b.e('message', { message: { role: 'bashExecution', command: 'pwd', output: '/work\n', exitCode: 0, cancelled: false, truncated: false, excludeFromContext: true } });
  const { items: saved } = fresh().replay(b.entries());

  assert.deepEqual([...live.keys()], [...saved.keys()]);
  assert.deepEqual([...live.values()], [...saved.values()]);
  assert.deepEqual(saved.get('b1'), { id: 'b1', k: 'shell', cmd: 'ls', txt: 'a.txt\n', code: 2, cancelled: undefined, err: true, x: undefined, run: false });
  assert.equal(saved.get('b2').x, true);
});

test('a `!` command that prints without end shows only so much while it runs', () => {
  const t = fresh(), live = new Map();
  collect(live, t.shell('yes', false));
  for (let i = 0; i < 100; i++) collect(live, t.apply({ type: 'bash_execution_update', delta: 'y\n'.repeat(100) }));
  assert.equal(live.get('b1').txt.length, 6000);
});

// what pi-background (0.4.19) sent over rpc for these, cut down to the fields that are read (docs/adr/0008)
const BG = {
  started: id => ({ type: 'tool_execution_end', toolCallId: 'call-' + id, toolName: 'bg_run', result: { content: [{ type: 'text', text: `Started ${id}; log: /tmp/pi-bg/41-${id}.log. You will be notified when it exits.` }], details: { id, log: `/tmp/pi-bg/41-${id}.log` } } }),
  moved: id => ({ type: 'tool_execution_end', toolCallId: 'call-' + id, toolName: 'bash', result: { content: [{ type: 'text', text: `Still running after 2m, so it moved to the background as ${id}. You will be notified when it exits; check it with bg_status.\nOutput so far:\nok 1/6\nlog: /tmp/pi-bg/41-${id}.log` }] } }),
  report: (headline, display = true, earlier) => ({ type: 'message_start', message: { role: 'custom', customType: 'background-job', display, content: `Background job finished: ${headline}`, details: { headline, last: 'tests 6 done', error: false, ...(earlier ? { earlier } : {}) } } }),
};
const jobs = ops => ops.filter(op => op.job).map(op => [op.job, op.on]);

test('background jobs: a live run says when one starts and when it is over', () => {
  const t = fresh();
  assert.deepEqual(jobs(t.apply(BG.started('bg1'))), [['bg1', true]]);
  assert.deepEqual(jobs(t.apply(BG.moved('bg2'))), [['bg2', true]]); // a bash command that took too long
  assert.deepEqual(jobs(t.apply({ type: 'tool_execution_end', toolCallId: 'x', toolName: 'bash', result: { content: [{ type: 'text', text: 'ok' }] } })), []);
  // one that exits while others from the same request still run is reported without being shown
  const quiet = t.apply(BG.report('bg1 exited 0 · 4s', false));
  assert.deepEqual([jobs(quiet), quiet.filter(op => op.put).length], [[['bg1', false]], 0]);
  assert.deepEqual(jobs(t.apply(BG.report('bg2 exited 1 · 12s', true, [{ headline: 'bg1 exited 0 · 4s' }]))), [['bg2', false]]);
  assert.deepEqual(jobs(t.apply(BG.report('bg3 killed · 1s'))), [['bg3', false]]);
  // pi is woken about a job that is still running: it has not ended
  assert.deepEqual(jobs(t.apply(BG.report('bg4 silent for 10 minutes'))), []);
  assert.deepEqual(jobs(t.apply(BG.report('bg4 matched'))), []);
});

test('background jobs: a start says what runs and where its output goes, an end says how it went', () => {
  const t = fresh(), job = ops => ops.find(op => op.job);
  t.apply({ type: 'tool_execution_start', toolCallId: 'call-bg1', toolName: 'bg_run', args: { command: 'npm test\n# all of them', name: 'unit tests' } });
  assert.deepEqual(job(t.apply(BG.started('bg1'))), { job: 'bg1', on: true, name: 'unit tests', cmd: 'npm test\n# all of them', log: '/tmp/pi-bg/41-bg1.log' });
  t.apply({ type: 'tool_execution_start', toolCallId: 'call-bg2', toolName: 'bash', args: { command: 'make all' } });
  assert.deepEqual(job(t.apply(BG.moved('bg2'))), { job: 'bg2', on: true, name: '', cmd: 'make all', log: '/tmp/pi-bg/41-bg2.log' });
  assert.deepEqual(job(t.apply(BG.report('bg1 exited 0 · 4s'))), { job: 'bg1', on: false, how: 'exited', code: 0 });
  assert.deepEqual(job(t.apply(BG.report('bg2 exited 137 · 4s'))), { job: 'bg2', on: false, how: 'exited', code: 137 });
  assert.deepEqual(job(t.apply(BG.report('bg3 killed · 1s'))), { job: 'bg3', on: false, how: 'killed', code: undefined });
  assert.deepEqual(job(t.apply(BG.report('bg4 failed · 1s'))), { job: 'bg4', on: false, how: 'failed', code: undefined });
});

test('a background job\'s report is one short note, the same live and saved, red when the job went wrong', () => {
  const reports = [BG.report('bg1 exited 0 · 4s'), BG.report('bg2 exited 1 · 12s'), BG.report('bg3 killed · 1s'), BG.report('bg4 silent for 10 minutes')].map(r => r.message);
  const live = fresh(), items = new Map();
  for (const m of reports) collect(items, live.apply({ type: 'message_start', message: m }));
  const b = sessionBuilder(); for (const m of reports) b.e('message', { message: m });
  const want = [['Background job bg1 exited 0 · 4s', undefined], ['Background job bg2 exited 1 · 12s', true], ['Background job bg3 killed · 1s', undefined], ['Background job bg4 silent for 10 minutes', undefined]];
  assert.deepEqual([...items.values()].map(it => [it.txt, it.bad]), want);
  assert.deepEqual([...fresh().replay(b.entries()).items.values()].map(it => [it.txt, it.bad]), want);
  // any other extension's message is shown as before
  assert.equal(fresh().apply({ type: 'message_start', message: { role: 'custom', customType: 'memo', display: true, content: 'hello' } })[0].patch.txt, 'memo: hello');
});
