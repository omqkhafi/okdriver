// The rule tried on a toy before any real result existed: synthetic cells in the real result schema, run through
// the real verdict function. Each scenario states the verdict it must get.
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { CONFIGS, ROOT, loadRules, verdict, type Calibration, type Cell, type Config, type Plants, type Run } from "./apply-rules.ts";

const { rules, sha } = loadRules();
const run = (wallMs: number, rss = 1_000_000_000): Run => ({ wallMs, totalMs: wallMs, checkMs: wallMs * 0.8, rssBytes: rss, memUsedKB: 1, types: 1, instantiations: 1, exit: 0 });
type Opt = { t?: number; rss?: number; tests?: Partial<Cell["tests"]>; sites?: number; hash?: string; start?: string; reps?: number; trace?: number; timedOut?: Config; cfgT?: Partial<Record<Config, number>>; outlier?: boolean; dnf?: boolean };
function cell(variant: "inferred" | "generated", size: number, o: Opt = {}): Cell {
  const t = o.t ?? 4000;
  const configs = {} as Cell["configs"];
  for (const c of CONFIGS) {
    const w = o.cfgT?.[c] ?? t;
    const runs = Array.from({ length: o.reps ?? 7 }, (_, i) => run(o.outlier && i === 0 ? 30_000 : w, o.rss));
    configs[c] = o.dnf ? { runs: [], timedOut: true } : { runs, timedOut: o.timedOut === c };
  }
  return { finished: !o.dnf, rulesSha256: o.hash ?? sha, startedAt: o.start ?? "2026-12-02T16:00:00Z", variant, size, callSites: o.sites ?? 40,
    tests: { ok: true, equalAssertions: 40, negatives: 20, diagnostics: 0, ...o.tests }, configs, trace: { maxExprUs: [o.trace ?? 20_000, o.trace ?? 20_000, o.trace ?? 20_000] } };
}
const good = (v: "inferred" | "generated", o5: Opt = {}, o10: Opt = {}) => [cell(v, 500, o5), cell(v, 1000, { t: (o5.t ?? 4000) * 2, ...o10 })];
const names = Array.from({ length: 8 }, (_, i) => `f${i}`);
const plantsOk: Plants = { control: { passed: true }, results: names.flatMap((name) => ["inferred", "generated"].map((variant) => ({ name, variant, caught: true, namesAssertion: true }))) };
const cal: Calibration = { sleepSeconds: 1.003, touchedMiB: 300, readMiB: 318 };

const S: { name: string; expect: string; cells: Cell[]; plants?: Plants; cal?: Calibration }[] = [];
const add = (name: string, expect: string, cells: Cell[], plants: Plants | undefined = plantsOk, c: Calibration | null = cal) => S.push({ name, expect, cells, plants, cal: c ?? undefined });

add("both within budget", "inference stays", [...good("inferred"), ...good("generated")]);
add("inferred exactly at 10.000 s, 2,000,000,000 bytes, ratio 3.0, expression 100 ms", "inference stays",
  [...good("inferred", { t: 10_000, rss: 2_000_000_000, trace: 100_000 }, { t: 30_000, trace: 100_000 }), ...good("generated")]);
