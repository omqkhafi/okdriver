// Supplementary, never gating: a differential check of what each formulation accepts and rejects, against the baseline (FS-16's generated
// formulation, whose where() and join() are written as conditional types over the schema and not as generated metadata).
// One probe file, byte for byte the same for every program: thousands of single statements, each a where() or join() call that is legal
// or not. Each program (baseline, A, B, C) type-checks it; the set of probe lines that get an error must be identical.
//   where:  every column of a sample of tables x the 9 operators x 4 values (the column's value, an array of it, null, a string)
//   update: the same on db.update(t).set({}).where(unqualified column, ...) for a smaller sample
//   join:   a sample of tables as scope x every column as left x adjacent and non-adjacent tables x 3 columns of the joined table as right
// The sample is a function of the model only. A line with an error in one program and none in another is a mismatch; the first ones are kept.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildModel, tsOf } from "./model.ts";
import { adjacency } from "./gen-schema.ts";
import { buildProgram, formulationSha, rulesSha, runTsc, ROOT, type Formulation } from "./lib.ts";

const ts = buildModel(500); const m = new Map(ts.map((t) => [t.name, t]));
const adj = adjacency(ts);
const sampleTables = ts.filter((t, i) => i < 14 || [60, 120, 250, 499].includes(i) || i % 11 === 0);
const OPS = ["=", "<>", ">", "<", ">=", "<=", "in", "like", "is"];
const lines: string[] = ['import { db } from "./builders";'];
for (const t of sampleTables) for (const c of t.cols) {
  const nn = tsOf(m, t, c, true).replace(/\bJsonValue\b/g, "J"); const q = `${t.name}.${c.name}`;
  for (const op of OPS) {
    lines.push(`db.select("${t.name}").where("${q}", "${op}", null as unknown as ${nn});`);
    lines.push(`db.select("${t.name}").where("${q}", "${op}", null as unknown as readonly (${nn})[]);`);
    lines.push(`db.select("${t.name}").where("${q}", "${op}", null);`);
    lines.push(`db.select("${t.name}").where("${q}", "${op}", "x");`);
  }
}
const nWhere = lines.length - 1;
for (const t of sampleTables.filter((_, i) => i % 3 === 0)) for (const c of t.cols) {
  const nn = tsOf(m, t, c, true).replace(/\bJsonValue\b/g, "J");
  for (const op of OPS) { lines.push(`db.update("${t.name}").set({}).where("${c.name}", "${op}", null as unknown as ${nn});`); lines.push(`db.update("${t.name}").set({}).where("${c.name}", "${op}", null);`); lines.push(`db.update("${t.name}").set({}).where("${c.name}", "${op}", null as unknown as readonly (${nn})[]);`) }
}
const nUpdate = lines.length - 1 - nWhere;
const names = ts.map((t) => t.name);
for (const t of sampleTables.filter((_, i) => i % 2 === 0)) {
  const a = [...adj.get(t.name)!]; const near = a.slice(0, 5); const far = [names[(names.indexOf(t.name) + 7) % names.length]!, "orgs", "tags"].filter((x) => !a.includes(x) && x !== t.name).slice(0, 2);
  for (const c of t.cols) for (const j of [...near, ...far]) {
    const jt = m.get(j)!; const rs = [jt.cols[0]!, jt.cols.find((x) => x.kind.k === "fk") ?? jt.cols[1]!, jt.cols.find((x) => x.kind.k === "text") ?? jt.cols.at(-1)!];
    for (const r of new Set(rs.map((x) => x.name))) lines.push(`db.select("${t.name}").join("${j}", "${t.name}.${c.name}", "${j}.${r}");`);
  }
}
const nJoin = lines.length - 1 - nWhere - nUpdate;
const probe = lines.join("\n") + "\n";

