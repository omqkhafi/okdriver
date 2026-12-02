// Applies rules.json to the committed run files (main pass results/run.<runtime>.json, repeat pass results/repeat.<runtime>.json). The rule itself is in lib/rulelib.ts.
// Usage: node rule.ts > results/verdict.json
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ruleBackend, ruleFormat, type RunFile, type Strategy } from './lib/rulelib.ts';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rulesText = fs.readFileSync(path.join(root, 'rules.json'), 'utf8');
const rules = JSON.parse(rulesText) as { id: string; ship_runtimes: string[]; cells: { id: string; kind: string; control?: boolean }[] };
const frozen = fs.readFileSync(path.join(root, 'results/rules.sha256'), 'utf8').split(/\s+/)[0];
const sha = createHash('sha256').update(rulesText).digest('hex');
if (sha !== frozen) throw new Error('rules.json differs from the frozen hash');
const load = (prefix: string, rt: string): RunFile | undefined => { const f = path.join(root, 'results', `${prefix}.${rt}.json`); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : undefined; };
const main: Record<string, RunFile> = {}; const rep: Record<string, RunFile> = {};
for (const rt of rules.ship_runtimes) { const a = load('run', rt), b = load('repeat', rt); if (a) main[rt] = a; if (b) rep[rt] = b; }

const typeCells = rules.cells.filter((c) => c.kind === 'type');
const slim = (p: ReturnType<typeof ruleFormat>['perRuntime'][string]['pairs'][number]) => ({
  backend: p.backend, verdict: p.pair.verdict,
  main: p.pair.main && { binaryNs: p.pair.main.x, textNs: p.pair.main.y, gain: p.pair.main.gain, floor: p.pair.main.floor },
  repeat: p.pair.repeat && { binaryNs: p.pair.repeat.x, textNs: p.pair.repeat.y, gain: p.pair.repeat.gain, floor: p.pair.repeat.floor },
});
const R1: Record<string, unknown> = {};
let controlPairs = 0, controlStanding = 0;
for (const c of typeCells) {
  const r = ruleFormat(c.id, rules.ship_runtimes, main, rep);
  R1[c.id] = { offerBinary: r.offerBinary, control: !!c.control, perRuntime: Object.fromEntries(Object.entries(r.perRuntime).map(([rt, v]) => [rt, { cls: v.cls, pairs: v.pairs.map(slim) }])) };
  if (c.control) for (const v of Object.values(r.perRuntime)) for (const p of v.pairs) { controlPairs++; if (p.pair.verdict === 'X' || p.pair.verdict === 'Y') controlStanding++; }
}
const cellIds = rules.cells.map((c) => c.id);
const R2: Record<string, unknown> = {};
for (const rt of rules.ship_runtimes) {
  if (!main[rt] || !rep[rt]) { R2[rt] = 'no data'; continue; }
  R2[rt] = Object.fromEntries((['roadmap', 'aot', 'interp'] as Strategy[]).map((s) => [s, ruleBackend(rt, s, main[rt]!, rep[rt]!, cellIds)]));
}
console.log(JSON.stringify({
  rules: { id: rules.id, sha256: sha, frozenAt: fs.readFileSync(path.join(root, 'results/rules.frozen-at.txt'), 'utf8').trim() }, runtimes: rules.ship_runtimes,
  offerBinary: typeCells.filter((c) => (R1[c.id] as { offerBinary: boolean }).offerBinary && !c.control).map((c) => c.id),
  control: { cell: 'T-text', pairs: controlPairs, standing: controlStanding },
  R1, R2,
}));
