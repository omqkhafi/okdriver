// Applies rules.json to cell files, planted-fault results and the calibration. The verdict function is
// the same one the toy test runs on synthetic results (scripts/toy.ts) and the real run applies to real ones.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";

export const ROOT = join(dirname(new URL(import.meta.url).pathname), "..");
export const CONFIGS = ["cold-default", "cold-single", "warm-default", "warm-single"] as const;
export type Config = (typeof CONFIGS)[number];

export interface Run { diagnostics?: number; wallMs: number; totalMs: number; checkMs: number; rssBytes: number; memUsedKB: number; types: number; instantiations: number; exit: number }
export interface Cell {
  traceFinished?: boolean; // false: a trace run timed out or was killed
  finished: boolean; // false: the first cold-default run timed out or was killed (rules amendment)
  rulesSha256: string; startedAt: string; variant: "inferred" | "generated"; size: number; callSites: number;
  tests: { ok: boolean; equalAssertions: number; negatives: number; diagnostics: number };
  configs: Record<Config, { runs: Run[]; timedOut: boolean }>;
  trace: { maxExprUs: number[] };
}
export interface Plant { name: string; variant: string; caught: boolean; namesAssertion: boolean }
export interface Plants { control: { passed: boolean }; results: Plant[] }
export interface Calibration { sleepSeconds: number; touchedMiB: number; readMiB: number }
export interface Rules { frozenAt: string; budget: any; measurement: any; collapseCheck: any; prototype: any }

export const sha256 = (b: string | Uint8Array) => createHash("sha256").update(b).digest("hex");
export const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const n = s.length; return n % 2 ? s[(n - 1) / 2]! : (s[n / 2 - 1]! + s[n / 2]!) / 2 };

export interface Gate { name: string; pass: boolean; detail: string }
export interface VariantVerdict { variant: string; valid: boolean; invalidReasons: string[]; gates: Gate[]; withinBudget: boolean | null }
export interface Verdict { outcome: string; variants: VariantVerdict[]; invalidReasons: string[] }

function cellInvalid(rules: Rules, rulesSha: string, c: Cell | undefined, variant: string, size: number): string[] {
  const r: string[] = []; const tag = `${variant}/${size}`;
  if (!c) return [`${tag}: cell missing`];
  if (c.rulesSha256 !== rulesSha) r.push(`${tag}: other rules hash`);
  if (Date.parse(c.startedAt) < Date.parse(rules.frozenAt)) r.push(`${tag}: started before the rules were frozen`);
  if (c.callSites !== rules.prototype.callSites) r.push(`${tag}: ${c.callSites} call sites, ${rules.prototype.callSites} required`);
  const min = rules.collapseCheck.minimum;
  if (!c.finished) {
    for (const cfg of CONFIGS) if (!c.configs[cfg]?.timedOut) r.push(`${tag}/${cfg}: cell did not finish but the config is not marked timed out`);
    return r;
  }
  const dg = Object.values(c.configs).flatMap((x) => x.runs).find((x) => (x.diagnostics ?? 0) > 0);
  if (dg) r.push(`${tag}: the measured program has ${dg.diagnostics} diagnostics (the compiler did not accept it)`);
  if (!c.tests.ok || c.tests.diagnostics !== 0) r.push(`${tag}: collapse check failed (${c.tests.diagnostics} diagnostics)`);
  if (c.tests.equalAssertions < min.equalAssertions) r.push(`${tag}: ${c.tests.equalAssertions} assertions, ${min.equalAssertions} required`);
  if (c.tests.negatives < min.negatives) r.push(`${tag}: ${c.tests.negatives} negatives, ${min.negatives} required`);
  for (const cfg of CONFIGS) {
    const x = c.configs[cfg]; if (!x) { r.push(`${tag}/${cfg}: missing`); continue }
    const need = x.runs[0] && x.runs[0].wallMs > 60_000 ? rules.measurement.repeatsIfFirstRunOver60s : rules.measurement.repeats;
    if (!x.timedOut && x.runs.length < need) r.push(`${tag}/${cfg}: ${x.runs.length} repeats, ${need} required`);
  }
  if (c.traceFinished === false) r.push(`${tag}: trace runs did not finish (expression gate not measured)`);
  else if (c.trace.maxExprUs.length < rules.measurement.traceRuns.perCell) r.push(`${tag}: ${c.trace.maxExprUs.length} trace runs, ${rules.measurement.traceRuns.perCell} required`);
  return r;
}

