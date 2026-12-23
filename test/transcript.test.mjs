import test from 'node:test';
import assert from 'node:assert/strict';
import { Transcript, harnessOf, contextOf } from '../lib/transcript.mjs';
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
  const use = { in: 130, out: 5, cache: 100, cw: 20, cost: 0.01, ms: 1200, model: 'fake-1' }, at = Date.UTC(2026, 0, 1, 9, 30);
  assert.deepEqual(['a2:0', 'call-1', 'a2:2', 'a4:0'].map(id => learnt(live.get(id))),
    [{ id: 'a2:0', tok: 15, at, use }, { id: 'call-1', tok: 15, at, use: undefined }, { id: 'a2:2', tok: 15, at, use: undefined }, { id: 'a4:0', tok: 15, at, use }]);
  // and a tool call learns from its result how long it ran and when it ended, for the Trace
  const ran = it => ({ ms: it.ms, end: it.end });
  assert.deepEqual(ran(live.get('call-1')), ran(saved.get('call-1')));
  assert.deepEqual(ran(saved.get('call-1')), { ms: 3, end: Date.UTC(2026, 0, 1, 9, 31) });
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
  assert.deepEqual(items.get('a2:x').use, { in: 130, out: 5, cache: 100, cw: 20, cost: 0.01, ms: 1200, model: 'fake-1' });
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

test('context: what the next request would carry, by kind, in estimated tokens', () => {
  const b = sessionBuilder(), x = n => 'x'.repeat(n);
  const sys = (sections, toolsAdded = [], toolsRemoved = []) => b.e('message', { message: { role: 'system', sections, toolsAdded, toolsRemoved } });
  sys({ base: x(400), rules: x(40) }, [{ name: 'bash', description: x(100) }, { name: 'gone', description: x(4000) }]);
  b.user(x(80));
  b.say([{ type: 'thinking', thinking: x(40) }, { type: 'text', text: x(120) }, { type: 'toolCall', id: 'call-1', name: 'bash', arguments: { command: x(20) } }]);
  b.result('call-1', x(2000));
  sys({ base: x(800) }, [], [{ name: 'gone' }]); // the latest of each section and the tools still there count
  const c = contextOf(b.entries());
  assert.deepEqual([c.system, c.user, c.results, c.summary, c.compacted], [210, 20, 500, 0, false]);
  assert.deepEqual(c.sections, [{ name: 'base', tokens: 200 }, { name: 'rules', tokens: 10 }]);
  assert.ok(c.tools > 25 && c.tools < 60, 'only bash is left');
  assert.ok(c.assistant >= 45 && c.assistant < 60, 'thinking, text and the call');
  assert.deepEqual([c.messages, c.entries], [3, 3]);
});

test('context: after a compaction it is the summary and what was kept', () => {
  const b = sessionBuilder(), x = n => 'x'.repeat(n);
  b.user(x(4000)); b.say(x(4000));
  const kept = b.user(x(400)); b.say(x(40));
  b.e('compaction', { summary: x(200), firstKeptEntryId: kept });
  b.user(x(40));
  const c = contextOf(b.entries());
  assert.deepEqual([c.summary, c.user, c.assistant, c.messages, c.compacted], [50, 110, 10, 3, true]);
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
  assert.deepEqual(jobs(t.apply(BG.report('bg1 exited 0 · 4s', false))), [['bg1', false]]);
  assert.deepEqual(jobs(t.apply(BG.report('bg2 exited 1 · 12s', true, [{ headline: 'bg1 exited 0 · 4s' }]))), [['bg2', false]]);
  assert.deepEqual(jobs(t.apply(BG.report('bg3 killed · 1s'))), [['bg3', false]]);
  // pi is woken about a job that is still running: it has not ended
  assert.deepEqual(jobs(t.apply(BG.report('bg4 silent for 10 minutes'))), []);
  assert.deepEqual(jobs(t.apply(BG.report('bg4 matched'))), []);
});

test('background jobs: a start says what runs and where its output goes', () => {
  const t = fresh(), job = ops => ops.find(op => op.job);
  t.apply({ type: 'tool_execution_start', toolCallId: 'call-bg1', toolName: 'bg_run', args: { command: 'npm test\n# all of them', name: 'unit tests' } });
  assert.deepEqual(job(t.apply(BG.started('bg1'))), { job: 'bg1', on: true, name: 'unit tests', cmd: 'npm test\n# all of them', log: '/tmp/pi-bg/41-bg1.log' });
  t.apply({ type: 'tool_execution_start', toolCallId: 'call-bg2', toolName: 'bash', args: { command: 'make all' } });
  assert.deepEqual(job(t.apply(BG.moved('bg2'))), { job: 'bg2', on: true, name: '', cmd: 'make all', log: '/tmp/pi-bg/41-bg2.log' });
  for (const [headline, id] of [['bg1 exited 0 · 4s', 'bg1'], ['bg2 exited 137 · 4s', 'bg2'], ['bg3 killed · 1s', 'bg3'], ['bg4 failed · 1s', 'bg4']]) assert.deepEqual(job(t.apply(BG.report(headline))), { job: id, on: false });
});

