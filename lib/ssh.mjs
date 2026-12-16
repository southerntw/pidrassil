// ssh: the one way the keeper reaches another machine. Whatever `ssh <dest>` reaches works: tailnet names,
// ssh config aliases. A target is { dest, password? }.
//
//   run(target, script, { login, input })   run a shell script there, resolve with its stdout
//   interactive(target, script)              { file, args, env } that run a script there on a terminal (for a Terminal)
//   tunnel(target, port, sock, onClose)     forward 127.0.0.1:port here to a unix socket there; .ready resolves once it takes connections
//   installKey(dest, password)              use a password once, to add this machine's key
//   authFailed(message)                     was that error a refused login?
//
// Tests pass a fake with the same members, so machines and project folders are tested without a network.
import { spawn as realSpawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { shq, lastLine } from './util.mjs';

// shell that sets $p to a folder given the way a user types it ("~", "~/x", "/x")
export const remoteDir = dir => `p=${shq(dir)}; case "$p" in "~") p="$HOME";; "~/"*) p="$HOME/\${p#"~/"}";; esac`;

export function createSsh({ bin = 'ssh', askpass, env = process.env, home = os.homedir(), spawn = realSpawn }) {
  const opts = t => ['-o', 'ConnectTimeout=8', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=2', '-o', 'StrictHostKeyChecking=accept-new',
    ...(t.password ? ['-o', 'NumberOfPasswordPrompts=1'] : ['-o', 'BatchMode=yes'])];
  // Passwords are optional and stay in memory only. ssh reads one through SSH_ASKPASS, so it never appears in argv.
  const envFor = t => {
    if (!t.password) return env;
    if (!fs.existsSync(askpass)) { fs.mkdirSync(path.dirname(askpass), { recursive: true }); fs.writeFileSync(askpass, '#!/bin/sh\nprintf "%s\\n" "$PIDRASSIL_SSH_PASS"\n', { mode: 0o700 }); }
    return { ...env, SSH_ASKPASS: askpass, SSH_ASKPASS_REQUIRE: 'force', PIDRASSIL_SSH_PASS: t.password, DISPLAY: env.DISPLAY || ':0' };
  };
  const authFailed = msg => /permission denied|authentication fail|too many authentication/i.test(msg);

  // Plain: the script goes in on stdin, so nothing needs quoting on the command line.
  // login: a login shell runs it (the PATH a person gets), which leaves stdin free for `input`.
  function run(t, script, { login = false, input = '' } = {}) {
    return new Promise((res, rej) => {
      const p = spawn(bin, [...opts(t), t.dest, login ? `bash -lc ${shq(script)}` : 'sh -s'], { stdio: ['pipe', 'pipe', 'pipe'], env: envFor(t) });
      let out = '', err = '';
      p.stdout.on('data', c => out += c); p.stderr.on('data', c => err += c);
      p.on('error', rej);
      p.on('close', code => code === 0 ? res(out) : rej(new Error(lastLine(err) || `ssh exited with ${code}`)));
      p.stdin.on('error', () => {}); p.stdin.end(login ? input : script);
    });
  }
  // what runs a script there with a terminal of its own: given to a Terminal, which puts ssh on a pseudo-terminal
  // here, so key presses and window sizes reach the other side
  const interactive = (t, script) => ({ file: bin, args: [...opts(t), '-tt', t.dest, script], env: envFor(t) });
  function tunnel(t, port, sock, onClose) {
    const p = spawn(bin, [...opts(t), '-N', '-o', 'ExitOnForwardFailure=yes', '-L', `127.0.0.1:${port}:${sock}`, t.dest], { stdio: ['ignore', 'ignore', 'pipe'], env: envFor(t) });
    let err = '';
    p.stderr.on('data', c => { err = (err + c).slice(-500); });
    p.on('error', () => {});
    let closed = false;
    p.on('close', () => { closed = true; onClose(lastLine(err)); });
    // ssh forwards the port a moment after it starts; until then a request would be refused
    const ready = (async () => {
      for (const t0 = Date.now(); !closed && Date.now() - t0 < 15000; await new Promise(r => setTimeout(r, 100)))
        if (await new Promise(r => { const c = net.connect(port, '127.0.0.1', () => { c.destroy(); r(true); }); c.on('error', () => r(false)); })) return;
    })();
    return { kill: () => p.kill(), ready };
  }
  // A password is used once, to add this machine's key to the remote account. The remote-workspaces extension
  // logs in with keys only (BatchMode), and afterwards so does everything else. The password is not kept.
  async function installKey(dest, password) {
    const key = path.join(home, '.ssh/id_ed25519');
    if (!fs.existsSync(key + '.pub')) {
      await fsp.mkdir(path.dirname(key), { recursive: true, mode: 0o700 });
      await new Promise((res, rej) => { const p = spawn('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', `pidrassil@${os.hostname()}`, '-f', key]); p.on('error', rej); p.on('close', c => c ? rej(new Error('ssh-keygen failed')) : res()); });
    }
    const pub = (await fsp.readFile(key + '.pub', 'utf8')).trim();
    await run({ dest, password }, `umask 077; mkdir -p ~/.ssh; touch ~/.ssh/authorized_keys; grep -qxF ${shq(pub)} ~/.ssh/authorized_keys || printf '%s\\n' ${shq(pub)} >> ~/.ssh/authorized_keys`);
    try { await run({ dest }, 'true'); }
    catch (e) { throw new Error(`The key was added, but a key login to ${dest} still fails (${e.message}). Your ssh config may limit which keys are offered for this host.`); }
  }
  return { run, interactive, tunnel, installKey, authFailed };
}
