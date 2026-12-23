// Usage (from the repository root): bun run gen:capabilities
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { formatIssue } from "../schema/validate.ts";
import { checkFeatures } from "../gen-matrix/check.ts";
import { loadFeatures, REPO_ROOT } from "../gen-matrix/load.ts";
import { ENGINES, SERVICES, outputPath, readClaims, render } from "./generate.ts";

export function evidenceStatuses(root: string = REPO_ROOT): Map<string, string> {
  const dir = join(root, "spec/evidence");
  const records = readdirSync(dir).filter((f) => /^EV-\d{4}\.json$/.test(f));
  return new Map(records.map((f) => [f.slice(0, -5), (JSON.parse(readFileSync(join(dir, f), "utf8")) as { status: string }).status]));
}

/** The expected content of every generated file. Throws if a record or a claim fails its checks. */
export function generate(root: string = REPO_ROOT): { [path: string]: string } {
  const { input, issues } = loadFeatures(root);
  const bad = [...issues, ...checkFeatures(input)].map((i) => formatIssue(i));
  const claims = readClaims(input.records, evidenceStatuses(root));
  bad.push(...claims.issues.map((i) => `${i.path}: ${i.reason}`));
  if (bad.length > 0) throw new Error(`the feature records do not pass the checks:\n${bad.join("\n")}`);
  return Object.fromEntries([...ENGINES, ...SERVICES].map((engine) => [outputPath(engine), render(engine, claims.byEngine.get(engine)!)]));
}

if (import.meta.main) {
  for (const [path, content] of Object.entries(generate())) {
    const file = Bun.file(join(REPO_ROOT, path));
    const before = await file.text().catch(() => undefined);
    await Bun.write(file, content, { createPath: false });
    console.log(`${before === content ? "unchanged" : "wrote"} ${path}`);
  }
}
