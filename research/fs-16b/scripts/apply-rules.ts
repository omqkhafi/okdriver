// Applies rules.json to cell files, planted-fault results and the calibration. The verdict function is
// the same one the toy test runs on synthetic results (scripts/toy.ts) and the real run applies to real ones.
// Changed from FS-16: formulations A, B, C instead of two variants; named statuses (did not compile, collapsed,
// unverified, did not finish); the readings that exclude call site 15; the outcomes of the FS-16b rule.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";

export const ROOT = join(dirname(new URL(import.meta.url).pathname), "..");
export const CONFIGS = ["cold-default", "cold-single", "warm-default", "warm-single"] as const;
export type Config = (typeof CONFIGS)[number];

export interface Run { diagnostics?: number; wallMs: number; totalMs: number; checkMs: number; rssBytes: number; memUsedKB: number; types: number; instantiations: number; exit: number }
export interface Cell {
  traceFinished?: boolean; // false: a trace run timed out or was killed
  finished: boolean; // false: the first cold-default run timed out or was killed
  rulesSha256: string; startedAt: string; formulation: string; size: number; callSites: number;
  tests: { finished?: boolean; ok: boolean; equalAssertions: number; negatives: number; diagnostics: number };
  configs: Record<Config, { runs: Run[]; timedOut: boolean }>;
  trace: { maxExprUs: number[]; maxExprUsExcl15?: number[] };
}
export interface Plant { name: string; formulation: string; caught: boolean; namesAssertion: boolean; finished?: boolean }
export interface Plants { control: { passed: boolean; byFormulation: Record<string, boolean> }; results: Plant[] }
export interface Calibration { sleepSeconds: number; touchedMiB: number; readMiB: number }
export interface Rules { frozenAt: string; budget: any; measurement: any; collapseCheck: any; prototype: any; formulations: { gating: string[] } }

export const sha256 = (b: string | Uint8Array) => createHash("sha256").update(b).digest("hex");
export const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const n = s.length; return n % 2 ? s[(n - 1) / 2]! : (s[n / 2 - 1]! + s[n / 2]!) / 2 };

export interface Gate { name: string; pass: boolean; detail: string }
export type Status = "invalid" | "did not compile" | "collapsed" | "unverified" | "did not finish" | "fails gates" | "passes";
export interface FormulationVerdict { formulation: string; status: Status; reasons: string[]; gates: Gate[]; allButSite15: boolean; excluding15: Gate[] }
export interface Verdict { outcome: string; formulations: FormulationVerdict[]; invalidReasons: string[]; passing: string[]; allButSite15: string[] }

/** Instrument defects of one cell. Empty: the cell may be used. */
function cellInvalid(rules: Rules, rulesSha: string, c: Cell | undefined, f: string, size: number): string[] {
  const r: string[] = []; const tag = `${f}/${size}`;
  if (!c) return [`${tag}: cell missing`];
  if (c.rulesSha256 !== rulesSha) r.push(`${tag}: other rules hash`);
  if (Date.parse(c.startedAt) < Date.parse(rules.frozenAt)) r.push(`${tag}: started before the rules were frozen`);
  if (c.callSites !== rules.prototype.callSites) r.push(`${tag}: ${c.callSites} call sites, ${rules.prototype.callSites} required`);
  if (!c.finished) {
    for (const cfg of CONFIGS) if (!c.configs[cfg]?.timedOut) r.push(`${tag}/${cfg}: cell did not finish but the config is not marked timed out`);
    return r;
  }
  for (const cfg of CONFIGS) {
    const x = c.configs[cfg]; if (!x) { r.push(`${tag}/${cfg}: missing`); continue }
    const need = x.runs[0] && x.runs[0].wallMs > 60_000 ? rules.measurement.repeatsIfFirstRunOver60s : rules.measurement.repeats;
    if (!x.timedOut && x.runs.length < need) r.push(`${tag}/${cfg}: ${x.runs.length} repeats, ${need} required`);
  }
  if (c.traceFinished !== false && c.trace.maxExprUs.length < rules.measurement.traceRuns.perCell) r.push(`${tag}: ${c.trace.maxExprUs.length} trace runs, ${rules.measurement.traceRuns.perCell} required`);
  return r;
}

const hasDiagnostics = (c: Cell | undefined) => !!c && c.finished && Object.values(c.configs).some((x) => x.runs.some((r) => (r.diagnostics ?? 0) > 0));

