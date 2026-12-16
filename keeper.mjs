#!/usr/bin/env node
// pidrassil keeper - PROTOTYPE, throwaway quality.
// The keeper owns the pi processes (pi --mode rpc) on its machine, keeps a resumable log of
// what each chat did, and serves the web UI. State lives in memory.
// Other machines are added by SSH destination: the keeper copies itself there, starts it on a
// unix socket, and reaches it through an ssh tunnel. Nothing has to be installed by hand.
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'node:url';

const PORT = +(process.env.PIDRASSIL_PORT || 4747);
const HOST = process.env.PIDRASSIL_HOST || '127.0.0.1';
const PI = process.env.PI_BIN || 'pi';
const SSH = process.env.PIDRASSIL_SSH || 'ssh';
const SOCK = process.env.PIDRASSIL_SOCK; // set when this keeper was started on a remote machine by another keeper
const SESS_DIR = process.env.PI_CODING_AGENT_SESSION_DIR || path.join(os.homedir(), '.pi/agent/sessions');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const IDLE_KILL_MS = 10 * 60 * 1000;
// a chat without a name gets one generated after its first reply, with the chat's own model
// the env vars are the defaults; the settings page writes ~/.config/pidrassil/settings.json, which wins
const SETTINGS_FILE = path.join(os.homedir(), '.config/pidrassil/settings.json');
const settings = { autoTitle: process.env.PIDRASSIL_AUTO_TITLE !== '0', titleModel: process.env.PIDRASSIL_TITLE_MODEL || '' };
try { const s = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); if (typeof s.autoTitle === 'boolean') settings.autoTitle = s.autoTitle; if (typeof s.titleModel === 'string') settings.titleModel = s.titleModel; } catch {}
async function saveSettings(b) {
  if (typeof b.autoTitle === 'boolean') settings.autoTitle = b.autoTitle;
  if (typeof b.titleModel === 'string') settings.titleModel = b.titleModel.trim().slice(0, 200);
  await fsp.mkdir(path.dirname(SETTINGS_FILE), { recursive: true });
  await fsp.writeFile(SETTINGS_FILE, JSON.stringify(settings, null, 2) + '\n');
  return settings;
}
// one-line chat summaries (opt-in in the browser), kept beside the trash: id -> { text, turns, at }
const SUMMARY_FILE = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'), 'pidrassil/summaries.json');
const summaries = new Map(Object.entries((() => { try { return JSON.parse(fs.readFileSync(SUMMARY_FILE, 'utf8')); } catch { return {}; } })()));
const saveSummaries = () => fsp.mkdir(path.dirname(SUMMARY_FILE), { recursive: true }).then(() => fsp.writeFile(SUMMARY_FILE, JSON.stringify(Object.fromEntries(summaries)))).catch(() => {});
// deleted chats are moved here (session file and canvas) so they can be restored, and purged after 30 days
const TRASH = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'), 'pidrassil/trash');
const TRASH_DAYS = 30;
const BOOT = Date.now().toString(36); // part of every stream position, so clients start over after a keeper restart

// ---- token: the API can start agents, so nothing under /api works without it
const TOKEN_FILE = path.join(os.homedir(), '.config/pidrassil/token');
let TOKEN = process.env.PIDRASSIL_TOKEN;
if (!TOKEN) {
  try { TOKEN = fs.readFileSync(TOKEN_FILE, 'utf8').trim(); } catch {}
  if (!TOKEN) {
    TOKEN = crypto.randomBytes(24).toString('hex');
    fs.mkdirSync(path.dirname(TOKEN_FILE), { recursive: true });
    fs.writeFileSync(TOKEN_FILE, TOKEN + '\n', { mode: 0o600 });
  }
}

// ---- helpers
const textOf = c => typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b.type === 'text').map(b => b.text).join('\n') : '';
const clip = (s, n) => s.length > n ? s.slice(0, n) + `\n… (${s.length - n} more characters)` : s;
function argOf(a, cwd) {
  if (!a || typeof a !== 'object') return '';
  const rel = p => cwd && p.startsWith(cwd + '/') ? p.slice(cwd.length + 1) : p;
  const one = s => String(s).trim().split('\n')[0].slice(0, 200);
  if (typeof a.path === 'string') return rel(a.path);
  for (const k of ['command', 'pattern', 'query', 'code', 'action', 'url']) if (typeof a[k] === 'string') return one(a[k]);
  const v = Object.values(a).find(x => typeof x === 'string');
  return v ? one(v) : '';
}
const argsText = a => { try { return clip(JSON.stringify(a ?? {}, null, 2), 4000); } catch { return ''; } };
// the files and folders a tool call touched, as absolute paths. Path arguments are taken as given; paths
// picked out of a bash command only count if they exist, so flags and sed scripts don't become "files".
function pathsOf(tool, a, cwd) {
  if (!a || typeof a !== 'object') return undefined;
  const abs = (p, base = cwd) => path.resolve(base || '/', String(p).replace(/^~(?=\/|$)/, os.homedir()));
  if (typeof a.path === 'string') return [abs(a.path)];
  if (['find', 'grep', 'ls'].includes(tool)) return [abs('.')];
  if (typeof a.command !== 'string') return undefined;
  const cmd = a.command.slice(0, 4000), cd = cmd.match(/^\s*cd\s+([^\s;&|]+)/), base = cd ? abs(cd[1]) : cwd, out = new Set();
  for (const t of cmd.matchAll(/(?:^|[\s"'=(>])((?:~|\/|\.\.?\/)?[\w.~-]+(?:\/[\w.@-]+)+\/?|[\w-]+\.[a-z]{1,6})(?=$|[\s"';|)&])/g)) {
    if (out.size >= 8 || /^(-|\/dev\/|\/proc\/)/.test(t[1])) continue;
    const p = abs(t[1], base); if (p !== '/' && fs.existsSync(p)) out.add(p);
  }
  return out.size ? [...out] : undefined;
}
const nestedOf = (n, cwd) => n?.calls?.length ? n.calls.map(c => ({ tool: c.name, arg: argOf(c.arguments, cwd), paths: pathsOf(c.name, c.arguments, cwd), ms: c.durationMs, err: c.status === 'error' })) : undefined;

// A session file is a tree. pi continues from the last entry written, so that entry's branch is the current one.
// Other branches appear when two programs write the same chat (pi-web and pidrassil, say) or after /tree in pi.
async function readSession(file) {
  const all = [];
  for (const line of (await fsp.readFile(file, 'utf8')).split('\n')) { if (line) try { const e = JSON.parse(line); if (e.id && e.type !== 'session') all.push(e); } catch {} }
  return { all, byId: new Map(all.map(e => [e.id, e])), latest: all[all.length - 1]?.id || null };
}
function chainOf(s, leaf) { // root first
  const out = [], seen = new Set();
  for (let e = s.byId.get(leaf); e && !seen.has(e.id); e = s.byId.get(e.parentId)) { seen.add(e.id); out.unshift(e); }
  return out;
}
// the branch ending at leaf (default: the current one), oldest entry first
async function readBranch(file, leaf) { const s = await readSession(file); return chainOf(s, leaf && s.byId.has(leaf) ? leaf : s.latest); }
const isTalk = e => e.type === 'message' && (e.message?.role === 'user' || e.message?.role === 'assistant');
const userText = e => textOf(e.message.content).trim().split('\n')[0].slice(0, 100);
// one entry per branch that has a conversation of its own, newest first. Tails of bookkeeping entries
// (pi-web's cache pings, say) without a message of their own are not branches.
function branchesOf(s) {
  const parents = new Set(s.all.map(e => e.parentId)), cur = new Set(chainOf(s, s.latest).map(e => e.id)), out = [];
  for (const leaf of s.all) {
    if (parents.has(leaf.id)) continue;
    const chain = chainOf(s, leaf.id), current = leaf.id === s.latest;
    const fork = current ? 0 : chain.findIndex(e => !cur.has(e.id)), own = chain.slice(Math.max(fork, 0)), talk = own.filter(isTalk);
    if (!current && !talk.length) continue;
    const users = chain.filter(e => isTalk(e) && e.message.role === 'user'), ownUsers = own.filter(e => isTalk(e) && e.message.role === 'user');
    const lastTalk = chain.filter(isTalk).pop();
    out.push({ leaf: leaf.id, current, messages: chain.filter(isTalk).length, own: talk.length, from: own[0]?.timestamp || null,
      at: lastTalk?.timestamp || leaf.timestamp || null, first: ownUsers[0] ? userText(ownUsers[0]) : '', last: users.length ? userText(users[users.length - 1]) : '' });
  }
  return out.sort((a, b) => (b.at || '').localeCompare(a.at || ''));
}
// what the agent was given: system prompt sections, tools (and when they changed), skills. Only the session
// file has this (pi writes it as a system message), so it is read from there, not from the event stream.
const skillRe = /<name>([^<]+)<\/name>\s*<description>([^<]*)<\/description>\s*<location>([^<]+)<\/location>/g;
const unxml = s => s.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
async function harnessOf(file, leaf) {
  const h = { sections: [], tools: [], skills: [], changes: [] }, tools = new Map();
  let last = null, first = true;
  for (const e of await readBranch(file, leaf)) {
    const m = e.type === 'message' && e.message;
    if (!m) continue;
    if (m.role !== 'system') {
      if (m.role === 'user') last = e.id;
      else if (m.role === 'assistant') m.content.forEach((b, i) => { if (b.type === 'toolCall') last = b.id; else if (b.type === 'text' && b.text.trim()) last = `${e.id}:${i}`; });
      continue;
    }
    for (const [name, v] of Object.entries(m.sections || {})) {
      const len = String(v ?? '').length, s = h.sections.find(x => x.name === name);
      if (!s) h.sections.push({ name, len }); else if (s.len !== len) Object.assign(s, { len, changedAfter: last });
      if (name === 'skills') h.skills = [...String(v).matchAll(skillRe)].map(x => ({ name: unxml(x[1]), desc: unxml(x[2]).slice(0, 300), dir: path.dirname(x[3]) }));
    }
    const added = m.toolsAdded || [], removed = (m.toolsRemoved || []).map(t => t.name);
    removed.forEach(n => tools.delete(n));
    for (const t of added) tools.set(t.name, { name: t.name, desc: String(t.description || '').split('\n')[0].slice(0, 300),
      src: ['read', 'bash', 'edit', 'write', 'find', 'grep', 'ls'].includes(t.name) ? 'built-in' : /^mcp[_:]|__/.test(t.name) ? 'mcp' : 'extension' });
    if (!first && (added.length || removed.length)) h.changes.push({ after: last, added: added.map(t => t.name), removed });
    first = false;
  }
  h.tools = [...tools.values()];
  return h;
}

// ---- session index: machine > project folder > chats, read from pi's own session files
const metaCache = new Map(); // file -> { mtimeMs, size, meta }
const fileById = new Map();
function addSpent(s, u) {
  if (!u) return;
  s.cost += u.cost?.total || 0; s.input += u.input || 0; s.output += u.output || 0; s.cacheRead += u.cacheRead || 0; s.cacheWrite += u.cacheWrite || 0; s.replies++;
}
async function scanMeta(file) {
  const st = await fsp.stat(file), hit = metaCache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.meta;
  // spent: what every reply in the file cost, abandoned branches included (pi records usage and dollars per reply)
  const meta = { id: null, cwd: null, title: '', name: '', mtime: st.mtimeMs, file, spent: { cost: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, replies: 0 } };
  for (const line of (await fsp.readFile(file, 'utf8')).split('\n')) {
    try {
      if (!meta.id && line.startsWith('{"type":"session"')) { const h = JSON.parse(line); meta.id = h.id; meta.cwd = h.cwd; }
      else if (line.startsWith('{"type":"session_info"')) meta.name = JSON.parse(line).name || '';
      else if (!meta.title && line.includes('"message":{"role":"user"')) meta.title = textOf(JSON.parse(line).message.content).trim().slice(0, 90);
      else if (line.includes('"role":"assistant"') && line.includes('"usage"')) addSpent(meta.spent, JSON.parse(line).message?.usage);
    } catch {}
  }
  metaCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, meta });
  if (meta.id) fileById.set(meta.id, file);
  return meta;
}
async function allChats() {
  const out = [], files = [];
  // pi keeps one folder per project; with PI_CODING_AGENT_SESSION_DIR set it writes the files flat instead
  for (const d of await fsp.readdir(SESS_DIR, { withFileTypes: true }).catch(() => [])) {
    if (d.isFile() && d.name.endsWith('.jsonl')) files.push(path.join(SESS_DIR, d.name));
    else if (d.isDirectory()) for (const f of await fsp.readdir(path.join(SESS_DIR, d.name)).catch(() => [])) if (f.endsWith('.jsonl')) files.push(path.join(SESS_DIR, d.name, f));
  }
  {
    for (const file of files) {
      const m = await scanMeta(file).catch(() => null);
      if (!m?.id || !m.cwd) continue;
      const live = chats.get(m.id);
      // no keeper process but the file just changed: a pi running in a terminal is writing it
      const status = live?.proc ? live.status : Date.now() - m.mtime < 8000 ? 'running' : 'idle';
      out.push({ cwd: m.cwd, chat: { id: m.id, title: live?.name || m.name || m.title || 'Untitled chat', mtime: m.mtime, status, ended: live?.ended || undefined, cost: +m.spent.cost.toFixed(4), summary: summaries.get(m.id)?.text || '' } });
    }
  }
  for (const c of chats.values()) if (!fileById.has(c.id)) out.push({ cwd: c.cwd, chat: { id: c.id, title: c.name || c.firstText() || 'New chat', mtime: c.born, status: c.status } });
  return out;
}
const byRecent = list => list.sort((a, b) => b.mtime - a.mtime);
// host given: that machine's remote workspaces. No host: this machine's own folders.
async function tree(host) {
  const cfg = await readRemoteCfg(), all = await allChats(), wsDirs = new Map(cfg.workspaces.map(w => [anchorDir(cfg, w.id), w]));
  const owner = cwd => { const w = wsDirs.get(cwd); if (w) return { host: w.host, ws: w }; const b = path.basename(cwd); return path.dirname(cwd) === anchorRoot(cfg) && b.startsWith('@') ? { host: b.slice(1) } : null; };
  if (host) {
    const projects = cfg.workspaces.filter(w => w.host === host).map(w => ({ cwd: anchorDir(cfg, w.id), name: w.name || w.id, label: w.path, ws: w.id, chats: [] }));
    const loose = { cwd: path.join(anchorRoot(cfg), '@' + host), name: 'not bound to a folder', label: '', chats: [] };
    for (const { cwd, chat } of all) { const o = owner(cwd); if (o?.host === host) (o.ws ? projects.find(p => p.ws === o.ws.id) : loose).chats.push(chat); }
    if (loose.chats.length) projects.push(loose);
    projects.forEach(p => byRecent(p.chats));
    return projects.sort((a, b) => (b.chats[0]?.mtime || 0) - (a.chats[0]?.mtime || 0));
  }
  const projects = new Map();
  for (const { cwd, chat } of all) { if (owner(cwd)) continue; if (!projects.has(cwd)) projects.set(cwd, []); projects.get(cwd).push(chat); }
  return [...projects].map(([cwd, list]) => ({ cwd, chats: byRecent(list) })).sort((a, b) => b.chats[0].mtime - a.chats[0].mtime);
}

// ---- remote workspaces: pi runs here with your skills, auth and sessions; the remote-workspaces
// extension runs its tools on the remote over ssh. Shares ~/.pi/agent/remote.json with that extension.
const REMOTE_CFG = process.env.PI_REMOTE_CONFIG || path.join(process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), '.pi/agent'), 'remote.json');
const expandHome = p => p === '~' ? os.homedir() : p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : path.resolve(p);
const anchorRoot = cfg => process.env.PI_REMOTE_ANCHOR_DIR?.trim() ? expandHome(process.env.PI_REMOTE_ANCHOR_DIR.trim()) : cfg.anchorRoot ? path.resolve(cfg.anchorRoot)
  : REMOTE_CFG === path.join(os.homedir(), '.pi/agent/remote.json') ? path.join(os.homedir(), '.pi/remote-workspaces') : path.join(path.dirname(REMOTE_CFG), 'remote-workspaces');
