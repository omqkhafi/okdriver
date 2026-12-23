// Apply the frozen rule to results/raw-*.jsonl. Writes results/summary.json and results/tables.md.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { frozenRules, ROOT } from "./frozen.ts";
import { bootstrap, combine, judge, logWidth, median, nullHolds, type Interval, type Verdict } from "./stats.ts";

const { sha, rules } = frozenRules();
const RUNTIMES = ["bun", "node"] as const;
const METRICS = ["wall", "cpu"] as const;
type Sample = { wall: number; cpu: number };
interface Line { base: string; rung: string; scenario: number; pairs: { first: "A" | "B"; a: Sample; b: Sample }[] }
interface Cell extends Interval { set: string; step: string; runtime: string; scenario: number; metric: string; baseUs: number; rungUs: number; logWidth: number; aFirst: number; bFirst: number; verdict: Verdict | "null-holds" | "null-fails" }

const cells: Cell[] = [];
for (const set of ["before", "after", "full"] as const) for (const runtime of RUNTIMES) {
  const lines = readFileSync(join(ROOT, `results/raw-${set}-${runtime}.jsonl`), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Line);
  const comparisons: { step: string; pair: [string, string] }[] = set === "full"
    ? [{ step: "full-before", pair: rules.wholePath.before }, { step: "full-after", pair: rules.wholePath.after }]
    : [{ step: "A/A", pair: ["1-direct", "1-direct"] }, ...rules.steps.map((s) => ({ step: s.id, pair: s[set] }))];
  for (const { step, pair: [base, rung] } of comparisons) for (const scenario of [1, 2]) {
    const ls = lines.filter((l) => l.base === base && l.rung === rung && l.scenario === scenario);
    const all = ls.flatMap((l) => l.pairs);
    const want = rules.run.processesPerComparison * rules.run.pairsPerProcess;
    if (all.length !== want) throw new Error(`${set} ${runtime} ${step} s${scenario}: ${all.length} pairs, expected ${want}`);
    for (const metric of METRICS) {
      const i = bootstrap(ls.map((l) => l.pairs.map((p) => p.b[metric] / p.a[metric])), rules.interval.resamples, rules.interval.seed, rules.interval.level);
      const byFirst = (f: "A" | "B"): number => median(all.filter((p) => p.first === f).map((p) => p.b[metric] / p.a[metric]));
      cells.push({
        set, step, runtime, scenario, metric, ...i, logWidth: logWidth(i), baseUs: median(all.map((p) => p.a[metric])), rungUs: median(all.map((p) => p.b[metric])),
        aFirst: byFirst("A"), bFirst: byFirst("B"),
        verdict: step === "A/A" ? (nullHolds(i, rules.rule) ? "null-holds" : "null-fails") : judge(i, rules.rule),
      });
    }
  }
}
const nullOk = (set: string, rt: string): boolean => cells.filter((c) => c.set === set && c.runtime === rt && c.step === "A/A").every((c) => c.verdict === "null-holds");
const nulls = Object.fromEntries(["before", "after"].map((s) => [s, Object.fromEntries(RUNTIMES.map((rt) => [rt, nullOk(s, rt)]))]));
const stepVerdict = (set: "before" | "after", id: string, rt: string): Verdict =>
  nullOk(set, rt) ? combine(cells.filter((c) => c.set === set && c.runtime === rt && c.step === id).map((c) => c.verdict as Verdict)) : "inconclusive";
const steps = (["before", "after"] as const).flatMap((set) => rules.steps.map((s) => {
  const per = { bun: stepVerdict(set, s.id, "bun"), node: stepVerdict(set, s.id, "node") };
  return { set, step: s.id, contract: s.contract, ...per, both: combine([per.bun, per.node]) };
}));
const after = steps.filter((s) => s.set === "after");
const outcome = after.every((s) => s.both === "pass") ? "a" : after.some((s) => s.both === "measurable") ? "c" : "b";
writeFileSync(join(ROOT, "results/summary.json"), JSON.stringify({ rulesSha256: sha, nullOk: nulls, steps, outcome, cells }) + "\n");

const f = (x: number, p = 3): string => x.toFixed(p);
const out = [`rules.json sha256 ${sha}`, `Outcome (${outcome}). Null check holds: ${JSON.stringify(nulls)}.`, ""];
for (const set of ["before", "after", "full"]) for (const rt of RUNTIMES) for (const scenario of [1, 2]) {
  out.push(`### ${set}, ${rt}, ${scenario === 1 ? "1 caller, 1 connection" : "64 callers over 8 connections"}`, "");
  out.push("| comparison | metric | base us/q | rung us/q | ratio | 95% CI | log width | verdict |", "|---|---|---|---|---|---|---|---|");
  for (const c of cells.filter((c) => c.set === set && c.runtime === rt && c.scenario === scenario))
    out.push(`| ${c.step} | ${c.metric} | ${f(c.baseUs, 1)} | ${f(c.rungUs, 1)} | ${f(c.median)} | ${f(c.lo)} to ${f(c.hi)} | ${f(c.logWidth)} | ${c.verdict} |`);
  out.push("");
}
out.push("### Steps", "", "| set | step | contract | bun | node | both |", "|---|---|---|---|---|---|");
for (const s of steps) out.push(`| ${s.set} | ${s.step} | ${s.contract} | ${s.bun} | ${s.node} | ${s.both} |`);
writeFileSync(join(ROOT, "results/tables.md"), out.join("\n") + "\n");
console.log(out.join("\n"));
