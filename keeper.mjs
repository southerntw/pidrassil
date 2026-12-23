#!/usr/bin/env node
// pidrassil keeper.
// The keeper owns the pi processes (pi --mode rpc) on its machine, keeps a resumable log of
// what each chat did, and serves the web UI. Live state is in memory; chats reload from pi's session files.
// Other machines are added by SSH destination: the keeper copies itself there, starts it on a
// unix socket, and reaches it through an ssh tunnel. Nothing has to be installed by hand.
//
// This file is the wiring: configuration, the chat list, the trash and the http routes. What a chat is, how pi
// is spoken to, how its files are read and how machines are reached live in lib/ (see GLOSSARY.md, AGENTS.md).
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Chat } from './lib/chat.mjs';
import { startPi, oneShot, askPackages, piCommand } from './lib/pi-process.mjs';
import { sessionMeta, forgetSession } from './lib/session-file.mjs';
import { createSsh } from './lib/ssh.mjs';
import { createWorkspaces } from './lib/workspaces.mjs';
import { createProjectFolders, relOf, mimeOf } from './lib/project-folder.mjs';
import { createMachines, keeperSource } from './lib/machines.mjs';
import { withKit, monetDir, readHist, restorePage, listPages } from './lib/canvas.mjs';
import { createNews } from './lib/news.mjs';
import { createBoards } from './lib/board.mjs';
import { createRestart } from './lib/restart.mjs';
import { createPiPackages } from './lib/pi-packages.mjs';
import { createVoice, MAX_PHRASE_BYTES } from './lib/voice.mjs';
import { bad } from './lib/util.mjs';

const PORT = +(process.env.PIDRASSIL_PORT || 4747);
const HOST = process.env.PIDRASSIL_HOST || '127.0.0.1';
const PI = process.env.PI_BIN || 'pi';
const SOCK = process.env.PIDRASSIL_SOCK; // set when this keeper was started on a remote machine by another keeper
const CHECK = process.env.PIDRASSIL_CHECK; // only see whether this code starts, then exit (lib/restart.mjs)
// something starts this keeper again when it exits; not true of anything this one starts, so it is not passed on
const SUPERVISED = process.env.PIDRASSIL_RESTART === '1';
delete process.env.PIDRASSIL_RESTART;
const SESS_DIR = process.env.PI_CODING_AGENT_SESSION_DIR || path.join(os.homedir(), '.pi/agent/sessions');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONFIG = path.join(os.homedir(), '.config/pidrassil');
const DATA = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'), 'pidrassil');
const IDLE_KILL_MS = 10 * 60 * 1000;
// a new chat left empty leaves the sidebar at once, and the keeper after a while: long enough for a reload to find it
const ABANDONED_HIDE_MS = 3000, ABANDONED_DROP_MS = 60 * 1000;
// a chat without a name gets one generated after its first reply, with the chat's own model
// the env vars are the defaults; the settings page writes ~/.config/pidrassil/settings.json, which wins
const SETTINGS_FILE = path.join(CONFIG, 'settings.json');
const settings = { autoTitle: process.env.PIDRASSIL_AUTO_TITLE !== '0', titleModel: process.env.PIDRASSIL_TITLE_MODEL || '', plan: process.env.PIDRASSIL_PLAN !== '0' };
try { const s = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); if (typeof s.autoTitle === 'boolean') settings.autoTitle = s.autoTitle; if (typeof s.titleModel === 'string') settings.titleModel = s.titleModel; if (typeof s.plan === 'boolean') settings.plan = s.plan; } catch {}
async function saveSettings(b) {
  if (typeof b.autoTitle === 'boolean') settings.autoTitle = b.autoTitle;
  if (typeof b.titleModel === 'string') settings.titleModel = b.titleModel.trim().slice(0, 200);
  if (typeof b.plan === 'boolean') settings.plan = b.plan;
  await fsp.mkdir(path.dirname(SETTINGS_FILE), { recursive: true });
  await fsp.writeFile(SETTINGS_FILE, JSON.stringify(settings, null, 2) + '\n');
  return settings;
}
// one-line chat summaries (opt-in in the browser), kept beside the trash: id -> { text, turns, at }
const SUMMARY_FILE = path.join(DATA, 'summaries.json');
const summaryMap = new Map(Object.entries((() => { try { return JSON.parse(fs.readFileSync(SUMMARY_FILE, 'utf8')); } catch { return {}; } })()));
const summaries = {
  get: id => summaryMap.get(id),
  set(id, s) { summaryMap.set(id, s); fsp.mkdir(path.dirname(SUMMARY_FILE), { recursive: true }).then(() => fsp.writeFile(SUMMARY_FILE, JSON.stringify(Object.fromEntries(summaryMap)))).catch(() => {}); return s; },
};
// deleted chats are moved here (session file, canvas and Board) so they can be restored, and purged after 30 days
const TRASH = path.join(DATA, 'trash');
const TRASH_DAYS = 30;
const BOOT = Date.now().toString(36); // part of every stream position, so clients start over after a keeper restart

