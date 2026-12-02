// Development helper, not a recorded run: time the inferred variant on a subset of the call sites.
import { writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildProgram, runTsc, ROOT } from "./lib.ts";
const [variant, size, sites, secs] = process.argv.slice(2);
const b = buildProgram(variant as any, Number(size), `bisect-${variant}-${size}`);
const src = readFileSync(join(ROOT, "fixtures/calls.ts"), "utf8");
const parts = src.split(/^(?=\/\/ @call )/m); const head = parts.shift()!;
const want = new Set(sites!.split(",").map(Number));
const keep = parts.filter((p) => want.has(Number(p.match(/@call (\d+)/)![1])));
// the generic helpers are declared before call 39; keep them whenever 39 or 40 is kept
const helpers = src.match(/function selectAll[^\n]*\nasync function someRows[^\n]*\n/)![0];
writeFileSync(join(b.dir, "calls.ts"), head + (want.has(39) || want.has(40) ? helpers : "") + keep.join(""));
const r = await runTsc(b.dir, ["-p", "tsconfig.json", "--extendedDiagnostics"], Number(secs ?? 60));
console.log(sites, JSON.stringify({ timedOut: r.timedOut, wallMs: Math.round(r.wallMs), rssMB: Math.round(r.rssBytes / 1e6), ...r.diag }));
if (r.diag.errors) console.log(r.out.split("\n").filter((l) => /error TS/.test(l)).slice(0, 3).join("\n"));