add("inferred 10.001 s, generated within", "generated types replace inference", [...good("inferred", { t: 10_001 }, { t: 20_000 }), ...good("generated")]);
add("inferred 2,000,000,001 bytes, generated within", "generated types replace inference", [...good("inferred", { rss: 2_000_000_001 }), ...good("generated")]);
add("inferred ratio 3.01 (time within), generated within", "generated types replace inference", [...good("inferred", { t: 4000 }, { t: 12_040 }), ...good("generated")]);
add("inferred one expression 100.001 ms, generated within", "generated types replace inference", [...good("inferred", { trace: 100_001 }), ...good("generated")]);
add("inferred over in warm-single only, generated within", "generated types replace inference", [...good("inferred", { cfgT: { "warm-single": 10_500 } }, { t: 20_000, cfgT: { "warm-single": 21_000 } }), ...good("generated")]);
add("inferred timeout in cold-single, generated within", "generated types replace inference", [...good("inferred", { timedOut: "cold-single" }), ...good("generated")]);
add("one outlier run of 30 s among 7 runs of 4 s (median holds)", "inference stays", [...good("inferred", { outlier: true }), ...good("generated")]);
add("both over budget", "rule triggered, remedy does not fit", [...good("inferred", { t: 12_000 }, { t: 24_000 }), ...good("generated", { rss: 3_000_000_000 })]);
add("inferred 1000-table cell did not finish, 500 cell over budget, generated within", "generated types replace inference", [cell("inferred", 500, { t: 40_000, rss: 6_500_000_000 }), cell("inferred", 1000, { dnf: true }), ...good("generated")]);
add("inferred 1000-table cell did not finish, 500 cell within budget (ratio fails)", "generated types replace inference", [cell("inferred", 500), cell("inferred", 1000, { dnf: true }), ...good("generated")]);
add("cell did not finish and both its 500 and 1000 cells say so, generated also over", "rule triggered, remedy does not fit", [cell("inferred", 500, { dnf: true }), cell("inferred", 1000, { dnf: true }), cell("generated", 500, { dnf: true }), cell("generated", 1000, { dnf: true })]);
add("cell did not finish but one config is not marked timed out", "invalid", [cell("inferred", 500), { ...cell("inferred", 1000, { dnf: true }), configs: { ...cell("inferred", 1000).configs } }, ...good("generated")]);
add("inferred 1000-table cell: compiler reports diagnostics in the measured program, 500 cell over budget", "invalid", [cell("inferred", 500, { t: 40_000 }), { ...cell("inferred", 1000, { t: 100_000, tests: { ok: false, diagnostics: 11 } }), configs: Object.fromEntries(CONFIGS.map((k) => [k, { runs: Array.from({ length: 3 }, () => ({ ...run(100_000), diagnostics: 11 })), timedOut: false }])) as Cell["configs"] }, ...good("generated")]);
add("trace runs of the generated 1000 cell did not finish", "invalid", [...good("inferred"), cell("generated", 500), { ...cell("generated", 1000), traceFinished: false }]);
add("fast and collapsed: inferred tests fail, time 0.5 s", "invalid", [...good("inferred", { t: 500, tests: { ok: false, diagnostics: 7 } }), ...good("generated")]);
add("collapse check passes but only 39 assertions", "invalid", [...good("inferred", { tests: { equalAssertions: 39 } }), ...good("generated")]);
add("collapse check passes but only 19 negatives", "invalid", [...good("inferred"), ...good("generated", { tests: { negatives: 19 } })]);
add("39 call sites", "invalid", [...good("inferred", { sites: 39 }), ...good("generated")]);
add("1000-table cell missing", "invalid", [cell("inferred", 500), ...good("generated")]);
add("cell started before the rules were frozen", "invalid", [...good("inferred", { start: "2026-12-02T14:00:00Z" }), ...good("generated")]);
add("cell carries another rules hash", "invalid", [...good("inferred", { hash: "0".repeat(64) }), ...good("generated")]);
add("6 repeats instead of 7", "invalid", [...good("inferred", { reps: 6 }), ...good("generated")]);
add("planted fault not caught", "invalid", [...good("inferred"), ...good("generated")], { ...plantsOk, results: plantsOk.results.map((p, i) => (i === 3 ? { ...p, caught: false } : p)) });
add("planted fault caught but not by name", "invalid", [...good("inferred"), ...good("generated")], { ...plantsOk, results: plantsOk.results.map((p, i) => (i === 5 ? { ...p, namesAssertion: false } : p)) });
add("only 7 planted faults", "invalid", [...good("inferred"), ...good("generated")], { ...plantsOk, results: plantsOk.results.filter((p) => p.name !== "f7") });
add("planted fault control fails", "invalid", [...good("inferred"), ...good("generated")], { ...plantsOk, control: { passed: false } });
add("calibration reads 2 s for a 1 s sleep", "invalid", [...good("inferred"), ...good("generated")], plantsOk, { ...cal, sleepSeconds: 2 });
add("calibration missing", "invalid", [...good("inferred"), ...good("generated")], plantsOk, null);

let bad = 0; const rows: any[] = [];
for (const s of S) {
  const v = verdict(rules, sha, s.cells, s.plants, s.cal);
  const ok = v.outcome === s.expect; if (!ok) bad++;
  rows.push({ scenario: s.name, expected: s.expect, got: v.outcome, ok });
  console.log(ok ? "ok  " : "FAIL", s.name, "->", v.outcome);
}
mkdirSync(join(ROOT, "results"), { recursive: true });
writeFileSync(join(ROOT, "results/toy.json"), JSON.stringify({ rulesSha256: sha, scenarios: rows }, null, 1) + "\n");
process.exit(bad ? 1 : 0);
