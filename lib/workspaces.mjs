// Remote workspaces: pi runs here with your skills, auth and sessions; the remote-workspaces extension runs
// its tools on another machine over ssh. This module shares ~/.pi/agent/remote.json with that extension.
//
// A workspace is { id, name, host, path }. Its chats run in a local "anchor" folder (cwd), which is how a
// chat's cwd leads back to the workspace.
//
//   read() -> { all, at(cwd), owner(cwd), loose(host) }   one read of remote.json
//   add(host, dir) -> { cwd, ws }                         after checking the folder exists there
//   remove(id) -> ws | null                               unbinds it; its anchor folder stays, so restore(ws) finds its chats
//   restore(ws)                                           binds a removed workspace again, as it was
import fsp from 'node:fs/promises';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { remoteDir } from './ssh.mjs';
import { bad } from './util.mjs';

const slug = s => s.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();

export function createWorkspaces({ ssh, env = process.env, home = os.homedir() }) {
  const defaultFile = path.join(home, '.pi/agent/remote.json');
  const file = env.PI_REMOTE_CONFIG || path.join(env.PI_CODING_AGENT_DIR || path.join(home, '.pi/agent'), 'remote.json');
  const expandHome = p => p === '~' ? home : p.startsWith('~/') ? path.join(home, p.slice(2)) : path.resolve(p);
  const anchorRoot = cfg => env.PI_REMOTE_ANCHOR_DIR?.trim() ? expandHome(env.PI_REMOTE_ANCHOR_DIR.trim()) : cfg.anchorRoot ? path.resolve(cfg.anchorRoot)
    : file === defaultFile ? path.join(home, '.pi/remote-workspaces') : path.join(path.dirname(file), 'remote-workspaces');

  async function readCfg() {
    try { const c = JSON.parse(await fsp.readFile(file, 'utf8')); return { ...c, workspaces: Array.isArray(c.workspaces) ? c.workspaces : [] }; }
    catch { return { version: 1, connectTimeoutSeconds: 10, commandTimeoutSeconds: 120, workspaces: [] }; }
  }
  // Same lock directory the extension uses, so the two never overwrite each other's changes.
  async function editCfg(fn) {
    const lock = file + '.lock';
    await fsp.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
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
      const cfg = await readCfg(), out = await fn(cfg), tmp = `${file}.${crypto.randomUUID()}.tmp`;
      await fsp.writeFile(tmp, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
      await fsp.rename(tmp, file);
      return out;
    } finally { await fsp.rm(lock, { recursive: true, force: true }); }
  }

  async function read() {
    const cfg = await readCfg(), root = anchorRoot(cfg);
    const all = cfg.workspaces.map(w => ({ ...w, cwd: path.join(root, w.id) })), byCwd = new Map(all.map(w => [w.cwd, w]));
    return {
      all,
      at: cwd => byCwd.get(cwd),
      // which machine a chat folder belongs to: a workspace's, a machine's chats without a folder, or (null) this one
      owner(cwd) {
        const ws = byCwd.get(cwd); if (ws) return { host: ws.host, ws };
        const b = path.basename(cwd);
        return path.dirname(cwd) === root && b.startsWith('@') ? { host: b.slice(1) } : null;
      },
      loose: host => path.join(root, '@' + host),
    };
  }

  async function add(host, dir) {
    dir = dir.trim().replace(/\/+$/, '') || '~';
    const check = await ssh.run({ dest: host }, `${remoteDir(dir)}; [ -d "$p" ] && echo PIDRASSIL_DIR_OK || echo "PIDRASSIL_ERR no folder $p on $(hostname)"`);
    if (!check.includes('PIDRASSIL_DIR_OK')) throw bad((check.match(/PIDRASSIL_ERR (.*)/) || [])[1] || 'could not check that folder');
    const ws = await editCfg(cfg => {
      const old = cfg.workspaces.find(w => w.host === host && w.path === dir);
      if (old) return old;
      const base = [slug(host.replace(/^.*@/, '')), slug(path.posix.basename(dir)) || 'home'].filter(Boolean).join('-').slice(0, 48) || 'ws';
      let id = base; for (let n = 2; cfg.workspaces.some(w => w.id === id); n++) id = `${base}-${n}`;
      const w = { id, name: path.posix.basename(dir) || dir, host, path: dir };
      cfg.workspaces.push(w);
      return w;
    });
    const cwd = (await read()).all.find(w => w.id === ws.id).cwd;
    await fsp.mkdir(cwd, { recursive: true, mode: 0o700 });
    return { cwd, ws };
  }
  const remove = id => editCfg(cfg => {
    const i = cfg.workspaces.findIndex(w => w.id === id);
    return i < 0 ? null : cfg.workspaces.splice(i, 1)[0];
  });
  async function restore(ws) {
    const w = { id: String(ws?.id || ''), name: String(ws?.name || ''), host: String(ws?.host || ''), path: String(ws?.path || '') };
    if (!/^[\w.-]+$/.test(w.id) || !w.host || !w.path) throw bad('Not a workspace');
    await editCfg(cfg => { if (!cfg.workspaces.some(x => x.id === w.id)) cfg.workspaces.push(w); });
  }
  return { read, add, remove, restore };
}
