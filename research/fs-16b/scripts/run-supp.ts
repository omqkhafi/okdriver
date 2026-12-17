// Supplementary rows, never gating.
//   bun scripts/run-supp.ts           size 2000 (cold-default, 3 repeats) and the steady-state diagnostic, for baseline, A, B and C
// "steady": the same 40 call sites checked twice in one program (calls.ts, then a copy calls2.ts), --singleThreaded so that one checker
// sees both, traced once; the largest checkExpression of the second copy is what the expressions cost once the shared types exist.
// Changed from FS-16: the size sweep, the inferred layers and the pre-release compiler are gone; formulations instead of variants.
import { readFileSync, writeFileSync, appendFileSync, rmSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { buildProgram, formulationSha, rulesSha, runTsc, ROOT, WORK, tscVersion, type Formulation } from "./lib.ts";
import { analyzeTrace } from "./analyze-trace.ts";

const rules = JSON.parse(readFileSync(join(ROOT, "rules.json"), "utf8")); const startedAt = new Date().toISOString();
const F: Formulation[] = ["baseline", "A", "B", "C"];
const log = (m: string) => { appendFileSync(join(WORK, "run.log"), `${new Date().toISOString()} supp ${m}\n`); console.log(m) };
const big: any[] = [];
for (const f of F) {
  const b = buildProgram(f, 2000, `supp-2000-${f}`); const runs: any[] = [];
  for (let i = 0; i < 3; i++) {
    const r = await runTsc(b.dir, ["-p", "tsconfig.json", "--extendedDiagnostics"], rules.measurement.runTimeoutSeconds);
    runs.push({ wallMs: Math.round(r.wallMs), checkMs: Math.round(r.diag.checkMs), rssMB: Math.round(r.rssBytes / 1e6), types: r.diag.types, instantiations: r.diag.instantiations, errors: r.diag.errors, timedOut: r.timedOut, killedForMemory: r.killedForMemory, first: r.diag.errors ? r.out.split("\n").find((l) => /error TS/.test(l))?.replace(/^.*[\\/]/, "").slice(0, 160) : undefined });
    log(`2000 ${f} ${JSON.stringify(runs.at(-1))}`); if (r.timedOut) break;
  }
  big.push({ formulation: f, size: 2000, schemaBytes: b.bytes["schema.ts"], runs });
}
const steady: any[] = [];
for (const f of F) for (const size of [500, 1000]) {
  const b = buildProgram(f, size, `supp-steady-${f}-${size}`); copyFileSync(join(b.dir, "calls.ts"), join(b.dir, "calls2.ts"));
  writeFileSync(join(b.dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "preserve", moduleResolution: "bundler", lib: ["ESNext"], types: [], skipLibCheck: true }, files: ["calls.ts", "calls2.ts"] }));
  const tdir = join(b.dir, "trace"); rmSync(tdir, { recursive: true, force: true });
  const r = await runTsc(b.dir, ["-p", "tsconfig.json", "--extendedDiagnostics", "--singleThreaded", "--generateTrace", tdir], rules.measurement.runTimeoutSeconds);
  if (r.timedOut) { steady.push({ formulation: f, size, timedOut: true }); continue }
  const tr = JSON.parse(readFileSync(join(tdir, "trace.json"), "utf8")) as any[];
  const per = (file: string) => { const ev = tr.filter((e) => e.ph === "X" && e.name === "checkExpression" && e.args.path.endsWith(file)); return { max: Math.max(0, ...ev.map((e) => e.dur)) / 1000, text: "" } };
  const calls = readFileSync(join(b.dir, "calls.ts"), "utf8"); const marks = [...calls.matchAll(/^\/\/ @call (\d+)/gm)].map((m) => ({ site: m[1]!, at: m.index! }));
  const top = (file: string) => { const m = new Map<string, number>(); for (const e of tr.filter((e) => e.ph === "X" && e.name === "checkExpression" && e.args.path.endsWith(file))) { const s = [...marks].reverse().find((x) => e.args.pos >= x.at); const k = s?.site ?? "00"; m.set(k, Math.max(m.get(k) ?? 0, e.dur / 1000)) } return [...m].map(([site, ms]) => ({ site, ms: Math.round(ms * 10) / 10 })).sort((a, b) => b.ms - a.ms).slice(0, 4) };
  steady.push({ formulation: f, size, errors: r.diag.errors, firstCopyMaxMs: Math.round(per("/calls.ts").max * 10) / 10, secondCopyMaxMs: Math.round(per("calls2.ts").max * 10) / 10, firstTop: top("/calls.ts"), secondTop: top("calls2.ts") });
  log(`steady ${f} ${size} ${JSON.stringify(steady.at(-1))}`); rmSync(tdir, { recursive: true, force: true });
}
writeFileSync(join(ROOT, "results/supp.json"), JSON.stringify({ rulesSha256: rulesSha(), formulations: Object.fromEntries(F.map((f) => [f, formulationSha(f)])), startedAt, compiler: await tscVersion(), size2000: big, steady }, null, 1) + "\n");
