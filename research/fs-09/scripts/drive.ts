// One runtime, one pass: starts its service, loads the fixture, runs the correctness gate, then for each cell calibrates and takes interleaved series
// (series A in order, series B the same code in reverse order: the null twin). Writes results/<out> (aggregates and per-run values).
// Usage: node drive.ts <node24|bun|workerd> [--cells <regex>] [--runs 15] [--target 50] [--out <file>] [--smoke]
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fixtureJson, root, start, type Rt } from './lib/runtimes.ts';
import { median, nullGap } from './lib/stats.ts';

const args = process.argv.slice(2);
const rt = args[0] as Rt;
const opt = (k: string, d: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1]! : d; };
const cellRe = new RegExp(opt('--cells', '.'));
const RUNS = Number(opt('--runs', '15'));
const TARGET = Number(opt('--target', '50'));
const WARM = Number(opt('--warm', '2'));
const rulesPath = path.join(root, 'rules.json');
const rulesSha = createHash('sha256').update(fs.readFileSync(rulesPath)).digest('hex');
const r4 = (x: number) => Number(x.toPrecision(4));

interface GateImpl { name: string; backend: string; variant: string; status: string; detail: string; valuesChecked: number; valuesFailed: number; mutatedChecked: number; mutatedDiffer: number }
interface Prep { cell: string; rows: number; nonBench: number; planVsServer: string | null; impls: GateImpl[] }
interface Info { version: string; v8?: string | null; ua?: string; functionAtStart: boolean; canGenerateNow: boolean; cells: { id: string; impls: { name: string }[] }[] }

async function main() {
  const rules = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
  if (!args.includes('--smoke') && !fs.existsSync(path.join(root, 'results/rules.sha256'))) throw new Error('rules.json is not frozen (results/rules.sha256 missing): no measured run before the freeze');
  const srv = await start(rt);
  try {
    const info = await srv.call<Info>('/info');
    const wantCells = JSON.stringify(rules.cells.map((c: { id: string }) => c.id).sort());
    if (JSON.stringify(info.cells.map((c) => c.id).sort()) !== wantCells) throw new Error('cells in rules.json differ from the suite');
    const fx = fixtureJson();
    await srv.call('/load', fx.json);
    const info2 = await srv.call<Info & { rowsPerCall: number }>('/info');
    const out: Record<string, unknown> = {
      runtime: rt, version: info.version, v8: info.v8 ?? null, ua: info.ua ?? null, functionAtStart: info.functionAtStart, canGenerateInRequest: info.canGenerateNow,
      rulesSha, fixtureSha256: fx.sha256, rowsPerCall: info2.rowsPerCall, startedAt: new Date().toISOString(), params: { runs: RUNS, targetMs: TARGET, warmupRounds: WARM, cores: '2,3', driver: 'core 0' },
    };
    out['probes'] = await srv.call('/probes');
    out['crafted'] = await srv.call('/crafted');
    out['runtimePlan'] = await srv.call('/runtime-plan');
    if (!args.includes('--no-onetime')) out['oneTime'] = await srv.call('/one-time', { reps: 20 });
    const cellsOut: Record<string, unknown> = {};
    out['cells'] = cellsOut;
    const t00 = Date.now();
    for (const c of info.cells) {
      if (!cellRe.test(c.id)) continue;
      const prep = await srv.call<Prep>('/prep', { cell: c.id });
      const names = prep.impls.filter((i) => i.status === 'ok').map((i) => i.name);
      const state = new Map<string, { n: number; A: number[]; B: number[]; intMs: number; extMs: number }>();
      for (const nm of names) {
        let n = (await srv.call<{ n: number }>('/calibrate', { cell: c.id, impl: nm, targetMs: TARGET })).n;
        for (let i = 0; i < 3; i++) await srv.call('/run', { cell: c.id, impl: nm, n });
        n = (await srv.call<{ n: number }>('/calibrate', { cell: c.id, impl: nm, targetMs: TARGET })).n;
        state.set(nm, { n, A: [], B: [], intMs: 0, extMs: 0 });
      }
      const once = async (nm: string, series: 'A' | 'B' | null) => {
        const s = state.get(nm)!;
        const e0 = performance.now();
        const r = await srv.call<{ ms: number }>('/run', { cell: c.id, impl: nm, n: s.n });
        const e1 = performance.now();
        if (!series) return;
        s[series].push(r4((r.ms * 1e6) / (s.n * info2.rowsPerCall)));
        if (series === 'A') { s.intMs += r.ms; s.extMs += e1 - e0; }
      };
      for (let w = 0; w < WARM; w++) for (const nm of names) await once(nm, null);
      for (let r = 0; r < RUNS; r++) {
        for (const nm of names) await once(nm, 'A');
        for (const nm of [...names].reverse()) await once(nm, 'B');
      }
      const impls = prep.impls.map((i) => {
        const s = state.get(i.name);
        return { ...i, ...(s ? { n: s.n, A: s.A, B: s.B, medianA: median(s.A), medianB: median(s.B), nullGap: r4(nullGap(s.A, s.B)), timerRatio: r4(s.intMs / s.extMs) } : {}) };
      });
      cellsOut[c.id] = { rows: prep.rows, nonBench: prep.nonBench, planVsServer: prep.planVsServer, impls };
      console.log(`[${rt}] ${c.id} ${names.length} impls, ${((Date.now() - t00) / 1000).toFixed(0)} s`);
    }
    out['finishedAt'] = new Date().toISOString();
    const file = path.resolve(root, opt('--out', `results/run.${rt}.json`));
    fs.writeFileSync(file, JSON.stringify(out));
    console.log('wrote', file, fs.statSync(file).size, 'bytes');
  } finally { srv.stop(); }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
