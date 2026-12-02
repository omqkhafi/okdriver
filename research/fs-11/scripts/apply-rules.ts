// Applies rules.json to the committed result files. Writes results/verdicts.json and results/verdicts.md; exits 1 if a planted fault was not caught.
// Usage: bun scripts/apply-rules.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { allFaultsCaught, decideFaults, decideFields, decideResume, type FieldsFile, type RunsFile } from '../lib/evaluate.ts';

const ROOT = path.resolve(import.meta.dir, '..');
const rulesText = readFileSync(path.join(ROOT, 'rules.json'), 'utf8');
const rules = JSON.parse(rulesText);
const sha = createHash('sha256').update(rulesText).digest('hex');
const units: { id: string; engine: any }[] = rules.units;
const load = <T>(dir: string, id: string): T | undefined => { const p = path.join(ROOT, 'results', dir, `${id}.json`); return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : undefined; };
const fields: Record<string, FieldsFile | undefined> = {}; const runs: Record<string, RunsFile | undefined> = {};
const bad: string[] = [];
for (const u of units) {
  fields[u.id] = load(`fields`, u.id); runs[u.id] = load('runs', u.id);
  for (const [n, f] of [['fields', fields[u.id]], ['runs', runs[u.id]]] as const) if (f && (f as any).rulesSha256 !== sha) bad.push(`${n}/${u.id} was produced under another rules.json`);
}
const fd = decideFields(rules.coreRule.candidates.map((c: any) => c.id), units, fields);
const rd = decideResume(rules.resumeRule.minCutsPerServer, units, runs);
const faultNames = Object.keys(rules.plantedFaults);
const pd = decideFaults(faultNames, units, runs);
const caught = allFaultsCaught(faultNames, pd);
const out = { rulesSha256: sha, problems: bad, core: fd, resume: rd, plantedFaults: pd, allFaultsCaught: caught };
writeFileSync(path.join(ROOT, 'results', 'verdicts.json'), JSON.stringify(out, null, 1) + '\n');
const md: string[] = ['# Verdicts of the frozen rules', '', `rules.json sha256 ${sha}`, '', '## Core rule', '', '| field | ' + units.map((u) => u.id).join(' | ') + ' | decision |', '| --- |' + units.map(() => ' --- |').join('') + ' --- |'];
for (const d of fd) md.push(`| ${d.id} | ${units.map((u) => d.perUnit[u.id]).join(' | ')} | **${d.decision}** |`);
md.push('', '## Resume rule (policy immediate)', '', '| engine | unit | injected cuts | lost | partial | duplicate | corrupt | order | rolled-back leak | ok |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const r of rd) for (const [u, x] of Object.entries(r.units)) md.push(`| ${r.engine} | ${u} | ${x.cuts} | ${x.lost} | ${x.partial} | ${x.duplicate} | ${x.corrupt} | ${x.order} | ${x.leak} | ${x.ok} |`);
md.push('', '| engine | resume correct | exactly once in order | reasons |', '| --- | --- | --- | --- |');
for (const r of rd) md.push(`| ${r.engine} | ${r.correct} | ${r.exactlyOnceInOrder} | ${r.reasons.join('; ')} |`);
md.push('', '## Planted faults', '', '| engine | unit | fault | lost | partial | duplicate | corrupt | order | leak | caught |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const p of pd) md.push(`| ${p.engine} | ${p.unit} | ${p.fault} | ${p.checks['lost']} | ${p.checks['partial']} | ${p.checks['duplicate']} | ${p.checks['corrupt']} | ${p.checks['order']} | ${p.checks['rolledBackLeak']} | ${p.caught} |`);
md.push('', `All planted faults caught on every engine: **${caught}**`);
if (bad.length) md.push('', 'PROBLEMS: ' + bad.join('; '));
writeFileSync(path.join(ROOT, 'results', 'verdicts.md'), md.join('\n') + '\n');
console.log(md.join('\n'));
if (!caught || bad.length) process.exit(1);
