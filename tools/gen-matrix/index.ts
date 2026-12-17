// Usage (from the repository root):
//   bun run gen:matrix            check the records, then write the two generated files
//   bun run gen:matrix -- stubs   write a planned stub for each inventory record cell with no file
// Stubs are created once. A record is hand-owned afterwards and this command never rewrites one.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Json } from "../schema/validate.ts";
import { checkFeatures } from "./check.ts";
import { loadFeatures, REPO_ROOT } from "./load.ts";
import { CAPABILITY_FILE, renderCapability, renderTarget, TARGET_FILE } from "./render.ts";
import { writeMissingStubs } from "./stubs.ts";
import { formatIssue } from "../schema/validate.ts";

/** The records of a checked set, keyed by `feature/engine`. */
export function indexRecords(records: { value: Json }[]): Map<string, Json> {
  const byPair = new Map<string, Json>();
  for (const { value } of records) {
    const record = value as { feature: string; engine: string };
    byPair.set(`${record.feature}/${record.engine}`, value);
  }
  return byPair;
}

/** The expected content of both generated files. Throws if the records do not pass the checks. */
export function generate(root: string = REPO_ROOT): { [path: string]: string } {
  const { input, issues } = loadFeatures(root);
  const all = [...issues, ...checkFeatures(input)];
  if (all.length > 0) throw new Error(`the feature records do not pass the checks:\n${all.map((i) => formatIssue(i)).join("\n")}`);
  const byPair = indexRecords(input.records);
  return { [TARGET_FILE]: renderTarget(input.inventory, byPair), [CAPABILITY_FILE]: renderCapability(input.inventory, byPair) };
}

if (import.meta.main) {
  const command = process.argv[2];
  if (command === "stubs") {
    const { input } = loadFeatures();
    const written = writeMissingStubs(REPO_ROOT, input.inventory);
    console.log(written.length === 0 ? "no missing record" : `wrote ${written.length} stubs:\n${written.join("\n")}`);
  } else if (command === undefined) {
    const files = generate();
    for (const [path, content] of Object.entries(files)) {
      const before = (() => {
        try {
          return readFileSync(join(REPO_ROOT, path), "utf8");
        } catch {
          return undefined;
        }
      })();
      writeFileSync(join(REPO_ROOT, path), content);
      console.log(`${before === content ? "unchanged" : "wrote"} ${path}`);
    }
  } else {
    console.error(`unknown command ${JSON.stringify(command)}; use no argument or "stubs"`);
    process.exit(2);
  }
}
