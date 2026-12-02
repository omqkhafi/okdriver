// Is the generator's output deterministic? Same table, same options: same bytes, in a second process, in another runtime, in another
// working directory, under another time zone and locale. And equal to the committed file. A planted nondeterministic generator must be caught.
// usage: node scripts/determinism.ts   (writes results/determinism.json)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OUTPUTS, generate } from '../gen/generate.ts';
import { NODE24, BUN145 } from './lib/targets.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sha = (s: string | Buffer): string => createHash('sha256').update(s).digest('hex');
const table = readFileSync(join(root, 'table/messages.json'), 'utf8');
const configs = [
  { id: 'node24 cwd=study TZ=UTC LANG=C', cmd: NODE24, cwd: root, env: { TZ: 'UTC', LANG: 'C' } },
  { id: 'node24 cwd=/ TZ=Pacific/Auckland LC_ALL=tr_TR.UTF-8', cmd: NODE24, cwd: '/', env: { TZ: 'Pacific/Auckland', LC_ALL: 'tr_TR.UTF-8' } },
  { id: 'node22 (repo default) cwd=study', cmd: process.execPath.includes('node24') ? 'node' : process.execPath, cwd: root, env: { TZ: 'America/New_York' } },
  { id: 'bun 1.4.5 cwd=study TZ=UTC', cmd: BUN145, cwd: root, env: { TZ: 'UTC' } },
  { id: 'bun 1.4.5 cwd=/ TZ=Asia/Kolkata', cmd: BUN145, cwd: '/', env: { TZ: 'Asia/Kolkata' } },
];
const run = (cfg: (typeof configs)[number], o: (typeof OUTPUTS)[number]): string => {
  const args = [join(root, 'gen/generate.ts'), '--level', String(o.opts.level), ...(o.opts.plant ? ['--plant', o.opts.plant] : [])];
  return sha(execFileSync(cfg.cmd, args, { cwd: cfg.cwd, env: { PATH: process.env.PATH ?? '', ...cfg.env }, maxBuffer: 1 << 26 }));
};
const rows = OUTPUTS.map((o) => {
  const committed = sha(readFileSync(join(root, o.path)));
  const inProcessTwice = sha(generate(table, o.opts)) === sha(generate(table, o.opts));
  const hashes = configs.map((c) => run(c, o));
  return { path: o.path, committed, inProcessTwice, matchCommitted: hashes.every((h) => h === committed), configs: Object.fromEntries(configs.map((c, i) => [c.id, hashes[i] === committed ? 'equal' : hashes[i]!.slice(0, 12)])) };
});
// the planted nondeterministic generator: two runs of the same options must differ, and the check above must flag it
const planted = Array.from({ length: 3 }, () => sha(generate(table, { level: 3, plant: 'nondeterministic' })));
const plantedCaught = new Set(planted).size > 1;
const plantedChild = configs.slice(0, 2).map((c) => sha(execFileSync(c.cmd, [join(root, 'gen/generate.ts'), '--level', '3', '--plant', 'nondeterministic'], { cwd: c.cwd, env: { PATH: process.env.PATH ?? '', ...c.env } })));
const ok = rows.every((r) => r.inProcessTwice && r.matchCommitted) && plantedCaught && new Set(plantedChild).size > 1;
const doc = { runtimeOfDriver: process.version, configs: configs.map((c) => c.id), outputs: rows.length, allEqual: rows.every((r) => r.inProcessTwice && r.matchCommitted), rows, planted: { distinctHashesInThreeRuns: new Set(planted).size, caught: plantedCaught, acrossProcesses: new Set(plantedChild).size > 1 }, ok };
mkdirSync(join(root, 'results'), { recursive: true });
writeFileSync(join(root, 'results/determinism.json'), JSON.stringify(doc, null, 1));
console.log(`${rows.length} outputs x ${configs.length} environments: ${doc.allEqual ? 'all byte-identical to the committed files' : 'DIFFERENCES'}; planted nondeterminism caught: ${plantedCaught}`);
if (!ok) process.exit(1);