// ---- token: the API can start agents, so nothing under /api works without it
const TOKEN_FILE = path.join(CONFIG, 'token');
let TOKEN = process.env.PIDRASSIL_TOKEN;
if (!TOKEN) {
  try { TOKEN = fs.readFileSync(TOKEN_FILE, 'utf8').trim(); } catch {}
  if (!TOKEN) {
    TOKEN = crypto.randomBytes(24).toString('hex');
    fs.mkdirSync(path.dirname(TOKEN_FILE), { recursive: true });
    fs.writeFileSync(TOKEN_FILE, TOKEN + '\n', { mode: 0o600 });
  }
}

// ---- the modules, wired together
const ssh = createSsh({ bin: process.env.PIDRASSIL_SSH || 'ssh', askpass: path.join(CONFIG, 'askpass.sh') });
const workspaces = createWorkspaces({ ssh });
const folders = createProjectFolders({ workspaces, ssh });
const machines = createMachines({ ssh, workspaces, file: path.join(CONFIG, 'machines.json'), source: () => keeperSource(HERE) });
const chats = new Map();
// Dictation: the Speech service beside this keeper (docs/adr/0011)
const voice = createVoice({ url: process.env.PIDRASSIL_VOICE_URL || 'http://127.0.0.1:4749' });
const boards = createBoards(path.join(DATA, 'boards'));
// what a notification says about a chat: the machine as the page names it, the chat's title, the gist of pi's reply
const news = createNews({ boot: BOOT, async describe(c) {
  const m = c.file ? await sessionMeta(c.file).catch(() => null) : null, host = (await workspaces.read()).owner(c.cwd)?.host;
  return { machine: host ? 'ws:' + host : '', title: c.name || m?.name || m?.title || c.firstText() || 'Untitled chat', gist: m?.gist || '' };
} });
const packages = createPiPackages({ file: path.join(CONFIG, 'packages-off.json'), pi: {
  ask: question => askPackages({ bin: PI, helper: path.join(HERE, 'pi-extensions/packages.mjs'), question }), command: args => piCommand({ bin: PI, args }) } });
// pi reads its extensions when it starts, so chats get a new pi; waiting: how many are busy and get it later
const refreshChats = async () => ({ waiting: (await Promise.all([...chats.values()].map(c => c.refreshPi()))).filter(Boolean).length });
const chatDeps = {
  boot: BOOT, folders, settings, summaries, news,
  // the Plan tool (docs/adr/0007), for a pi started while the setting is on
  pi: { start: o => startPi({ bin: PI, extensions: settings.plan ? [path.join(HERE, 'pi-extensions/plan.mjs')] : [], ...o }), oneShot: o => oneShot({ bin: PI, ...o }) },
  register: c => chats.set(c.id, c),
};

