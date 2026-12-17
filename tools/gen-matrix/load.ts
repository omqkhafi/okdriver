import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { readJson } from "../schema/meta.ts";
import type { Json } from "../schema/validate.ts";
import { INVENTORY_PATH, recordPath, type FeatureInput, type FeatureIssue, type LoadedRecord } from "./check.ts";
import { parseStrictJson } from "./strict-json.ts";

export const REPO_ROOT = resolve(import.meta.dir, "../..");

/** Parse one file strictly: invalid JSON and duplicate keys become issues. */
export function readStrict(root: string, path: string, issues: FeatureIssue[]): Json {
  const parsed = parseStrictJson(readFileSync(join(root, path), "utf8"));
  if (!parsed.ok) {
    issues.push({ path: `${path}#`, reason: "invalid-json", message: parsed.message });
    return null;
  }
  for (const duplicate of parsed.duplicates) {
    issues.push({ path: `${path}#${duplicate.path}`, reason: "duplicate-key", message: `the key ${JSON.stringify(duplicate.key)} appears twice` });
  }
  return parsed.value;
}

/** Load the schemas, the inventory and every `spec/features/<engine>/*.json` under `root`. */
export function loadFeatures(root: string = REPO_ROOT): { input: FeatureInput; issues: FeatureIssue[] } {
  const issues: FeatureIssue[] = [];
  const recordSchema = readJson(join(root, "spec/feature.schema.json"));
  const inventorySchema = readJson(join(root, "spec/feature-inventory.schema.json"));
  const inventory = readStrict(root, INVENTORY_PATH, issues);
  const records: LoadedRecord[] = [];
  const base = join(root, "spec/features");
  for (const dir of readdirSync(base).sort()) {
    if (!statSync(join(base, dir)).isDirectory()) continue;
    for (const file of readdirSync(join(base, dir)).sort()) {
      const path = `spec/features/${dir}/${file}`;
      if (file.endsWith(".json")) records.push({ path, value: readStrict(root, path, issues) });
    }
  }
  return { input: { recordSchema, inventorySchema, inventory, records }, issues };
}

export const recordExists = (root: string, engine: string, feature: string): boolean => existsSync(join(root, recordPath(engine, feature)));
