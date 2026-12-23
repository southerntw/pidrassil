// Subagents: what a Subagent card says about a `subagent` tool call and the Subagents it started. Loaded by index.html
// as a plain script (Subagents is a global there) and imported by test/subagents.test.mjs. See GLOSSARY.md.
//
// The item is a tool call ({ k: 'tool', tool: 'subagent', args, run, err, ms }) with `sub` once pi reports on it:
// { mode: single|parallel|chain, agents: [{ agent, task, status, model, turns, use: { in, out, cost }, calls, said, err }] },
// read in lib/transcript.mjs. Before the first report there is no `sub`, and the card says it is starting.
(function (root) {
  const first = s => String(s || '').trim().split('\n')[0];
  // a line of what a Subagent said, as plain text: it writes markdown, and the folded row is one line of the card
  const plain = s => first(s).replace(/^#{1,6}\s+|^[-*>]\s+/, '').replace(/(\*\*|__|`)(.+?)\1/g, '$2').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  // how a Subagent stands, the way the card names it: the extension's statuses, with "completed" said as done
  const STATE = {pending: 'waiting', running: 'running', completed: 'done', failed: 'failed', aborted: 'stopped'};
  const money = c => c >= 0.01 ? '$' + c.toFixed(2) : c > 0 ? '<$0.01' : '';
  const Subagents = root.Subagents = {
    // the tool's name, as pi calls it, so the page knows which tool calls are a Subagent card
    TOOL: 'subagent',
    is: it => it?.k === 'tool' && it.tool === Subagents.TOOL,
    // one Subagent's row: its name, what it was asked (first line), how it stands, and a line of what it is doing,
    // said, or why it failed
    row(a) {
      const state = STATE[a.status] || 'running', last = a.calls?.at(-1);
      const line = state === 'failed' || state === 'stopped' ? first(a.err) || (state === 'stopped' ? 'Stopped' : 'Failed')
        : state === 'done' ? plain(a.said) : state === 'running' && last ? `${last.tool} ${last.arg}`.trim() : '';
      const meta = [a.turns ? `${a.turns} turn${a.turns === 1 ? '' : 's'}` : '', a.model || '', money(a.use?.cost || 0)].filter(Boolean).join(' · ');
      return {name: a.agent || 'subagent', task: first(a.task), state, line, meta};
    },
    // the card: one row per Subagent, a title for the call and a line under it of how far they all got.
    // kind is how the call stands: running while any Subagent does, else failed if one failed, stopped, or done
    card(it) {
      const sub = it.sub, agents = sub?.agents || [], rows = agents.map(Subagents.row);
      const n = s => rows.filter(r => r.state === s).length;
      const kind = it.run !== false && !it.done ? 'running' : n('failed') || it.err ? 'failed' : n('stopped') ? 'stopped' : 'done';
      const names = agents.map(a => a.agent);
      const title = !sub ? 'Subagent' : sub.mode === 'chain' ? `Chain: ${names.join(' → ')}`
        : sub.mode === 'parallel' ? `${agents.length} subagents in parallel` : names[0] || 'Subagent';
      const cost = agents.reduce((c, a) => c + (a.use?.cost || 0), 0), turns = agents.reduce((t, a) => t + (a.turns || 0), 0);
      const progress = !sub ? 'Starting…' : kind === 'running' ? (agents.length > 1 ? `${n('done')} of ${agents.length} done` : 'Running')
        : rows.length > 1 ? `${n('done')}/${rows.length} done` : kind === 'done' ? 'Done' : kind === 'stopped' ? 'Stopped' : 'Failed';
      const sub2 = [progress, turns ? `${turns} turn${turns === 1 ? '' : 's'}` : '', money(cost)].filter(Boolean).join(' · ');
      return {kind, title, sub: sub2, rows};
    },
  };
})(globalThis);
