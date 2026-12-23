// Build cost per 1,000 queries, on Bun or Node. `node|bun scripts/cost.ts <empty work directory>`.
// The corpus files with no dynamic query and no trap are copied until there are at least 1,000 queries. Each of the
// 7 repeats is a fresh process of the same runtime. Validation runs with no memo, so copies are not free.
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const FILES = ["static.ts", "fragments.ts", "conditional.ts", "lists.ts", "identifiers.ts", "dialects-mysql.ts", "dialects-mariadb.ts", "dialects-sqlite.ts", "errors.ts"];

async function child(dir: string) {
  const start = performance.now();
  const { extract } = await import("../extractor/extract.ts");
  const { ready, validate } = await import("../extractor/validate.ts");
  await ready;
  const snapshot = JSON.parse(readFileSync(join(root, "schema/snapshot.json"), "utf8"));
  const files = readdirSync(dir).filter((d) => d.startsWith("c")).flatMap((d) => FILES.map((f) => join(dir, d, f)));
  const loaded = performance.now();
  const { queries } = extract(files, join(dir, "api"));
  const extracted = performance.now();
  validate(queries, snapshot, false);
  const validated = performance.now();
  const variants = queries.reduce((a, q) => a + (q.variants?.length ?? 0), 0);
  console.log(JSON.stringify({ queries: queries.length, variants, files: files.length, load: loaded - start, extract: extracted - loaded, validate: validated - extracted, peakRssMB: process.resourceUsage().maxRSS / 1024 }));
}

async function parent(dir: string) {
  const { extract } = await import("../extractor/extract.ts");
  const perCopy = extract(FILES.map((f) => join(root, "corpus", f)), join(root, "api")).queries.length;
  const copies = Math.ceil(1000 / perCopy);
  mkdirSync(dir, { recursive: true });
  cpSync(join(root, "api"), join(dir, "api"), { recursive: true });
  for (let i = 0; i < copies; i++) {
    mkdirSync(join(dir, `c${i}`), { recursive: true });
    for (const f of [...FILES, "shared.ts"]) cpSync(join(root, "corpus", f), join(dir, `c${i}`, f));
  }
  const runs = Array.from({ length: 7 }, () => {
    const start = performance.now();
    const out = spawnSync(process.execPath, [fileURLToPath(import.meta.url), dir, "--child"], { encoding: "utf8" });
    if (out.status !== 0) throw new Error(out.stderr);
    return { ...JSON.parse(out.stdout), process: performance.now() - start };
  });
  const stat = (key: string) => {
    const sorted = runs.map((r) => r[key] as number).sort((a, b) => a - b);
    return { median: Math.round(sorted[3]!), worst: Math.round(sorted[6]!) };
  };
  const runtime = process.versions.bun ? `bun ${process.versions.bun}` : `node ${process.versions.node}`;
  const summary = {
    runtime, queries: runs[0]!.queries, variants: runs[0]!.variants, files: runs[0]!.files,
    ms: { process: stat("process"), load: stat("load"), extract: stat("extract"), validate: stat("validate") },
    peakRssMB: stat("peakRssMB"),
  };
  console.log(JSON.stringify(summary));
  writeFileSync(join(root, "results", `cost-${process.versions.bun ? "bun" : "node"}.json`), JSON.stringify({ ...summary, runs }, null, 1) + "\n");
}

const dir = process.argv[2];
if (!dir) throw new Error("pass an empty work directory");
await (process.argv.includes("--child") ? child(dir) : parent(dir));
