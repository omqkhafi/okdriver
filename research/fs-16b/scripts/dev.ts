// Development helper, not a recorded run: build one program, type-check it (measured or with tests) and, with "trace", print the largest call sites.
import { rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildProgram, runTsc } from "./lib.ts";
import { analyzeTrace } from "./analyze-trace.ts";
const [f, size, ...rest] = process.argv.slice(2);
const b = buildProgram(f as any, Number(size), `dev-${f}-${size}`);
console.log(JSON.stringify({ stats: b.stats, bytes: b.bytes, assertions: b.assertions, negatives: b.negatives, callSites: b.callSites }));
const tdir = join(b.dir, "trace"); rmSync(tdir, { recursive: true, force: true });
const r = await runTsc(b.dir, ["-p", rest.includes("measured") || rest.includes("trace") ? "tsconfig.json" : "tsconfig.tests.json", "--extendedDiagnostics", ...(rest.includes("trace") ? ["--generateTrace", tdir] : [])]);
console.log(r.out.split("\n").filter((l) => /error|Check time|Types:|Instantiations|Memory used/.test(l)).slice(0, 30).join("\n"));
console.log(JSON.stringify({ wallMs: Math.round(r.wallMs), rssMB: Math.round(r.rssBytes / 1e6), ...r.diag }));
if (rest.includes("trace")) { const s = await analyzeTrace(tdir, readFileSync(join(b.dir, "calls.ts"), "utf8")); console.log("max expr ms", Math.round(s.maxExprUs / 1000), "top sites", JSON.stringify(s.topSites.slice(0, 6))); rmSync(tdir, { recursive: true, force: true }) }