const anchorDir = (cfg, id) => path.join(anchorRoot(cfg), id);
async function readRemoteCfg() {
  try { const c = JSON.parse(await fsp.readFile(REMOTE_CFG, 'utf8')); return { ...c, workspaces: Array.isArray(c.workspaces) ? c.workspaces : [] }; }
  catch { return { version: 1, connectTimeoutSeconds: 10, commandTimeoutSeconds: 120, workspaces: [] }; }
}
// Same lock directory the extension uses, so the two never overwrite each other's changes.
async function editRemoteCfg(fn) {
  const lock = REMOTE_CFG + '.lock';
  await fsp.mkdir(path.dirname(REMOTE_CFG), { recursive: true, mode: 0o700 });
  for (let i = 0; ; i++) {
    try { await fsp.mkdir(lock, { mode: 0o700 }); break; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const st = await fsp.stat(lock).catch(() => null);
      if (st && Date.now() - st.mtimeMs > 10000) { await fsp.rm(lock, { recursive: true, force: true }); continue; }
      if (i > 60) throw new Error('remote.json is locked by another process');
      await new Promise(r => setTimeout(r, 50));
    }
  }
  try {
    const cfg = await readRemoteCfg(), out = await fn(cfg), tmp = `${REMOTE_CFG}.${crypto.randomUUID()}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    await fsp.rename(tmp, REMOTE_CFG);
    return out;
  } finally { await fsp.rm(lock, { recursive: true, force: true }); }
}
const slug = s => s.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
const shq = s => `'${String(s).replace(/'/g, `'\\''`)}'`;
async function addWorkspace(host, dir) {
  dir = dir.trim().replace(/\/+$/, '') || '~';
  const check = await sshScript({ dest: host }, `p=${shq(dir)}; case "$p" in "~") p="$HOME";; "~/"*) p="$HOME/\${p#"~/"}";; esac; [ -d "$p" ] && echo PIDRASSIL_DIR_OK || echo "PIDRASSIL_ERR no folder $p on $(hostname)"`);
  if (!check.includes('PIDRASSIL_DIR_OK')) throw Object.assign(new Error((check.match(/PIDRASSIL_ERR (.*)/) || [])[1] || 'could not check that folder'), { code: 400 });
  const ws = await editRemoteCfg(cfg => {
    const old = cfg.workspaces.find(w => w.host === host && w.path === dir);
    if (old) return old;
    const base = [slug(host.replace(/^.*@/, '')), slug(path.posix.basename(dir)) || 'home'].filter(Boolean).join('-').slice(0, 48) || 'ws';
    let id = base; for (let n = 2; cfg.workspaces.some(w => w.id === id); n++) id = `${base}-${n}`;
    const w = { id, name: path.posix.basename(dir) || dir, host, path: dir };
    cfg.workspaces.push(w);
    return w;
  });
  const cwd = anchorDir(await readRemoteCfg(), ws.id);
  await fsp.mkdir(cwd, { recursive: true, mode: 0o700 });
  return { cwd, ws };
}
async function whereOf(cwd) {
  const cfg = await readRemoteCfg(), w = cfg.workspaces.find(w => anchorDir(cfg, w.id) === cwd);
  return w ? `${w.host}:${w.path}` : '';
}

// ---- one chat: an ordered map of items plus a sequence number so clients can resume
const chats = new Map();
class Chat {
  constructor(id, cwd, file) {
    Object.assign(this, { id, cwd, file, items: new Map(), images: new Map(), subs: new Set(), pending: new Map(), asks: new Set(),
      seq: 0, ep: 1, n: 0, rid: 0, am: 0, proc: null, running: false, loaded: false, loadedM: 0, name: '', model: '', provider: '', thinking: '', vision: null, tok: 0, ctxw: 0,
      queue: { steering: [], followUp: [] }, titling: null, autoTitled: false, summing: null, spent: null, stderr: '', born: Date.now(), active: Date.now(),
      leaf: null, branches: [], ended: '', lastStop: '' }); // leaf: the end of the branch being viewed, when not the current one; ended: how the last run finished (done, aborted, exited)
  }
  get epoch() { return `${BOOT}-${this.ep}`; }
  get status() { return this.asks.size ? 'needs-you' : this.running ? 'running' : 'idle'; }
  meta() { return { id: this.id, cwd: this.cwd, where: this.where || '', name: this.name, model: this.model, provider: this.provider, thinking: this.thinking, vision: this.vision, tok: this.tok, ctxw: this.ctxw, status: this.status, live: !!this.proc, queue: this.queue, spent: this.spent, summary: summaries.get(this.id) || null, summarizing: !!this.summing,
    branches: this.branches.length > 1 ? this.branches : [], viewing: this.leaf, ended: this.ended }; }
  firstText() { for (const it of this.items.values()) if (it.k === 'user') return it.txt.slice(0, 90); return ''; }
  emit(type, data) { const f = `id: ${this.epoch}.${this.seq}\nevent: ${type}\ndata: ${JSON.stringify(data)}\n\n`; for (const r of this.subs) r.write(f); }
  metaChanged() { this.emit('meta', this.meta()); }
  put(id, patch) {
    let it = this.items.get(id);
    if (!it) this.items.set(id, it = { id });
    Object.assign(it, patch); it.seq = ++this.seq;
    this.emit('item', it);
    return it;
  }
  append(id, d) { const it = this.items.get(id); it.txt += d; it.seq = ++this.seq; this.emit('delta', { id, d }); }
  note(txt, bad) { this.put('n' + (++this.n), { k: 'note', txt, bad: !!bad }); }
  saveImages(key, content) {
    const imgs = Array.isArray(content) ? content.filter(b => b.type === 'image' && b.data) : [];
    imgs.forEach((b, i) => this.images.set(`${key}/${i}`, { mime: b.mimeType || 'image/png', data: b.data }));
    return imgs.length || undefined;
  }
  result(id, content, extra) {
    this.put(id, { run: false, done: true, out: clip(textOf(content), 6000), img: this.saveImages(id, content), ...extra });
  }

