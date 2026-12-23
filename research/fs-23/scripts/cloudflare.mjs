// Node: run the bundled worker in miniflare (local workerd), write results, keep storage for the reader.
import { writeFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

const root = new URL("..", import.meta.url).pathname;
rmSync(`${root}work/cf`, { recursive: true, force: true });
const mf = new Miniflare(
  convertV4MiniflareOptions({
    modules: true,
    scriptPath: `${root}work/worker.js`,
    compatibilityDate: "2026-12-01",
    d1Databases: ["DB"],
    durableObjects: { PROBE: { className: "Probe", useSQLite: true } },
    resourcePersistencePath: `${root}work/cf`,
  }),
);
const require = createRequire(import.meta.url);
const workerd = require("workerd/package.json").version;
for (const target of ["d1-binding", "durable-object"]) {
  const res = await mf.dispatchFetch(`http://localhost/${target}`);
  const text = await res.text();
  if (!res.ok) throw new Error(`${target}: ${res.status} ${text}`);
  writeFileSync(`${root}results/conformance.${target}.json`, JSON.stringify({ target, runtime: `workerd ${workerd} (miniflare, local)`, ...JSON.parse(text) }, null, 1) + "\n");
}
await mf.dispose();
