// Apply the frozen rule to results/raw-*.jsonl. Writes results/summary.json and results/tables.md.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { frozenRules, ROOT } from "./frozen.ts";
import { bootstrap, combine, judge, median, nullHolds, type Interval, type Verdict } from "./stats.ts";

const { sha, rules } = frozenRules();
const RUNGS = ["1-direct", "2-wirecore", "3-transport", "4-coord-pool", "5-full"];
const RUNTIMES = ["bun", "node"];
const METRICS = ["wall", "cpu"] as const;
type Sample = { wall: number; cpu: number };
interface Line { runtime: string; rung: string; proc: number; scenario: number; pairs: { first: "A" | "B"; a: Sample; b: Sample }[] }
interface Cell extends Interval { runtime: string; rung: string; scenario: number; metric: string; pairs: number; directUs: number; rungUs: number; aFirst: number; bFirst: number; verdict: Verdict | "null-holds" | "null-fails" }

const cells: Cell[] = [];
for (const rt of RUNTIMES) {
  const lines = readFileSync(join(ROOT, `results/raw-${rt}.jsonl`), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Line);
  for (const rung of RUNGS) for (const scenario of [1, 2]) {
    const ls = lines.filter((l) => l.rung === rung && l.scenario === scenario);
    const all = ls.flatMap((l) => l.pairs);
    const want = rules.run.processesPerComparison * rules.run.pairsPerProcess;
    if (all.length !== want) throw new Error(`${rt} ${rung} s${scenario}: ${all.length} pairs, expected ${want}`);
    for (const metric of METRICS) {
      const i = bootstrap(ls.map((l) => l.pairs.map((p) => p.b[metric] / p.a[metric])), rules.interval.resamples, rules.interval.seed, rules.interval.level);
      const byFirst = (f: "A" | "B"): number => median(all.filter((p) => p.first === f).map((p) => p.b[metric] / p.a[metric]));
      cells.push({
        runtime: rt, rung, scenario, metric, ...i, pairs: all.length, directUs: median(all.map((p) => p.a[metric])), rungUs: median(all.map((p) => p.b[metric])),
        aFirst: byFirst("A"), bFirst: byFirst("B"),
        verdict: rung === "1-direct" ? (nullHolds(i, rules.rule) ? "null-holds" : "null-fails") : judge(i, rules.rule),
      });
    }
  }
}
const nullOk = Object.fromEntries(RUNTIMES.map((rt) => [rt, cells.filter((c) => c.runtime === rt && c.rung === "1-direct").every((c) => c.verdict === "null-holds")]));
const rungs = RUNGS.slice(1).map((rung) => {
  const of = (rt: string): Verdict => (nullOk[rt] ? combine(cells.filter((c) => c.runtime === rt && c.rung === rung).map((c) => c.verdict as Verdict)) : "inconclusive");
  const per = { bun: of("bun"), node: of("node") };
  return { rung, candidate: rules.candidates[rung] ?? null, ...per, both: combine([per.bun, per.node]) };
});
const cand = rungs.filter((r) => r.candidate !== null);
const outcome = !nullOk.bun || !nullOk.node || cand.some((r) => r.both === "inconclusive") ? "c" : cand.every((r) => r.both === "no-measurable-overhead") ? "a" : "b";
writeFileSync(join(ROOT, "results/summary.json"), JSON.stringify({ rulesSha256: sha, nullOk, rungs, outcome, cells }, null, 1) + "\n");

const f = (x: number, p = 3): string => x.toFixed(p);
const out = [`rules.json sha256 ${sha}`, `Outcome (${outcome}). Null check holds: bun ${nullOk.bun}, node ${nullOk.node}.`, ""];
for (const rt of RUNTIMES) for (const scenario of [1, 2]) {
  out.push(`### ${rt}, scenario ${scenario} (${scenario === 1 ? "1 caller, 1 connection" : "64 callers over 8 connections"})`, "");
  out.push("| comparison | metric | direct us/q | rung us/q | ratio | 95% CI | width | verdict |", "|---|---|---|---|---|---|---|---|");
  for (const c of cells.filter((c) => c.runtime === rt && c.scenario === scenario)) {
    out.push(`| ${c.rung === "1-direct" ? "A/A" : c.rung} | ${c.metric} | ${f(c.directUs, 1)} | ${f(c.rungUs, 1)} | ${f(c.median)} | ${f(c.lo)} to ${f(c.hi)} | ${f(c.hi - c.lo)} | ${c.verdict} |`);
  }
  out.push("");
}
out.push("### Rungs", "", "| rung | candidates | bun | node | both |", "|---|---|---|---|---|");
for (const r of rungs) out.push(`| ${r.rung} | ${r.candidate?.join(", ") ?? "none"} | ${r.bun} | ${r.node} | ${r.both} |`);
writeFileSync(join(ROOT, "results/tables.md"), out.join("\n") + "\n");
console.log(out.join("\n"));
