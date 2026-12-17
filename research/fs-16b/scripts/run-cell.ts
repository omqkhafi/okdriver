// One recorded cell: formulation x size. Writes results/cells/<formulation>-<size>.json and results/trace/<formulation>-<size>.json.
// Changed from FS-16: formulations instead of variants; the run timeout comes from the rules (600 s) for measured, test and trace runs; the cell records
// the sha256 of its layer, builders and generator, whether the collapse check finished, and the largest expression outside call site 15.
import { mkdirSync, readFileSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import os from "node:os";
import { buildProgram, formulationSha, runTsc, rulesSha, tscSha, tscVersion, ROOT, TSC, WORK, type Formulation, type TscResult } from "./lib.ts";
import { analyzeTrace, type TraceSummary } from "./analyze-trace.ts";
import { CONFIGS, median, type Config, type Run } from "./apply-rules.ts";

const [formulation, sizeS] = process.argv.slice(2) as [Formulation, string]; const size = Number(sizeS);
const rules = JSON.parse(readFileSync(join(ROOT, "rules.json"), "utf8"));
const name = `${formulation}-${size}`; const b = buildProgram(formulation, size, name);
mkdirSync(join(ROOT, "results/cells"), { recursive: true }); mkdirSync(join(ROOT, "results/trace"), { recursive: true });
const startedAt = new Date().toISOString(); const log = (m: string) => { const l = `${new Date().toISOString()} ${name} ${m}\n`; process.stdout.write(l); appendFileSync(join(WORK, "run.log"), l) };
const toRun = (r: TscResult): Run => ({ wallMs: Math.round(r.wallMs), totalMs: Math.round(r.diag.totalMs), checkMs: Math.round(r.diag.checkMs), rssBytes: r.rssBytes, memUsedKB: r.diag.memUsedKB, types: r.diag.types, instantiations: r.diag.instantiations, exit: r.exit ?? -1 });
const base = ["-p", "tsconfig.json", "--extendedDiagnostics"];
const argsFor = (c: Config, extra: string[] = []) => [...base, ...(c.endsWith("single") ? ["--singleThreaded"] : []), ...extra];
const configs = {} as Record<Config, { runs: Run[]; timedOut: boolean; timedOutBecause?: string }>;
let finished = true; let measuredDiagnostics: { count: number; first: string[] } | undefined;

async function measure(c: Config) {
  const warm = c.startsWith("warm"); const out = { runs: [] as Run[], timedOut: false } as (typeof configs)[Config];
  const info = `.tsbuildinfo-${c}`;
  if (warm) { const prep = await runTsc(b.dir, argsFor(c, ["--incremental", "--tsBuildInfoFile", info]), 600); log(`${c} prep ${Math.round(prep.wallMs)} ms`) }
  let need: number = rules.measurement.repeats;
  for (let i = 0; i < need; i++) {
    if (warm) writeFileSync(join(b.dir, "calls.ts"), readFileSync(join(b.dir, "calls.ts"), "utf8").replace(/\n\/\/ edit \d+\n$/, "\n") + `\n// edit ${i}\n`);
    const r = await runTsc(b.dir, argsFor(c, warm ? ["--incremental", "--tsBuildInfoFile", info] : []), rules.measurement.runTimeoutSeconds);
    if (r.timedOut) { out.timedOut = true; (out as any).timedOutBecause = r.killedForMemory ? "memory cap" : "timeout"; log(`${c} run ${i} ${(out as any).timedOutBecause} after ${Math.round(r.wallMs)} ms, peak ${Math.round(r.rssBytes / 1e6)} MB`); break }
    if (r.diag.errors && !measuredDiagnostics) measuredDiagnostics = { count: r.diag.errors, first: r.out.split("\n").filter((l) => /error TS/.test(l)).slice(0, 3).map((l) => l.replace(/^.*[\\/]/, "").slice(0, 200)) };
    out.runs.push({ ...toRun(r), diagnostics: r.diag.errors }); log(`${c} run ${i} ${Math.round(r.wallMs)} ms, check ${Math.round(r.diag.checkMs)} ms, peak ${Math.round(r.rssBytes / 1e6)} MB`);
    if (i === 0 && r.wallMs > 60_000) need = rules.measurement.repeatsIfFirstRunOver60s;
  }
  if (warm) writeFileSync(join(b.dir, "calls.ts"), readFileSync(join(b.dir, "calls.ts"), "utf8").replace(/\n\/\/ edit \d+\n$/, "\n"));
  return out;
}

for (const c of CONFIGS) {
  if (!finished) { configs[c] = { runs: [], timedOut: true, timedOutBecause: "the first cold-default run of the cell did not finish" }; continue }
  configs[c] = await measure(c);
  if (c === "cold-default" && configs[c].timedOut) finished = false;
}
// collapse check: tests.ts in the same program as schema, api and call sites
const tt = await runTsc(b.dir, ["-p", "tsconfig.tests.json", "--extendedDiagnostics"], rules.measurement.runTimeoutSeconds);
const tests = { finished: !tt.timedOut, ok: !tt.timedOut && tt.exit === 0 && tt.diag.errors === 0, equalAssertions: b.assertions, negatives: b.negatives, diagnostics: tt.timedOut ? -1 : tt.diag.errors, checkMs: Math.round(tt.diag.checkMs), firstDiagnostic: tt.out.split("\n").find((l) => /error TS/.test(l))?.slice(0, 300) };
log(`tests ${JSON.stringify(tests)}`);
// trace runs
const traceRuns: number[] = [], traceRunsExcl15: number[] = []; let detail: TraceSummary | undefined; let traceFinished = true;
if (finished) for (let i = 0; i < rules.measurement.traceRuns.perCell; i++) {
  const dir = join(b.dir, `trace-${i}`); rmSync(dir, { recursive: true, force: true });
  const r = await runTsc(b.dir, [...base, "--generateTrace", dir], rules.measurement.runTimeoutSeconds);
  if (r.timedOut) { log(`trace run ${i} did not finish (${r.killedForMemory ? "memory cap" : "timeout"}, peak ${Math.round(r.rssBytes / 1e6)} MB)`); traceFinished = false; break }
  const s = await analyzeTrace(dir, readFileSync(join(b.dir, "calls.ts"), "utf8")); traceRuns.push(s.maxExprUs); traceRunsExcl15.push(s.maxExprUsExcl15); if (i === 0) detail = s;
  log(`trace run ${i}: largest checkExpression ${(s.maxExprUs / 1000).toFixed(1)} ms, outside site 15 ${(s.maxExprUsExcl15 / 1000).toFixed(1)} ms, site 15 ${(s.site15Us / 1000).toFixed(1)} ms`); rmSync(dir, { recursive: true, force: true });
}
const cell = {
  finished, traceFinished, rulesSha256: rulesSha(), formulationSha256: formulationSha(formulation), startedAt, finishedAt: new Date().toISOString(), formulation, size, callSites: b.callSites,
  compiler: { version: await tscVersion(), binarySha256: tscSha(), binary: "node_modules/@typescript/typescript-linux-x64/lib/tsc" },
  host: { cpus: os.cpus().length, cpuModel: os.cpus()[0]?.model, memBytes: os.totalmem(), kernel: os.release(), bun: Bun.version, node: process.version },
  schema: { ...b.stats, bytes: b.bytes },
  measuredDiagnostics, tests, configs, trace: { maxExprUs: traceRuns, maxExprUsExcl15: traceRunsExcl15 },
};
writeFileSync(join(ROOT, `results/cells/${name}.json`), JSON.stringify(cell, null, 1) + "\n");
if (detail) writeFileSync(join(ROOT, `results/trace/${name}.json`), JSON.stringify(detail, null, 1) + "\n");
log(`done finished=${finished}`);
