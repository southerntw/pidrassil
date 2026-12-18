// Machines: every place a chat can live, as the UI's sidebar sees them. See GLOSSARY.md and docs/adr/0001.
//
// Three kinds behind one interface:
//   local      this keeper's machine
//   workspace  pi runs here, its tools run there (remote workspaces); the keeper only checks the host answers
//   agent      pi runs there: the keeper ships itself over ssh, starts it on a unix socket and tunnels to it
//
//   list() -> [{ key, kind, name, status, ms, err, auth, base, treeUrl, checked }]
//             base: prefix for that machine's /api paths; treeUrl: where its chat list is;
//             checked: status and ms were measured by this keeper, so the UI need not probe
//   add({ dest, mode, password }) / remove(key)
//   route(key) -> the agent to proxy to ({ dest, status, err, port, token }), or undefined
//   load() / close()
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { bad } from './util.mjs';

// The keeper is several files, so they travel as one JSON object on stdin and node unpacks them on the far side
// (node has to be there anyway). The far keeper serves no pages, so public/ stays behind, except the rule of what
// is news (lib/news.mjs uses it).
const UNPACK = 'let s="";process.stdin.setEncoding("utf8").on("data",c=>s+=c).on("end",()=>{const fs=require("fs"),path=require("path");for(const[f,t]of Object.entries(JSON.parse(s))){const q=path.join(process.argv[1],f);fs.mkdirSync(path.dirname(q),{recursive:true});fs.writeFileSync(q,t)}})';
const BOOTSTRAP = `set -e; d="$HOME/.cache/pidrassil"; mkdir -p "$d"
command -v node >/dev/null || { cat >/dev/null; echo "PIDRASSIL_ERR node is not on the PATH for ssh logins"; exit 0; }
node -e '${UNPACK}' "$d"
command -v pi >/dev/null || { echo "PIDRASSIL_ERR pi is not on the PATH for ssh logins"; exit 0; }
PIDRASSIL_SOCK="$d/keeper.sock" nohup node "$d/keeper.mjs" >> "$d/keeper.log" 2>&1 < /dev/null &
sleep 0.7; for i in 1 2 3 4 5 6 7 8 9 10; do [ -S "$d/keeper.sock" ] && [ -s "$HOME/.config/pidrassil/token" ] && break; sleep 0.4; done
echo "PIDRASSIL_OK $d/keeper.sock $(cat "$HOME/.config/pidrassil/token")"`;

// the files a keeper needs to run, relative path -> text
export async function keeperSource(root) {
  const out = { 'keeper.mjs': await fsp.readFile(path.join(root, 'keeper.mjs'), 'utf8') };
  for (const f of await fsp.readdir(path.join(root, 'lib'))) if (f.endsWith('.mjs')) out['lib/' + f] = await fsp.readFile(path.join(root, 'lib', f), 'utf8');
  out['public/chat-status.js'] = await fsp.readFile(path.join(root, 'public/chat-status.js'), 'utf8');
  for (const f of await fsp.readdir(path.join(root, 'pi-extensions')).catch(() => [])) if (f.endsWith('.mjs')) out['pi-extensions/' + f] = await fsp.readFile(path.join(root, 'pi-extensions', f), 'utf8');
  return out;
}
const anyFreePort = () => new Promise((res, rej) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); s.on('error', rej); });
const DEST = /^[A-Za-z0-9_][A-Za-z0-9_.@-]*$/;
const later = (fn, ms) => setTimeout(fn, ms).unref();

