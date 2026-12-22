import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readStrict } from "../gen-matrix/load.ts";
import type { FeatureIssue } from "../gen-matrix/check.ts";
import { readJson } from "../schema/meta.ts";
import { EVIDENCE_DIR, inScope, type EvidenceInput, type EvidenceIssue } from "./check.ts";

export const REPO_ROOT = resolve(import.meta.dir, "../..");

/** The tracked files of a git checkout, as repository-relative paths. */
export function trackedFiles(root: string = REPO_ROOT): string[] {
  return execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\0").filter((p) => p.length > 0);
}

/** Load the schema, every record, every in-scope tracked document and every feature record. */
export function loadEvidence(root: string = REPO_ROOT, tracked: string[] = trackedFiles(root)): { input: EvidenceInput; issues: EvidenceIssue[] } {
  const issues: FeatureIssue[] = [];
  const schema = readJson(join(root, `${EVIDENCE_DIR}/evidence.schema.json`));
  const records = [...new Bun.Glob("*.json").scanSync({ cwd: join(root, EVIDENCE_DIR), dot: true, onlyFiles: false })]
    .filter((name) => !name.endsWith(".schema.json"))
    .sort()
    .map((name) => ({ path: `${EVIDENCE_DIR}/${name}`, value: readStrict(root, `${EVIDENCE_DIR}/${name}`, issues) }));
  const documents = tracked.filter(inScope).map((path) => ({ path, text: readFileSync(join(root, path), "utf8") }));
  const featureRecords = tracked
    .filter((path) => /^spec\/features\/[^/]+\/[^/]+\.json$/.test(path) && !path.endsWith("/inventory.json"))
    .map((path) => ({ path, value: readStrict(root, path, issues) }));
  return { input: { schema, records, documents, featureRecords, trackedFiles: new Set(tracked) }, issues: issues as EvidenceIssue[] };
}
