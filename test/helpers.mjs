// Shared by the tests: session files built in a temp folder, a fake pi, a fake ssh.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const made = [];
process.on('exit', () => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
// a temp folder that is gone when the test process ends
export const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pidrassil-test-')); made.push(d); return d; };

// entries for a session file. `e(type, fields, parentId?)` links each entry under the one before unless told otherwise.
export function sessionBuilder(id = 'sess-1', cwd = '/work') {
  const lines = [{ type: 'session', version: 3, id, cwd, timestamp: '2026-01-01T00:00:00.000Z' }];
  let last = null, n = 0;
  const b = {
    last: () => last,
    e(type, fields = {}, parentId = last) {
      const entry = { type, id: 'e' + (++n), parentId, timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString(), ...fields };
      lines.push(entry); last = entry.id; return entry.id;
    },
    user: (text, parent) => b.e('message', { message: { role: 'user', content: [{ type: 'text', text }] } }, parent),
    say: (content, extra = {}, parent) => b.e('message', { message: { role: 'assistant', model: 'fake-1', provider: 'fake', stopReason: 'stop', timestamp: Date.UTC(2026, 0, 1, 0, 0, n + 1),
      usage: { input: 10, output: 5, cacheRead: 100, cacheWrite: 20, totalTokens: 15, cost: { total: 0.01 } }, content: typeof content === 'string' ? [{ type: 'text', text: content }] : content, ...extra } }, parent),
    result: (toolCallId, text, extra = {}) => b.e('message', { message: { role: 'toolResult', toolCallId, content: [{ type: 'text', text }], ...extra } }),
    entries: () => lines.slice(1),
    text: () => lines.map(l => JSON.stringify(l)).join('\n') + '\n',
    write(file) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, b.text()); return file; },
  };
  return b;
}

// A pi that is not a process: the members of lib/pi-process.mjs's pi, driven by the test.
//   answers: { [command type]: data | (cmd => data) }   what send() resolves with; an Error rejects
//   pi.emit(record)  as if pi wrote it;  pi.exit(code)  as if pi went away;  pi.sent / pi.told  what it was given
export function fakePi(answers = {}) {
  const pi = {
    sent: [], told: [], stderr: '', alive: true, onEvent() {}, onExit() {}, onError() {},
    async send(cmd) {
      if (!pi.alive) throw new Error('pi exited');
      pi.sent.push(cmd);
      const a = cmd.type in answers ? answers[cmd.type] : {};
      const v = typeof a === 'function' ? await a(cmd, pi) : a;
      if (v instanceof Error) throw v;
      return v || {};
    },
    tell(msg) { pi.told.push(msg); },
    async close() { pi.exit(0); },
    kill() { pi.exit(null); },
    emit(r) { pi.onEvent(r); },
    exit(code) { if (!pi.alive) return; pi.alive = false; pi.onExit(code); },
  };
  return pi;
}

// the dependencies a Chat is given, with fakes. `pis` collects every pi the chat started.
export function chatDeps(over = {}) {
  const pis = [], summaries = new Map(), registered = [];
  const state = { sessionId: 'new-1', sessionFile: null, model: { id: 'fake-1', provider: 'fake', input: ['text'], contextWindow: 1000 }, thinkingLevel: 'off' };
  const deps = {
    boot: 'boot', pis, registered, state,
    settings: { autoTitle: false, titleModel: '' },
    summaries: { get: id => summaries.get(id), set: (id, s) => (summaries.set(id, s), s) },
    folders: { of: async cwd => ({ cwd, where: '', list: async () => ['a.txt'], read: async () => ({ size: 0, data: Buffer.alloc(0) }), shell: () => ({ file: 'sh', args: [], cwd, env: process.env }) }) },
    pi: { start(o) { const pi = fakePi({ get_state: () => state, ...(over.answers || {}) }); pi.opts = o; pis.push(pi); return pi; }, oneShot: async () => 'A Fake Title\n' },
    register: c => registered.push(c),
    news: { saw() {} },
    ...over.deps,
  };
  return deps;
}

// what a client connected to a chat's event stream would have received
export function listen(chat) {
  const events = [];
  const res = { write(f) { const m = f.match(/^id: (.*)\nevent: (.*)\ndata: (.*)\n\n$/s); if (m) events.push({ id: m[1], type: m[2], data: JSON.parse(m[3]) }); }, end() { res.ended = true; } };
  chat.subs.add(res);
  return events;
}

// An ssh that goes nowhere. `handler(target, script, opts)` returns stdout or throws; calls are recorded.
export function fakeSsh(handler = () => '') {
  const ssh = {
    calls: [], tunnels: [],
    async run(t, script, opts = {}) { ssh.calls.push({ t, script, opts }); return handler(t, script, opts); },
    interactive: (t, script) => ({ file: 'sh', args: ['-c', script], env: process.env }),
    tunnel(t, port, sock, onClose) { const tun = { t, port, sock, onClose, killed: false, ready: Promise.resolve(), kill() { tun.killed = true; } }; ssh.tunnels.push(tun); return tun; },
    async installKey(dest, password) { ssh.calls.push({ installKey: dest, password }); },
    authFailed: msg => /permission denied/i.test(msg),
  };
  return ssh;
}

// the events pi sends for one turn: the user's message, then a reply made of text and tool calls
export function turn(userText, blocks, { stopReason = 'stop', errorMessage } = {}) {
  const content = blocks.map(b => typeof b === 'string' ? { type: 'text', text: b } : { type: 'toolCall', id: b.id, name: b.tool, arguments: b.args });
  const user = { role: 'user', content: [{ type: 'text', text: userText }] };
  const out = [{ type: 'agent_start' }, { type: 'message_start', message: user }, { type: 'message_end', message: user }, { type: 'message_start', message: { role: 'assistant', content: [] } }];
  content.forEach((b, i) => {
    if (b.type === 'text') {
      const half = Math.ceil(b.text.length / 2);
      out.push({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', contentIndex: i, delta: b.text.slice(0, half) } },
        { type: 'message_update', assistantMessageEvent: { type: 'text_delta', contentIndex: i, delta: b.text.slice(half) } },
        { type: 'message_update', assistantMessageEvent: { type: 'text_end', contentIndex: i, content: b.text } });
    } else out.push({ type: 'message_update', assistantMessageEvent: { type: 'toolcall_start', contentIndex: i, id: b.id, toolName: b.name } },
      { type: 'message_update', assistantMessageEvent: { type: 'toolcall_end', contentIndex: i, toolCall: b } });
  });
  const message = { role: 'assistant', model: 'fake-1', provider: 'fake', stopReason, errorMessage, timestamp: Date.UTC(2026, 0, 1, 9, 30), usage: { input: 10, output: 5, cacheRead: 100, cacheWrite: 20, totalTokens: 15, cost: { total: 0.01 } }, content };
  out.push({ type: 'message_end', message });
  for (const b of blocks) if (typeof b !== 'string') {
    const res = { role: 'toolResult', toolCallId: b.id, content: [{ type: 'text', text: b.out || '' }] };
    out.push({ type: 'tool_execution_start', toolCallId: b.id, toolName: b.tool, args: b.args }, { type: 'tool_execution_end', toolCallId: b.id, result: { content: res.content }, durationMs: 3 },
      { type: 'message_start', message: res }, { type: 'message_end', message: res });
  }
  out.push({ type: 'agent_settled', aborted: stopReason === 'aborted' });
  return { events: out, user, message, results: blocks.filter(b => typeof b !== 'string').map(b => ({ role: 'toolResult', toolCallId: b.id, content: [{ type: 'text', text: b.out || '' }] })) };
}
