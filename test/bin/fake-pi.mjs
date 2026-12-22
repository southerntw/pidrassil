#!/usr/bin/env node
// A stand-in for the pi binary, for end-to-end tests: speaks enough of `pi --mode rpc` for the keeper, answers
// `pi -p` with a fixed line, and writes a session file the way pi does. No model is called.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const argv = process.argv.slice(2);
// one package, npm:demo, installed and switched as the page asks (what pi-extensions/packages.mjs would answer)
const pkgs = path.join(process.env.HOME, 'fake-packages.json'), readPkgs = () => { try { return JSON.parse(fs.readFileSync(pkgs, 'utf8')); } catch { return []; } };
if (process.env.PIDRASSIL_PACKAGES) {
  const q = JSON.parse(process.env.PIDRASSIL_PACKAGES), all = readPkgs();
  if (q.op !== 'list') { all.find(p => p.source === q.source).on = q.on; fs.writeFileSync(pkgs, JSON.stringify(all)); }
  fs.writeFileSync(process.env.PIDRASSIL_PACKAGES_OUT, JSON.stringify(q.op === 'list' ? { dir: path.join(process.env.HOME, '.pi/agent/extensions'), packages: all, own: [] } : { entry: q.source }));
} else if (argv[0] === 'install') {
  if (argv[1] === 'npm:nope') { console.error('Error: npm:nope is not in the registry'); process.exit(1); }
  fs.writeFileSync(pkgs, JSON.stringify([...readPkgs(), { source: argv[1], name: argv[1], on: true, parts: [] }]));
} else if (argv.includes('-p')) { process.stdin.resume(); process.stdin.on('end', () => { console.log('A Fake Title'); }); }
else {
  const dir = process.env.PI_CODING_AGENT_SESSION_DIR;
  let file = argv.includes('--session') ? argv[argv.indexOf('--session') + 1] : null, id, last = null, name = '';
  if (file) { for (const l of fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)) { const e = JSON.parse(l); if (e.type === 'session') id = e.id; else last = e.id; } }
  else { id = crypto.randomUUID(); file = path.join(dir, id + '.jsonl'); }
  const out = r => process.stdout.write(JSON.stringify(r) + '\n');
  const entry = fields => {
    if (!fs.existsSync(file)) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ type: 'session', version: 3, id, cwd: process.cwd(), timestamp: new Date().toISOString() }) + '\n'); }
    const e = { id: crypto.randomBytes(4).toString('hex'), parentId: last, timestamp: new Date().toISOString(), ...fields };
    fs.appendFileSync(file, JSON.stringify(e) + '\n'); last = e.id;
  };
  const model = { id: 'fake-1', provider: 'fake', name: 'Fake One', input: ['text'], contextWindow: 1000 };
  const handle = c => {
    const ok = data => out({ id: c.id, type: 'response', command: c.type, success: true, data });
    switch (c.type) {
      case 'get_state': return ok({ sessionId: id, sessionFile: file, sessionName: name, model, thinkingLevel: 'off' });
      case 'get_available_models': return ok({ models: [model] });
      case 'get_available_thinking_levels': return ok({ levels: ['off'] });
      case 'get_commands': return ok({ commands: [{ name: 'skill:demo', source: 'skill', description: 'A demo skill', sourceInfo: { path: '/skills/demo/SKILL.md' } }] });
      case 'set_session_name': name = c.name; entry({ type: 'session_info', name }); ok({}); return out({ type: 'session_info_changed', name });
      case 'clear_queue': return ok({ steering: [], followUp: [] });
      case 'abort': return ok({});
      case 'bash': { // echo the command back, as `echo` would
        const output = c.command + '\n', r = { output, exitCode: 0, cancelled: false, truncated: false };
        out({ type: 'bash_execution_update', id: c.id, delta: output });
        entry({ type: 'message', message: { role: 'bashExecution', command: c.command, ...r, excludeFromContext: c.excludeFromContext, timestamp: Date.now() } });
        return ok(r);
      }
      case 'hang': return; // never answered
      case 'prompt': {
        // as the pi-background extension does: `bg <command>` starts a job that prints the command and keeps running,
        // and its /bg kill stops one without a run
        const bg = /^bg (.+)$/.exec(c.message), kill = /^\/bg kill (bg\d+)$/.exec(c.message);
        if (kill) {
          ok({ disposition: 'handled' });
          const log = path.join(dir, 'pi-bg', `${id}-${kill[1]}.log`);
          return out({ type: 'message_start', message: { role: 'custom', customType: 'background-job', display: true, content: `Background job finished: ${kill[1]} [killed, 1s] make all\n  log: ${log}\nLast lines:\nmake all`, details: { headline: `${kill[1]} killed · 1s` } } });
        }
        if (bg) {
          const log = path.join(dir, 'pi-bg', `${id}-bg1.log`); fs.mkdirSync(path.dirname(log), { recursive: true }); fs.writeFileSync(log, bg[1] + '\n');
          ok({ disposition: 'started' });
          out({ type: 'agent_start' });
          out({ type: 'tool_execution_start', toolCallId: 'call-bg1', toolName: 'bg_run', args: { command: bg[1], name: 'a job' } });
          out({ type: 'tool_execution_end', toolCallId: 'call-bg1', toolName: 'bg_run', result: { content: [{ type: 'text', text: 'Started bg1' }], details: { id: 'bg1', log } } });
          return out({ type: 'agent_settled' });
        }
        ok({ disposition: 'started' });
        const user = { role: 'user', content: [{ type: 'text', text: c.message }] }, text = `You said: ${c.message}`;
        const reply = { role: 'assistant', model: model.id, provider: model.provider, stopReason: 'stop', usage: { input: 3, output: 4, totalTokens: 7, cost: { total: 0.002 } }, content: [{ type: 'text', text }] };
        out({ type: 'agent_start' });
        out({ type: 'message_start', message: user }); out({ type: 'message_end', message: user }); entry({ type: 'message', message: user });
        out({ type: 'message_start', message: { role: 'assistant', content: [] } });
        out({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: 'You said: ' } });
        out({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: c.message } });
        out({ type: 'message_update', assistantMessageEvent: { type: 'text_end', contentIndex: 0, content: text } });
        out({ type: 'message_end', message: reply }); entry({ type: 'message', message: reply });
        return out({ type: 'agent_settled' });
      }
      default: return out({ id: c.id, type: 'response', command: c.type, success: false, error: `fake pi does not know ${c.type}` });
    }
  };
  let buf = '';
  process.stdin.on('data', d => { buf += d; for (let i; (i = buf.indexOf('\n')) >= 0;) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line) handle(JSON.parse(line)); } });
  process.stdin.on('end', () => process.exit(0));
}
