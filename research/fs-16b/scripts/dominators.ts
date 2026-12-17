// Where the time goes, one level down: the largest structuredTypeRelatedTo events of one trace of the measured program, grouped by the
// two types they relate, and the largest expressions with the source text they cover. Not a gated run; tracing overhead included.
//   bun scripts/dominators.ts <formulation> <size>     writes results/dominators-<formulation>-<size>.json
// Changed from FS-16: the relation lookup moved to analyze-trace.ts (relations); formulations instead of variants.
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { buildProgram, runTsc, ROOT, type Formulation } from "./lib.ts";
import { relations } from "./analyze-trace.ts";

const [f, sizeS] = process.argv.slice(2) as [Formulation, string]; const size = Number(sizeS);
const b = buildProgram(f, size, `dom-${f}-${size}`); const tdir = join(b.dir, "trace");
rmSync(tdir, { recursive: true, force: true });
await runTsc(b.dir, ["-p", "tsconfig.json", "--generateTrace", tdir], 300);
const trace = JSON.parse(readFileSync(join(tdir, "trace.json"), "utf8")) as any[];
const rel = await relations(tdir, 12);
const calls = readFileSync(join(b.dir, "calls.ts"), "utf8");
const exprs = trace.filter((e) => e.name === "checkExpression" && e.ph === "X" && e.args.path.endsWith("calls.ts")).sort((a: any, b: any) => b.dur - a.dur).slice(0, 8);
const out = {
  formulation: f, size, note: "dev trace run, tracing overhead included; durations in ms; the twelve largest structuredTypeRelatedTo events, grouped by the two types they relate",
  relatedTo: rel.top.map((x) => ({ ms: x.ms, events: x.events, source: x.source, target: x.target })), allRelations: rel.total,
  expressions: exprs.map((e: any) => ({ ms: Math.round(e.dur / 100) / 10, text: calls.slice(e.args.pos, e.args.end).replace(/\s+/g, " ").slice(0, 150) })),
};
writeFileSync(join(ROOT, `results/dominators-${f}-${size}.json`), JSON.stringify(out, null, 1) + "\n"); rmSync(tdir, { recursive: true, force: true });
console.log(JSON.stringify(out, null, 1).slice(0, 3500));