export function verdict(rules: Rules, rulesSha: string, cells: Cell[], plants: Plants | undefined, cal: Calibration | undefined): Verdict {
  const top: string[] = [];
  if (!cal || Math.abs(cal.sleepSeconds - 1) > 0.05 || cal.readMiB < cal.touchedMiB || cal.readMiB >= cal.touchedMiB + 100) top.push("calibration failed or missing");
  const pmin = rules.collapseCheck.plantedFaults.minimum;
  if (!plants) top.push("planted faults missing");
  else { const names = new Set(plants.results.map((p) => p.name)); if (names.size < pmin) top.push(`${names.size} planted faults, ${pmin} required`) }
  const maxB = rules.budget.at500.peakMemoryBytesMax, maxS = rules.budget.at500.typeCheckSecondsMax;
  const ratioMax = rules.budget.at1000.timeVersus500Max, exprUs = rules.budget.perExpression.milliseconds * 1000;
  const min = rules.collapseCheck.minimum;
  const out: FormulationVerdict[] = [];
  for (const f of rules.formulations.gating) {
    const c5 = cells.find((c) => c.formulation === f && c.size === 500), c10 = cells.find((c) => c.formulation === f && c.size === 1000);
    const inv = [...cellInvalid(rules, rulesSha, c5, f, 500), ...cellInvalid(rules, rulesSha, c10, f, 1000)];
    const myPlants = plants?.results.filter((p) => p.formulation === f) ?? [];
    const c5ok = !!c5 && c5.finished && c5.tests.ok && c5.tests.diagnostics === 0;
    if (plants && plants.control.byFormulation[f] === undefined) inv.push(`${f}: no planted control`);
    else if (plants && c5 && c5.finished && c5.tests.finished !== false && plants.control.byFormulation[f] !== c5ok) inv.push(`${f}: the planted control (${plants.control.byFormulation[f]}) disagrees with the cell's collapse check (${c5ok})`);
    const reasons: string[] = []; const gates: Gate[] = []; const ex: Gate[] = []; let status: Status;
    if (inv.length) { out.push({ formulation: f, status: "invalid", reasons: inv, gates, allButSite15: false, excluding15: ex }); continue }
    const cs = [c5!, c10!];
    if (cs.some(hasDiagnostics)) {
      status = "did not compile";
      for (const c of cs) { const d = Object.values(c.configs).flatMap((x) => x.runs).find((r) => (r.diagnostics ?? 0) > 0); if (d) reasons.push(`${f}/${c.size}: the measured program has ${d.diagnostics} diagnostics`) }
    } else if (cs.some((c) => c.finished && (c.tests.finished !== false) && (!c.tests.ok || c.tests.diagnostics !== 0 || c.tests.equalAssertions < min.equalAssertions || c.tests.negatives < min.negatives))) {
      status = "collapsed";
      for (const c of cs) if (c.finished && c.tests.finished !== false && (!c.tests.ok || c.tests.diagnostics !== 0)) reasons.push(`${f}/${c.size}: collapse check reports ${c.tests.diagnostics} diagnostics`);
      for (const c of cs) if (c.finished && c.tests.finished !== false && c.tests.ok) { if (c.tests.equalAssertions < min.equalAssertions) reasons.push(`${f}/${c.size}: ${c.tests.equalAssertions} assertions, ${min.equalAssertions} required`); if (c.tests.negatives < min.negatives) reasons.push(`${f}/${c.size}: ${c.tests.negatives} negatives, ${min.negatives} required`) }
    } else if (cs.some((c) => c.finished && c.tests.finished === false) || (c5!.finished && (!plants || myPlants.length < pmin || myPlants.some((p) => p.finished === false || !p.caught || !p.namesAssertion)))) {
      status = "unverified";
      for (const c of cs) if (c.finished && c.tests.finished === false) reasons.push(`${f}/${c.size}: the collapse check did not finish`);
      if (!plants || myPlants.length < pmin) reasons.push(`${f}: ${myPlants.length} planted faults run, ${pmin} required`);
      for (const p of myPlants) if (p.finished === false) reasons.push(`${f}: planted fault ${p.name} did not finish`); else if (!p.caught || !p.namesAssertion) reasons.push(`${f}: planted fault ${p.name} ${p.caught ? "caught but not by name" : "not caught"}`);
    } else {
      for (const cfg of CONFIGS) {
        const a = c5!.configs[cfg], b = c10!.configs[cfg];
        const t5 = a.timedOut ? Infinity : median(a.runs.map((r) => r.wallMs)) / 1000, t10 = b.timedOut ? Infinity : median(b.runs.map((r) => r.wallMs)) / 1000;
        gates.push({ name: `time500 ${cfg}`, pass: t5 <= maxS, detail: a.timedOut ? "did not finish" : `${t5.toFixed(3)} s median (max ${maxS})` });
        const mem = a.timedOut ? Infinity : Math.max(...a.runs.map((r) => r.rssBytes));
        gates.push({ name: `memory500 ${cfg}`, pass: mem <= maxB, detail: a.timedOut ? "did not finish" : `${(mem / 1e6).toFixed(0)} MB highest (max ${maxB / 1e6})` });
        const ratio = t10 / t5;
        gates.push({ name: `ratio1000 ${cfg}`, pass: ratio <= ratioMax, detail: a.timedOut || b.timedOut ? "a cell did not finish" : `${ratio.toFixed(3)}x (max ${ratioMax})` });
      }
      for (const [c, n] of [[c5!, 500], [c10!, 1000]] as const) {
        if (!c.finished || c.traceFinished === false) { gates.push({ name: `expression${n}`, pass: false, detail: "did not finish (not measured)" }); ex.push({ name: `expression${n} excluding site 15`, pass: false, detail: "did not finish (not measured)" }); continue }
        const m = median(c.trace.maxExprUs);
        gates.push({ name: `expression${n}`, pass: m <= exprUs, detail: `${(m / 1000).toFixed(1)} ms median of largest (max ${exprUs / 1000}); largest overall ${(Math.max(...c.trace.maxExprUs) / 1000).toFixed(1)} ms` });
        const e = c.trace.maxExprUsExcl15 ? median(c.trace.maxExprUsExcl15) : Infinity;
        ex.push({ name: `expression${n} excluding site 15`, pass: e <= exprUs, detail: c.trace.maxExprUsExcl15 ? `${(e / 1000).toFixed(1)} ms median of largest outside site 15` : "not recorded" });
      }
      if (cs.some((c) => !c.finished)) { status = "did not finish"; for (const c of cs) if (!c.finished) reasons.push(`${f}/${c.size}: the first cold-default run did not finish`) }
      else if (gates.every((g) => g.pass)) status = "passes";
      else status = "fails gates";
      if (status === "fails gates" && cs.some((c) => c.traceFinished === false)) reasons.push(`${f}: a trace run did not finish`);
    }
    const failing = gates.filter((g) => !g.pass);
    const allBut15 = status === "fails gates" && failing.length > 0 && failing.every((g) => g.name === "expression500" || g.name === "expression1000") && ex.every((g) => g.pass);
    out.push({ formulation: f, status, reasons, gates, allButSite15: allBut15, excluding15: ex });
  }
  const invalid = [...top, ...out.flatMap((v) => (v.status === "invalid" ? v.reasons : []))];
  const passing = out.filter((v) => v.status === "passes").map((v) => v.formulation);
  const butFifteen = out.filter((v) => v.allButSite15).map((v) => v.formulation);
  let outcome: string;
  if (invalid.length) outcome = "invalid";
  else if (passing.some((f) => f !== "C")) outcome = "A or B passes every gate";
  else if (passing.includes("C")) outcome = "only C passes every gate";
  else if (butFifteen.length) outcome = "none passes every gate, one or more pass everything except site 15";
  else outcome = "none passes";
  return { outcome, formulations: out, invalidReasons: invalid, passing, allButSite15: butFifteen };
}

