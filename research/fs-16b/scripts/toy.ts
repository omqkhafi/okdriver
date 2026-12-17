// The rule tried on a toy before any real result existed: synthetic cells in the real result schema, run through
// the real verdict function. Each scenario states the verdict it must get.
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { CONFIGS, ROOT, loadRules, verdict, type Calibration, type Cell, type Config, type Plants, type Run } from "./apply-rules.ts";

const { rules, sha } = loadRules();
const run = (wallMs: number, rss = 300_000_000, diagnostics = 0): Run => ({ wallMs, totalMs: wallMs, checkMs: wallMs * 0.8, rssBytes: rss, memUsedKB: 1, types: 1, instantiations: 1, exit: 0, diagnostics });
type Opt = { t?: number; rss?: number; tests?: Partial<Cell["tests"]>; sites?: number; hash?: string; start?: string; reps?: number; expr?: number; excl15?: number; timedOut?: Config; cfgT?: Partial<Record<Config, number>>; outlier?: boolean; dnf?: boolean; diag?: number; traceDnf?: boolean };
function cell(f: string, size: number, o: Opt = {}): Cell {
  const t = o.t ?? 2500;
  const configs = {} as Cell["configs"];
  for (const c of CONFIGS) {
    const w = o.cfgT?.[c] ?? t;
    const runs = Array.from({ length: o.reps ?? 7 }, (_, i) => run(o.outlier && i === 0 ? 30_000 : w, o.rss, o.diag));
    configs[c] = o.dnf ? { runs: [], timedOut: true } : { runs, timedOut: o.timedOut === c };
  }
  const expr = o.expr ?? 60_000, ex = o.excl15 ?? expr;
  return { finished: !o.dnf, ...(o.traceDnf ? { traceFinished: false } : {}), rulesSha256: o.hash ?? sha, startedAt: o.start ?? "2026-12-18T09:00:00Z", formulation: f, size, callSites: o.sites ?? 40,
    tests: { finished: true, ok: true, equalAssertions: 40, negatives: 25, diagnostics: 0, ...o.tests }, configs,
    trace: o.dnf || o.traceDnf ? { maxExprUs: [], maxExprUsExcl15: [] } : { maxExprUs: [expr, expr, expr], maxExprUsExcl15: [ex, ex, ex] } };
}
const good = (f: string, o5: Opt = {}, o10: Opt = {}) => [cell(f, 500, o5), cell(f, 1000, { t: (o5.t ?? 2500) * 2, ...o10 })];
const FAULTS = Array.from({ length: 11 }, (_, i) => `f${i}`);
const mkPlants = (ctl: Record<string, boolean> = { A: true, B: true, C: true }): Plants => ({ control: { passed: Object.values(ctl).every(Boolean), byFormulation: ctl }, results: FAULTS.flatMap((name) => ["A", "B", "C"].map((formulation) => ({ name, formulation, caught: true, namesAssertion: true }))) });
const plantsOk = mkPlants();
const cal: Calibration = { sleepSeconds: 1.003, touchedMiB: 300, readMiB: 318 };
/** Three formulations; `over` replaces the cells of the named ones. */
const set = (over: Record<string, any[]> = {}) => ["A", "B", "C"].flatMap((f) => over[f] ?? good(f));
const fail = (f: string) => good(f, { expr: 374_000 }, { expr: 800_000 });

const S: { name: string; expect: string; cells: Cell[]; plants?: Plants; cal?: Calibration }[] = [];
const add = (name: string, expect: string, cells: Cell[], plants: Plants | null = plantsOk, c: Calibration | null = cal) => S.push({ name, expect, cells, plants: plants ?? undefined, cal: c ?? undefined });

add("A, B and C pass every gate", "A or B passes every gate", set());
add("only A passes (B and C over the expression gate at 500 and 1000)", "A or B passes every gate", set({ B: fail("B"), C: fail("C") }));
add("only B passes", "A or B passes every gate", set({ A: fail("A"), C: fail("C") }));
add("only C passes", "only C passes every gate", set({ A: fail("A"), B: fail("B") }));
add("A exactly at 10.000 s, 2,000,000,000 bytes, ratio 3.0, expression 100 ms; B and C fail", "A or B passes every gate",
  set({ A: good("A", { t: 10_000, rss: 2_000_000_000, expr: 100_000 }, { t: 30_000, expr: 100_000 }), B: fail("B"), C: fail("C") }));
