// One chat: an ordered map of items plus a sequence number so clients can resume. See GLOSSARY.md.
//
// A Chat decides what a chat means (which branch is shown, when pi is needed, who is listening). It leaves the
// rest to the modules it is given or imports:
//   transcript.mjs    what pi's entries and events look like as items
//   session-file.mjs  how pi stores the chat on disk
//   deps.pi           starting pi and talking to it (pi-process.mjs, or a fake in tests)
//   deps.folders      the chat folder's files, here or on another machine
//   terminal.mjs      the chat's terminal: a shell in its folder
//
// deps = { boot, pi: { start, oneShot }, folders, settings, summaries: { get, set }, register(chat), news: { saw(chat) } }
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Transcript, harnessOf, noHarness, contextOf, noContext } from './transcript.mjs';
import { openSession, adoptBranch, sessionMeta } from './session-file.mjs';
import { startTerminal } from './terminal.mjs';
import { monetDir, snapshotPage, restoringCv } from './canvas.mjs';
import { bad, lastLine, noSpent, addSpent } from './util.mjs';

const TITLE_PROMPT = 'You name chat conversations between a user and a coding agent. Reply with only the title: 3 to 6 words, plain text, no quotes, no trailing period.';
const SUMMARY_PROMPT = 'You summarize conversations between a user and a coding agent for a chat list. Reply with one or two plain sentences, at most 35 words: what the user is after and where things stand now. No preamble, no markdown, no quotes.';
const cleanTitle = out => out.trim().split('\n').filter(Boolean).pop()?.replace(/^(title:\s*)/i, '').replace(/^["'“‘*#\s]+|["'”’*.\s]+$/g, '').slice(0, 80);
const cleanSummary = out => out.trim().replace(/^(summary:\s*)/i, '').replace(/\s+/g, ' ').slice(0, 400);

// Where a chat's latest items start, for a client that is given those first: at a message of yours, with enough after
// it to fill a screen, but no further back than LATEST_MAX (one Run can be hundreds of tool calls). 0: not worth cutting.
const LATEST_MIN = 30, LATEST_MAX = 100;
function latestStart(items) {
  const most = items.length - LATEST_MAX;
  if (items.length < 2 * LATEST_MIN) return 0;
  for (let i = items.length - LATEST_MIN; i > Math.max(most, 0); i--) if (items[i].k === 'user') return i;
  return Math.max(most, 0);
}

const LOG_SHOWN = 64000; // bytes of a Background job's output the page is given
// the end of a job's log as a terminal would leave it: no colour codes, and of a line redrawn in place only the last
async function logTail(file, bytes) {
  let fh;
  try {
    fh = await fsp.open(file, 'r');
    const { size } = await fh.stat(), from = Math.max(0, size - bytes), buf = Buffer.alloc(size - from);
    await fh.read(buf, 0, buf.length, from);
    const raw = buf.toString('utf8').replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g, '').replace(/\r\n/g, '\n');
    return { cut: from > 0, text: raw.split('\n').map(l => l.replace(/\r+$/, '').split('\r').pop()).join('\n') };
  } catch { return { cut: false, text: '' }; } finally { await fh?.close(); }
}

export class Chat {
  constructor(id, cwd, file, deps) {
    Object.assign(this, { id, cwd, file, deps, items: new Map(), images: new Map(), subs: new Set(), asks: new Set(), transcript: new Transcript({ cwd }),
      seq: 0, ep: 1, pi: null, running: false, loaded: false, loadedM: 0, name: '', model: '', provider: '', thinking: '', vision: null, tok: 0, ctxw: 0, where: '', seen: Date.now(),
      queue: { steering: [], followUp: [] }, titling: null, autoTitled: false, summing: null, spent: null, born: Date.now(), active: Date.now(),
      leaf: null, branches: [], ended: '', lastStop: '', shelling: false, term: null, jobs: new Map(), begun: new Set(), stale: false }); // leaf: the end of the branch being viewed, when not the current one; ended: how the last run finished (done, waiting, aborted, exited)
  }
  // a new chat in a folder: pi is started at once, because only pi can say what the chat's id is
  static async create(cwd, deps) {
    const c = new Chat(null, cwd, null, deps);
    c.loaded = true; c.where = (await deps.folders.of(cwd)).where; c.start();
    const pi = c.pi, s = await c.syncState().catch(e => { pi.kill(); throw new Error(`${e.message}. ${lastLine(pi.stderr)}`); });
    c.id = s.sessionId;
    await c.useDefaultModel();
    return c;
  }

  get epoch() { return `${this.deps.boot}-${this.ep}`; }
  get live() { return !!this.pi; }
  // its pi has had nothing to do for this long, and can go. Not while a Background job runs: the job would stop with
  // its pi, and no one would be left to say how it ended
  retirable(ms) { return this.live && this.status === 'idle' && !this.shelling && !this.jobs.size && Date.now() - this.active > ms; }
  // jobs: the Background jobs of this pi process that run, by id: { id, name, cmd, log, at }. One that is over is a
  // Job card in the chat. begun: the ids of those that started in the Run under way: when it ends before they do, pi
  // is waiting for them, and starts another Run when they end
  get status() { return this.asks.size ? 'needs-you' : this.running ? 'running' : 'idle'; }
  meta() { return { id: this.id, cwd: this.cwd, where: this.where || '', name: this.name, model: this.model, provider: this.provider, thinking: this.thinking, vision: this.vision, tok: this.tok, ctxw: this.ctxw, status: this.status, live: this.live, queue: this.queue, spent: this.spent, summary: this.deps.summaries.get(this.id) || null, summarizing: !!this.summing,
    branches: this.branches.length > 1 ? this.branches : [], viewing: this.leaf, ended: this.ended, shell: this.shelling,
    jobs: [...this.jobs.values()].map(({ log, ...j }) => j) }; }
  // a new chat you left with nothing in it: nothing saved, nothing said, nothing running, and no one has had it open
  // for `ms`. It is not worth a place in the sidebar, and the keeper can let it go
  abandoned(ms) {
    const empty = !this.items.size && !this.name && !this.running && !this.asks.size && !this.shelling && !this.jobs.size && !this.term
      && !(this.file && fs.existsSync(this.file));
    return empty && !this.subs.size && Date.now() - Math.max(this.seen, this.active) > ms;
  }
  // what a client is told when it connects: [type, data, id] for each event, from the stream position it has (`after`)
  // on. The id only moves with the last one, so a link that drops halfway starts over. With `latestFirst`, a client
  // that needs the whole chat gets its latest items first, then `latest` ({ older, users }: how many items are still
  // to come, and how many of those are messages of yours), then the older ones, each part in order.
  replay(after, latestFirst) {
    const [ep, sq] = String(after || '').split('.'), known = ep === this.epoch, from = known ? +sq || 0 : 0;
    const items = [...this.items.values()].filter(it => it.seq > from), cut = latestFirst && !from ? latestStart(items) : 0;
    const older = items.slice(0, cut), event = it => ['item', it];
    return [...(known ? [] : [['reset', {}]]), ['meta', this.meta()], ...items.slice(cut).map(event),
      ...(cut ? [['latest', { older: cut, users: older.filter(it => it.k === 'user').length }], ...older.map(event)] : []),
      ['synced', { replayed: items.length, resumed: from > 0 }, `${this.epoch}.${this.seq}`]];
  }
  // a client connected to the chat's events, and one that went away
  join(res) { this.subs.add(res); this.seen = Date.now(); this.watchCanvas(); }
  leave(res) { this.subs.delete(res); this.seen = Date.now(); this.unwatchCanvas(); }
  firstText() { for (const it of this.items.values()) if (it.k === 'user') return it.txt.slice(0, 90); return ''; }

  // -- the stream to clients
  emit(type, data) { const f = `id: ${this.epoch}.${this.seq}\nevent: ${type}\ndata: ${JSON.stringify(data)}\n\n`; for (const r of this.subs) r.write(f); }
  metaChanged() { this.emit('meta', this.meta()); this.deps.news.saw(this); }
  put(id, patch) {
    let it = this.items.get(id);
    if (!it) this.items.set(id, it = { id });
    Object.assign(it, patch); it.seq = ++this.seq;
    this.emit('item', it);
    return it;
  }
  // carry out what the transcript says happened
  run(ops) {
    let meta = false;
    for (const op of ops) {
      if (op.put) this.put(op.put, op.patch);
      else if (op.append) { const it = this.items.get(op.append); if (it) { it.txt += op.d; it.seq = ++this.seq; this.emit('delta', { id: op.append, d: op.d }); } }
      else if (op.image) this.images.set(op.image, { mime: op.mime, data: op.data });
      else if (op.set) { Object.assign(this, op.set); meta = true; }
      else if (op.job) {
        if (op.on) { this.jobs.set(op.job, { id: op.job, name: op.name, cmd: op.cmd, log: op.log, at: Date.now() }); this.begun.add(op.job); }
        else { this.jobs.delete(op.job); this.begun.delete(op.job); }
        meta = true;
      }
      else if ('usage' in op) { addSpent(this.spent ||= noSpent(), op.usage, op.replies); meta ||= op.replies === 0; } // a reply's own meta follows
    }
    if (meta) this.metaChanged();
  }
  note(txt, isBad) { this.run(this.transcript.note(txt, isBad)); }

  // -- history: read the session file and show the branch being viewed (by default the current one)
  async ensureLoaded() {
    if (this.pi) return;
    const st = this.file && await fsp.stat(this.file).catch(() => null);
    if (!st) { this.loaded = true; return; }
    this.spent = { ...(await sessionMeta(this.file)).spent };
    if (this.loaded && st.mtimeMs === this.loadedM) return;
    const s = await openSession(this.file);
    if (this.leaf) this.leaf = s.tip(this.leaf); // someone may have continued the branch being viewed
    this.branches = s.branches();
    const { items: out, images, set } = this.transcript.replay(s.branch(this.leaf));
    Object.assign(this, set);
    // reconcile so resumed clients only get what changed; a rewritten branch resets them. Live-only items
    // (notes, questions) are not in the file and do not count.
    const prev = [...this.items.keys()].filter(id => this.transcript.durable(id)), next = [...out.keys()];
    if (!prev.every((id, i) => next[i] === id)) { this.items = new Map(); this.ep++; this.seq = 0; this.emit('reset', {}); }
    else for (const [k, v] of this.images) if (!images.has(k)) images.set(k, v);
    this.images = images;
    const same = (a, b) => JSON.stringify({ ...a, seq: 0 }) === JSON.stringify({ ...b, seq: 0 });
    for (const it of out.values()) { const o = this.items.get(it.id); if (!o || !same(o, it)) this.put(it.id, it); }
    this.loaded = true; this.loadedM = st.mtimeMs; this.where = (await this.deps.folders.of(this.cwd)).where;
    this.metaChanged();
  }

  // -- the pi process. The keeper owns it, so it keeps working when every browser is gone.
  start() {
    if (this.pi) return;
    this.stale = false;
    this.attach(this.deps.pi.start({ cwd: this.cwd, sessionFile: this.file && fs.existsSync(this.file) ? this.file : null }));
  }
  attach(pi) {
    this.pi = pi;
    pi.onEvent = r => this.onRecord(r);
    pi.onError = e => this.note(`Could not start pi: ${e.message}`, true);
    pi.onExit = code => {
      if (this.pi !== pi) return;
      this.pi = null;
      if (this.running || this.asks.size) this.note(`pi exited (${code}). ${lastLine(pi.stderr)}`, true);
      if (this.running) this.ended = 'exited';
      this.running = false; this.asks.clear(); this.jobs.clear(); this.begun.clear();
      try { this.loadedM = fs.statSync(this.file).mtimeMs; } catch {}
      this.metaChanged();
    };
  }
  send(cmd, ms) {
    if (!this.pi) return Promise.reject(new Error('pi is not running for this chat'));
    return this.pi.send(cmd, ms);
  }
  applyState(s) {
    this.file = s.sessionFile || this.file; this.name = s.sessionName || this.name;
    if (s.model) Object.assign(this, { model: s.model.id, provider: s.model.provider, vision: (s.model.input || []).includes('image'), ctxw: s.model.contextWindow || 0 });
    this.thinking = s.thinkingLevel || this.thinking;
    return s;
  }
  // a chat with nothing saved starts on the default model from the settings ("provider/id"; empty: pi's own default).
  // One pi cannot use is said in the chat, which goes on with pi's
  async useDefaultModel() {
    const [, provider, modelId] = /^([^/]+)\/(.+)$/.exec(this.deps.settings.defaultModel || '') || [];
    if (!modelId || (provider === this.provider && modelId === this.model)) return;
    try { await this.send({ type: 'set_model', provider, modelId }); await this.syncState(); }
    catch (e) { this.note(`Could not use the default model from the settings: ${e.message}`, true); }
  }
  async syncState() { return this.applyState(await this.send({ type: 'get_state' })); }
  // let pi finish and exit; the chat stays and starts another when it needs one
  async stopPi() { await this.pi?.close(); }
  // what pi loads has changed (the Extensions menu): the next Run gets a new pi. One that is busy, or keeps a
  // Background job, finishes first; so does one without a session file, because only that pi knows the chat.
  // -> whether this chat waits like that
  async refreshPi() { this.stale = this.live; await this.dropStale(); return this.stale; }
  async dropStale() {
    if (!this.stale || !this.retirable(-1) || !this.file || !fs.existsSync(this.file)) return;
    this.stale = false; await this.stopPi();
  }
  async abort() { if (this.pi) await this.send({ type: this.shelling ? 'abort_bash' : 'abort' }); }
  // the chat is going away: stop pi without a word, hang up on every client
  async dispose() {
    const pi = this.pi; this.pi = null;
    this.closeTerminal();
    await pi?.close();
    for (const r of this.subs) r.end();
    this.subs.clear(); this.unwatchCanvas();
  }

  // -- branches
  // look at another branch. Read-only until pi is needed again: then adoptBranch makes it the current one.
  async viewBranch(leaf) {
    if (this.running || this.asks.size) throw bad('Wait for the agent to finish before switching branches');
    const s = await openSession(this.file);
    if (!s.has(leaf)) throw bad('That branch is not in this chat any more');
    await this.stopPi(); // its pi sits at the end of the current branch
    this.leaf = leaf === s.latest ? null : leaf; this.loaded = false;
    await this.ensureLoaded();
    return { viewing: this.leaf };
  }
  // pi can only continue the current branch, so before it is needed the branch being viewed becomes that
  async adoptBranch() {
    if (!this.leaf || !this.file) return;
    if (this.pi) { if (this.running) throw bad('The agent is working on another branch'); await this.stopPi(); }
    await adoptBranch(this.file, this.leaf);
    this.leaf = null; this.loaded = false;
    await this.ensureLoaded();
  }
  // the pi process for this chat, started on demand
  async ensureProc() {
    await this.dropStale();
    await this.adoptBranch();
    await this.ensureLoaded();
    const fresh = !this.pi;
    this.start(); this.active = Date.now();
    if (!fresh) return;
    await this.syncState().catch(() => {});
    if (!this.file || !fs.existsSync(this.file)) await this.useDefaultModel();
  }

  // -- what a person does in a chat
  // while the agent works, a message either steers it (after the current tool calls) or waits until it is done
  async prompt(message, images, mode) {
    await this.ensureProc();
    const r = await this.send({ type: 'prompt', message, ...(images?.length ? { images } : {}), ...(this.running ? { streamingBehavior: mode === 'followUp' ? 'followUp' : 'steer' } : {}) });
    this.metaChanged();
    return r;
  }
  // a `!` command: pi runs it in the chat's folder (on its machine, for a remote workspace) and saves it in the
  // chat. Its output reaches the model with the next message, unless `exclude` (`!!`). Not during a run: pi would
  // save it after the run, out of the order it was shown in. Resolves once it has started; the rest is in its item.
  async bash(command, exclude) {
    command = String(command || '').trim();
    if (!command) throw bad('Type a command after the !');
    if (this.running || this.asks.size) throw bad('Wait for the agent to finish before running a command');
    if (this.shelling) throw bad('A command is already running in this chat');
    await this.ensureProc();
    if (this.shelling) throw bad('A command is already running in this chat');
    this.shelling = true; this.active = Date.now();
    this.run(this.transcript.shell(command, exclude)); this.metaChanged();
    this.send({ type: 'bash', command, excludeFromContext: !!exclude }, 24 * 3600e3)
      .then(r => this.run(this.transcript.shellDone(r)),
        e => { this.run(this.transcript.shellDone({ cancelled: true })); this.note(`The command failed: ${e.message}`, true); })
      .finally(() => { this.shelling = false; this.active = Date.now(); this.metaChanged(); });
    return {};
  }
  // what the chat's Background jobs printed: the last line of each, and the end of one's output. pi-background writes
  // a job's output to a file beside pi, so it is read here, wherever the chat's tools run
  async jobsOutput(open) {
    const last = {}; let text = '';
    for (const j of this.jobs.values()) {
      const out = await logTail(j.log, j.id === open ? LOG_SHOWN : 2000);
      last[j.id] = out.text.replace(/\s+$/, '').split('\n').pop().trim().slice(0, 300);
      if (j.id === open) text = (out.cut ? '…' : '') + out.text;
    }
    return { last, text };
  }
  // what a job that is over printed, for its Job card. The file is named in pi's report, and is read only if it is one
  // of pi-background's logs; it is gone when the machine restarted (they are kept in the temp folder)
  async jobHistory(itemId) {
    const it = this.items.get(String(itemId)), log = it?.k === 'job' ? it.log : '';
    if (!/^\/.*\/pi-bg\/[\w.-]+\.log$/.test(log || '') || log.includes('/../')) return { text: '', gone: true };
    const exists = await fsp.stat(log).then(() => true, () => false), out = exists ? await logTail(log, LOG_SHOWN) : { text: '' };
    return { text: (out.cut ? '…' : '') + out.text, gone: !exists };
  }
  // pi-background stops a job when you type /bg kill, and pi takes that as a prompt even while a Run is under way
  async stopJob(id) {
    const j = this.jobs.get(String(id));
    if (!j) throw bad('This chat has no such background job running');
    if (!this.pi) throw bad(`${j.id} is not running`);
    await this.send({ type: 'prompt', message: `/bg kill ${j.id}` });
    return {};
  }
  // take queued messages back out of pi, so the client can put them in the message box again
  async unqueue() {
    if (!this.pi) return { steering: [], followUp: [] };
    const r = await this.send({ type: 'clear_queue' });
    this.queue = { steering: [], followUp: [] }; this.metaChanged();
    return { steering: r.steering || [], followUp: r.followUp || [] };
  }
  async setName(name) {
    name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!name) throw bad('A chat name cannot be empty');
    await this.ensureProc();
    await this.send({ type: 'set_session_name', name });
    this.name = name; this.metaChanged();
    return { name };
  }
  helperModel() { return this.deps.settings.titleModel || (this.model ? `${this.provider ? this.provider + '/' : ''}${this.model}` : ''); }
  // a small job for a bare pi: no tools, skills or session, so it is quick and touches nothing
  async ask(system, ask, input, clean) {
    const text = clean(await this.deps.pi.oneShot({ system, ask, input, model: this.helperModel() }));
    if (!text) throw new Error('The model gave no answer.');
    return text;
  }
  talk() { return [...this.items.values()].filter(it => (it.k === 'user' || it.k === 'say') && it.txt?.trim()); }
  // a short title from the first few turns
  generateTitle() {
    return this.titling ||= (async () => {
      await this.ensureLoaded();
      const parts = this.talk().slice(0, 6).map(it => `${it.k === 'user' ? 'User' : 'Assistant'}: ${it.txt.trim().slice(0, 900)}`);
      if (!parts.length) throw bad('Nothing to name yet: send a message first');
      return this.setName(await this.ask(TITLE_PROMPT, 'Title for this conversation:', parts.join('\n\n').slice(0, 6000), cleanTitle));
    })().finally(() => { this.titling = null; });
  }
  // a sentence or two on what the chat is about and where it stands; the browser asks for it when the setting is on
  summarize() {
    if (this.summing) return this.summing;
    this.summing = (async () => {
      await this.ensureLoaded();
      const all = this.talk(), turns = all.filter(it => it.k === 'user').length;
      if (!turns) throw bad('Nothing to summarize yet');
      const line = it => `${it.k === 'user' ? 'User' : 'Assistant'}: ${it.txt.trim().slice(0, 700)}`;
      const parts = all.length > 14 ? [line(all[0]), '[…]', ...all.slice(-13).map(line)] : all.map(line);
      const text = await this.ask(SUMMARY_PROMPT, 'Summary of this conversation:', parts.join('\n\n').slice(-9000), cleanSummary);
      return this.deps.summaries.set(this.id, { text, turns, at: Date.now() });
    })().finally(() => { this.summing = null; this.metaChanged(); });
    this.metaChanged();
    return this.summing;
  }
  // pi compacts in the background; progress and the result arrive as notes in the chat
  async compact() {
    await this.ensureProc();
    if (this.running) throw bad('Wait for the agent to finish before compacting');
    const at = this.compacted = Date.now();
    // a failure usually arrives as a compaction_end event too; only report it here when it did not
    this.send({ type: 'compact' }, 10 * 60 * 1000).catch(e => setTimeout(() => { if (this.compacted === at) this.note(e.message.startsWith('Compaction') ? e.message : `Compaction failed: ${e.message}`, true); }, 500));
    return {};
  }
  // a new chat holding this one up to (not including) the given user message, whose text comes back for editing.
  // A separate pi does it and then belongs to the new chat, so this chat and its pi are untouched.
  async fork(index, text) {
    await this.adoptBranch(); // forking works on the current branch, so the one being viewed becomes it
    await this.ensureLoaded();
    if (!this.file || !fs.existsSync(this.file)) throw bad('This chat has nothing saved to fork yet');
    const pi = this.deps.pi.start({ cwd: this.cwd, sessionFile: this.file });
    try {
      const { messages = [] } = await pi.send({ type: 'get_fork_messages' });
      const want = String(text || '').trim();
      const m = messages.find((x, i) => i === index && (!want || String(x.text).trim() === want)) || (want && messages.find(x => String(x.text).trim() === want)) || messages[index];
      if (!m) throw bad('That message cannot be forked from');
      const r = await pi.send({ type: 'fork', entryId: m.entryId });
      if (r.cancelled) throw new Error('An extension cancelled the fork');
      const s = await pi.send({ type: 'get_state' });
      const c = new Chat(s.sessionId, this.cwd, s.sessionFile || null, this.deps);
      c.where = this.where;
      await c.ensureLoaded().catch(() => {}); // what was carried over, if pi has written it already
      c.loaded = true; c.attach(pi); c.applyState(s);
      this.deps.register(c);
      return { id: c.id, text: r.text ?? m.text ?? '' };
    } catch (e) { pi.close(); throw e; }
  }
  // -- the chat's terminal: a shell in its folder (on the workspace machine, for a remote workspace), started when
  // the page first shows it. It outlives browsers and the chat's pi process, and goes when the chat does.
  async openTerminal({ cols, rows } = {}) {
    if (this.term?.alive) this.term.resize(cols, rows);
    else this.term = startTerminal((await this.deps.folders.of(this.cwd)).shell(), { cols, rows });
    return { alive: this.term.alive };
  }
  typeInTerminal(keys) {
    if (!this.term?.alive) throw bad('The terminal is not running', 409);
    this.term.write(keys);
    return {};
  }
  closeTerminal() { this.term?.kill(); }
  // project files for @ mentions; for a remote workspace they are listed on that machine
  async files(fresh) { return (await this.deps.folders.of(this.cwd)).list(fresh); }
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
  // what the agent was given (system prompt sections, tools, skills) and what its next request would carry, for the branch being viewed
  async harness() {
    const saved = this.file && fs.existsSync(this.file);
    const branch = saved ? (await openSession(this.file)).branch(this.leaf) : null, h = branch ? harnessOf(branch) : noHarness();
    // a new chat has no session file until pi's first reply, so ask pi itself for the skills
    if (!h.skills.length && !saved) try { h.skills = await this.skills(); } catch {}
    return { ...h, context: branch ? contextOf(branch) : noContext(), home: os.homedir(), cwd: this.cwd };
  }
  // the skills you can call with /skill:name. Only pi knows them all: the system prompt leaves out the ones only you
  // can call. The chat's own pi is asked, or else a pi started without a session just for this, which writes nothing
  // and does not touch the branch being viewed
  async skills() {
    const own = this.pi, pi = own || this.deps.pi.start({ cwd: this.cwd, sessionFile: null });
    try {
      const { commands = [] } = await pi.send({ type: 'get_commands' }, 15000);
      return commands.filter(c => c.source === 'skill').map(c => ({ name: c.name.replace(/^skill:/, ''), desc: String(c.description || '').slice(0, 300), dir: c.sourceInfo?.path ? path.dirname(c.sourceInfo.path) : '' }));
    } finally { if (!own) pi.close(); }
  }
  // the answer to a question an extension asked (confirm, select, input)
  answer(rid, body) {
    if (!this.asks.delete(rid) || !this.pi) return false;
    this.pi.tell({ type: 'extension_ui_response', id: rid, ...body });
    this.run(this.transcript.answered(rid, body.cancelled ? 'Cancelled' : 'confirmed' in body ? (body.confirmed ? 'Yes' : 'No') : String(body.value)));
    this.metaChanged();
    return true;
  }

  // -- what pi reports. The transcript turns it into items; what is left here is the state of the run.
  onRecord(r) {
    this.active = Date.now();
    const ops = this.transcript.apply(r);
    this.run(ops);
    switch (r.type) {
      case 'agent_start': this.running = true; this.ended = ''; this.lastStop = ''; this.metaChanged(); break;
      case 'agent_settled':
        this.ended = r.aborted || this.lastStop === 'aborted' ? 'aborted' : this.begun.size ? 'waiting' : 'done';
        this.begun.clear(); // not at agent_start: a retry sends another one within the same Run
        this.running = false; this.metaChanged(); this.syncState().then(() => this.metaChanged()).catch(() => {});
        if (this.deps.settings.autoTitle && !this.name && !this.autoTitled) { this.autoTitled = true; this.generateTitle().catch(e => console.error(`[${this.id}] title:`, e.message)); }
        break;
      case 'queue_update': this.queue = { steering: r.steering || [], followUp: r.followUp || [] }; this.metaChanged(); break;
      case 'extension_ui_request':
        if (!ops.some(op => op.patch?.k === 'ask')) break; // a notification, not a question
        this.asks.add(r.id);
        if (r.timeout) setTimeout(() => { if (this.asks.delete(r.id)) { this.run(this.transcript.answered(r.id, 'Timed out')); this.metaChanged(); } }, r.timeout);
        this.metaChanged();
        break;
      case 'session_info_changed': this.name = r.name || ''; this.metaChanged(); break;
      case 'compaction_end': this.compacted = 0; break;
    }
  }

  // -- the chat's pi-monet folder, watched while someone has the chat open: every saved page gets a version
  // (unless pi-monet's daemon took it) and the open pages reload at once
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
        .map(async f => snapshotPage(dir, f, await fsp.readFile(path.join(dir, f), 'utf8'), 'baseline')))).catch(() => {});
    } catch { this.cvw = null; } // no folder yet: the 1.5 s tick tries again
  }
  unwatchCanvas() { if (!this.subs.size && this.cvw) { this.cvw.close(); this.cvw = null; } }
}
