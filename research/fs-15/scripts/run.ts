// The differential runner.
//   bun scripts/run.ts up <engine>                     start a fresh server
//   bun scripts/run.ts set <engine> <repeats> <label>  run the full set `repeats` times, write results/<label>.json
//   bun scripts/run.ts cold <engine> <starts> <label>  fresh server, one full set, `starts` times
import { writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { compareAll, formatDifference, type Result } from './lib/canon.ts';
import { CORPUS, type Engine } from './corpus.ts';
import { openOracles } from './oracles/index.ts';
import { up, down, isServer } from './lib/env.ts';

export interface SetResult { results: Map<string, Record<string, Result>>; errors: string[]; ms: number; oracles: string[] }

export async function fullSet(engine: Engine): Promise<SetResult> {
  const t0 = performance.now();
  const oracles = await openOracles(engine);
  const results = new Map<string, Record<string, Result>>();
  const errors: string[] = [];
  for (const s of CORPUS[engine]) {
    const r: Record<string, Result> = {};
    for (const o of oracles) {
      try { r[o.name] = await o.run(s); } catch (e: any) { errors.push(`${s.id}: ${o.name}: ${String(e.message ?? e).slice(0, 200)}`); }
    }
    results.set(s.id, r);
  }
  for (const o of oracles) await o.close().catch((e) => errors.push(`close ${o.name}: ${e.message}`));
  return { results, errors, ms: performance.now() - t0, oracles: oracles.map((o) => o.name) };
}

const hash = (r: Result | undefined) => createHash('sha256').update(JSON.stringify(r ?? null)).digest('hex').slice(0, 16);

export function summarise(engine: Engine, sets: SetResult[]) {
  const differences = new Map<string, number>();
  const firstHash = new Map<string, string>();
  const unstable: string[] = [];
  const errors: string[] = [];
  let flakyRuns = 0;
  const perRun = sets.map((set, n) => {
    let bad = set.errors.length > 0;
    errors.push(...set.errors.map((e) => `run ${n}: ${e}`));
    let diffs = 0;
    for (const s of CORPUS[engine]) {
      const r = set.results.get(s.id)!;
      for (const o of set.oracles) {
        const key = `${s.id} ${o}`, h = hash(r[o]);
        if (!firstHash.has(key)) firstHash.set(key, h);
        else if (firstHash.get(key) !== h) { unstable.push(`run ${n}: ${key}`); bad = true; }
      }
      for (const d of compareAll(s.id, r, s.limits)) { const f = formatDifference(d); differences.set(f, (differences.get(f) ?? 0) + 1); diffs++; }
    }
    if (bad) flakyRuns++;
    return { ms: Math.round(set.ms), differences: diffs, errors: set.errors.length };
  });
  let cells = 0, rows = 0;
  for (const r of sets[0]!.results.values()) {
    const one = Object.values(r)[0];
    if (one?.kind === 'rows') { rows += one.rows.length; cells += one.rows.length * one.columns.length; }
  }
  const sorted = perRun.map((p) => p.ms).sort((a, b) => a - b);
  const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
  return {
    engine, runs: sets.length, oracles: sets[0]!.oracles, statements: CORPUS[engine].length, rowsPerOracle: rows, cellsPerOracle: cells,
    runMs: { min: sorted[0]!, median: q(0.5), p95: q(0.95), max: sorted.at(-1)! },
    flakyRuns, unstableResults: unstable.slice(0, 50), harnessErrors: errors.slice(0, 50),
    differences: [...differences].map(([text, runs]) => ({ text, runs })).slice(0, 200),
    perRun,
  };
}

export function save(label: string, data: unknown) {
  const dir = new URL('../results/', import.meta.url).pathname;
  mkdirSync(dir, { recursive: true });
  writeFileSync(dir + label + '.json', JSON.stringify(data) + '\n');
}

if (import.meta.main) {
  const [cmd, engine, nS, label] = process.argv.slice(2) as [string, Engine, string, string];
  if (cmd === 'up' && isServer(engine)) console.log(`up ${engine} ${Math.round(await up(engine))} ms`);
  else {
    const sets: SetResult[] = [], startup: number[] = [];
    for (let i = 0; i < Number(nS); i++) {
      if (cmd === 'cold' && isServer(engine)) startup.push(Math.round(await up(engine)));
      sets.push(await fullSet(engine));
    }
    if (cmd === 'cold' && isServer(engine)) await down(engine);
    const s = summarise(engine, sets);
    save(label, { ...s, ...(startup.length ? { startupMs: startup } : {}) });
    console.log(JSON.stringify({ ...s, perRun: undefined, differences: s.differences.slice(0, 40), startup }, null, 1));
    // The gate: any difference, unstable result or harness error fails the command. Nothing is retried.
    process.exit(s.differences.length || s.flakyRuns ? 1 : 0);
  }
}
