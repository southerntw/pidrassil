// Trace: what a Chat's Runs asked of the model and what that cost, read from the chat's items. Loaded by index.html
// as a plain script (Trace is a global there) and imported by test/trace.test.mjs. See GLOSSARY.md and docs/adr/0004.
//
// The keeper puts on each item of pi's when its model call started (at), on the first item of a call what the call
// used (use: tokens in and out, from and to the cache, cost, how long the model took, which model), and on a tool
// call how long it ran (ms) and when it ended (end). Here those become:
//
//   runs(items)          -> [{ id, txt, at, end, ms, calls: [call], in, out, cache, cost, tools, errors }]
//     a call is { id, at, end, ms, in, out, cache, cw, cost, model, pending, tools: [{ id, tool, arg, at, end, ms, err, run, nested }] }
//   totals(runs)         -> { runs, calls, tools, errors, in, out, cache, hit, cost }
//   rows(run)            -> the run as lines of a waterfall: { kind, id, label, from, to, ms, ... }, from and to in 0..1
//   context(ctx, window) -> the parts of the next request, biggest picture first, for the Context view
(function (root) {
  const KINDS = [['system', 'System'], ['tools', 'Tools in effect'], ['summary', 'Summary'], ['user', 'User'], ['assistant', 'Assistant'], ['results', 'Tool results']];
  const Trace = root.Trace = {
    runs(items) {
      const runs = [];
      let run = null, call = null;
      const open = e => { run = { id: e.id, txt: e.k === 'user' ? e.txt || '' : '', at: 0, end: 0, ms: 0, calls: [], in: 0, out: 0, cache: 0, cost: 0, tools: 0, errors: 0 }; runs.push(run); call = null; };
      for (const e of items) {
        if (e.k === 'user') { open(e); continue; }
        const pis = e.k === 'say' || e.k === 'tool' || (e.k === 'note' && (e.use || e.at)); // a stopped reply's note carries what it used
        if (!pis) continue;
        if (!run) open(e);
        // a new model call: its first item says what it used; while a reply streams, nothing says so yet
        if (e.use || !call || call.at !== (e.at || 0)) {
          const u = e.use;
          call = { id: e.id, at: e.at || 0, end: 0, ms: u?.ms ?? null, in: u?.in || 0, out: u?.out || 0, cache: u?.cache || 0, cw: u?.cw || 0, cost: u?.cost || 0, model: u?.model || '', pending: !u, tools: [] };
          run.calls.push(call);
        }
        if (e.k === 'note' && e.bad) run.errors++;
        if (e.k !== 'tool') continue;
        const nested = (e.nested || []).map(n => ({ tool: n.tool, arg: n.arg || '', ms: n.ms ?? null, err: !!n.err }));
        call.tools.push({ id: e.id, tool: e.tool, arg: e.arg || '', at: 0, end: e.end || 0, ms: e.ms ?? null, err: !!e.err, run: !!e.run, nested });
        run.tools += 1 + nested.length; run.errors += (e.err ? 1 : 0) + nested.filter(n => n.err).length;
      }
      for (const r of runs) {
        r.calls.forEach((c, i) => {
          for (const t of c.tools) if (t.end && t.ms != null) t.at = t.end - t.ms;
          // the model was done when pi says so, or else when its first tool started, or the next call did
          const firstTool = Math.min(...c.tools.map(t => t.at).filter(Boolean)), next = r.calls[i + 1]?.at || 0;
          c.end = c.at && c.ms != null ? c.at + c.ms : Number.isFinite(firstTool) ? firstTool : next || c.at;
          if (c.ms == null && c.at && c.end > c.at) c.ms = c.end - c.at;
          for (const t of c.tools) if (!t.at && t.end) { t.at = Math.min(c.end || t.end, t.end); t.ms = t.end - t.at; } // no length given: from when the model was done
          r.in += c.in; r.out += c.out; r.cache += c.cache; r.cost += c.cost;
        });
        const times = r.calls.flatMap(c => [c.at, c.end, ...c.tools.flatMap(t => [t.at, t.end])]).filter(Boolean);
        if (times.length) { r.at = Math.min(...times); r.end = Math.max(...times); r.ms = r.end - r.at; }
      }
      return runs.filter(r => r.calls.length);
    },
    totals(runs) {
      const t = { runs: runs.length, calls: 0, tools: 0, errors: 0, in: 0, out: 0, cache: 0, hit: 0, cost: 0 };
      for (const r of runs) { t.calls += r.calls.filter(c => !c.pending).length; t.tools += r.tools; t.errors += r.errors; t.in += r.in; t.out += r.out; t.cache += r.cache; t.cost += r.cost; }
      t.hit = t.in ? t.cache / t.in : 0;
      return t;
    },
    rows(run) {
      const span = Math.max(1, run.ms), pos = (at, end) => at ? { from: Math.max(0, Math.min(1, (at - run.at) / span)), to: Math.max(0, Math.min(1, ((end || at) - run.at) / span)) } : { from: 0, to: 0 };
      const out = [];
      for (const c of run.calls) {
        out.push({ kind: 'call', id: c.id, label: c.model || 'model', in: c.in, out: c.out, cache: c.cache, ms: c.ms, pending: c.pending, ...pos(c.at, c.end) });
        for (const t of c.tools) {
          out.push({ kind: 'tool', id: t.id, label: t.tool, arg: t.arg, ms: t.ms, err: t.err, run: t.run, ...pos(t.at, t.end) });
          let at = t.at; // nested calls say only how long each took: laid end to end from where their tool started
          for (const n of t.nested) { out.push({ kind: 'nested', id: t.id, label: n.tool, arg: n.arg, ms: n.ms, err: n.err, ...pos(at, at && at + (n.ms || 0)) }); if (at) at += n.ms || 0; }
        }
      }
      return out;
    },
    // every model call of the chat that is over, oldest first, for the bars of Context per request
    calls: runs => runs.flatMap(r => r.calls.filter(c => !c.pending)),
    // ctx: what the keeper estimated (lib/transcript.mjs contextOf). window: the model's context window, if known
    context(ctx, window) {
      const parts = KINDS.map(([key, label]) => ({ key, label, tokens: ctx?.[key] || 0 })).filter(p => p.tokens || !['summary'].includes(p.key));
      const total = parts.reduce((n, p) => n + p.tokens, 0);
      for (const p of parts) p.share = total ? p.tokens / total : 0;
      return { parts, total, of: window || 0, full: window ? Math.min(1, total / window) : 0 };
    },
  };
})(globalThis);
