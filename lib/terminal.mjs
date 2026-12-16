// Terminal: a shell in a chat's project folder, owned by the keeper so it outlives browsers. See GLOSSARY.md
// and docs/adr/0005.
//
//   startTerminal(shell, { cols, rows }) -> term
//     shell                { file, args, cwd, env }: what to run, from folders.of(cwd).shell()
//     term.write(keys)     what was typed
//     term.resize(cols, rows)
//     term.kill()
//     term.backlog         the last of what it printed, so a page that opens later sees the screen
//     term.alive, term.code, term.error
//     term.subs            listeners, called (type, data): ('out', { data }) as it prints, ('exit', { code, error }) once
//
// node has no pseudo-terminal of its own and lib/ takes no npm packages (docs/adr/0001), so python's pty module
// holds one. Keys go in on stdin, the screen comes out on stdout, and sizes ("cols rows\n") go in on fd 3.
import { spawn as realSpawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { lastLine } from './util.mjs';

const BACKLOG = 256 * 1024; // characters of output kept for a page that connects later
const PTY = String.raw`
import os, sys, select, struct, fcntl, termios, signal
def size(fd, c, r): fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', r, c, 0, 0))
cols, rows, argv = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3:]
fd, tty = os.openpty()
size(fd, cols, rows)  # before the shell starts, so it never sees another size
pid = os.fork()
if pid == 0:
    os.close(fd); os.close(3); os.setsid()
    try: fcntl.ioctl(tty, termios.TIOCSCTTY, 0)
    except Exception: os.close(os.open(os.ttyname(tty), os.O_RDWR))
    for i in (0, 1, 2): os.dup2(tty, i)
    if tty > 2: os.close(tty)
    try: os.execvp(argv[0], argv)
    except Exception as e: sys.stderr.write('%s: %s\n' % (argv[0], e)); os._exit(127)
os.close(tty)
def put(f, b):
    while b: b = b[os.write(f, b):]
watch, ctl = [fd, 0, 3], b''
while True:
    try: ready = select.select(watch, [], [])[0]
    except InterruptedError: continue
    if fd in ready:
        try: b = os.read(fd, 65536)
        except OSError: b = b''
        if not b: break
        put(1, b)
    if 0 in ready:
        b = os.read(0, 65536)
        if not b:
            try: os.kill(pid, signal.SIGHUP)
            except OSError: pass
            break
        put(fd, b)
    if 3 in ready:
        b = os.read(3, 1024)
        if not b: watch.remove(3)
        ctl += b
        while b'\n' in ctl:
            line, ctl = ctl.split(b'\n', 1)
            try: size(fd, *map(int, line.split()))
            except Exception: pass
try: st = os.waitpid(pid, 0)[1]
except ChildProcessError: sys.exit(0)
sys.exit(os.WEXITSTATUS(st) if os.WIFEXITED(st) else 128 + os.WTERMSIG(st))
`;
const dim = (n, d, max) => Math.max(2, Math.min(max, Math.floor(+n) || d));

export function startTerminal({ file, args = [], cwd, env = process.env }, { cols, rows, python = 'python3', spawn = realSpawn } = {}) {
  cols = dim(cols, 80, 1000); rows = dim(rows, 24, 500);
  const p = spawn(python, ['-c', PTY, String(cols), String(rows), file, ...args],
    { cwd, env: { ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor' }, stdio: ['pipe', 'pipe', 'pipe', 'pipe'] });
  const dec = new StringDecoder('utf8');
  let err = '';
  const tell = (type, data) => { for (const fn of term.subs) fn(type, data); };
  const term = {
    backlog: '', alive: true, code: null, error: '', subs: new Set(),
    write(keys) { if (term.alive && keys) p.stdin.write(String(keys)); },
    resize(c, r) { if (term.alive) p.stdio[3].write(`${dim(c, cols, 1000)} ${dim(r, rows, 500)}\n`); },
    kill() { p.kill(); },
  };
  p.stdout.on('data', c => {
    const data = dec.write(c); if (!data) return;
    term.backlog = (term.backlog + data).slice(-BACKLOG);
    tell('out', { data });
  });
  p.stderr.on('data', c => { err = (err + c).slice(-800); });
  for (const s of [p.stdin, p.stdio[3]]) s.on('error', () => {});
  let gone = false;
  const end = (code, error) => {
    if (gone) return; gone = true;
    Object.assign(term, { alive: false, code, error });
    tell('exit', { code, error });
  };
  p.on('error', e => end(null, e.code === 'ENOENT' ? `The terminal needs ${python} on this machine` : e.message));
  p.on('close', code => end(code, code && lastLine(err).includes('Error') ? lastLine(err) : ''));
  return term;
}
