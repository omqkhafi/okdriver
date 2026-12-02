// Supplementary ablation, never gating: the operator-value check of where() (Ordered, string) is removed from the shared
// builders, to see how much of the largest expression it is. The tests are expected to fail on exactly the negatives it guards.
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { buildProgram, rulesSha, runTsc, ROOT, type Plant, type Variant } from "./lib.ts";
import { analyzeTrace } from "./analyze-trace.ts";

const sub = (f: Record<string, string>, find: string, repl: string) => { if (!f["builders.ts"]!.includes(find)) throw new Error("not found: " + find); f["builders.ts"] = f["builders.ts"]!.replace(find, repl) };
const ABL: Plant[] = [
  { name: "control", note: "unchanged", apply: () => {} },
  { name: "no-ordered-check", note: "ordering operators take NonNullable<V> without the extends [Ordered] test", apply: (f) => sub(f, "([NonNullable<V>] extends [Ordered] ? NonNullable<V> : never)", "NonNullable<V>") },
  { name: "no-ordered-no-like-check", note: "as above, and like takes string without the extends [string] test", apply: (f) => { sub(f, "([NonNullable<V>] extends [Ordered] ? NonNullable<V> : never)", "NonNullable<V>"); sub(f, "([NonNullable<V>] extends [string] ? string : never)", "string") } },
];
const rows: any[] = []; const startedAt = new Date().toISOString();
for (const v of ["generated", "inferred"] as Variant[]) for (const p of ABL) {
  const b = buildProgram(v, 500, `abl-${p.name}-${v}`, p); const tdir = join(b.dir, "trace");
  const t = await runTsc(b.dir, ["-p", "tsconfig.tests.json", "--extendedDiagnostics"], 600);
  const r = await runTsc(b.dir, ["-p", "tsconfig.json", "--extendedDiagnostics", "--generateTrace", tdir], 300);
  const s = await analyzeTrace(tdir, readFileSync(join(b.dir, "calls.ts"), "utf8")); rmSync(tdir, { recursive: true, force: true });
  const unused = [...t.out.matchAll(/tests\.ts\((\d+),\d+\): error TS2578/g)].length;
  rows.push({ variant: v, ablation: p.name, note: p.note, measuredErrors: r.diag.errors, testsDiagnostics: t.diag.errors, unusedNegatives: unused, testsCheckMs: Math.round(t.diag.checkMs), traceRunCheckMs: Math.round(r.diag.checkMs), maxExprMs: Math.round(s.maxExprUs / 100) / 10, topSites: s.topSites.slice(0, 3) });
  console.log(v, p.name, JSON.stringify(rows.at(-1)));
}
writeFileSync(join(ROOT, "results/ablation.json"), JSON.stringify({ rulesSha256: rulesSha(), startedAt, note: "one run each, tracing on for the measured program; not a gated run", rows }, null, 1) + "\n");