  // -- history: read the session file and follow the active branch from the last entry up
  async ensureLoaded() {
    if (this.proc) return;
    const st = this.file && await fsp.stat(this.file).catch(() => null);
    if (!st) { this.loaded = true; return; }
    this.spent = { ...(await scanMeta(this.file)).spent };
    if (this.loaded && st.mtimeMs === this.loadedM) return;
    const s = await readSession(this.file);
    if (this.leaf) {
      if (!s.byId.has(this.leaf)) this.leaf = null;
      else { // someone continued the branch being viewed: follow it to its newest end
        const at = new Map(s.all.map((e, i) => [e.id, i])), kids = new Map();
        for (const e of s.all) if (e.parentId) kids.set(e.parentId, Math.max(kids.get(e.parentId) ?? -1, at.get(e.id)));
        while (kids.has(this.leaf)) this.leaf = s.all[kids.get(this.leaf)].id;
        if (this.leaf === s.latest) this.leaf = null;
      }
    }
    this.branches = branchesOf(s);
    const branch = chainOf(s, this.leaf || s.latest);
    const out = new Map(), images = new Map(), old = this.images;
    this.images = images;
    for (const e of branch) {
      if (e.type === 'session_info') this.name = e.name || '';
      else if (e.type === 'model_change') { this.model = e.modelId; this.provider = e.provider || this.provider; }
      else if (e.type === 'thinking_level_change') this.thinking = e.thinkingLevel || this.thinking;
      else if (e.type === 'compaction') out.set(e.id, { id: e.id, k: 'note', txt: 'Context compacted' });
      else if (e.type === 'message') {
        const m = e.message;
        if (m.role === 'user') out.set(e.id, { id: e.id, k: 'user', txt: textOf(m.content), img: this.saveImages(e.id, m.content) });
        else if (m.role === 'assistant') {
          this.model = m.model || this.model; this.provider = m.provider || this.provider; this.tok = m.usage?.totalTokens || this.tok;
          const tok = m.usage?.totalTokens || undefined; // context size after this reply, for the Harness context line
          m.content.forEach((b, i) => {
            if (b.type === 'text' && b.text.trim()) out.set(`${e.id}:${i}`, { id: `${e.id}:${i}`, k: 'say', txt: b.text, tok });
            if (b.type === 'toolCall') out.set(b.id, { id: b.id, k: 'tool', tool: b.name, arg: argOf(b.arguments, this.cwd), args: argsText(b.arguments), paths: pathsOf(b.name, b.arguments, this.cwd), tok });
          });
          if (m.stopReason === 'error' || m.stopReason === 'aborted') out.set(e.id + ':x', { id: e.id + ':x', k: 'note', txt: m.errorMessage || 'Stopped', bad: true });
        } else if (m.role === 'toolResult') {
          const it = out.get(m.toolCallId);
          if (it) Object.assign(it, { done: true, run: false, err: m.isError || undefined, out: clip(textOf(m.content), 6000), img: this.saveImages(it.id, m.content), nested: nestedOf(m.nestedCalls, this.cwd) });
        } else if (m.role === 'bashExecution') out.set(e.id, { id: e.id, k: 'tool', tool: 'bash', arg: m.command.split('\n')[0], args: m.command, out: clip(m.output || '', 6000), done: true });
        else if (m.role === 'custom' && m.display) out.set(e.id, { id: e.id, k: 'note', txt: `${m.customType}: ${textOf(m.content).slice(0, 400)}` });
      }
    }
    // reconcile so resumed clients only get what changed; a rewritten branch resets them
    const prev = [...this.items.keys()], next = [...out.keys()];
    if (!prev.every((id, i) => next[i] === id)) { this.items = new Map(); this.ep++; this.seq = 0; this.emit('reset', {}); }
    else for (const [k, v] of old) if (!images.has(k)) images.set(k, v);
    const same = (a, b) => JSON.stringify({ ...a, seq: 0 }) === JSON.stringify({ ...b, seq: 0 });
    for (const it of out.values()) { const o = this.items.get(it.id); if (!o || !same(o, it)) this.put(it.id, it); }
    this.loaded = true; this.loadedM = st.mtimeMs; this.where = await whereOf(this.cwd);
    this.metaChanged();
  }

