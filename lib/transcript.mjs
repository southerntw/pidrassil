// Chat transcript: turns what pi says into the items the UI shows. See GLOSSARY.md and docs/adr/0002.
//
// pi tells the same story twice: as entries in a session file (history) and as rpc events (a live run).
// Both go through this module, so an item has the same id and the same shape whichever way it arrived:
//
//   replay(entries) -> { items, images, set }   a branch of the session file, oldest entry first
//   apply(event)    -> ops                      one rpc event from a running pi
//   shell(command, exclude) / shellDone(result) -> ops   a `!` command you ran, and pi's answer to it
//
// ops are { put: id, patch } | { append: id, d } | { image: key, mime, data } | { set: {...} } | { usage, replies? } |
// { job: id, on, ... }, a Background job of this pi process started ({ name, cmd, log }) or is over.
// Only apply() gives that one: a job does not outlive the pi that started it, so the session file has none that run.
// Nothing here touches a process, a socket or a file, except to ask whether a path exists.
//
// Item ids. pi's events carry no entry ids, so ids come from position in the branch:
//   u<n>      the n-th message of the conversation, when it is the user's
//   a<n>:<i>  text block i of the n-th message, when it is the assistant's; a<n>:x is its error note
//   <toolCallId>  a tool call (pi's own id)
//   c<n> b<n> k<n>  displayed extension messages, `!` shell commands, compactions
//   j<n>      a Job card: the report of a Background job that is over, shown by pi or not
//   n<n> ask:<rid>  live-only items (notes, questions): never in the session file, see durable()
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { textOf, clip } from './util.mjs';

const ID = { user: n => `u${n}`, say: (n, i) => `a${n}:${i}`, stop: n => `a${n}:x` };
const BUILT_IN = ['read', 'bash', 'edit', 'write', 'find', 'grep', 'ls'];
const ASKS = ['select', 'confirm', 'input', 'editor'];
const SHELL_CAP = 6000; // characters of a `!` command's output kept on screen
// a `!` command as an item: the same from a bashExecution entry and from the bash command's answer
const shellItem = (command, r) => ({ k: 'shell', cmd: String(command || ''), txt: clip(String(r.output || ''), SHELL_CAP), code: r.exitCode ?? undefined,
  cancelled: r.cancelled || undefined, err: r.cancelled || (r.exitCode != null && r.exitCode !== 0) || undefined, x: r.excludeFromContext || undefined, run: false });

// /skill:name reaches pi's session as the whole skill file in a <skill> block, then the request. On screen it is
// what you typed again, so fork, copy and recall send /skill:name and pi expands it afresh.
const SKILL_BLOCK = /^<skill name="([^"]+)" location="[^"]+">\n[\s\S]*?\n<\/skill>(?:\n\n([\s\S]+))?$/;
function userItem(content) {
  const txt = textOf(content), m = txt.match(SKILL_BLOCK);
  if (!m) return { k: 'user', txt };
  const rest = (m[2] || '').trim();
  return { k: 'user', txt: `/skill:${m[1]}${rest ? ' ' + rest : ''}`, skill: m[1] };
}

// Background jobs, as the pi-background extension reports them (docs/adr/0008). One starts in the result of its
// bg_run tool, or of a bash command that took too long and was moved; each one that ends gets a message of its own,
// shown or not. Its other messages (a job gone silent, a line it waited for) are about jobs still running.
// started: the job's id and the file its output goes to. over: its id and how it ended (exited with a code, killed, failed).
const jobStarted = r => {
  const text = textOf(r.result?.content);
  const id = r.toolName === 'bg_run' ? (/^bg\d+$/.exec(r.result?.details?.id || '') || [])[0] : r.toolName === 'bash' ? (/moved to the background as (bg\d+)/.exec(text) || [])[1] : undefined;
  return id && { id, log: String(r.result?.details?.log || (/^log: (.+)$/m.exec(text) || [])[1] || '') };
};
const jobOver = m => {
  const h = m.customType === 'background-job' && /^(bg\d+) (?:(exited) (-?\d+)|(killed|failed))(?: · (.+))?$/.exec(m.details?.headline || '');
  return h ? { id: h[1], how: h[2] || h[4], code: h[2] ? +h[3] : undefined, time: h[5] || '' } : undefined;
};
// a Job card: what the report of a job that is over says of it. Its first lines are
// "Background job finished: bg2 [exit 1, 12s] <command>" and "  log: <file>"
function jobCard(m, over) {
  const text = textOf(m.content), head = /^Background job finished: bg\d+ \[[^\]]*\] ([\s\S]*?)\n {2}log: (.+)$/m.exec(text) || [];
  const cmd = String(head[1] || '').slice(0, 2000);
  return { k: 'job', job: over.id, name: String(m.details?.name || cmd).slice(0, 200), cmd, how: over.how, code: over.code, time: over.time,
    last: String(m.details?.last || '').slice(0, 300), log: String(head[2] || '').trim() };
}

