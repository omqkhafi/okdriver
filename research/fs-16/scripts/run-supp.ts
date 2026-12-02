// Supplementary rows, never gating: size sweep, the naive inferred layer, and a pre-release compiler.
//   bun scripts/run-supp.ts sweep | naive | remap | beta <path-to-native-tsc>
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { buildProgram, rulesSha, runTsc, ROOT, TSC, WORK, tscVersion, type LayerVariant } from "./lib.ts";
import { buildModel } from "./model.ts";

const mode = process.argv[2]!; const rules = JSON.parse(readFileSync(join(ROOT, "rules.json"), "utf8"));
const names = new Set(buildModel(500).map((t) => t.name)); const index = new Map(buildModel(500).map((t, i) => [t.name, i]));
/** The call sites whose tables all exist in a schema of this size. */
function subset(dir: string, size: number) {
  const full = readFileSync(join(dir, "calls.ts"), "utf8");
  const helpers = full.match(/function selectAll[^\n]*\nasync function someRows[^\n]*\n/)![0]; const src = full.replace(helpers, "");
  const parts = src.split(/^(?=\/\/ @call )/m); const head = parts.shift()!;
  const keep = parts.filter((p) => [...p.matchAll(/"([a-z_0-9]+)(?:\.[a-z_0-9]+)?"/g)].every((m) => !names.has(m[1]!) || index.get(m[1]!)! < size));
  writeFileSync(join(dir, "calls.ts"), head + (keep.some((p) => /@call (39|40)/.test(p)) ? helpers : "") + keep.join("")); return keep.length;
}
const out: any[] = []; const startedAt = new Date().toISOString();
async function row(variant: LayerVariant, size: number, label: string, repeats: number, tsc = TSC) {
  const b = buildProgram(variant, size, `supp-${label}-${variant}-${size}`); const sites = subset(b.dir, size);
  const runs: any[] = [];
  for (let i = 0; i < repeats; i++) {
    const r = await runTsc(b.dir, ["-p", "tsconfig.json", "--extendedDiagnostics"], rules.measurement.runTimeoutSeconds, tsc);
    runs.push({ wallMs: Math.round(r.wallMs), checkMs: Math.round(r.diag.checkMs), rssMB: Math.round(r.rssBytes / 1e6), types: r.diag.types, instantiations: r.diag.instantiations, errors: r.diag.errors, timedOut: r.timedOut, killedForMemory: r.killedForMemory, first: r.diag.errors ? r.out.split("\n").find((l) => /error TS/.test(l))?.replace(/^.*[\\/]/, "").slice(0, 160) : undefined });
    appendFileSync(join(WORK, "run.log"), `${new Date().toISOString()} supp ${label} ${variant} ${size} ${JSON.stringify(runs.at(-1))}\n`); console.log(label, variant, size, JSON.stringify(runs.at(-1)));
    if (r.timedOut) break;
  }
  out.push({ label, variant, size, sites, repeats: runs.length, runs });
}
if (mode === "sweep") for (const size of [100, 250, 750, 2000]) for (const v of ["generated", "inferred"] as const) await row(v, size, "sweep", rules.supplementary.sweep.repeats);
if (mode === "naive") for (const size of [100, 200, 300, 400, 500]) await row("inferred-naive", size, "naive", 3);
if (mode === "remap") for (const size of [100, 200, 300]) await row("inferred-remap", size, "remap", 3);
if (mode === "beta") { const tsc = process.argv[3]!; for (const v of ["generated", "inferred"] as const) await row(v, 500, "beta", 3, tsc); }
const version = mode === "beta" ? (await runTsc(WORK, ["--version"], 30, process.argv[3]!)).out.trim() : await tscVersion();
writeFileSync(join(ROOT, `results/supp-${mode}.json`), JSON.stringify({ rulesSha256: rulesSha(), startedAt, mode, compiler: version, rows: out }, null, 1) + "\n");