// ---- session index: machine > project folder > chats, read from pi's own session files
const fileById = new Map();
async function scanMeta(file) {
  const meta = await sessionMeta(file);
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
  for (const file of files) {
    const m = await scanMeta(file).catch(() => null);
    if (!m?.id || !m.cwd) continue;
    const live = chats.get(m.id);
    // no pi process of ours: guess. The file just changed, so a pi running in a terminal is writing it
    const guessed = !live?.live, status = !guessed ? live.status : Date.now() - m.mtime < 8000 ? 'running' : 'idle';
    out.push({ cwd: m.cwd, chat: { id: m.id, title: live?.name || m.name || m.title || 'Untitled chat', mtime: m.mtime, status, ended: live?.ended || undefined, guessed: guessed || undefined, gist: m.gist || undefined, cost: +m.spent.cost.toFixed(4), summary: summaries.get(m.id)?.text || '' } });
  }
  for (const c of chats.values()) if (!fileById.has(c.id) && !c.abandoned(ABANDONED_HIDE_MS)) out.push({ cwd: c.cwd, chat: { id: c.id, title: c.name || c.firstText() || 'New chat', mtime: c.born, status: c.status } });
  return out;
}
const byRecent = list => list.sort((a, b) => b.mtime - a.mtime);
// host given: that machine's remote workspaces. No host: this machine's own folders.
async function tree(host) {
  const ws = await workspaces.read(), all = await allChats();
  if (host) {
    const projects = ws.all.filter(w => w.host === host).map(w => ({ cwd: w.cwd, name: w.name || w.id, label: w.path, ws: w.id, chats: [] }));
    const loose = { cwd: ws.loose(host), name: 'not bound to a folder', label: '', chats: [] };
    for (const { cwd, chat } of all) { const o = ws.owner(cwd); if (o?.host === host) (o.ws ? projects.find(p => p.ws === o.ws.id) : loose).chats.push(chat); }
    if (loose.chats.length) projects.push(loose);
    projects.forEach(p => byRecent(p.chats));
    return projects.sort((a, b) => (b.chats[0]?.mtime || 0) - (a.chats[0]?.mtime || 0));
  }
  const projects = new Map();
  for (const { cwd, chat } of all) { if (ws.owner(cwd)) continue; if (!projects.has(cwd)) projects.set(cwd, []); projects.get(cwd).push(chat); }
  return [...projects].map(([cwd, list]) => ({ cwd, chats: byRecent(list) })).sort((a, b) => b.chats[0].mtime - a.chats[0].mtime);
}
async function getChat(id) {
  if (chats.has(id)) return chats.get(id);
  if (!fileById.has(id)) await tree();
  const file = fileById.get(id);
  if (!file) return null;
  const m = await scanMeta(file), c = new Chat(id, m.cwd, file, chatDeps);
  chats.set(id, c);
  return c;
}
async function newChat(cwd) {
  cwd = path.resolve(cwd.replace(/^~(?=$|\/)/, os.homedir()));
  if (!(await fsp.stat(cwd).catch(() => null))?.isDirectory()) throw bad(`Not a folder on ${os.hostname()}: ${cwd}`);
  const c = await Chat.create(cwd, chatDeps);
  chats.set(c.id, c);
  return c;
}

// ---- canvas previews are served at /p/<key>/<path>: the key stands in for the token (pages can read their own
// URL), and every response carries a sandbox CSP, so a page the agent wrote runs with no access to the keeper or this origin.
// A key reads the chat's folder, or the folder of an Outside page someone with the token opened (docs/adr/0009)
const DOWNLOAD_CAP = 200e6; // a download is read whole, here or over ssh, so it has a ceiling
const previewKeys = new Map(), previewOf = new Map(); // key -> { cwd, page }, chat id + page -> key
function previewKey(chat, page = '') {
  const id = chat.id + '\n' + page;
  let k = previewOf.get(id);
  if (!k) { k = crypto.randomBytes(18).toString('base64url'); previewOf.set(id, k); previewKeys.set(k, { cwd: chat.cwd, page }); }
  return k;
}
async function servePreview(res, key, rel) {
  const g = previewKeys.get(key);
  if (!g) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('This preview link has expired. Reopen it from pidrassil.'); }
  try {
    const f = await folders.of(g.cwd), { size, data } = await (g.page ? f.around(g.page) : f).read(decodeURIComponent(rel), 25e6);
    if (size > data.length) throw bad('Too big to preview', 413);
    const type = mimeOf(rel);
    const body = type.startsWith('text/html') ? Buffer.from(withKit(data.toString('utf8'))) : data; // errors and element comments
    res.writeHead(200, { 'content-type': type.startsWith('text/') || type.endsWith('json') || type.endsWith('xml') ? type + '; charset=utf-8' : type, 'cache-control': 'no-store',
      'content-security-policy': 'sandbox allow-scripts allow-forms allow-modals allow-popups allow-downloads', 'x-content-type-options': 'nosniff' });
    res.end(body);
  } catch (e) { res.writeHead(e.code === 413 ? 413 : 404, { 'content-type': 'text/plain' }); res.end(e.message); }
}

