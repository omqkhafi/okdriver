// Checks the error documents (ADR 061): the shape from spec/error-taxonomy.schema.json, then the
// rules a schema cannot express. A rule runs only on a document of the right shape.
import { Glob } from "bun";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseStrictJson } from "../gen-matrix/strict-json.ts";
import { formatIssue, validate, type Json } from "../schema/validate.ts";

export const REPO_ROOT = join(import.meta.dir, "../..");
export const SCHEMA_PATH = "spec/error-taxonomy.schema.json";
export const TAXONOMY_PATH = "spec/errors/taxonomy.json";

type Obj = { [key: string]: Json };
export interface Document {
  path: string;
  value: Json;
}
export interface Input {
  schema: Json;
  taxonomy: Document;
  tables: Document[];
  samples: Document[];
}

export function load(root: string = REPO_ROOT): Input {
  const read = (path: string): Document => {
    const parsed = parseStrictJson(readFileSync(join(root, path), "utf8"));
    if (!parsed.ok) throw new Error(`${path}: invalid JSON: ${parsed.message}`);
    if (parsed.duplicates.length > 0) throw new Error(`${path}: duplicate key ${JSON.stringify(parsed.duplicates)}`);
    return { path, value: parsed.value };
  };
  const all = (pattern: string): Document[] => [...new Glob(pattern).scanSync({ cwd: root })].sort().map(read);
  return {
    schema: read(SCHEMA_PATH).value,
    taxonomy: read(TAXONOMY_PATH),
    tables: all("spec/errors/tables/*.json"),
    samples: all("spec/errors/samples/*.json"),
  };
}

const CODE_FITS: Record<string, (code: Json) => boolean> = {
  sqlstate: (c) => typeof c === "string" && /^[0-9A-Z]{5}$/.test(c),
  errno: (c) => typeof c === "number",
  "result-code": (c) => typeof c === "number",
  token: (c) => typeof c === "string",
};

/** One line per problem. An empty list means the documents are consistent. */
export function check(input: Input): string[] {
  const issues: string[] = [];
  const documents: [Document, string][] = [
    [input.taxonomy, "taxonomy"],
    ...input.tables.map((d): [Document, string] => [d, "table"]),
    ...input.samples.map((d): [Document, string] => [d, "samples"]),
  ];
  for (const [doc, kind] of documents) {
    const defs = (input.schema as Obj).$defs as Obj;
    // The branch for the kind the path promises, so that a failure names one reason and not three.
    const problems = validate({ $ref: `#/$defs/${kind}`, $defs: defs }, doc.value);
    issues.push(...problems.map((p) => `${doc.path}: ${formatIssue(p)}`));
  }
  if (issues.length > 0) return issues;

  const tables = new Map<string, Obj>();
  for (const { path, value } of input.tables) {
    const table = value as Obj;
    const target = table.target as string;
    const say = (message: string): void => void issues.push(`${path}: ${message}`);
    if (basename(path, ".json") !== target) say(`path-mismatch: the target is ${target}`);
    tables.set(target, table);
    const seen = new Set<string>();
    for (const rule of table.rules as Obj[]) {
      const match = rule.match as Obj;
      const kinds = ["code", "prefix", "messageIncludes", "httpStatus"].filter((k) => k in match);
      if (kinds.length !== 1) say(`bad-match: ${JSON.stringify(match)} needs exactly one of code, prefix, messageIncludes, httpStatus`);
      const key = JSON.stringify(kinds.map((k) => [k, match[k]]));
      if (seen.has(key)) say(`duplicate-rule: ${key}`);
      if ("namesInMessage" in rule && table.objectNames !== "message-text") say(`bad-names: ${key}: names in the message belong to a message-text target`);
      seen.add(key);
      if ("code" in match && !CODE_FITS[table.codeKind as string]!(match.code!)) say(`bad-code: ${JSON.stringify(match.code)} is not a ${table.codeKind}`);
      if ((table.codeKind === "result-code") !== "token" in match) say(`bad-token: ${JSON.stringify(match)}: a token belongs to every result code and only there`);
    }
  }
  for (const [target, table] of tables) {
    if (table.inherits !== undefined && tables.get(table.inherits as string)?.codeKind !== "result-code") {
      issues.push(`spec/errors/tables/${target}.json: bad-inherits: ${String(table.inherits)} is not a result-code table`);
    }
  }

  const conditions = new Set<string>();
  for (const condition of (input.taxonomy.value as Obj).conditions as Obj[]) {
    const id = condition.id as string;
    if (conditions.has(id)) issues.push(`${TAXONOMY_PATH}: duplicate-condition: ${id}`);
    conditions.add(id);
    if (condition.statementOutcome === "unknown" && condition.retry !== "never") issues.push(`${TAXONOMY_PATH}: unsafe-retry: ${id}`);
  }

  for (const { path, value } of input.samples) {
    const document = value as Obj;
    const say = (message: string): void => void issues.push(`${path}: ${message}`);
    if (basename(path, ".sample.json") !== document.engine) say(`path-mismatch: the engine is ${String(document.engine)}`);
    const ids = new Set<string>();
    for (const sample of document.cases as Obj[]) {
      const id = sample.id as string;
      if (ids.has(id)) say(`duplicate-case: ${id}`);
      ids.add(id);
      const server = "table" in sample && "raw" in sample;
      if (server === "condition" in sample) say(`bad-case: ${id} needs either table and raw, or condition`);
      if (server && !tables.has(sample.table as string)) say(`unknown-table: ${id}`);
      if ("condition" in sample && !conditions.has(sample.condition as string)) say(`unknown-condition: ${id}`);
      const expected = sample.expected as Obj;
      if (expected.statementOutcome === "unknown" && expected.retry !== "never") say(`unsafe-retry: ${id}`);
    }
  }
  return issues;
}