export function loadRules() {
  const text = readFileSync(join(ROOT, "rules.json"), "utf8");
  return { rules: JSON.parse(text) as Rules, sha: sha256(text) };
}

if (import.meta.main) {
  const { rules, sha } = loadRules();
  const dir = join(ROOT, "results/cells");
  const gating = new Set(rules.formulations.gating);
  const cells = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as Cell).filter((c) => gating.has(c.formulation));
  const read = <T>(f: string) => { try { return JSON.parse(readFileSync(join(ROOT, f), "utf8")) as T } catch { return undefined } };
  const v = verdict(rules, sha, cells, read<Plants>("results/plants.json"), read<Calibration>("results/calibration.json"));
  writeFileSync(join(ROOT, "results/verdict.json"), JSON.stringify(v, null, 1) + "\n");
  console.log(v.outcome);
  for (const x of v.formulations) { console.log(x.formulation, x.status); for (const g of x.gates) console.log(" ", g.pass ? "ok  " : "FAIL", g.name, g.detail); for (const g of x.excluding15) console.log("  (", g.pass ? "ok" : "over", g.name, g.detail, ")"); for (const r of x.reasons) console.log("  !", r) }
  for (const r of v.invalidReasons.filter((r) => !r.includes("/"))) console.log("!", r);
}