// ---- delete: stop the chat's pi, move its session file, canvas pages and Board to the trash; restore moves them back
async function movePath(from, to) {
  await fsp.mkdir(path.dirname(to), { recursive: true });
  try { await fsp.rename(from, to); }
  catch (e) { if (e.code !== 'EXDEV') throw e; await fsp.cp(from, to, { recursive: true }); await fsp.rm(from, { recursive: true, force: true }); }
}
async function deleteChat(c) {
  await c.dispose();
  chats.delete(c.id);
  const dir = path.join(TRASH, c.id), meta = { id: c.id, cwd: c.cwd, name: c.name || c.firstText(), deleted: Date.now(), file: null, canvas: null, board: null };
  await fsp.rm(dir, { recursive: true, force: true });
  await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
  if (c.file && fs.existsSync(c.file)) { await movePath(c.file, path.join(dir, 'session.jsonl')); meta.file = c.file; forgetSession(c.file); }
  fileById.delete(c.id);
  const cv = monetDir(c);
  if (fs.existsSync(cv)) { await movePath(cv, path.join(dir, 'canvas')); meta.canvas = cv; }
  const bd = boards.file(c.id);
  if (fs.existsSync(bd)) { await movePath(bd, path.join(dir, 'board.json')); meta.board = bd; }
  await fsp.writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta));
  return { id: c.id };
}
async function restoreChat(id) {
  const dir = path.join(TRASH, path.basename(String(id)));
  const meta = JSON.parse(await fsp.readFile(path.join(dir, 'meta.json'), 'utf8').catch(() => 'null'));
  if (!meta) throw bad('That chat is not in the trash');
  if (meta.file) { if (fs.existsSync(meta.file)) throw bad('A chat already exists where this one was'); await movePath(path.join(dir, 'session.jsonl'), meta.file); }
  if (meta.canvas && !fs.existsSync(meta.canvas)) await movePath(path.join(dir, 'canvas'), meta.canvas).catch(() => {});
  if (meta.board && !fs.existsSync(meta.board)) await movePath(path.join(dir, 'board.json'), meta.board).catch(() => {});
  await fsp.rm(dir, { recursive: true, force: true });
  return { id: meta.id, cwd: meta.cwd };
}
// ---- remove a project folder from the list: its chats go to the trash, as if each was deleted, and a remote workspace
// stops being bound (remote.json). The files in the folder are not touched. Undo puts both back.
async function removeProject(cwd) {
  const ws = await workspaces.read(), w = ws.at(cwd), loose = ws.owner(cwd)?.ws ? null : ws.owner(cwd)?.host;
  const ids = (await allChats()).filter(x => x.cwd === cwd || (loose && !ws.owner(x.cwd)?.ws && ws.owner(x.cwd)?.host === loose)).map(x => x.chat.id);
  for (const id of new Set(ids)) { const c = await getChat(id); if (c) await deleteChat(c); }
  return { ids: [...new Set(ids)], workspace: w ? await workspaces.remove(w.id) : null };
}
async function restoreProject({ ids, workspace }) {
  if (workspace) await workspaces.restore(workspace);
  const restored = [];
  for (const id of Array.isArray(ids) ? ids : []) { try { await restoreChat(id); restored.push(id); } catch {} }
  return { restored };
}
async function purgeTrash() {
  for (const d of await fsp.readdir(TRASH).catch(() => [])) {
    const meta = JSON.parse(await fsp.readFile(path.join(TRASH, d, 'meta.json'), 'utf8').catch(() => 'null'));
    if (!meta || Date.now() - meta.deleted > TRASH_DAYS * 86400000) await fsp.rm(path.join(TRASH, d), { recursive: true, force: true }).catch(() => {});
  }
}
purgeTrash(); setInterval(purgeTrash, 6 * 3600 * 1000).unref();

// tail session files that some other pi (a terminal) is writing, and retire idle processes
setInterval(() => { for (const c of chats.values()) if (c.subs.size) { c.watchCanvas(); if (!c.live) c.ensureLoaded().catch(() => {}); } }, 1500);
setInterval(() => {
  for (const c of chats.values()) {
    if (c.abandoned(ABANDONED_DROP_MS)) { chats.delete(c.id); c.dispose(); } // nothing to keep, so no trash
    else if (c.retirable(IDLE_KILL_MS)) c.stopPi();
  }
}, 15000);