export function verdict(rules: Rules, rulesSha: string, cells: Cell[], plants: Plants | undefined, cal: Calibration | undefined): Verdict {
  const top: string[] = [];
  if (!cal || Math.abs(cal.sleepSeconds - 1) > 0.05 || cal.readMiB < cal.touchedMiB || cal.readMiB >= cal.touchedMiB + 100) top.push("calibration failed or missing");
  const pmin = rules.collapseCheck.plantedFaults.minimum;
  if (!plants) top.push("planted faults missing");
  else {
    if (!plants.control.passed) top.push("planted fault control did not pass");
    const names = new Set(plants.results.map((p) => p.name));
    if (names.size < pmin) top.push(`${names.size} planted faults, ${pmin} required`);
    for (const p of plants.results) if (!p.caught || !p.namesAssertion) top.push(`planted fault ${p.name} on ${p.variant} not caught by name`);
  }
  const maxB = rules.budget.at500.peakMemoryBytesMax, maxS = rules.budget.at500.typeCheckSecondsMax;
  const ratioMax = rules.budget.at1000.timeVersus500Max, exprUs = rules.budget.perExpression.milliseconds * 1000;
  const variants: VariantVerdict[] = [];
  for (const variant of rules.prototype.variants as string[]) {
    const c5 = cells.find((c) => c.variant === variant && c.size === 500), c10 = cells.find((c) => c.variant === variant && c.size === 1000);
    const inv = [...cellInvalid(rules, rulesSha, c5, variant, 500), ...cellInvalid(rules, rulesSha, c10, variant, 1000)];
    const gates: Gate[] = [];
    if (!inv.length && c5 && c10) {
      for (const cfg of CONFIGS) {
        const a = c5.configs[cfg], b = c10.configs[cfg];
        const t5 = a.timedOut ? Infinity : median(a.runs.map((r) => r.wallMs)) / 1000;
        const t10 = b.timedOut ? Infinity : median(b.runs.map((r) => r.wallMs)) / 1000;
        gates.push({ name: `time500 ${cfg}`, pass: t5 <= maxS, detail: a.timedOut ? "timed out or killed" : `${t5.toFixed(3)} s median (max ${maxS})` });
        const mem = a.timedOut ? Infinity : Math.max(...a.runs.map((r) => r.rssBytes));
        gates.push({ name: `memory500 ${cfg}`, pass: mem <= maxB, detail: a.timedOut ? "timed out or killed" : `${(mem / 1e6).toFixed(0)} MB highest (max ${maxB / 1e6})` });
        const ratio = t10 / t5;
        gates.push({ name: `ratio1000 ${cfg}`, pass: ratio <= ratioMax, detail: a.timedOut || b.timedOut ? "a cell timed out or was killed" : `${ratio.toFixed(3)}x (max ${ratioMax})` });
      }
      for (const [c, n] of [[c5, 500], [c10, 1000]] as const) {
        if (!c.finished) { gates.push({ name: `expression${n}`, pass: false, detail: "not measured: the cell did not finish" }); continue }
        const m = median(c.trace.maxExprUs);
        gates.push({ name: `expression${n}`, pass: m <= exprUs, detail: `${(m / 1000).toFixed(1)} ms median of largest (max ${exprUs / 1000}); largest overall ${(Math.max(...c.trace.maxExprUs) / 1000).toFixed(1)} ms` });
      }
    }
    variants.push({ variant, valid: !inv.length, invalidReasons: inv, gates, withinBudget: inv.length ? null : gates.every((g) => g.pass) });
  }
  const invalid = [...top, ...variants.flatMap((v) => v.invalidReasons)];
  let outcome: string;
  if (invalid.length) outcome = "invalid";
  else {
    const inf = variants.find((v) => v.variant === "inferred")!.withinBudget, gen = variants.find((v) => v.variant === "generated")!.withinBudget;
    outcome = inf ? "inference stays" : gen ? "generated types replace inference" : "rule triggered, remedy does not fit";
  }
  return { outcome, variants, invalidReasons: invalid };
}

