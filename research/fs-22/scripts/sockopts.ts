// What socket.setKeepAlive really sets, per runtime, read from the system calls (needs strace).
// Usage: bun scripts/sockopts.ts  → results/sockopts.txt
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { RESULTS, WORK } from './lib/paths.ts';

mkdirSync(WORK, { recursive: true });
writeFileSync(WORK + 'ka.mjs', `
import net from 'node:net';
const mode = process.argv[2];
const server = net.createServer(() => {});
server.listen(0, '127.0.0.1', () => {
  const opts = { host: '127.0.0.1', port: server.address().port };
  if (mode === 'connect-options') Object.assign(opts, { keepAlive: true, keepAliveInitialDelay: 5000 });
  const s = net.connect(opts);
  if (mode === 'before-connect') s.setKeepAlive(true, 5000);
  s.on('connect', () => {
    if (mode === 'after-connect') s.setKeepAlive(true, 5000);
    if (mode === 'four-arguments') s.setKeepAlive(true, 5000, 2000, 3);
    if (mode === 'no-delay-argument') s.setKeepAlive(true);
    setTimeout(() => { process.stderr.write('METHODS setUserTimeout=' + typeof s.setUserTimeout + ' setKeepAliveInterval=' + typeof s.setKeepAliveInterval + '\\n'); s.destroy(); server.close(); }, 100);
  });
});
`);
const lines: string[] = [];
for (const runtime of ['node', 'bun']) {
  for (const mode of ['connect-options', 'before-connect', 'after-connect', 'four-arguments', 'no-delay-argument']) {
    const r = spawnSync('strace', ['-f', '-e', 'trace=setsockopt', runtime, WORK + 'ka.mjs', mode], { encoding: 'utf8' });
    lines.push(`== ${runtime} ${mode}`);
    for (const l of r.stderr.split('\n')) {
      const m = /(SO_KEEPALIVE|TCP_KEEP\w+|TCP_USER_TIMEOUT), \[(\d+)\]/.exec(l);
      if (m) lines.push(`${m[1]}=${m[2]}`);
      else if (l.startsWith('METHODS')) lines.push(l);
    }
  }
}
mkdirSync(RESULTS, { recursive: true });
writeFileSync(RESULTS + 'sockopts.txt', lines.join('\n') + '\n');
console.log(lines.join(' ; '));
