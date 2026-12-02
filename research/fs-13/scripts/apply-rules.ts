// Applies a rules file to the committed result files and writes a verdict file. Reads nothing else.
// usage: node scripts/apply-rules.ts [--rules rules.json] [--bench results] [--out results/verdict.json]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verdict, type AllocFile, type BenchFile, type Correctness, type Rules } from './lib/verdict.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (n: string, d: string): string => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1]! : d; };
const rulesFile = arg('--rules', 'rules.json'), benchDir = arg('--bench', 'results'), outFile = arg('--out', 'results/verdict.json');
const rulesText = readFileSync(join(root, rulesFile), 'utf8');
const rules = JSON.parse(rulesText);
const sha = createHash('sha256').update(rulesText).digest('hex');
const read = (p: string): any => JSON.parse(readFileSync(join(root, p), 'utf8'));

// correctness: the conformance runs (every runtime that ran the corpus), the determinism check
const reasons: string[] = [];
const conf: Record<string, any> = {};
for (const rt of rules.correctness.runtimes as string[]) {
  const p = `results/conformance-${rt}.json`;
  if (!existsSync(join(root, p))) { reasons.push(`${p} missing`); continue; }
  const c = read(p); conf[rt] = c;
  for (const r of c.results) {
    if (rules.correctness.mustMatch.includes(r.core) && (r.total.mismatches !== 0 || r.signature !== r.oracleSignature)) reasons.push(`${rt}: ${r.core} has ${r.total.mismatches} mismatches`);
    if (rules.correctness.mustBeCaught.includes(r.core) && r.total.mismatches === 0) reasons.push(`${rt}: planted ${r.core} was not caught`);
    if (rules.correctness.plantsWithCorrectEvents.includes(r.core) && r.total.mismatches !== 0) reasons.push(`${rt}: ${r.core} should produce correct events`);
  }
  const have = new Set(c.results.map((r: any) => r.core));
  for (const k of [...rules.correctness.mustMatch, ...rules.correctness.mustBeCaught, ...rules.correctness.plantsWithCorrectEvents]) if (!have.has(k)) reasons.push(`${rt}: ${k} not run`);
  const first = c.results[0];
  for (const k of rules.correctness.requiredClasses as string[]) if (!first.classCovered[k]) reasons.push(`${rt}: boundary class ${k} not covered`);
  for (const [mode, n] of Object.entries(rules.correctness.minimumRuns as Record<string, number>)) if ((first.modes[mode]?.runs ?? 0) < n) reasons.push(`${rt}: mode ${mode} ran ${first.modes[mode]?.runs ?? 0} < ${n}`);
}
const det = existsSync(join(root, 'results/determinism.json')) ? read('results/determinism.json') : null;
if (!det || !det.ok) reasons.push('determinism check missing or failed');
const correctness: Correctness = { ok: reasons.length === 0, reasons };

const files: BenchFile[] = [];
for (const rt of rules.runtimes as string[]) { const p = `${benchDir}/bench-${rt}.json`; if (existsSync(join(root, p))) files.push(read(p)); }
const allocFiles: Record<string, AllocFile> = {};
if ((rules as Rules).supersedes) for (const rt of rules.allocation.runtimes as string[]) { const p = `${benchDir}/alloc-${rt}.json`; if (existsSync(join(root, p))) allocFiles[rt] = read(p); }
const v = verdict(rules as Rules, sha, files, correctness, allocFiles);
writeFileSync(join(root, outFile), JSON.stringify({ rulesFile, benchDir, rulesSha256: sha, appliedAt: new Date().toISOString(), correctness, ...v }, null, 1));
console.log(v.summary);
for (const [l, x] of Object.entries(v.levels)) console.log(l.padEnd(16), JSON.stringify(x.timing), 'alloc', x.allocation, x.adopted ? 'ADOPTED' : '');
