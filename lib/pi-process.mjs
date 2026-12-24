// pi process: the only place that starts pi and speaks its rpc protocol. See GLOSSARY.md and docs/adr/0003.
//
//   startPi({ bin, cwd, sessionFile, extensions }) -> pi   extensions: files pi loads besides its own (`-e`)
//     pi.send(cmd, ms)   a command; resolves with pi's answer, rejects if pi refuses, exits or stays silent
//     pi.tell(msg)       a message pi does not answer (an extension dialog's result)
//     pi.close()         let pi finish and exit (killed after 3 s); resolves when it is gone
//     pi.kill()
//     pi.stderr          the last of what pi wrote to stderr
//     pi.onEvent / pi.onExit / pi.onError   assign these; every record that is not an answer goes to onEvent
//   oneShot({ bin, system, ask, input, model }) -> the text a bare pi printed
//   listModels({ bin }) -> [{ provider, id, name }], every model pi has credentials for, from a pi started just to ask
//   askPackages({ bin, helper, question }) -> what pi-extensions/packages.mjs answers, in a pi with nothing else in it
//   piCommand({ bin, args }) -> what a command such as `pi install npm:x` printed; rejects with why it failed
//
// Tests stand in a fake pi with the same members (test/fake-pi.mjs), so nothing above this seam needs a real pi.
import { spawn as realSpawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { lastLine } from './util.mjs';

export function startPi({ bin = 'pi', cwd, sessionFile, extensions = [], spawn = realSpawn }) {
  const args = ['--mode', 'rpc'];
  for (const e of extensions) args.push('-e', e);
  if (sessionFile) args.push('--session', sessionFile);
  const p = spawn(bin, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map(), dec = new StringDecoder('utf8');
  let buf = '', rid = 0, gone = false, exited;
  const closed = new Promise(r => { exited = r; });
  const pi = {
    stderr: '', onEvent() {}, onExit() {}, onError() {},
    get alive() { return !gone; },
    send(cmd, ms = 45000) {
      if (gone) return Promise.reject(new Error('pi exited'));
      const id = 'r' + (++rid);
      return new Promise((res, rej) => {
        pending.set(id, { res, rej });
        p.stdin.write(JSON.stringify({ id, ...cmd }) + '\n');
        setTimeout(() => { if (pending.delete(id)) rej(new Error(`pi did not answer ${cmd.type} in time`)); }, ms).unref?.();
      });
    },
    tell(msg) { if (!gone) p.stdin.write(JSON.stringify(msg) + '\n'); },
    close() {
      if (gone) return closed;
      const t = setTimeout(() => p.kill(), 3000);
      closed.then(() => clearTimeout(t));
      p.stdin.end();
      return closed;
    },
    kill() { p.kill(); },
  };
  const end = code => {
    if (gone) return; gone = true;
    for (const { rej } of pending.values()) rej(new Error('pi exited'));
    pending.clear();
    try { pi.onExit(code); } finally { exited(); }
  };
  p.stdout.on('data', c => {
    buf += dec.write(c);
    for (let i; (i = buf.indexOf('\n')) >= 0;) {
      const line = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const r = JSON.parse(line);
        if (r.type === 'response') { const w = pending.get(r.id); if (w) { pending.delete(r.id); r.success ? w.res(r.data || {}) : w.rej(new Error(r.error || 'failed')); } }
        else pi.onEvent(r);
      } catch (e) { console.error('[pi] bad record:', e.message); }
    }
  });
  p.stderr.on('data', c => { pi.stderr = (pi.stderr + c).slice(-1500); });
  p.stdin.on('error', () => {});
  p.on('error', e => { pi.stderr ||= e.message; pi.onError(e); if (p.pid === undefined) end(null); }); // never started: there will be no close
  p.on('close', end);
  return pi;
}

export async function listModels({ bin = 'pi', spawn = realSpawn }) {
  const pi = startPi({ bin, cwd: os.tmpdir(), spawn }); // with its extensions: they can bring models of their own
  try { return (await pi.send({ type: 'get_available_models' })).models.map(m => ({ provider: m.provider, id: m.id, name: m.name || m.id })); }
  catch (e) { throw new Error(`${e.message}. ${lastLine(pi.stderr)}`); }
  finally { pi.close(); }
}

// npm says why on a line of its own, above the one that only says npm failed
const whyFailed = err => (/^npm (?:ERR!|error) (?:\d+ )?((?!code |A complete).{12,})$/m.exec(err)?.[1] || lastLine(err)).replace(/^Error: /, '');
// a pi that does one thing and exits, outside any project folder and with no one to answer a question it asks
function runPi({ bin, args, env, ms, spawn }) {
  return new Promise((res, rej) => {
    const p = spawn(bin, args, { cwd: os.tmpdir(), stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } });
    let out = '', err = '', late = false;
    const t = setTimeout(() => { late = true; p.kill(); }, ms);
    p.stdout.on('data', c => out = (out + c).slice(-20000)); p.stderr.on('data', c => err = (err + c).slice(-4000));
    p.on('error', e => { clearTimeout(t); rej(e); });
    p.on('close', code => { clearTimeout(t); code === 0 ? res({ out, err }) : rej(new Error(late ? 'pi took too long' : whyFailed(err) || lastLine(out) || `pi exited with ${code}`)); });
  });
}
export async function askPackages({ bin = 'pi', helper, question, spawn = realSpawn }) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pidrassil-packages-')), file = path.join(dir, 'answer.json');
  try {
    const { err } = await runPi({ bin, spawn, ms: 30000, env: { PIDRASSIL_PACKAGES: JSON.stringify(question), PIDRASSIL_PACKAGES_OUT: file },
      args: ['--mode', 'rpc', '--no-session', '-ne', '-ns', '-np', '-nc', '--no-mcp', '--offline', '-e', helper] });
    const r = JSON.parse(await fsp.readFile(file, 'utf8').catch(() => { throw new Error(`This pi cannot list its packages. ${lastLine(err)}`.trim()); }));
    if (r.error) throw new Error(r.error);
    return r;
  } finally { await fsp.rm(dir, { recursive: true, force: true }); }
}
export const piCommand = async ({ bin = 'pi', args, spawn = realSpawn }) => (await runPi({ bin, args, spawn, ms: 5 * 60000,
  env: { GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes' } })).out;

// a bare pi run (no tools, skills or session) for small jobs like titles and summaries
export function oneShot({ bin = 'pi', system, ask, input, model, spawn = realSpawn }) {
  const args = ['-p', '--no-session', '-nt', '-ne', '-ns', '-np', '-nc', '--no-mcp', '--offline', '--thinking', 'off', ...(model ? ['--model', model] : []), '--system-prompt', system, ask];
  return new Promise((res, rej) => {
    const p = spawn(bin, args, { cwd: os.tmpdir(), stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const t = setTimeout(() => p.kill(), 60000);
    p.stdout.on('data', c => out += c); p.stderr.on('data', c => err = (err + c).slice(-800));
    p.on('error', e => { clearTimeout(t); rej(e); });
    p.on('close', code => { clearTimeout(t); code === 0 ? res(out) : rej(new Error(`The model gave no answer. ${lastLine(err)}`)); });
    p.stdin.on('error', () => {}); p.stdin.end(input);
  });
}