const startedAt = new Date().toISOString(); const sets: Record<string, Set<number>> = {}; const info: Record<string, any> = {};
for (const f of ["baseline", "A", "B", "C"] as Formulation[]) {
  const b = buildProgram(f, 500, `diff-${f}`); writeFileSync(join(b.dir, "calls.ts"), probe);
  const r = await runTsc(b.dir, ["-p", "tsconfig.json", "--extendedDiagnostics"], 600);
  const errs = new Set([...r.out.matchAll(/^(?:.*[\\/])?calls\.ts\((\d+),\d+\): error TS\d+/gm)].map((x) => Number(x[1])));
  sets[f] = errs; info[f] = { statements: lines.length - 1, linesWithError: errs.size, checkS: Math.round(r.diag.checkMs / 10) / 100, errorsOutsideProbe: r.diag.errors - [...r.out.matchAll(/calls\.ts\(\d+,\d+\): error/g)].length, timedOut: r.timedOut };
  console.log(f, JSON.stringify(info[f]));
}
const res: any[] = [];
for (const f of ["A", "B", "C"]) {
  const mism = [...new Set([...sets[f]!, ...sets.baseline!])].filter((l) => sets[f]!.has(l) !== sets.baseline!.has(l)).sort((a, b) => a - b);
  const kinds = { where: 0, update: 0, join: 0 }; for (const l of mism) { const i = l - 2; (i < nWhere ? kinds.where++ : i < nWhere + nUpdate ? kinds.update++ : kinds.join++) }
  res.push({ formulation: f, mismatches: mism.length, byKind: kinds, looser: mism.filter((l) => sets[f]!.has(l) === false).length, stricter: mism.filter((l) => sets[f]!.has(l)).length, first: mism.slice(0, 6).map((l) => ({ line: l, probe: lines[l - 1], baselineError: sets.baseline!.has(l), formulationError: sets[f]!.has(l) })) });
  console.log(f, JSON.stringify(res.at(-1)).slice(0, 600));
}
// Instrument demonstration: two deliberately looser formulations must produce mismatches.
const demos: any[] = [];
for (const [name, f, plant] of [
  ["A with like allowed on ordered columns", "A", { name: "d1", note: "", apply: (fl: Record<string, string>) => { const t = fl["schema.ts"]!; const a = t.indexOf("type Ord<V>"); const e = t.indexOf("\n", a); fl["schema.ts"] = t.slice(0, a) + t.slice(a, e).replace("like: never", "like: string") + t.slice(e) } }],
  ["B with the ON column of join() typed string", "B", { name: "d2", note: "", apply: (fl: Record<string, string>) => { fl["builders.ts"] = fl["builders.ts"]!.replace(/right: On\[L\]\[J\]/g, "right: string") } }],
] as [string, Formulation, any][]) {
  const b = buildProgram(f, 500, `diff-demo-${f}`, plant); writeFileSync(join(b.dir, "calls.ts"), probe);
  const r = await runTsc(b.dir, ["-p", "tsconfig.json", "--extendedDiagnostics"], 600);
  const errs = new Set([...r.out.matchAll(/^(?:.*[\\/])?calls\.ts\((\d+),\d+\): error TS\d+/gm)].map((x) => Number(x[1])));
  const mism = [...new Set([...errs, ...sets.baseline!])].filter((l) => errs.has(l) !== sets.baseline!.has(l));
  demos.push({ demo: name, mismatches: mism.length, acceptsWhatBaselineRejects: mism.filter((l) => !errs.has(l)).length }); console.log("demo", JSON.stringify(demos.at(-1)));
}
writeFileSync(join(ROOT, "results/differential.json"), JSON.stringify({ rulesSha256: rulesSha(), formulations: Object.fromEntries((["A", "B", "C"] as Formulation[]).map((v) => [v, formulationSha(v)])), startedAt, probe: { statements: lines.length - 1, where: nWhere, update: nUpdate, join: nJoin, tables: sampleTables.length, bytes: probe.length }, perProgram: info, results: res, demos }, null, 1) + "\n");
