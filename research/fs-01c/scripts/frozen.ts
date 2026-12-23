// Read rules.json only if it is the file that was hashed before the runs.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export function frozenRules() {
  const text = readFileSync(join(ROOT, "rules.json"), "utf8");
  const sha = createHash("sha256").update(text).digest("hex");
  const want = readFileSync(join(ROOT, "results/rules.sha256"), "utf8").split(/\s+/)[0];
  if (sha !== want) throw new Error(`rules.json is ${sha}, frozen hash is ${want}`);
  return { sha, rules: JSON.parse(text) as Rules };
}
export interface Rules {
  interval: { level: number; resamples: number; seed: number };
  rule: { maxUpper: number; maxLogWidthValue: number };
  steps: { id: string; before: [string, string]; after: [string, string]; contract: string }[];
  wholePath: { id: string; before: [string, string]; after: [string, string] };
  run: { processesPerComparison: number; pairsPerProcess: number; scenarios: { id: number; queries: number; warmup: number }[]; clientCpus: string };
}
