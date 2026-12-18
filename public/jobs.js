// Jobs: what the strip on the composer says about a chat's running Background jobs, and what a Job card says about one
// that is over. Loaded by index.html as a plain script (Jobs is a global there) and imported by test/jobs.test.mjs.
// See GLOSSARY.md and docs/adr/0008.
//
// The keeper sends the jobs that run with the chat (`jobs` in its meta: { id, name, cmd, at }), and what each printed
// last from GET /api/chats/:id/jobs, asked every few seconds while one runs. A job that is over leaves the strip and
// is a Job card in the chat (an item: { k: 'job', job, name, cmd, how, code, time, last }).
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
    // what to call a job: the few words pi gave it, or else the first line of its command
    title: j => String(j.name || '').trim().split('\n')[0] || String(j.cmd || '').trim().split('\n')[0] || j.id || j.job,
    // the strip for the jobs that run, or null when none does. `last`: id -> the last line each printed; `open`: the job
    // whose output you opened, forgotten once that job is gone. Folded, the strip shows the one started last
    strip(jobs, {now, last = {}, open = null} = {}) {
      const rows = (jobs || []).filter(j => !j.end).map(j => ({id: j.id, title: Jobs.title(j), cmd: j.cmd || '', time: Jobs.span(now - j.at), last: last[j.id] || ''}));
      if (!rows.length) return null;
      return {rows, lead: rows.at(-1), head: rows.length > 1 ? `${rows.length} jobs running` : '1 job running', open: rows.find(r => r.id === open) || null};
    },
    // what a Job card says: how the job ended (done: it exited 0, failed, or stopped by pi or you) and the line under its title
    card(it) {
      const kind = it.how === 'killed' ? 'stopped' : it.how === 'exited' && it.code === 0 ? 'done' : 'failed';
      const ended = it.how === 'killed' ? 'Stopped' : it.how === 'exited' && it.code != null ? `Exit ${it.code}` : 'Failed';
      return {kind, title: Jobs.title(it), sub: [it.job, ended, it.time, it.last].filter(Boolean).join(' · ')};
    },
  };
})(globalThis);
