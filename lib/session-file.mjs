// Session file: everything the keeper knows about how pi stores a chat on disk. See GLOSSARY.md.
//
// A session file is JSONL: a header line, then entries that form a tree through id/parentId. pi continues from
// the last entry written, so that entry's branch is the current one. Other branches appear when two programs
// write the same chat (pi-web and pidrassil, say) or after /tree in pi.
//
//   openSession(file) -> { latest, has(id), branch(leaf?), branches(), tip(leaf) }   one read of the file
//   adoptBranch(file, leaf)   the only write: make the branch ending at leaf the current one
//   sessionMeta(file)         what the chat list needs, without building the tree (cached until the file changes)
import fsp from 'node:fs/promises';
import crypto from 'node:crypto';
import { textOf, noSpent, addSpent } from './util.mjs';

const isTalk = e => e.type === 'message' && (e.message?.role === 'user' || e.message?.role === 'assistant');
const userText = e => textOf(e.message.content).trim().split('\n')[0].slice(0, 100);

export async function openSession(file) {
  const all = [];
  for (const line of (await fsp.readFile(file, 'utf8')).split('\n')) { if (line) try { const e = JSON.parse(line); if (e.id && e.type !== 'session') all.push(e); } catch {} }
  const byId = new Map(all.map(e => [e.id, e])), latest = all[all.length - 1]?.id || null;
  const chain = leaf => { // root first
    const out = [], seen = new Set();
    for (let e = byId.get(leaf); e && !seen.has(e.id); e = byId.get(e.parentId)) { seen.add(e.id); out.unshift(e); }
    return out;
  };
  return {
    latest,
    has: id => byId.has(id),
    // the branch ending at leaf (default, or when leaf is gone: the current one), oldest entry first
    branch: leaf => chain(leaf && byId.has(leaf) ? leaf : latest),
    // where a branch someone is looking at ends now: it may have been continued since. null when it is the
    // current branch, or gone.
    tip(leaf) {
      if (!byId.has(leaf)) return null;
      const at = new Map(all.map((e, i) => [e.id, i])), kids = new Map();
      for (const e of all) if (e.parentId) kids.set(e.parentId, Math.max(kids.get(e.parentId) ?? -1, at.get(e.id)));
      while (kids.has(leaf)) leaf = all[kids.get(leaf)].id;
      return leaf === latest ? null : leaf;
    },
    // one entry per branch that has a conversation of its own, newest first. Tails of bookkeeping entries
    // (pi-web's cache pings, say) without a message of their own are not branches.
    branches() {
      const parents = new Set(all.map(e => e.parentId)), cur = new Set(chain(latest).map(e => e.id)), out = [];
      for (const leaf of all) {
        if (parents.has(leaf.id)) continue;
        const ch = chain(leaf.id), current = leaf.id === latest;
        const fork = current ? 0 : ch.findIndex(e => !cur.has(e.id)), own = ch.slice(Math.max(fork, 0)), talk = own.filter(isTalk);
        if (!current && !talk.length) continue;
        const users = ch.filter(e => isTalk(e) && e.message.role === 'user'), ownUsers = own.filter(e => isTalk(e) && e.message.role === 'user');
        const lastTalk = ch.filter(isTalk).pop();
        out.push({ leaf: leaf.id, current, messages: ch.filter(isTalk).length, own: talk.length, from: own[0]?.timestamp || null,
          at: lastTalk?.timestamp || leaf.timestamp || null, first: ownUsers[0] ? userText(ownUsers[0]) : '', last: users.length ? userText(users[users.length - 1]) : '' });
      }
      return out.sort((a, b) => (b.at || '').localeCompare(a.at || ''));
    },
  };
}

// pi resumes from the last entry in the file, so a marker entry under a branch's end makes it the current
// branch. Custom entries are not part of the model's context. Nothing is ever removed.
export async function adoptBranch(file, leaf) {
  const fd = await fsp.open(file, 'r+');
  try {
    const { size } = await fd.stat(), b = Buffer.alloc(1);
    if (size) await fd.read(b, 0, 1, size - 1);
    const line = JSON.stringify({ type: 'custom', id: crypto.randomBytes(4).toString('hex'), parentId: leaf, timestamp: new Date().toISOString(), customType: 'pidrassil.branch', data: { leaf } });
    await fd.write((size && b[0] !== 10 ? '\n' : '') + line + '\n', size);
  } finally { await fd.close(); }
}

// The gist of a reply, for a notification: its text on one line without markdown marks, cut at a word.
const GIST = 140;
function gistOf(text) {
  const s = text.replace(/```[^\n]*/g, ' ').replace(/^\s*(#+|[-*>]|\d+\.)\s+/gm, '').replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim();
  if (s.length <= GIST) return s;
  const cut = s.slice(0, GIST - 1), sp = cut.lastIndexOf(' ');
  return (sp > GIST / 2 ? cut.slice(0, sp) : cut).replace(/[\s,;:.]+$/, '') + '…';
}

// -> { id, cwd, title, name, gist, at, file, spent }. Lines are picked out by how they start, so a long session
// is not parsed in full. spent: what every reply in the file cost, abandoned branches included. gist: of the last
// reply written that has text. at: when something was last said in the chat (or it was made). Not when the file last
// changed: pi also writes to a chat no one is using, a line for each time it keeps the prompt cache warm.
const metaCache = new Map(); // file -> { mtimeMs, size, meta }
export async function sessionMeta(file) {
  const st = await fsp.stat(file), hit = metaCache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.meta;
  const meta = { id: null, cwd: null, title: '', name: '', gist: '', at: 0, file, spent: noSpent() };
  let said = '';
  const saidAt = t => { meta.at = Math.max(meta.at, Date.parse(t) || 0); };
  for (const line of (await fsp.readFile(file, 'utf8')).split('\n')) {
    try {
      if (line.startsWith('{"type":"message"')) saidAt(/"timestamp":"([^"]+)"/.exec(line.slice(0, 200))?.[1]);
      if (!meta.id && line.startsWith('{"type":"session"')) { const h = JSON.parse(line); meta.id = h.id; meta.cwd = h.cwd; saidAt(h.timestamp); }
      else if (line.startsWith('{"type":"usage"')) addSpent(meta.spent, JSON.parse(line).usage, 0);
      else if (line.startsWith('{"type":"custom_message"')) saidAt(JSON.parse(line).timestamp);
      else if (line.startsWith('{"type":"session_info"')) meta.name = JSON.parse(line).name || '';
      else if (!meta.title && line.includes('"message":{"role":"user"')) meta.title = textOf(JSON.parse(line).message.content).trim().slice(0, 90);
      else if (line.includes('"role":"assistant"')) {
        const m = JSON.parse(line).message;
        if (m?.role !== 'assistant') continue;
        if (m.usage) addSpent(meta.spent, m.usage);
        const t = textOf(m.content).trim(); if (t) said = t;
      }
    } catch {}
  }
  meta.gist = gistOf(said); meta.at ||= st.mtimeMs;
  metaCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, meta });
  return meta;
}
export const forgetSession = file => metaCache.delete(file);