  // -- the pi process. The keeper owns it, so it keeps working when every browser is gone.
  start() {
    if (this.proc) return;
    const args = ['--mode', 'rpc'];
    if (this.file && fs.existsSync(this.file)) args.push('--session', this.file);
    const p = this.proc = spawn(PI, args, { cwd: this.cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    const dec = new StringDecoder('utf8');
    let buf = '';
    p.stdout.on('data', c => {
      buf += dec.write(c);
      for (let i; (i = buf.indexOf('\n')) >= 0;) {
        const line = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1);
        if (!line) continue;
        try { this.onRecord(JSON.parse(line)); } catch (e) { console.error(`[${this.id}] bad record:`, e.message); }
      }
    });
    p.stderr.on('data', c => { this.stderr = (this.stderr + c).slice(-1500); });
    p.on('error', e => { this.note(`Could not start pi: ${e.message}`, true); });
    p.on('close', code => {
      if (this.proc !== p) return;
      this.proc = null;
      for (const { rej } of this.pending.values()) rej(new Error('pi exited'));
      this.pending.clear();
      if (this.running || this.asks.size) this.note(`pi exited (${code}). ${this.stderr.trim().split('\n').pop() || ''}`, true);
      if (this.running) this.ended = 'exited';
      this.running = false; this.asks.clear();
      try { this.loadedM = fs.statSync(this.file).mtimeMs; } catch {}
      this.metaChanged();
    });
  }
  send(cmd, ms = 45000) {
    const id = 'r' + (++this.rid);
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.proc.stdin.write(JSON.stringify({ id, ...cmd }) + '\n');
      setTimeout(() => { if (this.pending.delete(id)) rej(new Error(`pi did not answer ${cmd.type} in time`)); }, ms);
    });
  }
  async syncState() {
    const s = await this.send({ type: 'get_state' });
    this.file = s.sessionFile || this.file; this.name = s.sessionName || this.name;
    if (s.model) Object.assign(this, { model: s.model.id, provider: s.model.provider, vision: (s.model.input || []).includes('image'), ctxw: s.model.contextWindow || 0 });
    this.thinking = s.thinkingLevel || this.thinking;
    return s;
  }
  // the chat's pi-monet folder, watched while someone has the chat open: every saved page gets a version (unless
  // pi-monet's daemon took it) and the open pages reload at once
  watchCanvas() {
    if (this.cvw || !this.subs.size) return;
    const dir = monetDir(this), timers = new Map();
    try {
      this.cvw = fs.watch(dir, (ev, f) => {
        if (!f || f.startsWith('.') || !/\.html?$/i.test(f)) return;
        clearTimeout(timers.get(f));
        timers.set(f, setTimeout(async () => {
          timers.delete(f);
          const abs = path.join(dir, f), content = await fsp.readFile(abs, 'utf8').catch(() => null);
          if (content != null && !restoringCv.delete(abs)) await snapshotPage(dir, f, content).catch(() => {});
          this.emit('canvas', { file: f });
        }, 200));
      });
      this.cvw.on('error', () => { this.cvw?.close(); this.cvw = null; });
      // like pi-monet's daemon on start: record each page as it is now, so the first change can be undone
      fsp.readdir(dir).then(fs_ => Promise.all(fs_.filter(f => !f.startsWith('.') && /\.html?$/i.test(f))
        .map(async f => snapshotPage(dir, f, await fsp.readFile(path.join(dir, f), 'utf8'))))).catch(() => {});
    } catch { this.cvw = null; } // no folder yet: the 1.5 s tick tries again
  }
  unwatchCanvas() { if (!this.subs.size && this.cvw) { this.cvw.close(); this.cvw = null; } }
  stopProc() {
    const p = this.proc; if (!p) return;
    return new Promise(r => { const t = setTimeout(() => { p.kill(); r(); }, 3000); p.once('close', () => { clearTimeout(t); r(); }); p.stdin.end(); });
  }
  // look at another branch. Read-only until pi is needed again: then adoptBranch makes it the current one.
  async viewBranch(leaf) {
    if (this.running || this.asks.size) throw Object.assign(new Error('Wait for the agent to finish before switching branches'), { code: 400 });
    const s = await readSession(this.file);
    if (!s.byId.has(leaf)) throw Object.assign(new Error('That branch is not in this chat any more'), { code: 400 });
    await this.stopProc(); // its pi sits at the end of the current branch
    this.leaf = leaf === s.latest ? null : leaf; this.loaded = false;
    await this.ensureLoaded();
    return { viewing: this.leaf };
  }
  // pi resumes from the last entry in the file, so a marker entry under the viewed branch's end makes it the
  // current branch. Custom entries are not part of the model's context.
  async adoptBranch() {
    if (!this.leaf || !this.file) return;
    if (this.proc) { if (this.running) throw Object.assign(new Error('The agent is working on another branch'), { code: 400 }); await this.stopProc(); }
    const leaf = this.leaf, fd = await fsp.open(this.file, 'r+');
    try {
      const { size } = await fd.stat(), b = Buffer.alloc(1);
      if (size) await fd.read(b, 0, 1, size - 1);
      const line = JSON.stringify({ type: 'custom', id: crypto.randomBytes(4).toString('hex'), parentId: leaf, timestamp: new Date().toISOString(), customType: 'pidrassil.branch', data: { leaf } });
      await fd.write((size && b[0] !== 10 ? '\n' : '') + line + '\n', size);
    } finally { await fd.close(); }
    this.leaf = null; this.loaded = false;
    await this.ensureLoaded();
  }
  // the pi process for this chat, started on demand
  async ensureProc() {
    await this.adoptBranch();
    await this.ensureLoaded();
    const fresh = !this.proc;
    this.start(); this.active = Date.now();
    if (fresh) await this.syncState().catch(() => {});
  }
  // while the agent works, a message either steers it (after the current tool calls) or waits until it is done
  async prompt(message, images, mode) {
    await this.ensureProc();
    const r = await this.send({ type: 'prompt', message, ...(images?.length ? { images } : {}), ...(this.running ? { streamingBehavior: mode === 'followUp' ? 'followUp' : 'steer' } : {}) });
    this.metaChanged();
    return r;
  }
  // take queued messages back out of pi, so the client can put them in the message box again
  async unqueue() {
    if (!this.proc) return { steering: [], followUp: [] };
    const r = await this.send({ type: 'clear_queue' });
    this.queue = { steering: [], followUp: [] }; this.metaChanged();
    return { steering: r.steering || [], followUp: r.followUp || [] };
  }
  async setName(name) {
    name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!name) throw Object.assign(new Error('A chat name cannot be empty'), { code: 400 });
    await this.ensureProc();
    await this.send({ type: 'set_session_name', name });
    this.name = name; this.metaChanged();
    return { name };
  }
  // a short title from the first few turns, by a one-off pi with no tools, skills or session
  generateTitle() {
    return this.titling ||= (async () => {
      await this.ensureLoaded();
      const parts = [];
      for (const it of this.items.values()) {
        if ((it.k === 'user' || it.k === 'say') && it.txt?.trim()) parts.push(`${it.k === 'user' ? 'User' : 'Assistant'}: ${it.txt.trim().slice(0, 900)}`);
        if (parts.length >= 6) break;
      }
      if (!parts.length) throw Object.assign(new Error('Nothing to name yet: send a message first'), { code: 400 });
      return this.setName(await titleFor(parts.join('\n\n').slice(0, 6000), this.helperModel()));
    })().finally(() => { this.titling = null; });
  }
  helperModel() { return settings.titleModel || (this.model ? `${this.provider ? this.provider + '/' : ''}${this.model}` : ''); }
  // a sentence or two on what the chat is about and where it stands; the browser asks for it when the setting is on
  summarize() {
    if (this.summing) return this.summing;
    this.summing = (async () => {
      await this.ensureLoaded();
      const all = [...this.items.values()].filter(it => (it.k === 'user' || it.k === 'say') && it.txt?.trim()), turns = all.filter(it => it.k === 'user').length;
      if (!turns) throw Object.assign(new Error('Nothing to summarize yet'), { code: 400 });
      const line = it => `${it.k === 'user' ? 'User' : 'Assistant'}: ${it.txt.trim().slice(0, 700)}`;
      const parts = all.length > 14 ? [line(all[0]), '[…]', ...all.slice(-13).map(line)] : all.map(line);
      const text = await oneShot('You summarize conversations between a user and a coding agent for a chat list. Reply with one or two plain sentences, at most 35 words: what the user is after and where things stand now. No preamble, no markdown, no quotes.',
        'Summary of this conversation:', parts.join('\n\n').slice(-9000), this.helperModel(), out => out.trim().replace(/^(summary:\s*)/i, '').replace(/\s+/g, ' ').slice(0, 400));
      summaries.set(this.id, { text, turns, at: Date.now() }); saveSummaries();
      return summaries.get(this.id);
    })().finally(() => { this.summing = null; this.metaChanged(); });
    this.metaChanged();
    return this.summing;
  }
  // pi compacts in the background; progress and the result arrive as notes in the chat
  async compact() {
    await this.ensureProc();
    if (this.running) throw Object.assign(new Error('Wait for the agent to finish before compacting'), { code: 400 });
    const at = this.compacted = Date.now();
    // a failure usually arrives as a compaction_end event too; only report it here when it did not
    this.send({ type: 'compact' }, 10 * 60 * 1000).catch(e => setTimeout(() => { if (this.compacted === at) this.note(e.message.startsWith('Compaction') ? e.message : `Compaction failed: ${e.message}`, true); }, 500));
    return {};
  }
  // a new chat holding this one up to (not including) the given user message, whose text comes back for editing.
  // A separate pi process does it, so this chat and its process are untouched.
  async fork(index, text) {
    await this.adoptBranch(); // forking works on the current branch, so the one being viewed becomes it
    await this.ensureLoaded();
    if (!this.file || !fs.existsSync(this.file)) throw Object.assign(new Error('This chat has nothing saved to fork yet'), { code: 400 });
    const c = new Chat(null, this.cwd, this.file);
    c.loaded = true; c.where = this.where; c.start();
    try {
      const { messages = [] } = await c.send({ type: 'get_fork_messages' });
      const want = String(text || '').trim();
      const m = messages.find((x, i) => i === index && (!want || String(x.text).trim() === want)) || (want && messages.find(x => String(x.text).trim() === want)) || messages[index];
      if (!m) throw Object.assign(new Error('That message cannot be forked from'), { code: 400 });
      const r = await c.send({ type: 'fork', entryId: m.entryId });
      if (r.cancelled) throw new Error('An extension cancelled the fork');
      const s = await c.syncState();
      c.id = s.sessionId; c.file = s.sessionFile || null;
      chats.set(c.id, c);
      return { id: c.id, text: r.text ?? m.text ?? '' };
    } catch (e) { c.proc?.stdin.end(); throw e; }
  }
  // project files for @ mentions; for a remote workspace they are listed on that machine
  async files(fresh) {
    const hit = filesCache.get(this.cwd);
    if (hit && !fresh && Date.now() - hit.at < 30000) return hit.files;
    const cfg = await readRemoteCfg(), w = cfg.workspaces.find(w => anchorDir(cfg, w.id) === this.cwd);
    const files = w ? await remoteFiles(w) : await localFiles(this.cwd);
    filesCache.set(this.cwd, { at: Date.now(), files });
    return files;
  }
  // what the model picker shows: every model pi has credentials for, and the current one's thinking levels
  async models() {
    await this.ensureProc();
    const [{ models }, { levels }] = await Promise.all([this.send({ type: 'get_available_models' }), this.send({ type: 'get_available_thinking_levels' }), this.syncState()]);
    return { models: models.map(m => ({ provider: m.provider, id: m.id, name: m.name || m.id, reasoning: !!m.reasoning, vision: (m.input || []).includes('image'), ctx: m.contextWindow })),
      levels, current: { provider: this.provider, id: this.model }, thinking: this.thinking };
  }
  async setModel({ provider, modelId, thinking }) {
    await this.ensureProc();
    if (modelId) await this.send({ type: 'set_model', provider: String(provider || ''), modelId: String(modelId) });
    if (thinking) await this.send({ type: 'set_thinking_level', level: String(thinking) });
    await this.syncState();
    this.metaChanged();
    return this.models();
  }
  answer(rid, body) {
    if (!this.asks.delete(rid) || !this.proc) return false;
    this.proc.stdin.write(JSON.stringify({ type: 'extension_ui_response', id: rid, ...body }) + '\n');
    this.put('ask:' + rid, { res: body.cancelled ? 'Cancelled' : 'confirmed' in body ? (body.confirmed ? 'Yes' : 'No') : String(body.value) });
    this.metaChanged();
    return true;
  }
  onRecord(r) {
    this.active = Date.now();
    switch (r.type) {
      case 'response': { const p = this.pending.get(r.id); if (p) { this.pending.delete(r.id); r.success ? p.res(r.data || {}) : p.rej(new Error(r.error || 'failed')); } break; }
      case 'agent_start': this.running = true; this.ended = ''; this.lastStop = ''; this.metaChanged(); break;
      case 'agent_settled':
        this.ended = r.aborted || this.lastStop === 'aborted' ? 'aborted' : 'done';
        this.running = false; this.metaChanged(); this.syncState().then(() => this.metaChanged()).catch(() => {});
        if (settings.autoTitle && !this.name && !this.autoTitled) { this.autoTitled = true; this.generateTitle().catch(e => console.error(`[${this.id}] title:`, e.message)); }
        break;
      case 'queue_update': this.queue = { steering: r.steering || [], followUp: r.followUp || [] }; this.metaChanged(); break;
      case 'message_start': {
        const m = r.message;
        if (m.role === 'user') { const id = 'u' + (++this.n); this.put(id, { k: 'user', txt: textOf(m.content), img: this.saveImages(id, m.content) }); }
        else if (m.role === 'assistant') this.am = ++this.n;
        else if (m.role === 'custom' && m.display) this.note(`${m.customType}: ${textOf(m.content).slice(0, 400)}`);
        break;
      }
      case 'message_update': {
        const e = r.assistantMessageEvent, id = `a${this.am}:${e.contentIndex}`;
        if (e.type === 'text_delta') { if (!this.items.has(id)) this.put(id, { k: 'say', txt: '' }); this.append(id, e.delta); }
        else if (e.type === 'text_end') { if (e.content.trim()) this.put(id, { k: 'say', txt: e.content }); }
        else if (e.type === 'toolcall_start') this.put(e.id, { k: 'tool', tool: e.toolName, arg: '', run: true });
        else if (e.type === 'toolcall_end') this.put(e.toolCall.id, { k: 'tool', tool: e.toolCall.name, arg: argOf(e.toolCall.arguments, this.cwd), args: argsText(e.toolCall.arguments), paths: pathsOf(e.toolCall.name, e.toolCall.arguments, this.cwd), run: true });
        break;
      }
      case 'message_end': {
        const m = r.message;
        if (m.role === 'assistant') {
          this.lastStop = m.stopReason || '';
          this.model = m.model || this.model; this.provider = m.provider || this.provider; this.tok = m.usage?.totalTokens || this.tok;
          addSpent(this.spent ||= { cost: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, replies: 0 }, m.usage);
          const tok = m.usage?.totalTokens;
          if (tok) (m.content || []).forEach((b, i) => { const id = b.type === 'toolCall' ? b.id : `a${this.am}:${i}`; if (this.items.has(id)) this.put(id, { tok }); });
          if (m.stopReason === 'error' || m.stopReason === 'aborted') this.note(m.errorMessage || 'Stopped', true);
          this.metaChanged();
        } else if (m.role === 'toolResult' && this.items.has(m.toolCallId)) {
          this.result(m.toolCallId, m.content, { err: m.isError || undefined, nested: nestedOf(m.nestedCalls, this.cwd) });
        }
        break;
      }
      case 'tool_execution_start': this.put(r.toolCallId, { k: 'tool', tool: r.toolName, arg: argOf(r.args, this.cwd), args: argsText(r.args), paths: pathsOf(r.toolName, r.args, this.cwd), run: true }); break;
      case 'tool_execution_end': this.result(r.toolCallId, r.result?.content, { ms: r.durationMs, err: r.isError || undefined }); break;
      case 'extension_ui_request': {
        if (['select', 'confirm', 'input', 'editor'].includes(r.method)) {
          this.asks.add(r.id);
          this.put('ask:' + r.id, { k: 'ask', rid: r.id, method: r.method, title: r.title || '', message: r.message || '', options: r.options, placeholder: r.placeholder, prefill: r.prefill });
          if (r.timeout) setTimeout(() => { if (this.asks.delete(r.id)) { this.put('ask:' + r.id, { res: 'Timed out' }); this.metaChanged(); } }, r.timeout);
          this.metaChanged();
        } else if (r.method === 'notify') this.note(r.message, r.notifyType === 'error');
        break;
      }
      case 'session_info_changed': this.name = r.name || ''; this.metaChanged(); break;
      case 'compaction_start': this.note('Compacting context…'); break;
      case 'compaction_end':
        this.compacted = 0;
        if (r.result) { this.tok = r.result.estimatedTokensAfter || 0; this.note(`Context compacted: ${Math.round((r.result.tokensBefore || 0) / 1000)}k → about ${Math.round(this.tok / 1000)}k tokens`); this.metaChanged(); }
        else if (!r.aborted) this.note(`Compaction failed: ${r.errorMessage || 'unknown error'}`, true);
        break;
      case 'auto_retry_start': this.note(`Retrying (${r.attempt}/${r.maxAttempts}): ${r.errorMessage}`, true); break;
      case 'extension_error': this.note(`Extension error in ${path.basename(r.extensionPath || '')}: ${r.error}`, true); break;
    }
  }
}
async function getChat(id) {
  if (chats.has(id)) return chats.get(id);
  if (!fileById.has(id)) await tree();
  const file = fileById.get(id);
  if (!file) return null;
  const m = await scanMeta(file), c = new Chat(id, m.cwd, file);
  chats.set(id, c);
  return c;
}
async function newChat(cwd) {
  cwd = path.resolve(cwd.replace(/^~(?=$|\/)/, os.homedir()));
  if (!(await fsp.stat(cwd).catch(() => null))?.isDirectory()) throw Object.assign(new Error(`Not a folder on ${os.hostname()}: ${cwd}`), { code: 400 });
  const c = new Chat(null, cwd, null);
  c.loaded = true; c.where = await whereOf(cwd); c.start();
  const s = await c.syncState().catch(e => { c.proc?.kill(); throw new Error(`${e.message}. ${c.stderr.trim().split('\n').pop() || ''}`); });
  c.id = s.sessionId;
  chats.set(c.id, c);
  return c;
}

