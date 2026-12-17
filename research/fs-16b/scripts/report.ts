// Turns results/*.json into the tables of the README (results/tables.md, blocks named by <!-- BEGIN x --> markers),
// and, with --readme, splices them into README.md between the same markers.
// Changed from FS-16: formulations instead of variants; blocks for the site-15 breakdown, the differential check and the steady-state rows.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIGS, ROOT, median } from "./apply-rules.ts";

const rd = <T>(f: string): T | undefined => (existsSync(join(ROOT, f)) ? JSON.parse(readFileSync(join(ROOT, f), "utf8")) : undefined);
const ORDER = ["baseline", "A", "B", "C"];
const cells = (readdirSync(join(ROOT, "results/cells")).filter((f) => f.endsWith(".json")).map((f) => rd<any>(`results/cells/${f}`)) as any[]).sort((a, b) => ORDER.indexOf(a.formulation) - ORDER.indexOf(b.formulation) || a.size - b.size);
const verdict = rd<any>("results/verdict.json"), plants = rd<any>("results/plants.json"), toy = rd<any>("results/toy.json");
const blocks: Record<string, string> = {};
const s1 = (x: number) => (x / 1000).toFixed(2), mb = (x: number) => Math.round(x / 1e6).toLocaleString("en-US"), ms = (x: number) => (x / 1000).toFixed(1);
const N = (x: number) => x.toLocaleString("en-US");
const esc = (s: string) => s.replace(/\|/g, "\\|");
const table = (head: string[], rows: (string | number)[][]) => [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");

if (verdict) {
  const rows: string[][] = [];
  for (const v of verdict.formulations) { rows.push([v.formulation, "**status**", v.status, v.reasons.join("; ") || "-"]); for (const g of v.gates) rows.push([v.formulation, g.name, g.pass ? "pass" : "**over**", g.detail]); for (const g of v.excluding15) rows.push([v.formulation, `(reading) ${g.name}`, g.pass ? "within" : "over", g.detail]) }
  blocks.gates = `Outcome of the frozen rule: **${verdict.outcome}**. Passing: ${verdict.passing.join(", ") || "none"}. All but site 15: ${verdict.allButSite15.join(", ") || "none"}.\n\n` + table(["formulation", "gate", "result", "value"], rows);
  blocks.statuses = table(["formulation", "status", "gates over"], verdict.formulations.map((v: any) => [v.formulation, v.status, v.gates.filter((g: any) => !g.pass).map((g: any) => g.name).join(", ") || "none"]));
}
{
  const rows: (string | number)[][] = [];
  for (const c of cells) for (const cfg of CONFIGS) {
    const x = c.configs[cfg];
    if (x.timedOut) { rows.push([c.formulation, c.size, cfg, "did not finish", "-", "-", "-", "-", x.runs.length]); continue }
    const r = x.runs; rows.push([c.formulation, c.size, cfg, s1(median(r.map((q: any) => q.wallMs))), s1(median(r.map((q: any) => q.checkMs))), mb(Math.max(...r.map((q: any) => q.rssBytes))), N(r[0].types), N(r[0].instantiations), r.length]);
  }
  blocks.cells = table(["formulation", "tables", "config", "wall s (median)", "check s (median)", "peak MB (highest)", "Types", "Instantiations", "runs"], rows);
}
{
  const rows: (string | number)[][] = [];
  for (const c of cells) for (const cfg of CONFIGS) { const x = c.configs[cfg]; if (!x.timedOut) rows.push([c.formulation, c.size, cfg, x.runs.map((q: any) => s1(q.wallMs)).join(" "), mb(Math.min(...x.runs.map((q: any) => q.rssBytes))) + " to " + mb(Math.max(...x.runs.map((q: any) => q.rssBytes)))]) }
  blocks.spread = table(["formulation", "tables", "config", "wall s of each run", "peak MB, lowest to highest"], rows);
}
{
  const rows: (string | number)[][] = [];
  for (const c of cells) {
    const t = rd<any>(`results/trace/${c.formulation}-${c.size}.json`);
    if (!t) { rows.push([c.formulation, c.size, "not measured", "-", "-", "-", "-", "-"]); continue }
    const top = t.topSites.slice(0, 4).map((x: any) => `${x.site} ${x.ms}`).join(", ");
    rows.push([c.formulation, c.size, c.trace.maxExprUs.map((u: number) => ms(u)).join(", "), ms(median(c.trace.maxExprUs)), (c.trace.maxExprUsExcl15 ?? []).map((u: number) => ms(u)).join(", "), ms(t.site15Us ?? NaN), top, Object.entries(t.events).map(([k, v]: any) => `${k} ${v.n}`).join(", ")]);
  }
  blocks.expression = table(["formulation", "tables", "largest checkExpression per trace run, ms", "median ms (gate)", "largest outside site 15 per run, ms (reading)", "site 15, ms (first run)", "largest call sites, ms (first run)", "events in the trace (first run)"], rows);
}
{
  const rows: (string | number)[][] = [];
  for (const c of cells) { const t = rd<any>(`results/trace/${c.formulation}-${c.size}.json`); if (!t) continue; const f = t.checkSourceFileMs; rows.push([c.formulation, c.size, ...["schema.ts", "layer.ts", "builders.ts", "calls.ts"].map((k) => N(f[k] ?? 0)), N(Math.round(t.events.structuredTypeRelatedTo?.totalMs ?? 0)), t.typesPerChecker.map(N).join(" + ")]) }
  blocks.files = table(["formulation", "tables", "schema.ts", "layer.ts", "builders.ts", "calls.ts", "structuredTypeRelatedTo, summed", "types per checker"], rows) + "\n\nMilliseconds of `checkSourceFile` per file in the first trace run (a file is checked by one checker; the checkers run in parallel); the last two columns are the summed `structuredTypeRelatedTo` events, which nest inside the others, and the types each checker created.";
  blocks.facts = table(["formulation", "tables", "columns", "foreign keys", "schema.ts bytes", "cell finished", "collapse check", "tests program check s"], cells.map((c) => [c.formulation, c.size, N(c.schema.columns), N(c.schema.foreignKeys), N(c.schema.bytes["schema.ts"]), c.finished ? "yes" : "no", c.tests.finished === false ? "did not finish" : c.tests.ok ? "pass" : `fail (${c.tests.diagnostics})`, c.tests.checkMs ? s1(c.tests.checkMs) : "-"]));
}
if (toy) blocks.toy = table(["scenario", "expected", "got"], toy.scenarios.map((s: any) => [esc(s.scenario), s.expected, s.ok ? s.got : `**${s.got}**`]));
if (plants) {
  const rows = plants.results.map((p: any) => [p.name, p.formulation, p.caught ? "caught" : "**not caught**", p.first ?? "-", p.assertionsFailed, p.negativesUnused, p.inCalls + p.outside + p.otherInTests, s1(p.checkMs)]);
  blocks.plants = `Unplanted control: ${Object.entries(plants.control.byFormulation).map(([k, v]) => `${k} ${v ? "passes" : "FAILS"}`).join(", ")}.\n\n` + table(["fault", "formulation", "result", "first failing test", "assertions failed", "negatives unused", "other diagnostics", "check s"], rows) +
    (plants.weakDemo ? `\n\nInstrument demonstration, not a fault of the API: with the assertions weakened to mutual assignability, the \`${plants.weakDemo.fault}\` fault on formulation ${plants.weakDemo.formulation} is **${plants.weakDemo.caught ? "caught" : "not caught"}** (${plants.weakDemo.errors} diagnostics).` : "");
}
// site 15 breakdown
for (const f of ["A", "B"]) {
  const d = rd<any>(`results/site15-${f}.json`); if (!d) continue; const out: string[] = [];
  for (const [size, v] of Object.entries<any>(d.sizes)) {
    const rows = v.steps.map((s: any, i: number) => [s.step, s.errors ? `${s.errors} errors` : s.checkMs, s.largestExprMs, i > 0 && i < 5 ? (s.largestExprMs - v.steps[i - 1].largestExprMs).toFixed(1) : "-", N(s.relatedTo.n) + " / " + N(s.relatedTo.ms), s.dominant.slice(0, 2).map((x: any) => `\`${esc(x.source.slice(0, 48))}\` to \`${esc(x.target.slice(0, 40))}\` (${x.events}x, ${x.ms} ms)`).join("; ")]);
    out.push(`**${f}, ${size} tables**\n\n` + table(["prefix (own program, cold)", "check ms", "largest expression ms", "step ms", "relations: events / ms", "dominant relations"], rows));
    const ch = v.chainOfSite15.filter((c: any) => /\.(join|columns|where|rows)\(/.test(c.tail.slice(-45)) || c.selfMs > 5).filter((c: any) => c.selfMs > 0.5);
    out.push(`Self time of each call of the full site 15 (${f}, ${size} tables): ` + ch.map((c: any) => `\`${esc(c.tail.replace(/^.*?\.(join|columns|where|rows|leftJoin)\(/, ".$1(").slice(0, 38))}…\` ${c.selfMs} ms`).join("; "));
  }
  blocks[`site15-${f}`] = out.join("\n\n");
}
// dominators
for (const f of ORDER) for (const size of [500, 1000]) {
  const d = rd<any>(`results/dominators-${f}-${size}.json`); if (!d) continue;
  blocks[`dom-${f}-${size}`] = table(["source type", "target type", "events", "ms together"], d.relatedTo.map((e: any) => [`\`${esc(e.source)}\``, `\`${esc(e.target)}\``, e.events, e.ms])) + `\n\nAll \`structuredTypeRelatedTo\` events of that run: ${N(d.allRelations.n)}, ${N(d.allRelations.ms)} ms.`;
}
{ // differential
  const d = rd<any>("results/differential.json"); if (d) blocks.differential = `Probe: ${N(d.probe.statements)} statements (${N(d.probe.where)} \`where\`, ${N(d.probe.update)} \`update().where\`, ${N(d.probe.join)} \`join\`), ${d.probe.tables} tables sampled, ${N(d.probe.bytes)} bytes.\n\n` + table(["program", "statements", "probe lines with an error", "check s"], Object.entries<any>(d.perProgram).map(([k, v]) => [k, N(v.statements), N(v.linesWithError), v.checkS])) + "\n\n" + table(["formulation", "lines that differ from the baseline", "of which where / update / join", "accepts what baseline rejects", "rejects what baseline accepts"], d.results.map((r: any) => [r.formulation, r.mismatches, `${r.byKind.where} / ${r.byKind.update} / ${r.byKind.join}`, r.looser, r.stricter])) + (d.demos ? "\n\nInstrument demonstration (a deliberately looser formulation must differ): " + d.demos.map((x: any) => `${x.demo}: ${x.mismatches} lines differ (${x.acceptsWhatBaselineRejects} accept what the baseline rejects)`).join("; ") + "." : "") + (d.results.some((r: any) => r.mismatches) ? "\n\nFirst differing lines:\n\n" + d.results.filter((r: any) => r.mismatches).map((r: any) => `- ${r.formulation}: ` + r.first.map((x: any) => `\`${esc(x.probe)}\` (baseline ${x.baselineError ? "error" : "accepts"}, ${r.formulation} ${x.formulationError ? "error" : "accepts"})`).join("; ")).join("\n") : "") }
{ // supplementary
  const s = rd<any>("results/supp.json");
  if (s) {
    blocks["supp-2000"] = `Compiler: ${s.compiler}.\n\n` + table(["formulation", "tables", "schema.ts bytes", "runs", "wall s (median)", "peak MB", "Types", "Instantiations", "diagnostics"], s.size2000.map((r: any) => { const ok = r.runs.filter((x: any) => !x.timedOut); return [r.formulation, r.size, N(r.schemaBytes), r.runs.length, ok.length ? s1(median(ok.map((x: any) => x.wallMs))) : r.runs.at(-1).killedForMemory ? "killed at the memory cap" : "timed out", ok.length ? mb(Math.max(...ok.map((x: any) => x.rssMB * 1e6))) : "-", ok.length ? N(ok[0].types) : "-", ok.length ? N(ok[0].instantiations) : "-", ok.length ? ok[0].errors : "-"] }));
    blocks.steady = table(["formulation", "tables", "first copy: largest expression ms", "second copy: largest expression ms", "first copy: largest sites", "second copy: largest sites"], s.steady.map((r: any) => r.timedOut ? [r.formulation, r.size, "did not finish", "-", "-", "-"] : [r.formulation, r.size, r.firstCopyMaxMs, r.secondCopyMaxMs, r.firstTop.map((x: any) => `${x.site} ${x.ms}`).join(", "), r.secondTop.map((x: any) => `${x.site} ${x.ms}`).join(", ")]));
  }
}
const md = Object.entries(blocks).map(([k, v]) => `<!-- BEGIN ${k} -->\n${v}\n<!-- END ${k} -->`).join("\n\n") + "\n";
writeFileSync(join(ROOT, "results/tables.md"), md);
if (process.argv.includes("--readme")) {
  let r = readFileSync(join(ROOT, "README.md"), "utf8");
  for (const [k, v] of Object.entries(blocks)) r = r.replace(new RegExp(`<!-- BEGIN ${k} -->[\\s\\S]*?<!-- END ${k} -->`), () => `<!-- BEGIN ${k} -->\n${v}\n<!-- END ${k} -->`);
  writeFileSync(join(ROOT, "README.md"), r);
}
console.log(Object.keys(blocks).join(" "));
