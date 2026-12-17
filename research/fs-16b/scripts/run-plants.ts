// Runs the planted faults at 500 tables on formulations A, B and C, plus the unplanted control and one instrument-defect demonstration.
// Changed from FS-16: formulations instead of variants; a fault run that does not finish is recorded (finished: false) instead of throwing.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildProgram, formulationSha, rulesSha, runTsc, ROOT, type Plant as P, type Formulation } from "./lib.ts";
import { PLANTS, WEAK, combine } from "./plants.ts";

const startedAt = new Date().toISOString();
interface Diag { file: string; line: number; code: string }
function diags(out: string): Diag[] { return [...out.matchAll(/^(?:.*[\\/])?([\w.]+\.ts)\((\d+),\d+\): error (TS\d+)/gm)].map((m) => ({ file: m[1]!, line: Number(m[2]), code: m[3]! })) }
async function once(variant: Formulation, plant: P | undefined, name: string) {
  const b = buildProgram(variant, 500, name, plant);
  const r = await runTsc(b.dir, ["-p", "tsconfig.tests.json", "--extendedDiagnostics"], 600);
  const tests = readFileSync(join(b.dir, "tests.ts"), "utf8").split("\n"); const calls = readFileSync(join(b.dir, "calls.ts"), "utf8").split("\n");
  const ds = diags(r.out); const inTests = ds.filter((d) => d.file === "tests.ts"); const inCalls = ds.filter((d) => d.file === "calls.ts");
  const label = (d: Diag) => { const l = tests[d.line - 1] ?? ""; const a = l.match(/@assert (\d+)/); if (a) return `assert ${a[1]}`; if (/@ts-expect-error/.test(l)) return `negative: ${l.replace(/^\/\/ @ts-expect-error /, "").trim()}`; const p = tests[d.line - 2] ?? ""; return /@ts-expect-error/.test(p) ? `negative: ${p.replace(/^\/\/ @ts-expect-error /, "").trim()}` : `tests.ts:${d.line}` };
  const first = inTests[0] ? `${label(inTests[0])} (${inTests[0].code})` : undefined;
  return { finished: !r.timedOut, timedOut: r.timedOut, errors: r.diag.errors, caught: !r.timedOut && r.diag.errors > 0, namesAssertion: inTests.length > 0 && label(inTests[0]!).match(/^(assert|negative)/) != null,
    first, assertionsFailed: inTests.filter((d) => d.code === "TS2344").length, negativesUnused: inTests.filter((d) => d.code === "TS2578").length, otherInTests: inTests.filter((d) => d.code !== "TS2344" && d.code !== "TS2578").length,
    inCalls: inCalls.length, outside: ds.length - inTests.length - inCalls.length, checkMs: Math.round(r.diag.checkMs), wallMs: Math.round(r.wallMs) };
}
const results: any[] = []; const control: Record<string, boolean> = {};
for (const v of ["A", "B", "C"] as Formulation[]) {
  const c = await once(v, undefined, `plant-control-${v}`); control[v] = !c.timedOut && c.errors === 0; console.log("control", v, JSON.stringify(c));
  for (const p of PLANTS) { const r = await once(v, p, `plant-${p.name}-${v}`); results.push({ name: p.name, formulation: v, note: p.note, ...r }); console.log(p.name, v, r.caught, r.first, `check ${r.checkMs} ms`) }
}
const w = await once("A", combine(PLANTS.find((p) => p.name === "json-any")!, WEAK), "plant-weak-json-any-A");
const weakDemo = { fault: "json-any", formulation: "A", assertions: "mutual assignability instead of identity", caught: w.caught, errors: w.errors, first: w.first };
console.log("weak", JSON.stringify(weakDemo));
writeFileSync(join(ROOT, "results/plants.json"), JSON.stringify({ rulesSha256: rulesSha(), formulations: Object.fromEntries((["A", "B", "C"] as Formulation[]).map((v) => [v, formulationSha(v)])), startedAt, control: { passed: Object.values(control).every(Boolean), byFormulation: control }, results, weakDemo }, null, 1) + "\n");
