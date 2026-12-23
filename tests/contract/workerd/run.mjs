// Node: runs the bundled worker in miniflare (local workerd) and writes the outcomes and the database
// files into the directory given. Arguments: the bundle, that directory.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

const [script, dir] = process.argv.slice(2);
const mf = new Miniflare(
  convertV4MiniflareOptions({
    modules: true,
    modulesRoot: dir,
    scriptPath: script,
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    d1Databases: ["DB"],
    durableObjects: { PROBE: { className: "Probe", useSQLite: true } },
    resourcePersistencePath: join(dir, "state"),
  }),
);
const outcomes = {};
for (const target of ["d1", "durable-objects"]) {
  const response = await mf.dispatchFetch(`http://localhost/${target}`);
  const text = await response.text();
  if (!response.ok) throw new Error(`${target}: ${response.status} ${text}`);
  outcomes[target] = JSON.parse(text);
}
await mf.dispose();
writeFileSync(join(dir, "outcomes.json"), JSON.stringify(outcomes));