// ---- chat titles: a one-off pi with nothing loaded, so it is quick and touches no session
const titleFor = (transcript, model) => oneShot('You name chat conversations between a user and a coding agent. Reply with only the title: 3 to 6 words, plain text, no quotes, no trailing period.',
  'Title for this conversation:', transcript, model, out => out.trim().split('\n').filter(Boolean).pop()?.replace(/^(title:\s*)/i, '').replace(/^["'“‘*#\s]+|["'”’*.\s]+$/g, '').slice(0, 80));
// a bare pi run (no tools, skills or session) for small jobs like titles and summaries
function oneShot(system, ask, transcript, model, clean) {
  const args = ['-p', '--no-session', '-nt', '-ne', '-ns', '-np', '-nc', '--no-mcp', '--offline', '--thinking', 'off', ...(model ? ['--model', model] : []), '--system-prompt', system, ask];
  return new Promise((res, rej) => {
    const p = spawn(PI, args, { cwd: os.tmpdir(), stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const t = setTimeout(() => p.kill(), 60000);
    p.stdout.on('data', c => out += c); p.stderr.on('data', c => err = (err + c).slice(-800));
    p.on('error', e => { clearTimeout(t); rej(e); });
    p.on('close', code => {
      clearTimeout(t);
      const text = code === 0 && clean(out);
      text ? res(text) : rej(new Error(`The model gave no answer. ${err.trim().split('\n').pop() || ''}`));
    });
    p.stdin.on('error', () => {}); p.stdin.end(transcript);
  });
}

// ---- project files, for @ mentions in the message box
const filesCache = new Map(); // cwd -> { at, files }
const FILE_CAP = 20000;
const SKIP_DIRS = new Set(['.git', 'node_modules', '.cache', 'target', 'dist', 'build', '.venv', 'venv', '__pycache__', '.next', '.pi']);
function localFiles(cwd) {
  return new Promise(res => {
    const p = spawn('git', ['ls-files', '-co', '--exclude-standard'], { cwd, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    p.stdout.on('data', c => { out += c; if (out.length > 4e6) p.kill(); });
    p.on('error', () => res(walk(cwd)));
    p.on('close', code => code === 0 && out ? res(out.split('\n').filter(Boolean).slice(0, FILE_CAP)) : res(walk(cwd)));
  });
}
async function walk(root) {
  const out = [], queue = [''];
  while (queue.length && out.length < FILE_CAP) {
    const rel = queue.shift();
    for (const d of await fsp.readdir(path.join(root, rel), { withFileTypes: true }).catch(() => [])) {
      const p = rel ? rel + '/' + d.name : d.name;
      if (d.isDirectory()) { if (!SKIP_DIRS.has(d.name)) queue.push(p); } else if (d.isFile()) out.push(p);
    }
  }
  return out;
}
async function remoteFiles(w) {
  const out = await sshScript({ dest: w.host }, `p=${shq(w.path)}; case "$p" in "~") p="$HOME";; "~/"*) p="$HOME/\${p#"~/"}";; esac; cd "$p" 2>/dev/null || exit 0
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then git ls-files -co --exclude-standard | head -${FILE_CAP}; else find . -type d \\( ${[...SKIP_DIRS].map(d => `-name ${shq(d)}`).join(' -o ')} \\) -prune -o -type f -print 2>/dev/null | sed 's|^\\./||' | head -${FILE_CAP}; fi`).catch(() => '');
  return out.split('\n').filter(Boolean);
}

// ---- reading project files, for the Files tab and canvas previews; only inside the chat's folder
const wsOf = async cwd => { const cfg = await readRemoteCfg(); return cfg.workspaces.find(w => anchorDir(cfg, w.id) === cwd); };
function relOf(rel) {
  const r = path.posix.normalize(String(rel || '').replace(/\\/g, '/')).replace(/^\/+/, '');
  if (!r || r === '.' || r === '..' || r.startsWith('../')) throw Object.assign(new Error('That path is outside the chat\'s folder'), { code: 400 });
  return r;
}
// -> { size, data: Buffer (at most cap bytes) }
async function readProjectFile(cwd, rel, cap) {
  rel = relOf(rel);
  const w = await wsOf(cwd);
  if (w) {
    const out = await sshScript({ dest: w.host }, `p=${shq(w.path)}; case "$p" in "~") p="$HOME";; "~/"*) p="$HOME/\${p#"~/"}";; esac
r=$(cd "$p" 2>/dev/null && pwd -P) || exit 3; f=$(realpath -- "$r"/${shq(rel)} 2>/dev/null) || exit 3
case "$f" in "$r"/*) ;; *) exit 4;; esac; [ -f "$f" ] || exit 3
wc -c < "$f"; head -c ${cap} "$f" | base64 | tr -d '\\n'`).catch(() => null);
    if (!out) throw Object.assign(new Error('No such file'), { code: 404 });
    const [size, b64 = ''] = out.split('\n');
    return { size: +size.trim(), data: Buffer.from(b64, 'base64') };
  }
  const root = await fsp.realpath(cwd), full = await fsp.realpath(path.join(root, rel)).catch(() => null);
  if (!full || !full.startsWith(root + path.sep)) throw Object.assign(new Error('No such file'), { code: 404 });
  const st = await fsp.stat(full);
  if (!st.isFile()) throw Object.assign(new Error('Not a file'), { code: 404 });
  const fh = await fsp.open(full);
  try { const buf = Buffer.alloc(Math.min(cap, st.size)); const { bytesRead } = await fh.read(buf, 0, buf.length, 0); return { size: st.size, data: buf.subarray(0, bytesRead) }; }
  finally { await fh.close(); }
}
const MIME = { html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', svg: 'image/svg+xml',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', wasm: 'application/wasm', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', pdf: 'application/pdf',
  txt: 'text/plain', md: 'text/plain', csv: 'text/plain', xml: 'text/xml' };
const mimeOf = p => MIME[path.extname(p).slice(1).toLowerCase()] || 'application/octet-stream';
// previews are served at /p/<key>/<path>: the key stands in for the token (pages can read their own URL), and
// every response carries a sandbox CSP, so a page the agent wrote runs with no access to the keeper or this origin
const previewKeys = new Map(), previewOf = new Map(); // key -> cwd, chat id -> key
function previewKey(chat) {
  let k = previewOf.get(chat.id);
  if (!k) { k = crypto.randomBytes(18).toString('base64url'); previewOf.set(chat.id, k); previewKeys.set(k, chat.cwd); }
  return k;
}
// ---- canvas pages: pi-monet's live viewer is local to this machine, so pidrassil brings its useful parts to the
// Canvas tab. Every page shown there gets this script: it reports errors and lets you pick an element to comment on.
// It runs inside the sandboxed frame (an opaque origin) and talks to pidrassil only through postMessage.
function canvasKit() {
  if (window.__pidrassil) return; window.__pidrassil = 1;
  const post = m => parent.postMessage(Object.assign({ pd: 1 }, m), '*');
  const err = (msg, where) => post({ t: 'error', msg: String(msg).slice(0, 600), where: where || '' });
  addEventListener('error', e => {
    const el = e.target;
    if (el && el !== window && (el.src || el.href)) err('Could not load ' + (el.src || el.href), el.tagName.toLowerCase());
    else err(e.message, (e.filename && !/^about:/.test(e.filename) ? e.filename.split('/').pop() : 'line') + (e.lineno ? ' ' + e.lineno : ''));
  }, true);
  addEventListener('unhandledrejection', e => err('Unhandled promise rejection: ' + (e.reason && e.reason.message || e.reason), ''));
  const ce = console.error;
  console.error = (...a) => { err(a.map(x => x && x.message || (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' '), 'console.error'); ce.apply(console, a); };
  let mode = false, cur = null, box = null;
  const show = el => {
    box = box || Object.assign(document.documentElement.appendChild(document.createElement('div')), { id: '__pidrassil_box' });
    box.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #e0a72e;background:rgba(224,167,46,.14);border-radius:3px;transition:all .06s';
    if (!el || el === document.documentElement || el === box) { box.style.display = 'none'; return; }
    const r = el.getBoundingClientRect();
    Object.assign(box.style, { display: 'block', left: r.left - 2 + 'px', top: r.top - 2 + 'px', width: r.width + 4 + 'px', height: r.height + 4 + 'px' });
  };
  const selector = el => {
    const parts = [];
    for (; el && el.nodeType === 1 && el !== document.documentElement; el = el.parentElement) {
      if (el.id) { parts.unshift('#' + CSS.escape(el.id)); break; }
      let s = el.tagName.toLowerCase();
      const cls = [...el.classList].filter(c => !c.startsWith('__')).slice(0, 2);
      if (cls.length) s += '.' + cls.map(c => CSS.escape(c)).join('.');
      const same = el.parentElement ? [...el.parentElement.children].filter(c => c.tagName === el.tagName) : [];
      if (same.length > 1) s += `:nth-of-type(${same.indexOf(el) + 1})`;
      parts.unshift(s);
      if (el === document.body) break;
    }
    return parts.join(' > ');
  };
  const pick = el => {
    if (!el || el === document.documentElement) return;
    cur = el; show(el);
    const r = el.getBoundingClientRect(), html = el.outerHTML;
    post({ t: 'pick', sel: selector(el), tag: el.tagName.toLowerCase(), html: html.length > 1500 ? html.slice(0, 1500) + '\n…' : html,
      text: (el.innerText || '').trim().slice(0, 200), rect: { x: r.left, y: r.top, w: r.width, h: r.height },
      up: !!(el.parentElement && el.parentElement !== document.documentElement), down: !!el.firstElementChild });
  };
  const on = e => mode || e.altKey;
  addEventListener('mousemove', e => { if (!cur) show(on(e) ? e.target : null); }, true);
  for (const ev of ['pointerdown', 'mousedown', 'mouseup']) addEventListener(ev, e => { if (on(e)) { e.preventDefault(); e.stopPropagation(); } }, true);
  addEventListener('click', e => { if (!on(e)) return; e.preventDefault(); e.stopPropagation(); pick(e.target); }, true);
  addEventListener('keydown', e => { if (e.key === 'Escape' && (mode || cur)) post({ t: 'cancel' }); }, true);
  addEventListener('scroll', () => cur && show(cur), true);
  addEventListener('message', e => {
    const d = e.data || {}; if (e.source !== parent || d.pd !== 1) return;
    if (d.t === 'mode') { mode = !!d.on; document.documentElement.style.cursor = mode ? 'crosshair' : ''; if (!mode) { cur = null; show(null); } }
    else if (d.t === 'walk' && cur) pick(d.dir === 'up' ? (cur.parentElement !== document.documentElement ? cur.parentElement : null) : cur.firstElementChild);
    else if (d.t === 'clear') { cur = null; show(null); }
  });
  post({ t: 'ready' });
}
const CANVAS_KIT = `<script>(${canvasKit.toString()})()</script>`;
const withKit = html => /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, m => m + CANVAS_KIT) : CANVAS_KIT + html;

// pi-monet's version history, in its own format (<dir>/.history/<file>.json, up to 30 versions, `current` is 1-based),
// so its viewer and pidrassil agree. pi-monet's daemon records a version on every save; when it is not running
// (a remote or headless machine) the keeper does, while someone has the chat open.
const monetDir = chat => path.join(chat.cwd, '.pi/monet', chat.id);
const histFile = (dir, file) => path.join(dir, '.history', file.replace(/[^\w.-]/g, '_') + '.json');
const hashOf = s => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
const restoringCv = new Set(); // pages being written by a restore, which must not be recorded as a new version
async function readHist(dir, file) {
  try { const raw = JSON.parse(await fsp.readFile(histFile(dir, file), 'utf8')); return Array.isArray(raw) ? { current: raw.length, versions: raw } : raw; }
  catch { return { current: 0, versions: [] }; }
}
async function writeHist(dir, file, hist) { await fsp.mkdir(path.join(dir, '.history'), { recursive: true }); await fsp.writeFile(histFile(dir, file), JSON.stringify(hist)); }
async function snapshotPage(dir, file, content, note = '') {
  const hist = await readHist(dir, file), hash = hashOf(content);
  hist.versions = hist.versions.slice(0, hist.current);
  const last = hist.versions[hist.versions.length - 1];
  if (last && last.hash === hash) { if (note && !last.note) { last.note = note; await writeHist(dir, file, hist); } return; }
  hist.versions.push({ ts: Date.now(), hash, size: Buffer.byteLength(content), note: note || (hist.versions.length ? '' : 'baseline'), content });
  while (hist.versions.length > 30) hist.versions.shift();
  hist.current = hist.versions.length;
  await writeHist(dir, file, hist);
}
async function restorePage(dir, file, id) {
  file = path.basename(file);
  const hist = await readHist(dir, file), v = hist.versions[id - 1];
  if (!v) throw Object.assign(new Error('That version is gone'), { code: 400 });
  hist.current = id; await writeHist(dir, file, hist);
  const abs = path.join(dir, file); restoringCv.add(abs);
  await fsp.writeFile(abs, v.content);
  return { id, current: id, versions: hist.versions.length };
}

async function servePreview(res, key, rel) {
  const cwd = previewKeys.get(key);
  if (!cwd) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('This preview link has expired. Reopen it from pidrassil.'); }
  try {
    const { size, data } = await readProjectFile(cwd, decodeURIComponent(rel), 25e6);
    if (size > data.length) throw Object.assign(new Error('Too big to preview'), { code: 413 });
    const type = mimeOf(rel);
    const body = type.startsWith('text/html') ? Buffer.from(withKit(data.toString('utf8'))) : data; // errors and element comments
    res.writeHead(200, { 'content-type': type.startsWith('text/') || type.endsWith('json') || type.endsWith('xml') ? type + '; charset=utf-8' : type, 'cache-control': 'no-store',
      'content-security-policy': 'sandbox allow-scripts allow-forms allow-modals allow-popups allow-downloads', 'x-content-type-options': 'nosniff' });
    res.end(body);
  } catch (e) { res.writeHead(e.code === 413 ? 413 : 404, { 'content-type': 'text/plain' }); res.end(e.message); }
}

// ---- delete: stop the chat's pi, move its session file and canvas pages to the trash; restore moves them back
async function movePath(from, to) {
  await fsp.mkdir(path.dirname(to), { recursive: true });
  try { await fsp.rename(from, to); }
  catch (e) { if (e.code !== 'EXDEV') throw e; await fsp.cp(from, to, { recursive: true }); await fsp.rm(from, { recursive: true, force: true }); }
}
async function deleteChat(c) {
  const p = c.proc;
  if (p) { c.proc = null; await new Promise(r => { const t = setTimeout(() => { p.kill(); r(); }, 3000); p.once('close', () => { clearTimeout(t); r(); }); p.stdin.end(); }); }
  for (const r of c.subs) r.end();
  c.subs.clear(); chats.delete(c.id);
  const dir = path.join(TRASH, c.id), meta = { id: c.id, cwd: c.cwd, name: c.name || c.firstText(), deleted: Date.now(), file: null, canvas: null };
  await fsp.rm(dir, { recursive: true, force: true });
  await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
  if (c.file && fs.existsSync(c.file)) { await movePath(c.file, path.join(dir, 'session.jsonl')); meta.file = c.file; metaCache.delete(c.file); }
  fileById.delete(c.id);
  const cv = path.join(c.cwd, '.pi/monet', c.id);
  if (fs.existsSync(cv)) { await movePath(cv, path.join(dir, 'canvas')); meta.canvas = cv; }
  await fsp.writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta));
  return { id: c.id };
}
async function restoreChat(id) {
  const dir = path.join(TRASH, path.basename(String(id)));
  const meta = JSON.parse(await fsp.readFile(path.join(dir, 'meta.json'), 'utf8').catch(() => 'null'));
  if (!meta) throw Object.assign(new Error('That chat is not in the trash'), { code: 400 });
  if (meta.file) { if (fs.existsSync(meta.file)) throw Object.assign(new Error('A chat already exists where this one was'), { code: 400 }); await movePath(path.join(dir, 'session.jsonl'), meta.file); }
  if (meta.canvas && !fs.existsSync(meta.canvas)) await movePath(path.join(dir, 'canvas'), meta.canvas).catch(() => {});
  await fsp.rm(dir, { recursive: true, force: true });
  return { id: meta.id, cwd: meta.cwd };
}
async function purgeTrash() {
  for (const d of await fsp.readdir(TRASH).catch(() => [])) {
    const meta = JSON.parse(await fsp.readFile(path.join(TRASH, d, 'meta.json'), 'utf8').catch(() => 'null'));
    if (!meta || Date.now() - meta.deleted > TRASH_DAYS * 86400000) await fsp.rm(path.join(TRASH, d), { recursive: true, force: true }).catch(() => {});
  }
}
purgeTrash(); setInterval(purgeTrash, 6 * 3600 * 1000).unref();

// tail session files that some other pi (a terminal) is writing, and retire idle processes
setInterval(() => { for (const c of chats.values()) if (c.subs.size) { c.watchCanvas(); if (!c.proc) c.ensureLoaded().catch(() => {}); } }, 1500);
setInterval(() => { for (const c of chats.values()) if (c.proc && c.status === 'idle' && Date.now() - c.active > IDLE_KILL_MS) c.proc.stdin.end(); }, 60000);

// ---- other machines, over ssh. Whatever `ssh <dest>` reaches works: tailnet names, ssh config aliases.
const MACH_FILE = path.join(os.homedir(), '.config/pidrassil/machines.json');
// Passwords are optional and stay in memory only. ssh reads one through SSH_ASKPASS, so it never appears in argv.
const ASKPASS = path.join(os.homedir(), '.config/pidrassil/askpass.sh');
fs.mkdirSync(path.dirname(ASKPASS), { recursive: true });
fs.writeFileSync(ASKPASS, '#!/bin/sh\nprintf "%s\\n" "$PIDRASSIL_SSH_PASS"\n', { mode: 0o700 });
const sshOpts = r => ['-o', 'ConnectTimeout=8', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=2', '-o', 'StrictHostKeyChecking=accept-new',
  ...(r.password ? ['-o', 'NumberOfPasswordPrompts=1'] : ['-o', 'BatchMode=yes'])];
const sshEnv = r => r.password ? { ...process.env, SSH_ASKPASS: ASKPASS, SSH_ASKPASS_REQUIRE: 'force', PIDRASSIL_SSH_PASS: r.password, DISPLAY: process.env.DISPLAY || ':0' } : process.env;
const authFailed = msg => /permission denied|authentication fail|too many authentication/i.test(msg);
const remotes = [];          // pi runs on that machine (a keeper is copied there)
const wsHosts = new Map();   // pi runs here, tools run there: host -> { status, ms, err, auth }
let hidden = [];
const saveRemotes = () => fsp.writeFile(MACH_FILE, JSON.stringify({ agents: remotes.map(r => r.dest), workspaces: [...wsHosts.keys()], hidden })).catch(() => {});
// one-off command on a remote, script on stdin so nothing needs shell quoting on the command line
function sshScript(r, script, extra = []) {
  return new Promise((res, rej) => {
    const p = spawn(SSH, [...sshOpts(r), ...extra, r.dest, 'sh -s'], { stdio: ['pipe', 'pipe', 'pipe'], env: sshEnv(r) });
    let out = '', err = '';
    p.stdout.on('data', c => out += c); p.stderr.on('data', c => err += c);
    p.on('error', rej);
    p.on('close', code => code === 0 ? res(out) : rej(new Error(err.trim().split('\n').pop() || `ssh exited with ${code}`)));
    p.stdin.on('error', () => {}); p.stdin.end(script);
  });
}
async function checkWsHost(host) {
  const h = wsHosts.get(host); if (!h) return;
  const t = Date.now();
  try { await sshScript({ dest: host }, 'true'); Object.assign(h, { status: 'online', ms: Date.now() - t, err: '', auth: false }); }
  catch (e) { Object.assign(h, { status: 'offline', ms: null, err: e.message, auth: authFailed(e.message) }); }
}
// A password is used once, to add this machine's key to the remote account. The extension logs in
// with keys only (BatchMode), and afterwards so does everything else. The password is not kept.
async function installKey(dest, password) {
  const key = path.join(os.homedir(), '.ssh/id_ed25519');
  if (!fs.existsSync(key + '.pub')) {
    await fsp.mkdir(path.dirname(key), { recursive: true, mode: 0o700 });
    await new Promise((res, rej) => { const p = spawn('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', `pidrassil@${os.hostname()}`, '-f', key]); p.on('error', rej); p.on('close', c => c ? rej(new Error('ssh-keygen failed')) : res()); });
  }
  const pub = (await fsp.readFile(key + '.pub', 'utf8')).trim();
  await sshScript({ dest, password }, `umask 077; mkdir -p ~/.ssh; touch ~/.ssh/authorized_keys; grep -qxF ${shq(pub)} ~/.ssh/authorized_keys || printf '%s\\n' ${shq(pub)} >> ~/.ssh/authorized_keys`);
  try { await sshScript({ dest }, 'true'); }
  catch (e) { throw new Error(`The key was added, but a key login to ${dest} still fails (${e.message}). Your ssh config may limit which keys are offered for this host.`); }
}
async function addWsHost(dest, password) {
  if (password) await installKey(dest, password);
  hidden = hidden.filter(h => h !== dest);
  if (!wsHosts.has(dest)) wsHosts.set(dest, { status: 'connecting', ms: null, err: '' });
  await checkWsHost(dest);
  await saveRemotes();
}
// hosts that already have workspaces in remote.json show up without being added
async function syncWsHosts() {
  for (const w of (await readRemoteCfg()).workspaces) if (!wsHosts.has(w.host) && !hidden.includes(w.host)) { wsHosts.set(w.host, { status: 'connecting', ms: null, err: '' }); checkWsHost(w.host); }
}
setInterval(() => { syncWsHosts(); for (const h of wsHosts.keys()) checkWsHost(h); }, 45000);
const BOOTSTRAP = `set -e; d="$HOME/.cache/pidrassil"; mkdir -p "$d"; cat > "$d/keeper.mjs"
command -v node >/dev/null || { echo "PIDRASSIL_ERR node is not on the PATH for ssh logins"; exit 0; }
command -v pi >/dev/null || { echo "PIDRASSIL_ERR pi is not on the PATH for ssh logins"; exit 0; }
PIDRASSIL_SOCK="$d/keeper.sock" nohup node "$d/keeper.mjs" >> "$d/keeper.log" 2>&1 < /dev/null &
sleep 0.7; for i in 1 2 3 4 5 6 7 8 9 10; do [ -S "$d/keeper.sock" ] && [ -s "$HOME/.config/pidrassil/token" ] && break; sleep 0.4; done
echo "PIDRASSIL_OK $d/keeper.sock $(cat "$HOME/.config/pidrassil/token")"`;
const freePort = () => new Promise((res, rej) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); s.on('error', rej); });
function sshRun(r, script, input) {
  return new Promise((res, rej) => {
    const p = spawn(SSH, [...sshOpts(r), r.dest, `bash -lc '${script.replace(/'/g, `'\\''`)}'`], { stdio: ['pipe', 'pipe', 'pipe'], env: sshEnv(r) });
    let out = '', err = '';
    p.stdout.on('data', c => out += c); p.stderr.on('data', c => err += c);
    p.on('error', rej);
    p.on('close', code => code === 0 ? res(out) : rej(new Error(err.trim().split('\n').pop() || `ssh exited with ${code}`)));
    p.stdin.on('error', () => {}); p.stdin.end(input);
  });
}
async function connectRemote(r, gen = r.gen) {
  if (r.gone || gen !== r.gen) return;
  r.status = 'connecting'; r.auth = false;
  // an ssh login was refused: wait for the user instead of hammering the machine with retries
  const fail = (msg, wait) => { r.status = 'offline'; r.err = msg; r.auth = authFailed(msg); if (!r.auth) setTimeout(() => connectRemote(r, gen), wait); };
  try {
    const out = await sshRun(r, BOOTSTRAP, await fsp.readFile(fileURLToPath(import.meta.url)));
    if (gen !== r.gen) return;
    const bad = out.match(/PIDRASSIL_ERR (.*)/), ok = out.match(/PIDRASSIL_OK (\S+) (\S+)/);
    if (bad || !ok) throw new Error(bad ? bad[1] : 'the keeper did not start on that machine');
    r.token = ok[2]; r.port = await freePort();
    const t = r.tunnel = spawn(SSH, [...sshOpts(r), '-N', '-o', 'ExitOnForwardFailure=yes', '-L', `127.0.0.1:${r.port}:${ok[1]}`, r.dest], { stdio: ['ignore', 'ignore', 'pipe'], env: sshEnv(r) });
    let err = '';
    t.stderr.on('data', c => { err = (err + c).slice(-500); });
    t.on('close', () => { if (r.tunnel === t && !r.gone) fail(err.trim().split('\n').pop() || 'the ssh link dropped', 4000); });
    r.status = 'online'; r.err = '';
  } catch (e) { if (gen === r.gen) fail(e.message, 10000); }
}
function addRemote(dest, password) {
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.@-]*$/.test(dest)) throw Object.assign(new Error('That does not look like an ssh destination (host or user@host).'), { code: 400 });
  let r = remotes.find(x => x.dest === dest);
  if (!r) remotes.push(r = { dest, status: 'connecting', err: '', gen: 0 });
  else if (!password && r.status !== 'offline') return r;
  if (password) r.password = password;
  r.gen++; const old = r.tunnel; r.tunnel = null; old?.kill();
  connectRemote(r);
  return r;
}
async function tailnetPeers() {
  for (const bin of ['tailscale', '/snap/bin/tailscale', '/usr/bin/tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale']) {
    const out = await new Promise(res => { let o = ''; const p = spawn(bin, ['status', '--json']); p.stdout.on('data', c => o += c); p.on('error', () => res(null)); p.on('close', c => res(c === 0 ? o : null)); });
    if (!out) continue;
    return Object.values(JSON.parse(out).Peer || {}).filter(p => !['android', 'iOS', 'windows'].includes(p.OS))
      .map(p => ({ name: (p.DNSName || p.HostName).split('.')[0], os: p.OS, online: !!p.Online })).sort((a, b) => b.online - a.online || a.name.localeCompare(b.name));
  }
  return [];
}
function proxy(req, res, r, rest) {
  if (r.status !== 'online') return json(res, 502, { error: `${r.dest}: ${r.err || 'connecting'}` });
  const up = http.request({ host: '127.0.0.1', port: r.port, path: rest, method: req.method, headers: { ...req.headers, authorization: 'Bearer ' + r.token } }, ur => { res.writeHead(ur.statusCode, ur.headers); ur.pipe(res); });
  up.on('error', e => { if (!res.headersSent) json(res, 502, { error: `${r.dest}: ${e.message}` }); else res.end(); });
  res.on('close', () => up.destroy());
  req.pipe(up);
}

// ---- http
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', ...CORS }); res.end(JSON.stringify(body)); };
const readBody = req => new Promise((res, rej) => { let b = ''; req.on('data', c => { b += c; if (b.length > 6e7) req.destroy(); }); req.on('end', () => { try { res(b ? JSON.parse(b) : {}); } catch (e) { rej(e); } }); req.on('error', rej); });

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), p = url.pathname;
  try {
    if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
    if (p === '/' || p === '/index.html') { const page = await fsp.readFile(path.join(HERE, 'public/index.html')); res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return res.end(page); }
    const pv = p.match(/^(?:\/m\/([^/]+))?\/p\/([\w-]{20,})\/(.+)$/); // canvas previews: the key in the path is the access check
    if (pv && req.method === 'GET') {
      if (!pv[1]) return servePreview(res, pv[2], pv[3]);
      const r = remotes.find(x => x.dest === decodeURIComponent(pv[1]));
      return r ? proxy(req, res, r, `/p/${pv[2]}/${pv[3]}`) : json(res, 404, { error: 'no such machine' });
    }
    if (!p.startsWith('/api/') && !p.startsWith('/m/')) return json(res, 404, { error: 'not found' });
    const tok = (req.headers.authorization || '').replace(/^Bearer /, '') || url.searchParams.get('token') || '';
    if (tok.length !== TOKEN.length || !crypto.timingSafeEqual(Buffer.from(tok), Buffer.from(TOKEN))) return json(res, 401, { error: 'bad or missing token' });

    const via = p.match(/^\/m\/([^/]+)(\/api\/.*)$/);
    if (via) { const r = remotes.find(x => x.dest === decodeURIComponent(via[1])); return r ? proxy(req, res, r, via[2] + url.search) : json(res, 404, { error: 'no such machine' }); }
    if (p === '/api/machines') {
      if (req.method === 'POST') {
        const b = await readBody(req), dest = String(b.dest || '').trim(), pw = b.password ? String(b.password) : '';
        if (b.remove?.startsWith('ws:')) { const h = b.remove.slice(3); wsHosts.delete(h); if (!hidden.includes(h)) hidden.push(h); }
        else if (b.remove) { const i = remotes.findIndex(x => x.dest === b.remove); if (i >= 0) { const [r] = remotes.splice(i, 1); r.gone = true; r.tunnel?.kill(); } }
        else if (!/^[A-Za-z0-9_][A-Za-z0-9_.@-]*$/.test(dest)) return json(res, 400, { error: 'That does not look like an ssh destination (host or user@host).' });
        else if (b.mode === 'agent') addRemote(dest, pw);
        else await addWsHost(dest, pw);
        await saveRemotes();
      }
      await syncWsHosts();
      return json(res, 200, { machines: [{ key: '', kind: 'local', name: os.hostname(), status: 'online' },
        ...[...wsHosts].map(([h, x]) => ({ key: 'ws:' + h, kind: 'workspace', name: h, status: x.status, ms: x.ms, err: x.err, auth: !!x.auth })),
        ...remotes.map(r => ({ key: r.dest, kind: 'agent', name: r.dest, status: r.status, err: r.err, auth: !!r.auth }))] });
    }
    if (p === '/api/tailnet') return json(res, 200, { peers: await tailnetPeers() });
    if (p === '/api/tree') return json(res, 200, { host: os.hostname(), home: os.homedir(), projects: await tree(url.searchParams.get('host') || '') });
    if (p === '/api/workspaces' && req.method === 'POST') { const b = await readBody(req); return json(res, 200, await addWorkspace(String(b.host || ''), String(b.path || ''))); }
    if (p === '/api/chats' && req.method === 'POST') { const c = await newChat((await readBody(req)).cwd || ''); return json(res, 200, c.meta()); }
    if (p === '/api/settings') return json(res, 200, req.method === 'POST' ? await saveSettings(await readBody(req)) : settings);
    if (p === '/api/trash/restore' && req.method === 'POST') return json(res, 200, await restoreChat((await readBody(req)).id || ''));

    const m = p.match(/^\/api\/chats\/([^/]+)\/(events|prompt|abort|answer|image|canvas|models|model|harness|files|file|preview|summary|name|title|delete|compact|fork|unqueue|branch)$/);
    if (!m) return json(res, 404, { error: 'not found' });
    const chat = await getChat(decodeURIComponent(m[1]));
    if (!chat) return json(res, 404, { error: 'no such chat on this machine' });

    if (m[2] === 'events') {
      await chat.ensureLoaded();
      const [ep, sq] = String(req.headers['last-event-id'] || url.searchParams.get('after') || '').split('.');
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no', ...CORS });
      res.write('retry: 1500\n\n');
      const ev = (type, data, id) => res.write(`${id ? `id: ${id}\n` : ''}event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
      let from = +sq || 0, sent = 0;
      if (ep !== chat.epoch) { ev('reset', {}); from = 0; }
      ev('meta', chat.meta());
      for (const it of chat.items.values()) if (it.seq > from) { ev('item', it); sent++; }
      ev('synced', { replayed: sent, resumed: from > 0 }, `${chat.epoch}.${chat.seq}`); // the id only moves once the whole replay is out
      chat.subs.add(res); chat.watchCanvas();
      const beat = setInterval(() => res.write(': beat\n\n'), 20000);
      req.on('close', () => { clearInterval(beat); chat.subs.delete(res); chat.unwatchCanvas(); });
      return;
    }
    if (m[2] === 'image') {
      const img = chat.images.get(url.searchParams.get('k'));
      if (!img) return json(res, 404, { error: 'no such image' });
      res.writeHead(200, { 'content-type': img.mime, 'cache-control': 'private, max-age=3600', ...CORS });
      return res.end(Buffer.from(img.data, 'base64'));
    }
    if (m[2] === 'canvas') { // artifacts pi-monet wrote for this chat, read straight from the project folder
      const dir = monetDir(chat), want = url.searchParams.get('file'), hist = url.searchParams.get('history');
      if (req.method === 'POST') { const b = await readBody(req); return json(res, 200, await restorePage(dir, String(b.restore || ''), +b.id)); }
      if (want) return json(res, 200, { html: withKit(await fsp.readFile(path.join(dir, path.basename(want)), 'utf8')) });
      if (hist) { const h = await readHist(dir, path.basename(hist)); return json(res, 200, { current: h.current, versions: h.versions.map((v, i) => ({ id: i + 1, ts: v.ts, size: v.size, note: v.note || '', hash: v.hash })) }); }
      const files = [];
      for (const f of await fsp.readdir(dir).catch(() => [])) if (f.endsWith('.html')) files.push({ file: f, mtime: (await fsp.stat(path.join(dir, f))).mtimeMs });
      return json(res, 200, { files: files.sort((a, b) => b.mtime - a.mtime) });
    }
    if (m[2] === 'models') return json(res, 200, await chat.models());
    if (m[2] === 'harness') {
      const h = chat.file && fs.existsSync(chat.file) ? await harnessOf(chat.file, chat.leaf) : { sections: [], tools: [], skills: [], changes: [] };
      // a new chat has no session file until pi's first reply, so ask pi itself for the skills (/ autocomplete needs them)
      if (!h.skills.length && !(chat.file && fs.existsSync(chat.file))) try {
        await chat.ensureProc();
        const { commands = [] } = await chat.send({ type: 'get_commands' }, 10000);
        h.skills = commands.filter(c => c.source === 'skill').map(c => ({ name: c.name.replace(/^skill:/, ''), desc: String(c.description || '').slice(0, 300), dir: c.sourceInfo?.path ? path.dirname(c.sourceInfo.path) : '' }));
      } catch {}
      return json(res, 200, { ...h, home: os.homedir(), cwd: chat.cwd });
    }
    if (m[2] === 'files') return json(res, 200, { files: await chat.files(url.searchParams.get('fresh') === '1') });
    if (m[2] === 'preview') return json(res, 200, { base: `/p/${previewKey(chat)}/` });
    if (m[2] === 'file') { // text for the Files tab; binary files only get their size and type
      const rel = relOf(url.searchParams.get('path')), { size, data } = await readProjectFile(chat.cwd, rel, 1.5e6), head = data.subarray(0, 8000);
      const binary = head.includes(0) || (/^(image|font|audio|video)\/|wasm|pdf|octet/.test(mimeOf(rel)) && !rel.endsWith('.svg'));
      return json(res, 200, { path: rel, size, mime: mimeOf(rel), binary, truncated: size > data.length, text: binary ? '' : data.toString('utf8') });
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
    const body = await readBody(req);
    if (m[2] === 'prompt') {
      const images = (Array.isArray(body.images) ? body.images : []).filter(i => typeof i?.data === 'string' && /^image\/[\w.+-]+$/.test(i.mimeType || ''))
        .map(i => ({ type: 'image', data: i.data, mimeType: i.mimeType }));
      return json(res, 200, await chat.prompt(String(body.message || ''), images, body.mode));
    }
    if (m[2] === 'name') return json(res, 200, await chat.setName(body.name));
    if (m[2] === 'title') return json(res, 200, await chat.generateTitle());
    if (m[2] === 'summary') return json(res, 200, await chat.summarize());
    if (m[2] === 'delete') return json(res, 200, await deleteChat(chat));
    if (m[2] === 'compact') return json(res, 200, await chat.compact());
    if (m[2] === 'fork') return json(res, 200, await chat.fork(+body.index || 0, body.text));
    if (m[2] === 'unqueue') return json(res, 200, await chat.unqueue());
    if (m[2] === 'branch') return json(res, 200, await chat.viewBranch(String(body.leaf || '')));
    if (m[2] === 'model') return json(res, 200, await chat.setModel(body));
    if (m[2] === 'abort') { if (chat.proc) await chat.send({ type: 'abort' }); return json(res, 200, {}); }
    if (m[2] === 'answer') { const { rid, ...rest } = body; return json(res, chat.answer(rid, rest) ? 200 : 409, {}); }
  } catch (e) {
    if (res.headersSent) return res.end();
    json(res, [400, 404, 413].includes(e.code) ? e.code : 500, { error: e.message });
  }
});
if (SOCK) {
  // started over ssh by another keeper: one instance per machine, reachable only through its socket
  const alive = await new Promise(r => { const q = http.get({ socketPath: SOCK, path: '/api/ping', timeout: 1500 }, x => { x.resume(); r(true); }); q.on('error', () => r(false)); q.on('timeout', () => { q.destroy(); r(false); }); });
  if (alive) process.exit(0);
  try { fs.unlinkSync(SOCK); } catch {}
  server.listen(SOCK, () => fs.chmodSync(SOCK, 0o600));
} else {
  server.listen(PORT, HOST, () => console.log(`pidrassil keeper on ${os.hostname()}\n\n  http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}/?token=${TOKEN}\n`));
  const saved = JSON.parse(await fsp.readFile(MACH_FILE, 'utf8').catch(() => '{}'));
  hidden = saved.hidden || [];
  for (const dest of Array.isArray(saved) ? saved : saved.agents || []) { try { addRemote(dest); } catch {} }
  for (const h of saved.workspaces || []) { wsHosts.set(h, { status: 'connecting', ms: null, err: '' }); checkWsHost(h); }
  syncWsHosts();
}
const bye = () => { for (const r of remotes) { r.gone = true; r.tunnel?.kill(); } for (const c of chats.values()) c.proc?.stdin.end(); setTimeout(() => process.exit(0), 1500).unref(); server.close(); };
process.on('SIGINT', bye); process.on('SIGTERM', bye);