// ---- other machines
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
// an agent machine's keeper decides its own news; this one follows it while it is online. One that cannot be
// followed (gone, or a keeper from before news) is tried again a minute later.
const following = new Map(); // key -> 'on', or when to try again
function agentGet(key, rest) {
  const r = machines.route(key);
  if (r?.status !== 'online') return Promise.reject(new Error('not online'));
  return new Promise((res, rej) => {
    const q = http.get({ host: '127.0.0.1', port: r.port, path: rest, headers: { authorization: 'Bearer ' + r.token }, timeout: 60000 }, x => {
      let b = ''; x.setEncoding('utf8').on('data', c => b += c).on('end', () => { try { if (x.statusCode !== 200) throw new Error(`${r.dest}: ${x.statusCode}`); res(JSON.parse(b)); } catch (e) { rej(e); } });
    });
    q.on('error', rej); q.on('timeout', () => q.destroy(new Error('timed out')));
  });
}
setInterval(async () => {
  for (const m of await machines.list()) {
    if (m.kind !== 'agent' || m.status !== 'online' || following.get(m.key) === 'on' || following.get(m.key) > Date.now()) continue;
    following.set(m.key, 'on');
    news.follow(m.key, rest => agentGet(m.key, rest)).catch(() => following.set(m.key, Date.now() + 60000));
  }
}, 3000).unref();

// ---- http
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
// for the About dialog; an agent machine's keeper is shipped without package.json and has none
const VERSION = (() => { try { return JSON.parse(fs.readFileSync(path.join(HERE, 'package.json'), 'utf8')).version; } catch { return null; } })();
// no-store: a proxy (Cloudflare) would otherwise keep answers, even a 404 for a page script the keeper does not serve yet
const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', ...CORS }); res.end(JSON.stringify(body)); };
// a body of bytes, up to cap; a bigger one is read to its end and refused, so the answer still reaches the page
const readBytes = (req, cap) => new Promise((res, rej) => { const parts = []; let n = 0; req.on('data', c => { n += c.length; if (n <= cap) parts.push(c); }); req.on('end', () => n > cap ? rej(bad('Too big', 413)) : res(Buffer.concat(parts))); req.on('error', rej); });
const readBody = req => new Promise((res, rej) => { let b = ''; req.on('data', c => { b += c; if (b.length > 6e7) req.destroy(); }); req.on('end', () => { try { res(b ? JSON.parse(b) : {}); } catch (e) { rej(e); } }); req.on('error', rej); });

