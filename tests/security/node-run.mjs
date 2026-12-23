// Runs every tests/security/*.test.ts on Node: `node tests/security/node-run.mjs`. No install step.
// Each file is its own process and reports by its exit code. `node --test` is not used: the tests replace
// `process.stdout.write` to capture output, and that is where its child processes report.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const files = readdirSync(here).filter((name) => name.endsWith(".test.ts"));
if (files.length === 0) throw new Error("no test files in tests/security");

const wanted = process.env.EXPECT_RUNTIME;
if (wanted !== undefined && wanted !== `node:${process.versions.node.split(".")[0]}`) throw new Error(`expected ${wanted}, running Node ${process.versions.node}`);

let failed = false;
for (const file of files) {
  const { status } = spawnSync(process.execPath, ["--experimental-transform-types", "--no-warnings", "--import", new URL("node-register.mjs", import.meta.url).href, `${here}${file}`], { stdio: "inherit", timeout: 120_000 });
  console.log(`${file}: ${status === 0 ? "pass" : `FAIL (exit ${status})`}`);
  failed ||= status !== 0;
}
process.exit(failed ? 1 : 0);
