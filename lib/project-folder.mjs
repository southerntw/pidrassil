// Project folder: the files of a chat's folder, wherever they are. See GLOSSARY.md and docs/adr/0003.
//
//   folders.of(cwd) -> { cwd, where, list(fresh), read(rel, cap), shell(), around(abs) }
//     where            "host:path" when the files are on another machine, else ''
//     list(fresh)      relative paths, for @ mentions and the Files tab (cached for 30 s)
//     read(rel, cap)   { size, data: Buffer of at most cap bytes }; refuses anything outside the folder
//     shell()          { file, args, cwd, env }: a login shell in the folder, for a Terminal to run
//     around(abs)      { cwd, rel, read(rel, cap) }: the folder an Outside page is in, on the same machine, so the canvas can
//                      show it with its images and styles. A page right in / or a home folder gets only itself
//
// Two adapters sit behind it: this machine's disk, and a remote workspace's folder over ssh. Callers never ask which.
import { spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { remoteDir } from './ssh.mjs';
import { shq, bad } from './util.mjs';

const FILE_CAP = 20000;
const SKIP_DIRS = new Set(['.git', 'node_modules', '.cache', 'target', 'dist', 'build', '.venv', 'venv', '__pycache__', '.next', '.pi']);

// a path inside the folder, normalized; throws for one that climbs out
export function relOf(rel) {
  const r = path.posix.normalize(String(rel || '').replace(/\\/g, '/')).replace(/^\/+/, '');
  if (!r || r === '.' || r === '..' || r.startsWith('../')) throw bad('That path is outside the chat\'s folder');
  return r;
}
const MIME = { html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', svg: 'image/svg+xml',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', wasm: 'application/wasm', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', pdf: 'application/pdf',
  txt: 'text/plain', md: 'text/plain', csv: 'text/plain', xml: 'text/xml' };
export const mimeOf = p => MIME[path.extname(p).slice(1).toLowerCase()] || 'application/octet-stream';

// -- adapter: this machine's disk
function localFolder(cwd) {
  async function walk() {
    const out = [], queue = [''];
    while (queue.length && out.length < FILE_CAP) {
      const rel = queue.shift();
      for (const d of await fsp.readdir(path.join(cwd, rel), { withFileTypes: true }).catch(() => [])) {
        const p = rel ? rel + '/' + d.name : d.name;
        if (d.isDirectory()) { if (!SKIP_DIRS.has(d.name)) queue.push(p); } else if (d.isFile()) out.push(p);
      }
    }
    return out;
  }
  return {
    shell: () => ({ file: process.env.SHELL || '/bin/sh', args: ['-l'], cwd, env: process.env }),
    list: () => new Promise(res => {
      const p = spawn('git', ['ls-files', '-co', '--exclude-standard'], { cwd, stdio: ['ignore', 'pipe', 'ignore'] });
      let out = '';
      p.stdout.on('data', c => { out += c; if (out.length > 4e6) p.kill(); });
      p.on('error', () => res(walk()));
      p.on('close', code => code === 0 && out ? res(out.split('\n').filter(Boolean).slice(0, FILE_CAP)) : res(walk()));
    }),
    async read(rel, cap) {
      const root = await fsp.realpath(cwd), full = await fsp.realpath(path.join(root, rel)).catch(() => null);
      if (!full || !full.startsWith(root + path.sep)) throw bad('No such file', 404); // symlinks out of the folder are refused
      const st = await fsp.stat(full);
      if (!st.isFile()) throw bad('Not a file', 404);
      const fh = await fsp.open(full);
      try { const buf = Buffer.alloc(Math.min(cap, st.size)); const { bytesRead } = await fh.read(buf, 0, buf.length, 0); return { size: st.size, data: buf.subarray(0, bytesRead) }; }
      finally { await fh.close(); }
    },
  };
}

// -- adapter: a remote workspace's folder, over ssh
function sshFolder(ssh, w) {
  const t = { dest: w.host };
  return {
    shell: () => ({ ...ssh.interactive(t, `${remoteDir(w.path)}; cd "$p" || exit 1; exec "\${SHELL:-sh}" -l`), cwd: os.homedir() }),
    async list() {
      const out = await ssh.run(t, `${remoteDir(w.path)}; cd "$p" 2>/dev/null || exit 0
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then git ls-files -co --exclude-standard | head -${FILE_CAP}; else find . -type d \\( ${[...SKIP_DIRS].map(d => `-name ${shq(d)}`).join(' -o ')} \\) -prune -o -type f -print 2>/dev/null | sed 's|^\\./||' | head -${FILE_CAP}; fi`).catch(() => '');
      return out.split('\n').filter(Boolean);
    },
    async read(rel, cap) {
      const out = await ssh.run(t, `${remoteDir(w.path)}
r=$(cd "$p" 2>/dev/null && pwd -P) || exit 3; f=$(realpath -- "$r"/${shq(rel)} 2>/dev/null) || exit 3
case "$f" in "$r"/*) ;; *) exit 4;; esac; [ -f "$f" ] || exit 3
wc -c < "$f"; head -c ${cap} "$f" | base64 | tr -d '\\n'`).catch(() => null);
      if (!out) throw bad('No such file', 404);
      const [size, b64 = ''] = out.split('\n');
      return { size: +size.trim(), data: Buffer.from(b64, 'base64') };
    },
  };
}

export function createProjectFolders({ workspaces, ssh }) {
  const lists = new Map(); // cwd -> { at, files }
  return {
    async of(cwd) {
      const w = (await workspaces.read()).at(cwd), store = w ? sshFolder(ssh, w) : localFolder(cwd);
      return {
        cwd, where: w ? `${w.host}:${w.path}` : '',
        async list(fresh) {
          const hit = lists.get(cwd);
          if (hit && !fresh && Date.now() - hit.at < 30000) return hit.files;
          const files = await store.list();
          lists.set(cwd, { at: Date.now(), files });
          return files;
        },
        read: async (rel, cap) => store.read(relOf(rel), cap),
        shell: () => store.shell(),
        around(abs) {
          // ~ is the home folder of the machine the files are on: here, or the remote shell's $HOME
          const p = path.posix.normalize(String(abs || '').replace(/^~(?=\/)/, w ? '~' : os.homedir()));
          if (!/^~?\//.test(p) || p.endsWith('/')) throw bad('Not the absolute path of a file');
          const dir = path.posix.dirname(p), name = path.posix.basename(p);
          const wide = dir === '/' || dir === '~' || dir === os.homedir() || /^\/(root|home\/[^/]+|Users\/[^/]+)$/.test(dir);
          const near = w ? sshFolder(ssh, { host: w.host, path: dir }) : localFolder(dir);
          return {
            cwd: dir, rel: name,
            read: async (rel, cap) => {
              const r = relOf(rel);
              if (wide && r !== name) throw bad('No such file', 404);
              return near.read(r, cap);
            },
          };
        },
      };
    },
  };
}
