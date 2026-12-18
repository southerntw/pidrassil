// Canvas pages: what the keeper adds to pages shown in the Canvas tab, and pi-monet's version history.
import fsp from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import { bad } from './util.mjs';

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
export const withKit = html => /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, m => m + CANVAS_KIT) : CANVAS_KIT + html;

// pi-monet's version history, in its own format (<dir>/.history/<file>.json, up to 30 versions, `current` is 1-based),
// so its viewer and pidrassil agree. pi-monet's daemon records a version on every save; when it is not running
// (a remote or headless machine) the keeper does, while someone has the chat open.
export const monetDir = chat => path.join(chat.cwd, '.pi/monet', chat.id);
const histFile = (dir, file) => path.join(dir, '.history', file.replace(/[^\w.-]/g, '_') + '.json');
const hashOf = s => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
export const restoringCv = new Set(); // pages being written by a restore, which must not be recorded as a new version
export async function readHist(dir, file) {
  try { const raw = JSON.parse(await fsp.readFile(histFile(dir, file), 'utf8')); return Array.isArray(raw) ? { current: raw.length, versions: raw } : raw; }
  catch { return { current: 0, versions: [] }; }
}
async function writeHist(dir, file, hist) { await fsp.mkdir(path.join(dir, '.history'), { recursive: true }); await fsp.writeFile(histFile(dir, file), JSON.stringify(hist)); }
export async function snapshotPage(dir, file, content, note = '') {
  const hist = await readHist(dir, file), hash = hashOf(content);
  hist.versions = hist.versions.slice(0, hist.current);
  const last = hist.versions[hist.versions.length - 1];
  if (last && last.hash === hash) { if (note && note !== 'baseline' && !last.note) { last.note = note; await writeHist(dir, file, hist); } return; }
  hist.versions.push({ ts: Date.now(), hash, size: Buffer.byteLength(content), note, content });
  while (hist.versions.length > 30) hist.versions.shift();
  hist.current = hist.versions.length;
  await writeHist(dir, file, hist);
}
// The pages in a chat's pi-monet folder, newest first: { file, mtime, title, saves }. saves are when the page was
// saved (ms), oldest first, so a File card can go below the Run that saved it however it was written (a script, cp,
// the write tool). They come from the history; a baseline is when someone started watching, not a save. A page with
// no saves in its history (nobody watched it change) has its mtime. A history is parsed again only when it changes.
const savesSeen = new Map(); // history file -> { mtime, saves }
async function savesOf(dir, file, mtime) {
  const hf = histFile(dir, file), hm = (await fsp.stat(hf).catch(() => null))?.mtimeMs;
  let got = hm != null && savesSeen.get(hf);
  if (hm == null) savesSeen.delete(hf);
  else if (!got || got.mtime !== hm) {
    const hist = await readHist(dir, file);
    savesSeen.set(hf, got = { mtime: hm, saves: hist.versions.filter(v => v.note !== 'baseline' && v.ts).map(v => v.ts) });
  }
  return got?.saves?.length ? got.saves : [mtime];
}
async function titleOf(abs) {
  const fh = await fsp.open(abs).catch(() => null);
  if (!fh) return '';
  try {
    const buf = Buffer.alloc(16384), { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    const m = /<title[^>]*>([^<]{1,200})<\/title>/i.exec(buf.subarray(0, bytesRead).toString('utf8'));
    return m ? m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim() : '';
  } finally { await fh.close(); }
}
export async function listPages(dir) {
  const out = [];
  for (const file of await fsp.readdir(dir).catch(() => [])) {
    if (file.startsWith('.') || !/\.html?$/i.test(file)) continue;
    const abs = path.join(dir, file), s = await fsp.stat(abs).catch(() => null);
    if (!s?.isFile()) continue;
    out.push({ file, mtime: s.mtimeMs, title: await titleOf(abs), saves: await savesOf(dir, file, s.mtimeMs) });
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

export async function restorePage(dir, file, id) {
  file = path.basename(file);
  const hist = await readHist(dir, file), v = hist.versions[id - 1];
  if (!v) throw bad('That version is gone');
  hist.current = id; await writeHist(dir, file, hist);
  const abs = path.join(dir, file); restoringCv.add(abs);
  await fsp.writeFile(abs, v.content);
  return { id, current: id, versions: hist.versions.length };
}