add("A at 100.001 ms at 500 tables, everything else within; B and C fail", "none passes", set({ A: good("A", { expr: 100_001 }), B: fail("B"), C: fail("C") }));
add("A within at 500 and 100.001 ms at 1000 tables; B and C fail", "none passes", set({ A: good("A", {}, { expr: 100_001 }), B: fail("B"), C: fail("C") }));
add("A 10.001 s at 500 tables; B and C fail", "none passes", set({ A: good("A", { t: 10_001 }, { t: 20_000 }), B: fail("B"), C: fail("C") }));
add("A 2,000,000,001 bytes; B and C fail", "none passes", set({ A: good("A", { rss: 2_000_000_001 }), B: fail("B"), C: fail("C") }));
add("A ratio 3.01 (time within); B and C fail", "none passes", set({ A: good("A", {}, { t: 7_525 }), B: fail("B"), C: fail("C") }));
add("A over in warm-single only; B and C fail", "none passes", set({ A: good("A", { cfgT: { "warm-single": 10_500 } }, { t: 5_000, cfgT: { "warm-single": 21_000 } }), B: fail("B"), C: fail("C") }));
add("one outlier run of 30 s among 7 runs of 2.5 s (median holds); B and C fail", "A or B passes every gate", set({ A: good("A", { outlier: true }), B: fail("B"), C: fail("C") }));
add("nobody passes, one formulation fails only the expression gate over site 15 (90 ms elsewhere)", "none passes every gate, one or more pass everything except site 15",
  set({ A: good("A", { expr: 330_000, excl15: 90_000 }, { expr: 700_000, excl15: 95_000 }), B: fail("B"), C: fail("C") }));
add("same, but 100.001 ms outside site 15 at 1000 tables", "none passes", set({ A: good("A", { expr: 330_000, excl15: 90_000 }, { expr: 700_000, excl15: 100_001 }), B: fail("B"), C: fail("C") }));
add("over site 15 only, but the time gate is over too", "none passes", set({ A: good("A", { expr: 330_000, excl15: 90_000, t: 12_000 }, { expr: 700_000, excl15: 95_000, t: 24_000 }), B: fail("B"), C: fail("C") }));
add("C is the one that fails only on site 15; A and B fail otherwise", "none passes every gate, one or more pass everything except site 15",
  set({ A: fail("A"), B: fail("B"), C: good("C", { expr: 330_000, excl15: 90_000 }, { expr: 700_000, excl15: 95_000 }) }));
