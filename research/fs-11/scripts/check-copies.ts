// Compares the copied libraries with their source commits (git show). The FS-11 additions are the only allowed differences.
// Usage: bun scripts/check-copies.ts
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { sh } from '../lib/servers.ts';

const ROOT = path.resolve(import.meta.dir, '..');
const REPO = path.resolve(ROOT, '../..');
const FS07 = '3e2fc81942f6e4006eb96361cf7fa1341131d68e';
const FS17 = '06ce59c9a4489ef3c3e47da212ba948c180727a7';
const rows: string[] = []; let bad = 0;
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(path.join(d, n)).isDirectory() ? walk(path.join(d, n)) : [path.join(d, n)]));
for (const f of walk(path.join(ROOT, 'lib', 'mywire'))) {
  const rel = path.relative(path.join(ROOT, 'lib', 'mywire'), f);
  const src = await sh('git', ['-C', REPO, 'show', `${FS07}:research/fs-07/wire/${rel}`]);
  const same = src.code === 0 && src.out === readFileSync(f, 'utf8');
  if (!same) bad++; rows.push(`| lib/mywire/${rel} | fs-07 ${FS07.slice(0, 7)} | ${same ? 'identical' : 'DIFFERS'} |`);
}
for (const n of ['wire.ts', 'scram.ts', 'client.ts']) {
  const src = await sh('git', ['-C', REPO, 'show', `${FS17}:research/fs-17/scripts/lib/pg/${n}`]);
  const mine = readFileSync(path.join(ROOT, 'lib', 'pg', n), 'utf8');
  let verdict: string;
  if (mine === src.out) verdict = 'identical';
  else {
    const a = src.out.split('\n'); const b = mine.split('\n');
    const added = b.filter((l) => !a.includes(l));
    const removed = a.filter((l) => !b.includes(l));
    verdict = removed.length === 0 && added.every((l) => /FS-11|read\(timeoutMs/.test(l)) ? `identical plus ${added.length} marked FS-11 lines` : 'DIFFERS';
  }
  if (verdict === 'DIFFERS') bad++; rows.push(`| lib/pg/${n} | fs-17 ${FS17.slice(0, 7)} | ${verdict} |`);
}
const md = ['# Copied code against its source commits', '', '| file | source | result |', '| --- | --- | --- |', ...rows, ''].join('\n');
writeFileSync(path.join(ROOT, 'results', 'copies.md'), md);
console.log(md);
if (bad) process.exit(1);
