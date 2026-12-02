// Applies rules.json to the committed result files and prints/writes the verdicts. Usage: bun scripts/apply-rules.ts
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, RULES, RULES_SHA, readJson, writeJson } from './lib.ts';
import { profileVerdicts } from './verdict.ts';

const servers: string[] = Object.values<string[]>(RULES.profiles).flat();
const fuzz: Record<string, any> = {}, mut: Record<string, any> = {};
const problems: string[] = [];
for (const s of servers) {
  for (const [dir, into] of [['fuzz', fuzz], ['mutation', mut]] as const) {
    const rel = `results/${dir}/${s}.json`;
    if (!existsSync(join(ROOT, rel))) { problems.push(`missing ${rel}`); continue; }
    const r = readJson(rel);
    if (r.rulesSha256 !== RULES_SHA) problems.push(`${rel}: produced under another rules.json (${r.rulesSha256})`);
    if (Date.parse(r.startedAt) < Date.parse(RULES.frozenAt)) problems.push(`${rel}: started before rules.json was frozen`);
    into[s] = r;
  }
}
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
const verdicts = profileVerdicts(RULES, fuzz, mut);
writeJson('results/verdict.json', { rulesSha256: RULES_SHA, appliedTo: servers, verdicts });
for (const v of verdicts) {
  console.log(`\nprofile ${v.profile}: ${v.verdict}${v.passing.length ? ' via ' + v.passing.map((p) => `${p.strategy}+${p.tracker}`).join(', ') : ''}; default configuration (${v.defaultConfig.strategy} + ${v.defaultConfig.tracker}) passes: ${v.defaultConfig.pass}`);
  for (const [s, cfgs] of Object.entries(v.servers)) for (const c of cfgs) console.log(`  ${s.padEnd(7)} ${c.strategy.padEnd(6)} ${c.tracker.padEnd(11)} ${c.pass ? 'PASS' : 'FAIL'}  fuzz breaks ${c.fuzzBreaks}/${c.fuzzCases}  probe breaks ${c.probeBreaks}/${c.probeCases}  tracked=actual ${c.trackedEqualPercent.toFixed(2)}%${c.why.length ? '  <- ' + c.why.join('; ') : ''}`);
}
void readdirSync;
