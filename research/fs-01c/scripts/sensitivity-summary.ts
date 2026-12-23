// Median and bootstrap interval per cell of results/sensitivity-*.jsonl. No verdict.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./frozen.ts";
import { bootstrap, median } from "./stats.ts";

type S = { wall: number; cpu: number };
const out = ["Diagnosis, not part of the frozen rule. 4 processes of 8 pairs a cell.", "", "| kind | runtime | comparison | callers | metric | base us/q | rung us/q | ratio | 95% CI |", "|---|---|---|---|---|---|---|---|---|"];
for (const rt of ["bun", "node"]) {
  const lines = readFileSync(join(ROOT, `results/sensitivity-${rt}.jsonl`), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { kind: string; base: string; rung: string; scenario: number; pairs: { a: S; b: S }[] });
  for (const key of new Set(lines.map((l) => `${l.kind} ${l.base} ${l.rung} ${l.scenario}`))) {
    const ls = lines.filter((l) => `${l.kind} ${l.base} ${l.rung} ${l.scenario}` === key);
    const { kind, base, rung, scenario } = ls[0]!;
    for (const m of ["wall", "cpu"] as const) {
      const i = bootstrap(ls.map((l) => l.pairs.map((p) => p.b[m] / p.a[m])), 10000, 20261223);
      const all = ls.flatMap((l) => l.pairs);
      out.push(`| ${kind} | ${rt} | ${base} to ${rung} | ${scenario === 1 ? 1 : 64} | ${m} | ${median(all.map((p) => p.a[m])).toFixed(1)} | ${median(all.map((p) => p.b[m])).toFixed(1)} | ${i.median.toFixed(3)} | ${i.lo.toFixed(3)} to ${i.hi.toFixed(3)} |`);
    }
  }
}
writeFileSync(join(ROOT, "results/sensitivity.md"), out.join("\n") + "\n");
console.log(out.join("\n"));