add("A did not compile at 500 and 1000 (diagnostics in the measured program), B passes", "A or B passes every gate", set({ A: good("A", { diag: 3 }, { diag: 3 }) }));
add("A did not compile, B and C fail", "none passes", set({ A: good("A", { diag: 3 }, { diag: 3 }), B: fail("B"), C: fail("C") }));
add("A did not compile at 1000 only, fast; B and C fail", "none passes", set({ A: [cell("A", 500), cell("A", 1000, { diag: 11, t: 4000 })], B: fail("B"), C: fail("C") }));
add("A 1000-table cell did not finish, 500 cell within; B and C fail", "none passes", set({ A: [cell("A", 500), cell("A", 1000, { dnf: true })], B: fail("B"), C: fail("C") }));
add("A 1000-table cell did not finish, B passes", "A or B passes every gate", set({ A: [cell("A", 500), cell("A", 1000, { dnf: true })] }));
add("A 500-table cell did not finish (all four configs timed out), B and C pass", "A or B passes every gate", set({ A: [cell("A", 500, { dnf: true }), cell("A", 1000, { dnf: true })] }));
add("A 500-table cell did not finish and its fault runs did not finish either; B passes", "A or B passes every gate", set({ A: [cell("A", 500, { dnf: true }), cell("A", 1000, { dnf: true })] }), { ...plantsOk, results: plantsOk.results.map((p) => (p.formulation === "A" ? { ...p, finished: false, caught: false } : p)) });
add("everything did not finish", "none passes", ["A", "B", "C"].flatMap((f) => [cell(f, 500, { dnf: true }), cell(f, 1000, { dnf: true })]));
add("cell did not finish but one config is not marked timed out", "invalid", set({ A: [cell("A", 500), { ...cell("A", 1000, { dnf: true }), configs: { ...cell("A", 1000).configs } }] }));
add("B trace runs of the 1000 cell did not finish (memory cap), A passes", "A or B passes every gate", set({ B: [cell("B", 500), cell("B", 1000, { traceDnf: true })] }));
add("B trace runs of the 1000 cell did not finish, A and C fail", "none passes", set({ A: fail("A"), B: [cell("B", 500), cell("B", 1000, { traceDnf: true })], C: fail("C") }));
add("fast and collapsed: A tests fail, time 0.5 s, B passes", "A or B passes every gate", set({ A: good("A", { t: 500, tests: { ok: false, diagnostics: 7 } }) }), mkPlants({ A: false, B: true, C: true }));
add("fast and collapsed: every formulation's tests fail", "none passes", ["A", "B", "C"].flatMap((f) => good(f, { t: 500, tests: { ok: false, diagnostics: 7 } })), mkPlants({ A: false, B: false, C: false }));
add("collapse check finished but only 39 assertions (A), B passes", "A or B passes every gate", set({ A: good("A", { tests: { equalAssertions: 39 } }) }), mkPlants());
add("collapse check of A at 500 tables did not finish (600 s), B passes", "A or B passes every gate", set({ A: [cell("A", 500, { tests: { finished: false, ok: false, diagnostics: -1 } }), cell("A", 1000)] }));
add("only 24 negatives on every formulation", "none passes", ["A", "B", "C"].flatMap((f) => good(f, { tests: { negatives: 24 } })));
add("39 call sites", "invalid", set({ A: good("A", { sites: 39 }) }));
add("1000-table cell missing", "invalid", set({ A: [cell("A", 500)] }));
add("cell started before the rules were frozen", "invalid", set({ A: good("A", { start: "2026-12-17T22:00:00Z" }) }));
add("cell carries another rules hash", "invalid", set({ A: good("A", { hash: "0".repeat(64) }) }));
add("6 repeats instead of 7", "invalid", set({ A: good("A", { reps: 6 }) }));
add("planted fault not caught on A only, B passes", "A or B passes every gate", set(), { ...plantsOk, results: plantsOk.results.map((p) => (p.name === "f3" && p.formulation === "A" ? { ...p, caught: false } : p)) });
add("planted fault not caught on A only, A would pass, B and C fail", "none passes", set({ B: fail("B"), C: fail("C") }), { ...plantsOk, results: plantsOk.results.map((p) => (p.name === "f3" && p.formulation === "A" ? { ...p, caught: false } : p)) });
add("planted fault caught but not by name, on C only", "A or B passes every gate", set(), { ...plantsOk, results: plantsOk.results.map((p) => (p.name === "f5" && p.formulation === "C" ? { ...p, namesAssertion: false } : p)) });
add("planted fault run did not finish on B, A fails, C fails", "none passes", set({ A: fail("A"), C: fail("C") }), { ...plantsOk, results: plantsOk.results.map((p) => (p.name === "f2" && p.formulation === "B" ? { ...p, finished: false, caught: false } : p)) });
add("only 10 planted faults", "invalid", set(), { ...plantsOk, results: plantsOk.results.filter((p) => p.name !== "f10") });
add("planted control fails on A, A's own collapse check passes (disagree)", "invalid", set(), mkPlants({ A: false, B: true, C: true }));
add("planted control fails on A and A's collapse check fails too (agree: collapsed), B passes", "A or B passes every gate", set({ A: good("A", { tests: { ok: false, diagnostics: 4 } }) }), mkPlants({ A: false, B: true, C: true }));
add("no planted control for C", "invalid", set(), { ...plantsOk, control: { passed: true, byFormulation: { A: true, B: true } } });
add("calibration reads 2 s for a 1 s sleep", "invalid", set(), plantsOk, { ...cal, sleepSeconds: 2 });
add("calibration missing", "invalid", set(), plantsOk, null);
add("planted faults missing", "invalid", set(), null);

let bad = 0; const rows: any[] = [];
for (const s of S) {
  const v = verdict(rules, sha, s.cells, s.plants, s.cal);
  const ok = v.outcome === s.expect; if (!ok) bad++;
  rows.push({ scenario: s.name, expected: s.expect, got: v.outcome, statuses: v.formulations.map((x) => `${x.formulation}: ${x.status}`).join(", "), ok });
  console.log(ok ? "ok  " : "FAIL", s.name, "->", v.outcome, `[${v.formulations.map((x) => `${x.formulation} ${x.status}`).join(", ")}]`);
}
mkdirSync(join(ROOT, "results"), { recursive: true });
writeFileSync(join(ROOT, "results/toy.json"), JSON.stringify({ rulesSha256: sha, scenarios: rows }, null, 1) + "\n");
process.exit(bad ? 1 : 0);