/** NOT the frozen rule. A reading for the reader: only the gates that need the 500-table cell, evaluated on whatever 500-table cells are valid. */
export function reading500(rules: Rules, rulesSha: string, cells: Cell[]) {
  const maxS = rules.budget.at500.typeCheckSecondsMax, maxB = rules.budget.at500.peakMemoryBytesMax, exprUs = rules.budget.perExpression.milliseconds * 1000;
  const variants = (rules.prototype.variants as string[]).map((variant) => {
    const c = cells.find((x) => x.variant === variant && x.size === 500); const gates: Gate[] = [];
    const inv = cellInvalid(rules, rulesSha, c, variant, 500);
    if (!c || inv.length) return { variant, valid: false, invalidReasons: inv, gates, withinBudget: null as boolean | null };
    for (const cfg of CONFIGS) {
      const a = c.configs[cfg]; const t = a.timedOut ? Infinity : median(a.runs.map((r) => r.wallMs)) / 1000; const m = a.timedOut ? Infinity : Math.max(...a.runs.map((r) => r.rssBytes));
      gates.push({ name: `time500 ${cfg}`, pass: t <= maxS, detail: `${t.toFixed(3)} s` }, { name: `memory500 ${cfg}`, pass: m <= maxB, detail: `${(m / 1e6).toFixed(0)} MB` });
    }
    const e = median(c.trace.maxExprUs); gates.push({ name: "expression500", pass: e <= exprUs, detail: `${(e / 1000).toFixed(1)} ms` });
    return { variant, valid: true, invalidReasons: [] as string[], gates, withinBudget: gates.every((g) => g.pass) };
  });
  const inf = variants.find((v) => v.variant === "inferred")!, gen = variants.find((v) => v.variant === "generated")!;
  const outcome = !inf.valid || !gen.valid ? "invalid" : inf.withinBudget ? "inference stays" : gen.withinBudget ? "generated types replace inference" : "rule triggered, remedy does not fit";
  return { note: "not the frozen rule: the 1000-table gates (ratio, expression1000) are left out", outcome, variants };
}

export function loadRules() {
  const text = readFileSync(join(ROOT, "rules.json"), "utf8");
  return { rules: JSON.parse(text) as Rules, sha: sha256(text) };
}

if (import.meta.main) {
  const { rules, sha } = loadRules();
  const dir = join(ROOT, "results/cells");
  const cells = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as Cell);
  const read = <T>(f: string) => { try { return JSON.parse(readFileSync(join(ROOT, f), "utf8")) as T } catch { return undefined } };
  const v = verdict(rules, sha, cells, read<Plants>("results/plants.json"), read<Calibration>("results/calibration.json"));
  writeFileSync(join(ROOT, "results/verdict.json"), JSON.stringify({ ...v, reading500: reading500(rules, sha, cells) }, null, 1) + "\n");
  console.log(v.outcome);
  for (const x of v.variants) { console.log(x.variant, x.valid ? (x.withinBudget ? "within" : "OVER") : "invalid"); for (const g of x.gates) console.log(" ", g.pass ? "ok  " : "FAIL", g.name, g.detail); for (const r of x.invalidReasons) console.log("  !", r) }
  for (const r of v.invalidReasons.filter((r) => !r.includes("/"))) console.log("!", r);
  console.log("reading at 500 tables only (not the frozen rule):", reading500(rules, sha, cells).outcome);
}
