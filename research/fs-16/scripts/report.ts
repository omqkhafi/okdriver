// Turns results/*.json into the tables of the README (results/tables.md, blocks named by <!-- BEGIN x --> markers),
// and, with --readme, splices them into README.md between the same markers.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIGS, ROOT, median, type Cell } from "./apply-rules.ts";

const rd = <T>(f: string): T | undefined => (existsSync(join(ROOT, f)) ? JSON.parse(readFileSync(join(ROOT, f), "utf8")) : undefined);
const cells = readdirSync(join(ROOT, "results/cells")).filter((f) => f.endsWith(".json")).map((f) => rd<any>(`results/cells/${f}`)) as any[];
const get = (v: string, s: number) => cells.find((c) => c.variant === v && c.size === s);
const verdict = rd<any>("results/verdict.json"), plants = rd<any>("results/plants.json"), toy = rd<any>("results/toy.json");
const blocks: Record<string, string> = {};
const s1 = (x: number) => (x / 1000).toFixed(2), mb = (x: number) => Math.round(x / 1e6).toLocaleString("en-US"), ms = (x: number) => (x / 1000).toFixed(1);
const N = (x: number) => x.toLocaleString("en-US");
const table = (head: string[], rows: (string | number)[][]) => [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");

// gates
if (verdict) {
  const rows: string[][] = [];
  for (const v of verdict.variants) for (const g of v.gates) rows.push([v.variant, g.name, g.pass ? "pass" : "**over**", g.detail]);
  for (const v of verdict.variants) for (const r of v.invalidReasons) rows.push([v.variant, "invalid", "-", r]);
  blocks.gates = `Outcome of the frozen rule: **${verdict.outcome}**.\n\n` + table(["variant", "gate", "result", "value"], rows);
}
// cells
{
  const rows: (string | number)[][] = [];
  for (const c of cells.sort((a, b) => a.variant.localeCompare(b.variant) || a.size - b.size)) for (const cfg of CONFIGS) {
    const x = c.configs[cfg];
    if (x.timedOut) { rows.push([c.variant, c.size, cfg, "timed out or killed", "-", "-", "-", "-", x.runs.length]); continue }
    const r = x.runs; rows.push([c.variant, c.size, cfg, s1(median(r.map((q: any) => q.wallMs))), s1(median(r.map((q: any) => q.checkMs))), mb(Math.max(...r.map((q: any) => q.rssBytes))), N(r[0].types), N(r[0].instantiations), r.length]);
  }
  blocks.cells = table(["variant", "tables", "config", "wall s (median)", "check s (median)", "peak MB (highest)", "Types", "Instantiations", "runs"], rows);
}
// runs spread
{
  const rows: (string | number)[][] = [];
  for (const c of cells.sort((a, b) => a.variant.localeCompare(b.variant) || a.size - b.size)) for (const cfg of CONFIGS) { const x = c.configs[cfg]; if (!x.timedOut) rows.push([c.variant, c.size, cfg, x.runs.map((q: any) => s1(q.wallMs)).join(" "), mb(Math.min(...x.runs.map((q: any) => q.rssBytes))) + " to " + mb(Math.max(...x.runs.map((q: any) => q.rssBytes)))]) }
  blocks.spread = table(["variant", "tables", "config", "wall s of each run", "peak MB, lowest to highest"], rows);
}
// expression gate and trace detail
{
  const rows: (string | number)[][] = [];
  for (const c of cells.sort((a, b) => a.variant.localeCompare(b.variant) || a.size - b.size)) {
    const t = rd<any>(`results/trace/${c.variant}-${c.size}.json`);
    if (!t) { rows.push([c.variant, c.size, "not measured (cell did not finish)", "-", "-", "-", "-"]); continue }
    rows.push([c.variant, c.size, c.trace.maxExprUs.map((u: number) => ms(u)).join(", "), ms(median(c.trace.maxExprUs)), ms(t.maxExprSelfUs ?? NaN), t.topSites[0] ? `${t.topSites[0].site} (${t.topSites[0].ms} ms)` : "-", Object.entries(t.events).map(([k, v]: any) => `${k} ${v.n}`).join(", ")]);
  }
  blocks.expression = table(["variant", "tables", "largest checkExpression per trace run, ms", "median ms (gate)", "largest self time, ms (reported)", "largest call site", "events in the trace (first run)"], rows);
}
// where time goes
{
  const rows: (string | number)[][] = []; const grp: (string | number)[][] = []; const fam: (string | number)[][] = [];
  const G: [string, number[]][] = [["select, one table (01-10, 21, 22)", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 21, 22]], ["select with joins (11-20, 23-25)", [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 23, 24, 25]], ["insert (26-33)", [26, 27, 28, 29, 30, 31, 32, 33]], ["update (34-38)", [34, 35, 36, 37, 38]], ["generic helpers (39, 40)", [39, 40]]];
  for (const c of cells.sort((a, b) => a.variant.localeCompare(b.variant) || a.size - b.size)) {
    const t = rd<any>(`results/trace/${c.variant}-${c.size}.json`); if (!t) continue;
    const f = t.checkSourceFileMs; rows.push([c.variant, c.size, ...["common.ts", "schema.ts", "layer.ts", "builders.ts", "calls.ts"].map((k) => N(f[k] ?? 0)), N(Math.round((t.events.structuredTypeRelatedTo?.totalMs ?? 0)))]);
    grp.push([c.variant, c.size, ...G.map(([, ids]) => N(Math.round(ids.reduce((a, i) => a + (t.sites[String(i).padStart(2, "0")] ?? 0), 0))))]);
    fam.push([c.variant, c.size, t.typesPerChecker.map(N).join(" + "), t.families.slice(0, 6).map((x: any) => `${x.family} ${N(x.n)}`).join("; ")]);
  }
  blocks.files = table(["variant", "tables", "common.ts", "schema.ts", "layer.ts", "builders.ts", "calls.ts", "structuredTypeRelatedTo, summed"], rows) + "\n\nMilliseconds of `checkSourceFile` per file in the first trace run (a file is checked by one checker; the checkers run in parallel); the last column sums the `structuredTypeRelatedTo` events, which nest inside the others.";
  blocks.groups = table(["variant", "tables", ...G.map(([n]) => n)], grp) + "\n\nMilliseconds, each call site counted by its largest `checkExpression` event, summed per group (first trace run).";
  blocks.families = table(["variant", "tables", "types per checker (first trace run)", "largest type families (count)"], fam);
}
// planted faults
if (plants) {
  const rows = plants.results.map((p: any) => [p.name, p.variant, p.caught ? "caught" : "**not caught**", p.first ?? "-", p.assertionsFailed, p.negativesUnused, p.inCalls + p.outside + p.otherInTests, s1(p.checkMs)]);
  blocks.plants = `Unplanted control: ${Object.entries(plants.control.byVariant).map(([k, v]) => `${k} ${v ? "passes" : "FAILS"}`).join(", ")}.\n\n` + table(["fault", "variant", "result", "first failing test", "assertions failed", "negatives unused", "other diagnostics", "check s"], rows) +
    (plants.weakDemo ? `\n\nInstrument demonstration, not a fault of the API: with the assertions weakened to mutual assignability, the \`${plants.weakDemo.fault}\` fault on the ${plants.weakDemo.variant} variant is **${plants.weakDemo.caught ? "caught" : "not caught"}** (${plants.weakDemo.errors} diagnostics).` : "");
}
// toy
if (toy) blocks.toy = table(["scenario", "expected", "got"], toy.scenarios.map((s: any) => [s.scenario, s.expected, s.ok ? s.got : `**${s.got}**`]));
// supplementary
for (const m of ["sweep", "naive", "remap", "beta"]) {
  const d = rd<any>(`results/supp-${m}.json`); if (!d) continue;
  const rows = d.rows.map((r: any) => { const ok = r.runs.filter((x: any) => !x.timedOut); return [r.variant, r.size, r.sites, r.runs.length, ok.length ? s1(median(ok.map((x: any) => x.wallMs))) : r.runs.at(-1).killedForMemory ? "killed at the memory cap" : "timed out", ok.length ? mb(Math.max(...ok.map((x: any) => x.rssMB * 1e6))) : "-", ok.length ? N(ok[0].types) : "-", ok.length ? N(ok[0].instantiations) : "-", ok.length ? ok[0].errors : "-", ok[0]?.first ?? ""] });
  blocks[`supp-${m}`] = (m === "beta" ? `Compiler: ${d.compiler}.\n\n` : "") + table(["variant", "tables", "call sites", "runs", "wall s (median)", "peak MB", "Types", "Instantiations", "diagnostics", "first diagnostic"], rows);
}
// ablation
{ const d = rd<any>("results/ablation.json"); if (d) blocks.ablation = table(["variant", "ablation", "largest checkExpression, ms (one traced run)", "largest call sites", "tests diagnostics", "unused negatives"], d.rows.map((r: any) => [r.variant, r.ablation, r.maxExprMs, r.topSites.map((x: any) => `${x.site} ${x.ms}`).join(", "), r.testsDiagnostics, r.unusedNegatives])) }
// dominators
for (const k of ["generated-500", "inferred-500"]) { const d = rd<any>(`results/dominators-${k}.json`); if (!d) continue; const agg = new Map<string, { n: number; ms: number }>(); for (const e of d.relatedTo) { const key = `${e.source} to ${e.target}`; const x = agg.get(key) ?? { n: 0, ms: 0 }; x.n++; x.ms += e.ms; agg.set(key, x) } blocks[`dom-${k}`] = table(["source type", "target type", "of the 12 largest events", "ms together"], [...agg].map(([key, v]) => { const [a, b] = key.split(" to "); return [`\`${a}\``.replace(/\|/g, "\\|"), `\`${b}\``, v.n, v.ms.toFixed(0)] })) }
// per-cell facts
{ const rows = cells.sort((a, b) => a.variant.localeCompare(b.variant) || a.size - b.size).map((c) => [c.variant, c.size, N(c.schema.columns), N(c.schema.foreignKeys), N(c.schema.bytes["schema.ts"]), c.finished ? "yes" : "no", c.tests.finished ? (c.tests.ok ? "pass" : "FAIL") : "did not finish", c.tests.finished ? s1(c.tests.checkMs) : "-"]); blocks.facts = table(["variant", "tables", "columns", "foreign keys", "schema.ts bytes", "cell finished", "collapse check", "tests program check s"], rows) }

const md = Object.entries(blocks).map(([k, v]) => `<!-- BEGIN ${k} -->\n${v}\n<!-- END ${k} -->`).join("\n\n") + "\n";
writeFileSync(join(ROOT, "results/tables.md"), md);
if (process.argv.includes("--readme")) {
  let r = readFileSync(join(ROOT, "README.md"), "utf8");
  for (const [k, v] of Object.entries(blocks)) r = r.replace(new RegExp(`<!-- BEGIN ${k} -->[\\s\\S]*?<!-- END ${k} -->`), () => `<!-- BEGIN ${k} -->\n${v}\n<!-- END ${k} -->`);
  writeFileSync(join(ROOT, "README.md"), r);
}
console.log(Object.keys(blocks).join(" "));
