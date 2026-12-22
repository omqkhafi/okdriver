// The freeze, adapted from research/fs-05d/scripts/freeze.ts: results/freeze.json holds the sha256 of rules.json and
// protocol.json and the time they were frozen. Every recorded step calls checkFreeze() and stamps both hashes.
//   bun scripts/freeze.ts write   writes results/freeze.json once      bun scripts/freeze.ts check
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { ROOT } from './lib/paths.ts';

export const sha = (f: string) => createHash('sha256').update(readFileSync(ROOT + f)).digest('hex');
export interface Freeze { rulesSha256: string; protocolSha256: string; frozenAt: string }
export function checkFreeze(now = Date.now()): Freeze {
  const f = ROOT + 'results/freeze.json';
  if (!existsSync(f)) throw new Error('results/freeze.json is missing: the rule is not frozen, no recorded step may run');
  const fr = JSON.parse(readFileSync(f, 'utf8')) as Freeze;
  if (sha('rules.json') !== fr.rulesSha256) throw new Error('rules.json differs from its frozen hash');
  if (sha('protocol.json') !== fr.protocolSha256) throw new Error('protocol.json differs from its frozen hash');
  if (!(Date.parse(fr.frozenAt) <= now)) throw new Error(`frozenAt ${fr.frozenAt} is later than the clock`);
  return fr;
}
if (import.meta.main) {
  if (process.argv[2] === 'write') {
    const f = ROOT + 'results/freeze.json';
    if (existsSync(f)) throw new Error('already frozen');
    mkdirSync(ROOT + 'results/', { recursive: true });
    writeFileSync(f, JSON.stringify({ rulesSha256: sha('rules.json'), protocolSha256: sha('protocol.json'), frozenAt: new Date().toISOString() }, null, 1) + '\n');
  }
  console.log(JSON.stringify(checkFreeze()));
}