// Subagents, as pi's subagent extension reports them (the example shipped with pi; GLOSSARY.md). A `subagent` call's
// details are { mode: single|parallel|chain, results: [{ agent, task, status, messages, usage, model, errorMessage, stderr }] },
// the whole of it again in each update while it runs, and in the session file. On the item it is `sub`: for each
// Subagent what it was asked, how far it got, the tool calls it made (the last SUB_CALLS) and what it said last.
const SUB_MODES = ['single', 'parallel', 'chain'], SUB_CALLS = 40;
function subOf(d, arg) {
  if (!d || !SUB_MODES.includes(d.mode) || !Array.isArray(d.results)) return undefined;
  return { mode: d.mode, agents: d.results.slice(0, 20).map(r => {
    const msgs = Array.isArray(r.messages) ? r.messages : [], failed = new Set(msgs.filter(m => m.role === 'toolResult' && m.isError).map(m => m.toolCallId));
    const calls = msgs.flatMap(m => m.role === 'assistant' ? (m.content || []).filter(b => b.type === 'toolCall') : [])
      .map(b => ({ tool: String(b.name || ''), arg: arg(b.arguments), ...(failed.has(b.id) ? { err: true } : {}) }));
    const said = msgs.findLast(m => m.role === 'assistant' && (m.content || []).some(b => b.type === 'text' && b.text.trim()));
    const err = ['failed', 'aborted'].includes(r.status) ? String(r.errorMessage || r.stderr || '').trim().slice(-1000) : '';
    const u = r.usage || {};
    return { agent: String(r.agent || ''), task: String(r.task || '').slice(0, 2000), status: String(r.status || ''), ...(r.model ? { model: String(r.model) } : {}),
      turns: u.turns || 0, use: { in: (u.input || 0) + (u.cacheRead || 0) + (u.cacheWrite || 0), out: u.output || 0, cost: u.cost || 0 },
      calls: calls.slice(-SUB_CALLS), ...(said ? { said: clip(textOf(said.content), 4000) } : {}), ...(err ? { err } : {}) };
  }) };
}

// what one reply of pi's used, for the Reply details and the Trace. `in` is all that was sent: new input and what the
// cache held (cache: read from it, cw: written to it). ms is how long the model took and model which one, when pi says
const useOf = m => m.usage ? { in: (m.usage.input || 0) + (m.usage.cacheRead || 0) + (m.usage.cacheWrite || 0), out: m.usage.output || 0, cache: m.usage.cacheRead || 0, cw: m.usage.cacheWrite || 0,
  cost: m.usage.cost?.total || 0, ...(m.durationMs != null ? { ms: m.durationMs } : {}), ...(m.model ? { model: m.model } : {}) } : undefined;