const PAGES = { '/': 'index.html', '/index.html': 'index.html', '/chat-status.js': 'chat-status.js', '/pending.js': 'pending.js', '/theme.js': 'theme.js', '/layout.js': 'layout.js', '/swipe.js': 'swipe.js', '/unread.js': 'unread.js', '/chime.js': 'chime.js', '/canvas-files.js': 'canvas-files.js', '/jobs.js': 'jobs.js', '/subagents.js': 'subagents.js', '/figma.js': 'figma.js', '/cats.js': 'cats.js', '/reply-details.js': 'reply-details.js', '/plan.js': 'plan.js', '/extensions.js': 'extensions.js', '/trace.js': 'trace.js', '/board.js': 'board.js', '/start.js': 'start.js', '/dictation.js': 'dictation.js',
  // xterm.js for the Terminal tab, loaded when it is first shown (public/vendor/XTERM-LICENSE)
  '/vendor/xterm.js': 'vendor/xterm.js', '/vendor/xterm-addon-fit.js': 'vendor/xterm-addon-fit.js', '/vendor/xterm.css': 'vendor/xterm.css' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), p = url.pathname;
  try {
    if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
    const page = PAGES[p]; // the UI: no token needed to load it, only to use it
    if (page) { res.writeHead(200, { 'content-type': mimeOf(page) + '; charset=utf-8', 'cache-control': 'no-store' }); return res.end(await fsp.readFile(path.join(HERE, 'public', page))); }
    const pv = p.match(/^(?:\/m\/([^/]+))?\/p\/([\w-]{20,})\/(.+)$/); // canvas previews: the key in the path is the access check
    if (pv && req.method === 'GET') {
      if (!pv[1]) return servePreview(res, pv[2], pv[3]);
      const r = machines.route(decodeURIComponent(pv[1]));
      return r ? proxy(req, res, r, `/p/${pv[2]}/${pv[3]}`) : json(res, 404, { error: 'no such machine' });
    }
    if (!p.startsWith('/api/') && !p.startsWith('/m/')) return json(res, 404, { error: 'not found' });
    const tok = (req.headers.authorization || '').replace(/^Bearer /, '') || url.searchParams.get('token') || '';
    if (tok.length !== TOKEN.length || !crypto.timingSafeEqual(Buffer.from(tok), Buffer.from(TOKEN))) return json(res, 401, { error: 'bad or missing token' });

    const via = p.match(/^\/m\/([^/]+)(\/api\/.*)$/);
    if (via) { const r = machines.route(decodeURIComponent(via[1])); return r ? proxy(req, res, r, via[2] + url.search) : json(res, 404, { error: 'no such machine' }); }
    if (p === '/api/machines') {
      if (req.method === 'POST') { const b = await readBody(req); await (b.remove ? machines.remove(String(b.remove)) : machines.add(b)); }
      return json(res, 200, { machines: await machines.list() });
    }
    if (p === '/api/version') return json(res, 200, { version: VERSION });
    // news after a cursor, waiting up to `wait` seconds for some (under the 100 s a proxy like Cloudflare allows)
    if (p === '/api/news') return json(res, 200, await news.wait(url.searchParams.get('after') || '', Math.min(Math.max(+url.searchParams.get('wait') || 0, 0), 50) * 1000));
    // a Phrase of a Dictation in, its text out; GET: whether the Speech service is there
    if (p === '/api/voice') return json(res, 200, req.method === 'POST' ? await voice.phrase(await readBytes(req, MAX_PHRASE_BYTES)) : await voice.status());
    if (p === '/api/tailnet') return json(res, 200, { peers: await tailnetPeers() });
    if (p === '/api/tree') return json(res, 200, { host: os.hostname(), home: os.homedir(), projects: await tree(url.searchParams.get('host') || '') });
    if (p === '/api/workspaces' && req.method === 'POST') { const b = await readBody(req); return json(res, 200, await workspaces.add(String(b.host || ''), String(b.path || ''))); }
    if (p === '/api/chats' && req.method === 'POST') { const c = await newChat((await readBody(req)).cwd || ''); return json(res, 200, c.meta()); }
    if (p === '/api/settings') return json(res, 200, req.method === 'POST' ? await saveSettings(await readBody(req)) : settings);
    if (p === '/api/restart') return json(res, 200, req.method === 'POST' ? await restart.restart() : restart.info());
    if (p === '/api/extensions') return json(res, 200, req.method === 'POST' ? { ...await packages.change(await readBody(req)), ...await refreshChats() } : await packages.list());
    if (p === '/api/extensions/reload' && req.method === 'POST') return json(res, 200, { ...await packages.list(), ...await refreshChats() });
    if (p === '/api/extensions/folder' && req.method === 'POST') return json(res, 200, { cwd: await packages.folder() });
    if (p === '/api/projects/remove' && req.method === 'POST') return json(res, 200, await removeProject(String((await readBody(req)).cwd || '')));
    if (p === '/api/projects/restore' && req.method === 'POST') return json(res, 200, await restoreProject(await readBody(req)));
    if (p === '/api/trash/restore' && req.method === 'POST') return json(res, 200, await restoreChat((await readBody(req)).id || ''));

    const m = p.match(/^\/api\/chats\/([^/]+)\/(events|terminal|keys|prompt|bash|abort|answer|image|canvas|models|model|harness|board|skills|jobs|stopjob|files|file|download|preview|summary|name|title|delete|compact|fork|unqueue|branch)$/);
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
      chat.join(res);
      const beat = setInterval(() => res.write(': beat\n\n'), 20000);
      req.on('close', () => { clearInterval(beat); chat.leave(res); });
      return;
    }
    if (m[2] === 'terminal' && req.method === 'GET') { // the terminal's screen: what it printed so far, then as it prints
      const term = chat.term;
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no', ...CORS });
      const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
      if (!term?.alive) { ev('exit', { code: term?.code ?? null, error: term?.error || '' }); return res.end(); }
      ev('reset', { data: term.backlog });
      const fn = (type, data) => { ev(type, data); if (type === 'exit') res.end(); };
      term.subs.add(fn);
      const beat = setInterval(() => res.write(': beat\n\n'), 20000);
      req.on('close', () => { clearInterval(beat); term.subs.delete(fn); });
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
      return json(res, 200, { files: await listPages(dir) });
    }
    if (m[2] === 'models') return json(res, 200, await chat.models());
    if (m[2] === 'harness') return json(res, 200, await chat.harness());
    if (m[2] === 'board') return json(res, 200, req.method === 'POST' ? await boards.write(chat.id, await readBody(req)) : await boards.read(chat.id));
    if (m[2] === 'skills') return json(res, 200, { skills: await chat.skills() });
    if (m[2] === 'jobs') return json(res, 200, url.searchParams.has('card') ? await chat.jobHistory(url.searchParams.get('card')) : await chat.jobsOutput(url.searchParams.get('open') || ''));
    if (m[2] === 'files') return json(res, 200, { files: await chat.files(url.searchParams.get('fresh') === '1') });
    if (m[2] === 'preview') { // ?path=/abs/page for an Outside page: a link for its folder, made when it is opened
      const page = url.searchParams.get('path');
      if (!page) return json(res, 200, { base: `/p/${previewKey(chat)}/` });
      const { cwd, rel } = (await folders.of(chat.cwd)).around(page);
      return json(res, 200, { base: `/p/${previewKey(chat, path.posix.join(cwd, rel))}/`, rel });
    }
    if (m[2] === 'download') { // a file of the chat's folder, as an attachment, for the Files tab's Download
      const rel = relOf(url.searchParams.get('path')), { size, data } = await (await folders.of(chat.cwd)).read(rel, DOWNLOAD_CAP);
      if (size > data.length) return json(res, 413, { error: `Too big to download from here (over ${DOWNLOAD_CAP / 1e6} MB)` });
      const name = path.posix.basename(rel);
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': data.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
        'content-disposition': `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`, ...CORS });
      return res.end(data);
    }
    if (m[2] === 'file') { // text for the Files tab; binary files only get their size and type
      const rel = relOf(url.searchParams.get('path')), { size, data } = await (await folders.of(chat.cwd)).read(rel, 1.5e6), head = data.subarray(0, 8000);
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
    if (m[2] === 'stopjob') return json(res, 200, await chat.stopJob(body.id));
    if (m[2] === 'branch') return json(res, 200, await chat.viewBranch(String(body.leaf || '')));
    if (m[2] === 'model') return json(res, 200, await chat.setModel(body));
    if (m[2] === 'terminal') return json(res, 200, await chat.openTerminal(body));
    if (m[2] === 'keys') return json(res, 200, chat.typeInTerminal(body.data));
    if (m[2] === 'bash') return json(res, 200, await chat.bash(body.command, body.exclude));
    if (m[2] === 'abort') { await chat.abort(); return json(res, 200, {}); }
    if (m[2] === 'answer') { const { rid, ...rest } = body; return json(res, chat.answer(rid, rest) ? 200 : 409, {}); }
  } catch (e) {
    if (res.headersSent) return res.end();
    json(res, [400, 404, 409, 413, 503].includes(e.code) ? e.code : 500, { error: e.message });
  }
});
if (CHECK) {
  server.listen(0, '127.0.0.1', () => process.exit(0));
} else if (SOCK) {
  // started over ssh by another keeper: one instance per machine, reachable only through its socket
  const alive = await new Promise(r => { const q = http.get({ socketPath: SOCK, path: '/api/ping', timeout: 1500 }, x => { x.resume(); r(true); }); q.on('error', () => r(false)); q.on('timeout', () => { q.destroy(); r(false); }); });
  if (alive) process.exit(0);
  try { fs.unlinkSync(SOCK); } catch {}
  server.listen(SOCK, () => fs.chmodSync(SOCK, 0o600));
} else {
  server.listen(PORT, HOST, () => console.log(`pidrassil keeper on ${os.hostname()}\n\n  http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}/?token=${TOKEN}\n`));
  await machines.load();
}
const bye = () => { machines.close(); for (const c of chats.values()) { c.stopPi(); c.closeTerminal(); } setTimeout(() => process.exit(0), 1500).unref(); server.close(); };
process.on('SIGINT', bye); process.on('SIGTERM', bye);
const restart = createRestart({ entry: fileURLToPath(import.meta.url), supervised: SUPERVISED, chats: () => chats.values(), exit: bye });
