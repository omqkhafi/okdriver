// The freeze (as FS-05c): results/freeze.json holds the sha256 of rules.json and protocol.json and the time they were frozen. Every runner calls checkFreeze()
// before a recorded cell and refuses to run when a file differs from its hash or when the clock reads earlier than the freeze; every recorded row carries the
// rules hash and its own start time, and scripts/verdict.ts refuses to judge a row that starts before the freeze.
// bun scripts/freeze.ts write    writes results/freeze.json once (never overwrites)      bun scripts/freeze.ts check   prints the check
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const ROOT = new URL('../', import.meta.url).pathname;
export const sha = (f: string) => createHash('sha256').update(readFileSync(ROOT + f)).digest('hex');
export interface Freeze { rulesSha256: string; protocolSha256: string; frozenAt: string }
export function checkFreeze(now = Date.now()): Freeze {
  const f = ROOT + 'results/freeze.json';
  if (!existsSync(f)) throw new Error('results/freeze.json is missing: the rule is not frozen, no recorded run may start');
  const fr = JSON.parse(readFileSync(f, 'utf8')) as Freeze;
  if (sha('rules.json') !== fr.rulesSha256) throw new Error('rules.json differs from its frozen hash');
  if (sha('protocol.json') !== fr.protocolSha256) throw new Error('protocol.json differs from its frozen hash');
  if (!(Date.parse(fr.frozenAt) <= now)) throw new Error(`frozenAt ${fr.frozenAt} is later than the clock: a run would predate the freeze`);
  return fr;
}
if (import.meta.main) {
  const mode = process.argv[2];
  if (mode === 'write') {
    const f = ROOT + 'results/freeze.json';
    if (existsSync(f)) throw new Error('already frozen; a new freeze needs a new protocol version and a note in the README');
    const protocol = JSON.parse(readFileSync(ROOT + 'protocol.json', 'utf8'));
    const rules = sha('rules.json');
    if (rules !== protocol.rules.sha256) throw new Error(`rules.json differs from the hash the protocol names (sha256 ${rules}, protocol names ${protocol.rules.sha256})`);
    writeFileSync(f, JSON.stringify({ rulesSha256: rules, protocolSha256: sha('protocol.json'), frozenAt: new Date().toISOString() }, null, 1) + '\n');
  }
  console.log(JSON.stringify(checkFreeze()));
}
