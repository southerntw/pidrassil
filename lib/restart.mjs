// Restarting the keeper from the page. The keeper does not start itself again: it exits, and whatever supervises it
// (a systemd service with Restart=always, which says so with PIDRASSIL_RESTART=1) brings it back. So two things are
// checked first: that something will, and that the code on disk starts, because a keeper that does not cannot be
// fixed from pidrassil.
import { spawn } from 'node:child_process';
import { bad } from './util.mjs';

const many = (n, one) => n ? `${n} ${one}${n === 1 ? '' : 's'}` : '';

// entry: the keeper's own script. It is run with PIDRASSIL_CHECK=1, which makes it exit 0 as soon as it could serve.
// exit: ends this keeper.
export function createRestart({ entry, supervised, chats, exit, timeout = 15000 }) {
  let going = null;
  const check = () => new Promise((res, rej) => {
    const env = { ...process.env, PIDRASSIL_CHECK: '1' };
    delete env.PIDRASSIL_SOCK;
    const p = spawn(process.execPath, [entry], { env, stdio: ['ignore', 'ignore', 'pipe'], timeout, killSignal: 'SIGKILL' });
    let err = '';
    p.stderr.setEncoding('utf8').on('data', c => { err = (err + c).slice(-4000); });
    p.on('error', rej);
    p.on('close', code => {
      if (code === 0) return res();
      const why = err.split('\n').find(l => /Error\b/.test(l)) || (code === null ? 'it did not start in time' : `it exited with ${code}`);
      rej(bad(`Not restarted: the new keeper does not start. ${why.trim()}`, 409));
    });
  });
  return {
    // what the page needs before asking: whether it can, and what would end
    info() {
      const all = [...chats()];
      const lost = [
        many(all.filter(c => c.status !== 'idle' || c.shelling).length, 'working chat'),
        many(all.reduce((n, c) => n + c.jobs.size, 0), 'Background job'),
        many(all.filter(c => c.term?.alive).length, 'terminal'),
      ].filter(Boolean);
      return { can: supervised, warning: `Restart the keeper? ${lost.length ? `This ends ${lost.join(', ')}.` : 'Nothing is running.'} Chats are kept.` };
    },
    // resolves once the check passed; the keeper exits a moment later, so the answer gets out first
    async restart() {
      if (!supervised) throw bad('Nothing would start this keeper again. Run it as a service with PIDRASSIL_RESTART=1.', 409);
      going ||= check().then(() => { setTimeout(exit, 200); }, e => { going = null; throw e; });
      await going;
      return {};
    },
  };
}
