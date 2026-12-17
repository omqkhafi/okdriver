// Development helper (not a recorded run): edits the builders/layer text of one formulation and measures the 4-join prefix of call site 15
// (select + 4 joins, no tail), traced once, at the sizes given. Used to find where the cost of join() sits before B was written.
//   bun scripts/dev-ablate.ts <formulation> <size> <name>=<file>::<find>=>=<replace> ...
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { buildProgram, runTsc, type Formulation, type Plant } from "./lib.ts";
import { relations } from "./analyze-trace.ts";
const [f, sizeS, ...edits] = process.argv.slice(2); const size = Number(sizeS);
const JOINS = [`.join("products", "order_items.product_id", "products.id")`, `.join("categories", "products.category_id", "categories.id")`, `.join("orders", "order_items.order_id", "orders.id")`, `.join("users", "orders.user_id", "users.id")`];
const text = process.env.PROG ? `import { db } from "./builders";\n${process.env.PROG}\n` : `import { db } from "./builders";\nexport const p = db.select("order_items")${JOINS.join("")};\n`;
const plant: Plant = { name: "dev", note: "", apply(files) { for (const e of edits) { const [file, rest] = e.split("::"); const [find, repl] = rest!.split("=>="); if (!files[file!]!.includes(find!)) throw new Error("not found: " + find); files[file!] = files[file!]!.replace(find!, repl ?? "") } } };
const b = buildProgram(f as Formulation, size, `abl-${f}-${size}`, edits.length ? plant : undefined); writeFileSync(join(b.dir, "calls.ts"), text);
const tdir = join(b.dir, "trace"); rmSync(tdir, { recursive: true, force: true });
const r = await runTsc(b.dir, ["-p", "tsconfig.json", "--extendedDiagnostics", "--generateTrace", tdir], 300);
const trace = JSON.parse(readFileSync(join(tdir, "trace.json"), "utf8")) as any[];
const mx = Math.max(0, ...trace.filter((e) => e.ph === "X" && e.name === "checkExpression" && e.args.path.endsWith("calls.ts")).map((e) => e.dur)) / 1000;
const rel = await relations(tdir, 12);
console.log(JSON.stringify({ edits: edits.map((e) => e.slice(0, 90)), size, errors: r.diag.errors, checkMs: Math.round(r.diag.checkMs), maxExprMs: Math.round(mx), types: r.diag.types, inst: r.diag.instantiations, top: rel.top.slice(0, 3).map((x) => `${x.ms} ${x.source.slice(0, 40)} => ${x.target.slice(0, 30)}`) }));
if (r.diag.errors) console.log(r.out.split("\n").filter((l) => /error/.test(l)).slice(0, 3).join("\n"));
rmSync(tdir, { recursive: true, force: true });
