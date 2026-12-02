// Counts per plan label from results/runs.jsonl: runs, runs that finished, delivery defects, retries, did-not-finish runs. bun scripts/summary.ts -> results/summary.json
import { readFileSync, writeFileSync } from 'node:fs';
import { fromArray } from './results.ts';

const ROOT = new URL('../', import.meta.url).pathname;
const runs = readFileSync(ROOT + 'results/runs.jsonl', 'utf8').split('\n').slice(1).filter(Boolean).map((l) => fromArray(JSON.parse(l)));
const by: Record<string, { runs: number; finished: number; defects: number; retried: number; dnf: number; overloaded: number }> = {};
for (const r of runs) { const e = (by[r.l] ??= { runs: 0, finished: 0, defects: 0, retried: 0, dnf: 0, overloaded: 0 }); e.runs++; if (!r.dnf) e.finished++; e.defects += r.def; if (r.att > 1) e.retried++; if (r.dnf) e.dnf++; if (r.ov) e.overloaded++; }
const total = Object.values(by).reduce((a, e) => ({ runs: a.runs + e.runs, finished: a.finished + e.finished, defects: a.defects + e.defects, retried: a.retried + e.retried, dnf: a.dnf + e.dnf, overloaded: a.overloaded + e.overloaded }), { runs: 0, finished: 0, defects: 0, retried: 0, dnf: 0, overloaded: 0 });
writeFileSync(ROOT + 'results/summary.json', JSON.stringify({ byLabel: by, total }, null, 1) + '\n');
console.log(JSON.stringify({ byLabel: by, total }));
