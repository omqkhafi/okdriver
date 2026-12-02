// Development helper, not a recorded run: build one program and type-check the tests.
import { buildProgram, runTsc } from "./lib.ts";
const [variant, size, ...rest] = process.argv.slice(2);
const b = buildProgram(variant as any, Number(size), `dev-${variant}-${size}`);
console.log(JSON.stringify({ stats: b.stats, bytes: b.bytes, assertions: b.assertions, negatives: b.negatives, callSites: b.callSites }));
const r = await runTsc(b.dir, ["-p", rest.includes("measured") ? "tsconfig.json" : "tsconfig.tests.json", "--extendedDiagnostics"]);
console.log(r.out.split("\n").slice(0, 60).join("\n"));
console.log(JSON.stringify({ wallMs: Math.round(r.wallMs), rssMB: Math.round(r.rssBytes / 1e6), ...r.diag }));