// a report as pi-background writes it, in a live run (a message) and in the session file (a custom_message entry)
const finished = (id, how, cmd, { display = true, name, last = '', log = `/tmp/pi-bg/41-${id}.log` } = {}) => ({ role: 'custom', customType: 'background-job', display,
  content: `Background job finished: ${id} [${how.replace(' · ', ', ')}] ${cmd}\n  log: ${log}\nLast lines:\n${last}`, details: { headline: `${id} ${how}`, last, error: !how.startsWith('exited 0'), name: name ?? cmd } });
const saveAs = (b, m) => { const { role, ...rest } = m; b.e('custom_message', rest); };

test('a background job that is over becomes a Job card, the same live and saved, shown or not', () => {
  const reports = [
    finished('bg1', 'exited 0 · 4s', 'npm test', { display: false, name: 'unit tests', last: 'tests 6 done' }), // ended while bg2 still ran
    finished('bg2', 'exited 1 · 1m 12s', 'make all\n  && make check', { last: 'BUILD FAILED' }),
    finished('bg3', 'killed · 3s', 'sleep-ish', { last: '[bg] killed' }),
  ];
  const still = { role: 'custom', customType: 'background-job', display: true, content: 'Background job bg4 is still running but has printed nothing', details: { headline: 'bg4 silent for 10 minutes', last: '' } };
  const memo = { role: 'custom', customType: 'memo', display: true, content: 'hello' };
  const all = [...reports, still, memo];
  const live = fresh(), items = new Map();
  for (const m of all) collect(items, live.apply({ type: 'message_start', message: m }));
  const b = sessionBuilder(); for (const m of all) saveAs(b, m);
  const saved = fresh().replay(b.entries()).items;
  const want = [
    { id: 'j1', k: 'job', job: 'bg1', name: 'unit tests', cmd: 'npm test', how: 'exited', code: 0, time: '4s', last: 'tests 6 done', log: '/tmp/pi-bg/41-bg1.log' },
    { id: 'j2', k: 'job', job: 'bg2', name: 'make all\n  && make check', cmd: 'make all\n  && make check', how: 'exited', code: 1, time: '1m 12s', last: 'BUILD FAILED', log: '/tmp/pi-bg/41-bg2.log' },
    { id: 'j3', k: 'job', job: 'bg3', name: 'sleep-ish', cmd: 'sleep-ish', how: 'killed', code: undefined, time: '3s', last: '[bg] killed', log: '/tmp/pi-bg/41-bg3.log' },
    { id: 'c1', k: 'note', txt: 'Background job bg4 silent for 10 minutes' }, // about a job still running: a note, as before
    { id: 'c2', k: 'note', txt: 'memo: hello' },
  ];
  const plain = m => [...m.values()].map(it => JSON.parse(JSON.stringify(it, (k, v) => k === 'seq' ? undefined : v)));
  assert.deepEqual(plain(items), JSON.parse(JSON.stringify(want)));
  assert.deepEqual(plain(saved), JSON.parse(JSON.stringify(want)));
});

test('a message an extension showed is in the chat when it is read back from the session file too', () => {
  const b = sessionBuilder(); b.user('hi'); saveAs(b, { role: 'custom', customType: 'memo', display: true, content: 'remember this' }); saveAs(b, { role: 'custom', customType: 'memo', display: false, content: 'hidden' });
  assert.deepEqual([...fresh().replay(b.entries()).items.values()].map(it => it.txt), ['hi', 'memo: remember this']);
});

// what pi's subagent extension (the example shipped with pi 1.8.0) sent for a parallel call, cut down to the fields read
const child = (task, { status = 'completed', calls = [], said = '', ...more } = {}) => ({
  agent: 'scout', agentSource: 'user', task, status, exitCode: status === 'running' ? null : 0, stderr: '', model: 'claude-haiku-4-5', stopReason: 'stop',
  usage: { input: 36, output: 398, cacheRead: 10194, cacheWrite: 5422, cost: 0.0098, contextTokens: 5527, turns: calls.length + 1 },
  messages: [{ role: 'user', content: [{ type: 'text', text: `Task: ${task}` }] },
    ...calls.flatMap(([name, args, isError], i) => [{ role: 'assistant', content: [{ type: 'thinking', thinking: 'hm' }, { type: 'toolCall', id: 't' + i, name, arguments: args }] },
      { role: 'toolResult', toolCallId: 't' + i, toolName: name, content: [{ type: 'text', text: 'ok' }], isError: !!isError }]),
    ...(said ? [{ role: 'assistant', content: [{ type: 'text', text: said }] }] : [])],
  ...more,
});
const subDetails = results => ({ mode: 'parallel', results, isError: false });

