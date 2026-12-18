// Jobs: what the strip on the composer says about a chat's Background jobs. Loaded by index.html as a plain script
// (Jobs is a global there) and imported by test/jobs.test.mjs. See GLOSSARY.md and docs/adr/0008.
//
// The keeper sends the jobs of the chat's pi process with the chat (`jobs` in its meta: { id, name, cmd, at } and,
// once a job is over, { end, how, code }), and drops the ones that are over at your next message. What each printed
// last comes from GET /api/chats/:id/jobs, asked every few seconds while one runs.
(function (root) {
  const pad = n => String(n).padStart(2, '0');
  const Jobs = root.Jobs = {
    // a length of time the way the strip writes it: 41s, 4m 12s, 7h 02m, 2d 3h
    span(ms) {
      const s = Math.max(0, Math.floor(ms / 1000)); // the keeper's clock may be a little ahead of this device's
      if (s < 60) return s + 's';
      if (s < 3600) return `${Math.floor(s / 60)}m ${pad(s % 60)}s`;
      if (s < 86400) return `${Math.floor(s / 3600)}h ${pad(Math.floor(s % 3600 / 60))}m`;
      return `${Math.floor(s / 86400)}d ${Math.floor(s % 86400 / 3600)}h`;
    },
    // how a job stands: running, done (it exited 0), failed, or stopped (pi or you stopped it), and the words for it
    state(j) {
      if (!j.end) return {kind: 'running', label: ''};
      if (j.how === 'killed') return {kind: 'stopped', label: 'stopped'};
      if (j.how === 'exited' && j.code != null) return {kind: j.code === 0 ? 'done' : 'failed', label: 'exit ' + j.code};
      return {kind: 'failed', label: 'failed'};
    },
    // what to call a job: the few words pi gave it, or else the first line of its command
    title: j => String(j.name || '').trim() || String(j.cmd || '').trim().split('\n')[0] || j.id,
    // the strip for a chat's jobs, or null when it has none. `last`: id -> the last line each printed; `open`: the job
    // whose output you opened, forgotten once that job is gone. `lead` is the row a folded strip shows: a job that
    // runs, the one started last, or else the one that ended last
    strip(jobs, {now, last = {}, open = null} = {}) {
      if (!jobs?.length) return null;
      const rows = jobs.map(j => ({id: j.id, title: Jobs.title(j), cmd: j.cmd || '', ...Jobs.state(j), time: Jobs.span((j.end ?? now) - j.at), last: last[j.id] || '', at: j.at, end: j.end}));
      const running = rows.filter(r => r.kind === 'running');
      const lead = running.at(-1) || rows.reduce((a, b) => b.end >= a.end ? b : a);
      const n = running.length;
      return {rows, lead, running: n, head: n ? `${n} job${n > 1 ? 's' : ''} running` : rows.length > 1 ? 'Jobs done' : 'Job done', open: rows.find(r => r.id === open) || null};
    },
  };
})(globalThis);