// what a tool call learns from its result message: how long it ran and when it ended, when pi says
const ranOf = m => ({ ...(m.durationMs != null ? { ms: m.durationMs } : {}), ...(m.timestamp ? { end: m.timestamp } : {}) });
const isItem = b => b.type === 'toolCall' || (b.type === 'text' && !!b.text.trim());
// what the items of an assistant message learn from it, by block: tok (the context size after it, for the Harness
// context line) and at (when pi wrote it) on each, use (what it used) on the first only, so adding items up counts
// once. A reply stopped before it said anything has no block that is an item: its error note (block -1) learns it.
function learns(m) {
  const first = (m.content || []).findIndex(isItem), tok = m.usage?.totalTokens, use = useOf(m);
  return i => ({ ...(tok && i >= 0 ? { tok } : {}), ...(m.timestamp ? { at: m.timestamp } : {}), ...(use && i === first ? { use } : {}) });
}

// the one-line summary of a tool call's arguments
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
function pathsOf(tool, a, cwd, exists) {
  if (!a || typeof a !== 'object') return undefined;
  const abs = (p, base = cwd) => path.resolve(base || '/', String(p).replace(/^~(?=\/|$)/, os.homedir()));
  if (typeof a.path === 'string') return [abs(a.path)];
  if (['find', 'grep', 'ls'].includes(tool)) return [abs('.')];
  if (typeof a.command !== 'string') return undefined;
  const cmd = a.command.slice(0, 4000), cd = cmd.match(/^\s*cd\s+([^\s;&|]+)/), base = cd ? abs(cd[1]) : cwd, out = new Set();
  for (const t of cmd.matchAll(/(?:^|[\s"'=(>])((?:~|\/|\.\.?\/)?[\w.~-]+(?:\/[\w.@-]+)+\/?|[\w-]+\.[a-z]{1,6})(?=$|[\s"';|)&])/g)) {
    if (out.size >= 8 || /^(-|\/dev\/|\/proc\/)/.test(t[1])) continue;
    const p = abs(t[1], base); if (p !== '/' && exists(p)) out.add(p);
  }
  return out.size ? [...out] : undefined;
}

export class Transcript {
  #cwd; #exists;
  #n = 0; #am = 0; #custom = 0; #bash = 0; #compactions = 0; #notes = 0; #jobs = 0;
  #shell = null;          // the `!` command running now: { id, cmd, x, len }
  #ids = new Set();       // items made so far, so a result or a delta knows whether its item exists
  #live = new Set();      // ids of live-only items
  #blank = new Map();     // text that is only whitespace so far: it becomes an item with its first real character
  #calls = new Map();     // the arguments of the tool calls running now, for a Background job that starts in one

  constructor({ cwd = '', exists = fs.existsSync } = {}) { this.#cwd = cwd; this.#exists = exists; }

  // false for items that only ever exist live (notes, questions) and so can never match the session file
  durable(id) { return !this.#live.has(id); }

  // -- pieces both paths share
  #tool(name, args) { return { k: 'tool', tool: name, arg: argOf(args, this.#cwd), args: argsText(args), paths: pathsOf(name, args, this.#cwd, this.#exists) }; }
  #nested(n) {
    return n?.calls?.length ? n.calls.map(c => ({ tool: c.name, arg: argOf(c.arguments, this.#cwd), paths: pathsOf(c.name, c.arguments, this.#cwd, this.#exists), ms: c.durationMs, err: c.status === 'error' })) : undefined;
  }
  #images(key, content, image) {
    const imgs = Array.isArray(content) ? content.filter(b => b.type === 'image' && b.data) : [];
    imgs.forEach((b, i) => image(`${key}/${i}`, { mime: b.mimeType || 'image/png', data: b.data }));
    return imgs.length || undefined;
  }
  #done(id, content, image) { return { run: false, done: true, out: clip(textOf(content), 6000), img: this.#images(id, content, image) }; }
  // what a subagent call's details say of its Subagents, as a patch: nothing for another tool
  #sub(tool, details) { const sub = tool === 'subagent' ? subOf(details, a => argOf(a, this.#cwd)) : undefined; return sub ? { sub } : {}; }
  #stopped(m) { return (m.stopReason === 'error' || m.stopReason === 'aborted') && { k: 'note', txt: m.errorMessage || 'Stopped', bad: true }; }
  // a message from an extension, as items. The report of a Background job that is over is a Job card, shown by pi or
  // not; another message is a note when pi shows it, and an other one about a job is its headline
  #customItem(m, put) {
    const over = jobOver(m);
    if (over) return put(`j${++this.#jobs}`, jobCard(m, over));
    if (!m.display) return;
    const bg = m.customType === 'background-job' && m.details?.headline;
    put(`c${++this.#custom}`, { k: 'note', txt: bg ? `Background job ${String(m.details.headline).slice(0, 200)}` : `${m.customType}: ${textOf(m.content).slice(0, 400)}` });
  }
  #heard(m, set) {
    if (m.model) set.model = m.model;
    if (m.provider) set.provider = m.provider;
    if (m.usage?.totalTokens) set.tok = m.usage.totalTokens;
  }

  // -- history: a branch of the session file. Starts over, so the ids are the ones a fresh reader would give.
  replay(entries) {
    this.#n = this.#am = this.#custom = this.#bash = this.#compactions = this.#jobs = 0; this.#shell = null;
    this.#ids = new Set(); this.#blank.clear();
    const items = new Map(), images = new Map(), set = {};
    const put = (id, item) => { this.#ids.add(id); items.set(id, { id, ...item }); };
    const image = (key, img) => images.set(key, img);
    for (const e of entries) {
      if (e.type === 'session_info') set.name = e.name || '';
      else if (e.type === 'model_change') { set.model = e.modelId; if (e.provider) set.provider = e.provider; }
      else if (e.type === 'thinking_level_change') { if (e.thinkingLevel) set.thinking = e.thinkingLevel; }
      else if (e.type === 'compaction') put(`k${++this.#compactions}`, { k: 'note', txt: 'Context compacted' });
      else if (e.type === 'custom_message') this.#customItem({ role: 'custom', ...e }, put); // a message from an extension
      else if (e.type !== 'message' || !e.message) continue;
      else {
        const m = e.message;
        if (m.role === 'user') { const id = ID.user(++this.#n); put(id, { ...userItem(m.content), img: this.#images(id, m.content, image) }); }
        else if (m.role === 'assistant') {
          const am = this.#am = ++this.#n;
          this.#heard(m, set);
          const learnt = learns(m);
          (m.content || []).forEach((b, i) => {
            if (b.type === 'text' && b.text.trim()) put(ID.say(am, i), { k: 'say', txt: b.text, ...learnt(i) });
            if (b.type === 'toolCall') put(b.id, { ...this.#tool(b.name, b.arguments), ...learnt(i) });
          });
          const stop = this.#stopped(m); if (stop) put(ID.stop(am), { ...stop, ...learnt(-1) });
        } else if (m.role === 'toolResult') {
          const it = items.get(m.toolCallId);
          if (it) Object.assign(it, this.#done(it.id, m.content, image), { err: m.isError || undefined, nested: this.#nested(m.nestedCalls) }, ranOf(m), this.#sub(it.tool, m.details));
        } else if (m.role === 'bashExecution') put(`b${++this.#bash}`, shellItem(m.command, m));
        else if (m.role === 'custom') this.#customItem(m, put);
      }
    }
    return { items, images, set };
  }

  // -- live: one rpc event from a running pi, continuing where replay (or the last event) left off
  apply(r) {
    const ops = [];
    const put = (id, patch) => { this.#ids.add(id); ops.push({ put: id, patch }); };
    const image = (key, img) => ops.push({ image: key, ...img });
    const note = (txt, bad) => ops.push(...this.note(txt, bad));
    switch (r.type) {
      case 'message_start': {
        const m = r.message;
        if (m.role === 'user') { const id = ID.user(++this.#n); put(id, { ...userItem(m.content), img: this.#images(id, m.content, image) }); }
        else if (m.role === 'assistant') this.#am = ++this.#n;
        else if (m.role === 'custom') {
          const over = jobOver(m); if (over) ops.push({ job: over.id, on: false });
          this.#customItem(m, put);
        }
        break;
      }
      case 'message_update': {
        const e = r.assistantMessageEvent, id = ID.say(this.#am, e.contentIndex);
        if (e.type === 'text_delta') {
          if (this.#ids.has(id)) ops.push({ append: id, d: e.delta });
          else {
            const txt = (this.#blank.get(id) || '') + e.delta;
            if (txt.trim()) { this.#blank.delete(id); put(id, { k: 'say', txt }); } else this.#blank.set(id, txt);
          }
        } else if (e.type === 'text_end') { this.#blank.delete(id); if (e.content.trim()) put(id, { k: 'say', txt: e.content }); }
        else if (e.type === 'toolcall_start') put(e.id, { k: 'tool', tool: e.toolName, arg: '', run: true });
        else if (e.type === 'toolcall_end') put(e.toolCall.id, { ...this.#tool(e.toolCall.name, e.toolCall.arguments), run: true });
        break;
      }
      case 'message_end': {
        const m = r.message;
        if (m.role === 'assistant') {
          const set = { lastStop: m.stopReason || '' }, learnt = learns(m);
          this.#heard(m, set);
          ops.push({ set }, { usage: m.usage });
          // the final message is the authority: anything that never streamed appears now, the rest learns what it says
          (m.content || []).forEach((b, i) => {
            if (!isItem(b)) return;
            const id = b.type === 'toolCall' ? b.id : ID.say(this.#am, i), patch = learnt(i);
            if (!this.#ids.has(id)) put(id, { ...(b.type === 'toolCall' ? this.#tool(b.name, b.arguments) : { k: 'say', txt: b.text }), ...patch });
            else if (Object.keys(patch).length) put(id, patch);
          });
          const stop = this.#stopped(m); if (stop) put(ID.stop(this.#am), { ...stop, ...learnt(-1) });
        } else if (m.role === 'toolResult' && this.#ids.has(m.toolCallId)) {
          put(m.toolCallId, { ...this.#done(m.toolCallId, m.content, image), err: m.isError || undefined, nested: this.#nested(m.nestedCalls), ...ranOf(m), ...this.#sub(m.toolName, m.details) });
        }
        break;
      }
      case 'tool_execution_start': this.#calls.set(r.toolCallId, r.args); put(r.toolCallId, { ...this.#tool(r.toolName, r.args), run: true }); break;
      case 'tool_execution_update': { const p = this.#sub(r.toolName, r.partialResult?.details); if (p.sub) put(r.toolCallId, p); break; }
      case 'tool_execution_end': {
        put(r.toolCallId, { ...this.#done(r.toolCallId, r.result?.content, image), ms: r.durationMs, err: r.isError || undefined, ...this.#sub(r.toolName, r.result?.details) });
        const job = jobStarted(r), args = this.#calls.get(r.toolCallId) || {}; this.#calls.delete(r.toolCallId);
        if (job) ops.push({ job: job.id, on: true, name: String(args.name || '').trim().slice(0, 80), cmd: String(args.command || '').slice(0, 2000), log: job.log });
        break;
      }
      case 'extension_ui_request':
        if (ASKS.includes(r.method)) {
          const id = 'ask:' + r.id; this.#live.add(id);
          put(id, { k: 'ask', rid: r.id, method: r.method, title: r.title || '', message: r.message || '', options: r.options, placeholder: r.placeholder, prefill: r.prefill });
        } else if (r.method === 'notify') note(r.message, r.notifyType === 'error');
        break;
      case 'bash_execution_update': {
        const s = this.#shell; if (!s || s.len >= SHELL_CAP) break;
        const d = String(r.delta || '').slice(0, SHELL_CAP - s.len); s.len += d.length;
        if (d) ops.push({ append: s.id, d });
        break;
      }
      // a request that is not a reply, such as pi keeping an idle chat's prompt cache warm: it only costs
      case 'entry_appended': if (r.entry?.type === 'usage') ops.push({ usage: r.entry.usage, replies: 0 }); break;
      case 'compaction_start': note('Compacting context…'); break;
      case 'compaction_end':
        if (r.result) {
          const tok = r.result.estimatedTokensAfter || 0;
          ops.push({ set: { tok } });
          put(`k${++this.#compactions}`, { k: 'note', txt: `Context compacted: ${Math.round((r.result.tokensBefore || 0) / 1000)}k → about ${Math.round(tok / 1000)}k tokens` });
        } else if (!r.aborted) note(`Compaction failed: ${r.errorMessage || 'unknown error'}`, true);
        break;
      case 'auto_retry_start': note(`Retrying (${r.attempt}/${r.maxAttempts}): ${r.errorMessage}`, true); break;
      case 'extension_error': note(`Extension error in ${path.basename(r.extensionPath || '')}: ${r.error}`, true); break;
    }
    return ops;
  }

  // a `!` command you ran: an item now, its output as pi streams it, its result when pi answers. pi saves it as a
  // bashExecution entry, which replay() counts the same way. One at a time: the Chat waits for the answer.
  shell(command, exclude) {
    const id = `b${++this.#bash}`;
    this.#shell = { id, cmd: command, x: !!exclude, len: 0 }; this.#ids.add(id);
    return [{ put: id, patch: { k: 'shell', cmd: command, txt: '', x: exclude || undefined, run: true } }];
  }
  shellDone(r) {
    const s = this.#shell; if (!s) return [];
    this.#shell = null;
    return [{ put: s.id, patch: shellItem(s.cmd, { excludeFromContext: s.x, ...r }) }];
  }

  // a line the keeper itself adds to the chat
  note(txt, bad) { const id = 'n' + (++this.#notes); this.#live.add(id); this.#ids.add(id); return [{ put: id, patch: { k: 'note', txt, bad: !!bad } }]; }
  // how a question from an extension was settled
  answered(rid, res) { return [{ put: 'ask:' + rid, patch: { res } }]; }
}

// What the agent was given on a branch: system prompt sections, tools (and when they changed), skills. Only the
// session file has this (pi writes it as system messages). `changedAfter` and `after` are item ids, the same
// ones replay() gives, so the UI can place a change in the chat.
const skillRe = /<name>([^<]+)<\/name>\s*<description>([^<]*)<\/description>\s*<location>([^<]+)<\/location>/g;
const unxml = s => s.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
export const noHarness = () => ({ sections: [], tools: [], skills: [], changes: [] });
export function harnessOf(entries) {
  const h = noHarness(), tools = new Map();
  let last = null, first = true, n = 0;
  for (const e of entries) {
    const m = e.type === 'message' && e.message;
    if (!m) continue;
    if (m.role !== 'system') {
      if (m.role === 'user') last = ID.user(++n);
      else if (m.role === 'assistant') { const am = ++n; (m.content || []).forEach((b, i) => { if (b.type === 'toolCall') last = b.id; else if (b.type === 'text' && b.text.trim()) last = ID.say(am, i); }); }
      continue;
    }
    for (const [name, v] of Object.entries(m.sections || {})) {
      const len = String(v ?? '').length, s = h.sections.find(x => x.name === name);
      if (!s) h.sections.push({ name, len }); else if (s.len !== len) Object.assign(s, { len, changedAfter: last });
      if (name === 'skills') h.skills = [...String(v).matchAll(skillRe)].map(x => ({ name: unxml(x[1]), desc: unxml(x[2]).slice(0, 300), dir: path.dirname(x[3]) }));
    }
    const added = m.toolsAdded || [], removed = (m.toolsRemoved || []).map(t => t.name);
    removed.forEach(t => tools.delete(t));
    for (const t of added) tools.set(t.name, { name: t.name, desc: String(t.description || '').split('\n')[0].slice(0, 300),
      src: BUILT_IN.includes(t.name) ? 'built-in' : /^mcp[_:]|__/.test(t.name) ? 'mcp' : 'extension' });
    if (!first && (added.length || removed.length)) h.changes.push({ after: last, added: added.map(t => t.name), removed });
    first = false;
  }
  h.tools = [...tools.values()];
  return h;
}

// What the next request to the model would carry on a branch, by kind, for the Trace: estimated tokens, from
// characters (about 4 a token; an image counts as IMAGE_TOKENS). After a compaction it is the summary and what was
// kept. The system prompt and the tools are the ones in effect at the end of the branch.
const IMAGE_TOKENS = 1200;
export const noContext = () => ({ system: 0, tools: 0, user: 0, assistant: 0, results: 0, summary: 0, messages: 0, entries: 0, compacted: false, sections: [] });
export function contextOf(entries) {
  const chars = { system: 0, tools: 0, user: 0, assistant: 0, results: 0, summary: 0 }, c = noContext(), sections = new Map(), tools = new Map();
  const size = content => typeof content === 'string' ? content.length : !Array.isArray(content) ? 0 : content.reduce((n, b) => n + (b.type === 'text' ? String(b.text || '').length
    : b.type === 'thinking' ? String(b.thinking || '').length : b.type === 'toolCall' ? String(b.name || '').length + JSON.stringify(b.arguments ?? {}).length : b.type === 'image' ? IMAGE_TOKENS * 4 : 0), 0);
  const cut = entries.findLastIndex(e => e.type === 'compaction'), kept = cut < 0 ? -1 : entries.findIndex(e => e.id === entries[cut].firstKeptEntryId);
  const from = cut < 0 ? 0 : kept >= 0 && kept < cut ? kept : cut + 1;
  if (cut >= 0) { c.compacted = true; chars.summary += String(entries[cut].summary || '').length; }
  entries.forEach((e, i) => {
    const m = e.type === 'message' && e.message;
    if (m?.role === 'system') { // what pi was given is a state, not a message: the latest of each counts, wherever it was said
      for (const [name, v] of Object.entries(m.sections || {})) sections.set(name, String(v ?? '').length);
      (m.toolsRemoved || []).forEach(t => tools.delete(t.name));
      (m.toolsAdded || []).forEach(t => tools.set(t.name, JSON.stringify({ name: t.name, description: t.description, parameters: t.parameters }).length));
      return;
    }
    if (i < from || i === cut) return;
    let kind = null, n = 0;
    if (e.type === 'branch_summary') { kind = 'summary'; n = String(e.summary || '').length; }
    else if (e.type === 'custom_message') { kind = 'user'; n = size(e.content); }
    else if (!m) return;
    else if (m.role === 'user' || m.role === 'custom') { kind = 'user'; n = size(m.content); }
    else if (m.role === 'assistant') { kind = 'assistant'; n = size(m.content); }
    else if (m.role === 'toolResult') { kind = 'results'; n = size(m.content); }
    else if (m.role === 'bashExecution' && !m.excludeFromContext) { kind = 'user'; n = String(m.command || '').length + String(m.output || '').length; }
    else return;
    chars[kind] += n; c.entries++; if (m) c.messages++;
  });
  for (const [name, len] of sections) { chars.system += len; c.sections.push({ name, tokens: Math.round(len / 4) }); }
  for (const len of tools.values()) chars.tools += len;
  for (const k of Object.keys(chars)) c[k] = Math.round(chars[k] / 4);
  return c;
}