test('a subagent call carries what each Subagent did, the same live and saved', () => {
  const args = { tasks: [{ agent: 'scout', task: 'count files in agents' }, { agent: 'scout', task: 'count files in prompts' }] };
  const final = subDetails([
    child('count files in agents', { calls: [['bash', { command: 'find agents -type f | wc -l' }], ['ls', { path: '/work/agents' }, true]], said: '**4 files**\nplanner, scout…' }),
    child('count files in prompts', { calls: [['ls', { path: '/work/prompts' }]], said: '3 files' }),
  ]);
  const content = [{ type: 'text', text: 'Parallel: 2/2 succeeded' }];
  const res = { role: 'toolResult', toolCallId: 'call-s', toolName: 'subagent', content, details: final, isError: false, durationMs: 9000 };
  const live = new Map(), t = fresh();
  collect(live, t.apply({ type: 'tool_execution_start', toolCallId: 'call-s', toolName: 'subagent', args }));
  collect(live, t.apply({ type: 'tool_execution_update', toolCallId: 'call-s', toolName: 'subagent', args,
    partialResult: { content: [{ type: 'text', text: '(running...)' }], details: subDetails([child('count files in agents', { status: 'running', calls: [['bash', { command: 'find agents -type f | wc -l' }]] }), child('count files in prompts', { status: 'pending' })]) } }));
  // while it runs: who is doing what
  assert.deepEqual(live.get('call-s').sub.agents.map(a => [a.status, a.calls.map(c => c.tool)]), [['running', ['bash']], ['pending', []]]);
  assert.equal(live.get('call-s').run, true);
  collect(live, t.apply({ type: 'tool_execution_end', toolCallId: 'call-s', toolName: 'subagent', result: { content, details: final }, isError: false, durationMs: 9000 }));
  collect(live, t.apply({ type: 'message_end', message: res }));

  const b = sessionBuilder();
  b.say([{ type: 'toolCall', id: 'call-s', name: 'subagent', arguments: args }]);
  b.e('message', { message: res });
  const saved = fresh().replay(b.entries()).items.get('call-s');

  assert.deepEqual(live.get('call-s').sub, saved.sub);
  assert.deepEqual(saved.sub, { mode: 'parallel', agents: [
    { agent: 'scout', task: 'count files in agents', status: 'completed', model: 'claude-haiku-4-5', turns: 3, use: { in: 15652, out: 398, cost: 0.0098 },
      calls: [{ tool: 'bash', arg: 'find agents -type f | wc -l' }, { tool: 'ls', arg: 'agents', err: true }], said: '**4 files**\nplanner, scout…' },
    { agent: 'scout', task: 'count files in prompts', status: 'completed', model: 'claude-haiku-4-5', turns: 2, use: { in: 15652, out: 398, cost: 0.0098 },
      calls: [{ tool: 'ls', arg: 'prompts' }], said: '3 files' },
  ] });
});

test('a Subagent that failed says why; other tools\' details are not read as subagents', () => {
  const t = fresh(), items = new Map();
  collect(items, t.apply({ type: 'tool_execution_start', toolCallId: 'call-f', toolName: 'subagent', args: { agent: 'worker', task: 'x' } }));
  collect(items, t.apply({ type: 'tool_execution_end', toolCallId: 'call-f', toolName: 'subagent', isError: true,
    result: { content: [{ type: 'text', text: 'Agent failed' }], details: { mode: 'single', isError: true, results: [child('x', { status: 'failed', agent: 'worker', exitCode: 1, stderr: 'boom\nModel not found: claude-sonnet-4-5\n', errorMessage: '' })] } } }));
  const a = items.get('call-f').sub.agents[0];
  assert.deepEqual([a.agent, a.status, a.err], ['worker', 'failed', 'boom\nModel not found: claude-sonnet-4-5']);
  collect(items, t.apply({ type: 'tool_execution_start', toolCallId: 'call-o', toolName: 'codemode', args: {} }));
  collect(items, t.apply({ type: 'tool_execution_end', toolCallId: 'call-o', toolName: 'codemode', result: { content: [], details: { mode: 'single', results: [] } } }));
  assert.equal(items.get('call-o').sub, undefined);
});
