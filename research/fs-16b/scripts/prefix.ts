// The site-15 breakdown (diagnostic, never gating): the chain of call site 15 (select + 4 joins + columns + where + rows), cut after 0, 1, 2, 3 and 4 joins,
// each prefix a program of its own (so each pays for what it first uses), traced once, at 500 and 1000 tables. Also the self time of each call of the full site.
//   bun scripts/prefix.ts <formulation> [sizes...]     writes results/site15-<formulation>.json
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { buildProgram, runTsc, ROOT, type Formulation } from "./lib.ts";
import { relations, chainEvents } from "./analyze-trace.ts";

const f = process.argv[2] as Formulation; const sizes = process.argv.slice(3).map(Number); if (!sizes.length) sizes.push(500, 1000);
const JOINS = [`.join("products", "order_items.product_id", "products.id")`, `.join("categories", "products.category_id", "categories.id")`, `.join("orders", "order_items.order_id", "orders.id")`, `.join("users", "orders.user_id", "users.id")`];
const TAIL = `.columns("order_items.qty", "products.title", "categories.name", "orders.status", "users.email").where("categories.slug", "=", "tools").rows()`;
const programs = [0, 1, 2, 3, 4].map((k) => ({ step: `select + ${k} join${k === 1 ? "" : "s"}`, text: `import { db } from "./builders";\n// @call 15 prefix ${k}\nexport const p = db.select("order_items")${JOINS.slice(0, k).join("")};\n` }));
programs.push({ step: "select + 4 joins + columns + where + rows (site 15)", text: `import { db } from "./builders";\n// @call 15 full\nexport const p = await db.select("order_items")${JOINS.join("")}${TAIL};\n` });
const out: any = { formulation: f, note: "one traced run per program, tracing overhead included; each prefix is a program of its own (cold); durations in ms", startedAt: new Date().toISOString(), sizes: {} };
for (const size of sizes) {
  const rows: any[] = []; let chain: any[] = [];
  for (const [i, p] of programs.entries()) {
    const b = buildProgram(f, size, `prefix-${f}-${size}-${i}`); writeFileSync(join(b.dir, "calls.ts"), p.text);
    const tdir = join(b.dir, "trace"); rmSync(tdir, { recursive: true, force: true });
    const r = await runTsc(b.dir, ["-p", "tsconfig.json", "--extendedDiagnostics", "--generateTrace", tdir], 300);
    const trace = JSON.parse(readFileSync(join(tdir, "trace.json"), "utf8")) as any[];
    const exprs = trace.filter((e) => e.ph === "X" && e.name === "checkExpression" && e.args.path.endsWith("calls.ts"));
    const rel = await relations(tdir, 12);
    if (i === programs.length - 1) chain = chainEvents(trace, p.text, 0, Infinity);
    rows.push({ step: p.step, errors: r.diag.errors, checkMs: Math.round(r.diag.checkMs), largestExprMs: Math.round(Math.max(0, ...exprs.map((e) => e.dur)) / 100) / 10, types: r.diag.types, instantiations: r.diag.instantiations, relatedTo: rel.total, dominant: rel.top.slice(0, 4) });
    rmSync(tdir, { recursive: true, force: true }); console.log(size, p.step, rows.at(-1).largestExprMs, "ms; relations", JSON.stringify(rel.top.slice(0, 2)).slice(0, 300));
  }
  out.sizes[size] = { steps: rows, chainOfSite15: chain };
}
writeFileSync(join(ROOT, `results/site15-${f}.json`), JSON.stringify(out, null, 1) + "\n");