export function createMachines({ ssh, workspaces, file, source, hostname = os.hostname(), freePort = anyFreePort }) {
  const agents = [];           // { dest, status, err, auth, gen, password?, tunnel?, port?, token?, gone? }
  const hosts = new Map();     // workspace hosts: dest -> { status, ms, err, auth }
  let hidden = [];             // workspace hosts in remote.json the user removed from the list
  const save = () => fsp.mkdir(path.dirname(file), { recursive: true }).then(() => fsp.writeFile(file, JSON.stringify({ agents: agents.map(r => r.dest), workspaces: [...hosts.keys()], hidden }))).catch(() => {});

  // -- workspace hosts
  async function check(dest) {
    const h = hosts.get(dest); if (!h) return;
    const t = Date.now();
    try { await ssh.run({ dest }, 'true'); Object.assign(h, { status: 'online', ms: Date.now() - t, err: '', auth: false }); }
    catch (e) { Object.assign(h, { status: 'offline', ms: null, err: e.message, auth: ssh.authFailed(e.message) }); }
  }
  const watch = dest => { hosts.set(dest, { status: 'connecting', ms: null, err: '' }); return check(dest); };
  // hosts that already have workspaces in remote.json show up without being added
  async function adoptHosts() {
    for (const w of (await workspaces.read()).all) if (!hosts.has(w.host) && !hidden.includes(w.host)) watch(w.host);
  }

  // -- agents
  async function connect(r, gen = r.gen) {
    if (r.gone || gen !== r.gen) return;
    r.status = 'connecting'; r.auth = false;
    // an ssh login was refused: wait for the user instead of hammering the machine with retries
    const fail = (msg, wait) => { r.status = 'offline'; r.err = msg; r.auth = ssh.authFailed(msg); if (!r.auth) later(() => connect(r, gen), wait); };
    try {
      const out = await ssh.run(r, BOOTSTRAP, { login: true, input: JSON.stringify(await source()) });
      if (gen !== r.gen) return;
      const no = out.match(/PIDRASSIL_ERR (.*)/), ok = out.match(/PIDRASSIL_OK (\S+) (\S+)/);
      if (no || !ok) throw new Error(no ? no[1] : 'the keeper did not start on that machine');
      r.token = ok[2]; r.port = await freePort();
      const t = r.tunnel = ssh.tunnel(r, r.port, ok[1], err => { if (r.tunnel === t && !r.gone) fail(err || 'the ssh link dropped', 4000); });
      await t.ready;
      if (r.tunnel !== t || r.status !== 'connecting') return; // it dropped, or was replaced, while starting
      r.status = 'online'; r.err = '';
    } catch (e) { if (gen === r.gen) fail(e.message, 10000); }
  }
  function addAgent(dest, password) {
    let r = agents.find(x => x.dest === dest);
    if (!r) agents.push(r = { dest, status: 'connecting', err: '', gen: 0 });
    else if (!password && r.status !== 'offline') return r;
    if (password) r.password = password;
    r.gen++; const old = r.tunnel; r.tunnel = null; old?.kill();
    r.connecting = connect(r);
    return r;
  }

  const enc = encodeURIComponent;
  return {
    async list() {
      await adoptHosts();
      return [{ key: '', kind: 'local', name: hostname, status: 'online', base: '', treeUrl: '/api/tree' },
        ...[...hosts].map(([h, x]) => ({ key: 'ws:' + h, kind: 'workspace', name: h, status: x.status, ms: x.ms, err: x.err, auth: !!x.auth, base: '', treeUrl: '/api/tree?host=' + enc(h), checked: true })),
        ...agents.map(r => ({ key: r.dest, kind: 'agent', name: r.dest, status: r.status, err: r.err, auth: !!r.auth, base: '/m/' + enc(r.dest), treeUrl: `/m/${enc(r.dest)}/api/tree` }))];
    },
    async add({ dest, mode, password }) {
      dest = String(dest || '').trim(); password = password ? String(password) : '';
      if (!DEST.test(dest)) throw bad('That does not look like an ssh destination (host or user@host).');
      if (mode === 'agent') addAgent(dest, password);
      else {
        if (password) await ssh.installKey(dest, password);
        hidden = hidden.filter(h => h !== dest);
        if (!hosts.has(dest)) hosts.set(dest, { status: 'connecting', ms: null, err: '' });
        await check(dest);
      }
      await save();
    },
    async remove(key) {
      if (key.startsWith('ws:')) { const h = key.slice(3); hosts.delete(h); if (!hidden.includes(h)) hidden.push(h); }
      else { const i = agents.findIndex(x => x.dest === key); if (i >= 0) { const [r] = agents.splice(i, 1); r.gone = true; r.tunnel?.kill(); } }
      await save();
    },
    route: key => agents.find(x => x.dest === key),
    // what was added before, and a slow pulse to keep the workspace hosts' status fresh
    async load() {
      const saved = JSON.parse(await fsp.readFile(file, 'utf8').catch(() => '{}'));
      hidden = saved.hidden || [];
      for (const dest of Array.isArray(saved) ? saved : saved.agents || []) if (DEST.test(dest)) addAgent(dest);
      for (const h of saved.workspaces || []) watch(h);
      adoptHosts();
      setInterval(() => { adoptHosts(); for (const h of hosts.keys()) check(h); }, 45000).unref();
    },
    close() { for (const r of agents) { r.gone = true; r.tunnel?.kill(); } },
  };
}
