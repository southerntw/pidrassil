#!/usr/bin/env node
// A stand-in for the ssh binary, for end-to-end tests: "the other machine" is this one. Options and the
// destination are ignored; the remote command runs in a local shell, and -L forwards a port to a unix socket.
import { spawn } from 'node:child_process';
import net from 'node:net';

const argv = process.argv.slice(2), rest = [];
let forward = null;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '-o') i++;
  else if (argv[i] === '-L') forward = argv[++i];
  else if (argv[i] !== '-N' && argv[i] !== '-tt') rest.push(argv[i]);
}
if (forward) {
  const [, port, sock] = forward.match(/^127\.0\.0\.1:(\d+):(.*)$/);
  net.createServer(c => { const u = net.connect(sock); c.pipe(u).pipe(c); c.on('error', () => u.destroy()); u.on('error', () => c.destroy()); }).listen(+port, '127.0.0.1');
} else {
  // a login shell would swap the test's PATH for the system's, so run the same script in a plain one
  const p = spawn('sh', ['-c', rest.slice(1).join(' ').replace(/^bash -lc /, 'bash -c ')], { stdio: 'inherit' });
  p.on('close', code => process.exit(code ?? 1));
}
