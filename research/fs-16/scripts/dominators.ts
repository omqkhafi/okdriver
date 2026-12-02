// Where the time goes, one level down: the largest structuredTypeRelatedTo events of one trace, with the two types
// they relate (looked up in types_N.json by id) and the largest expressions with the source text they cover.
// Usage: bun scripts/dominators.ts <variant> <size>   (makes its own trace run; not a gated run)
import { createReadStream, readFileSync, writeFileSync, rmSync } from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { buildProgram, runTsc, ROOT, type Variant } from "./lib.ts";

const [variant, sizeS] = process.argv.slice(2) as [Variant, string]; const size = Number(sizeS);
const b = buildProgram(variant, size, `dom-${variant}-${size}`); const tdir = join(b.dir, "trace");
await runTsc(b.dir, ["-p", "tsconfig.json", "--generateTrace", tdir], 300);
const trace = JSON.parse(readFileSync(join(tdir, "trace.json"), "utf8")) as any[];
const rel = trace.filter((e) => e.name === "structuredTypeRelatedTo" && e.ph === "X").sort((a, b) => b.dur - a.dur).slice(0, 12);
const want = new Map<number, Set<number>>(); for (const e of rel) for (const id of [e.args.sourceId, e.args.targetId]) (want.get(e.args.checkerId) ?? want.set(e.args.checkerId, new Set()).get(e.args.checkerId)!).add(id);
const disp = new Map<string, string>();
for (const [ck, ids] of want) for await (const line of createInterface({ input: createReadStream(join(tdir, `types_${ck}.json`)) })) {
  const m = line.match(/^\{"id":(\d+)/); if (!m || !ids.has(Number(m[1]))) continue;
  const d = line.match(/"display":"((?:[^"\\]|\\.)*)"/)?.[1]; const sn = line.match(/"symbolName":"([^"]*)"/)?.[1]; const fl = line.match(/"flags":\["([A-Za-z]+)"/)?.[1];
  disp.set(`${ck}:${m[1]}`, (d ?? `${sn ?? ""}(${fl})`).slice(0, 140));
}
const calls = readFileSync(join(b.dir, "calls.ts"), "utf8");
const exprs = trace.filter((e) => e.name === "checkExpression" && e.ph === "X" && e.args.path.endsWith("calls.ts")).sort((a, b) => b.dur - a.dur).slice(0, 8);
const out = {
  variant, size, note: "dev trace run, tracing overhead included; durations in ms",
  relatedTo: rel.map((e) => ({ ms: Math.round(e.dur / 100) / 10, source: disp.get(`${e.args.checkerId}:${e.args.sourceId}`), target: disp.get(`${e.args.checkerId}:${e.args.targetId}`) })),
  expressions: exprs.map((e) => ({ ms: Math.round(e.dur / 100) / 10, text: calls.slice(e.args.pos, e.args.end).replace(/\s+/g, " ").slice(0, 150) })),
};
writeFileSync(join(ROOT, `results/dominators-${variant}-${size}.json`), JSON.stringify(out, null, 1) + "\n"); rmSync(tdir, { recursive: true, force: true });
console.log(JSON.stringify(out, null, 1).slice(0, 3000));
