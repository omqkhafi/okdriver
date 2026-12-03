// A small JSON Schema checker with no dependencies.
//
// It supports exactly the keywords listed in KEYWORDS, a subset of JSON Schema 2020-12. Any other
// keyword in a schema is an error, never silently ignored. The subset is described by
// meta.schema.json, which is itself written in the subset.
//
// To support one more keyword (a later schema needs it): add it to KEYWORDS, to
// meta.schema.json and to `check` below, and cover it in validate.test.ts. A keyword that no
// schema under spec/ and no meta schema uses fails the test that keeps this list honest.
import { META_SCHEMA } from "./meta.ts";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Obj = { [key: string]: Json };

export type Reason =
  | "type-mismatch"
  | "missing-required"
  | "unknown-property"
  | "pattern-mismatch"
  | "enum-mismatch"
  | "const-mismatch"
  | "too-short"
  | "too-few-items"
  | "duplicate-items"
  | "any-of-mismatch"
  | "unknown-keyword"
  | "invalid-pattern"
  | "unresolved-ref"
  | "ref-cycle"
  | "required-not-declared";

export interface Issue<R extends string = Reason> {
  /** JSON Pointer to the place in the checked document. */
  path: string;
  reason: R;
  message: string;
  /** For `any-of-mismatch`: the issues of every alternative, in schema order. */
  branches?: Issue<R>[][];
}

/** Every keyword the checker understands. Kept equal to meta.schema.json by a test. */
export const KEYWORDS = [
  "$schema",
  "$id",
  "$ref",
  "$defs",
  "title",
  "description",
  "type",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "minItems",
  "uniqueItems",
  "minLength",
  "pattern",
  "enum",
  "const",
  "anyOf",
] as const;

const isObject = (v: Json | undefined): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

const pointer = (base: string, segment: string | number): string =>
  `${base}/${String(segment).replaceAll("~", "~0").replaceAll("/", "~1")}`;

function typeName(v: Json): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (typeof v === "number") return Number.isInteger(v) ? "integer" : "number";
  return typeof v;
}

function deepEqual(a: Json, b: Json): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => deepEqual(item, b[i] as Json));
  }
  if (isObject(a) && isObject(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && deepEqual(a[k] as Json, b[k] as Json));
  }
  return false;
}

/** Resolve `#` or `#/$defs/<name>` against the schema root. */
function resolveRef(root: Json, ref: string): Json | undefined {
  if (ref === "#") return root;
  const match = /^#\/\$defs\/([A-Za-z0-9_-]+)$/.exec(ref);
  if (match === null || !isObject(root) || !isObject(root.$defs)) return undefined;
  return Object.hasOwn(root.$defs, match[1] as string) ? root.$defs[match[1] as string] : undefined;
}

const checkedSchemas = new WeakSet<object>();

/**
 * Validate `instance` against `schema`. An empty result means it is valid.
 * Throws if `schema` is not itself accepted by `checkSchema`: a broken schema is a bug in the
 * caller, not a property of the instance.
 */
export function validate(schema: Json, instance: Json): Issue[] {
  if (typeof schema !== "object" || schema === null || Array.isArray(schema)) {
    throw new Error("invalid schema: a schema must be an object");
  }
  if (!checkedSchemas.has(schema)) {
    const problems = checkSchema(schema);
    if (problems.length > 0) throw new Error(`invalid schema:\n${problems.map((p) => formatIssue(p)).join("\n")}`);
    checkedSchemas.add(schema);
  }
  return check(schema, instance, "", schema, new Set());
}

function check(schema: Json, value: Json, path: string, root: Json, activeRefs: Set<string>): Issue[] {
  const issues: Issue[] = [];
  const add = (reason: Reason, message: string, branches?: Issue[][]): void => {
    issues.push(branches === undefined ? { path, reason, message } : { path, reason, message, branches });
  };
  if (!isObject(schema)) {
    add("unknown-keyword", `a schema must be an object, found ${typeName(schema)}`);
    return issues;
  }
  const kind = typeName(value);
  for (const [keyword, arg] of Object.entries(schema)) {
    switch (keyword) {
      case "$schema":
      case "$id":
      case "$defs":
      case "title":
      case "description":
        break; // annotations and definitions: nothing to check on the instance
      case "$ref": {
        const target = typeof arg === "string" ? resolveRef(root, arg) : undefined;
        const key = `${path}|${String(arg)}`;
        if (target === undefined) add("unresolved-ref", `cannot resolve $ref ${JSON.stringify(arg)}`);
        else if (activeRefs.has(key)) add("ref-cycle", `$ref ${JSON.stringify(arg)} loops without consuming the instance`);
        else {
          activeRefs.add(key);
          issues.push(...check(target, value, path, root, activeRefs));
          activeRefs.delete(key);
        }
        break;
      }
      case "type":
        if (kind !== arg) add("type-mismatch", `expected ${String(arg)}, found ${kind}`);
        break;
      case "enum":
        if (!Array.isArray(arg) || !arg.some((option) => deepEqual(option, value))) {
          add("enum-mismatch", `${JSON.stringify(value)} is not one of ${JSON.stringify(arg)}`);
        }
        break;
      case "const":
        if (!deepEqual(arg as Json, value)) add("const-mismatch", `expected ${JSON.stringify(arg)}, found ${JSON.stringify(value)}`);
        break;
      case "anyOf": {
        const branches = (arg as Json[]).map((branch) => check(branch, value, path, root, activeRefs));
        if (!branches.some((issuesOfBranch) => issuesOfBranch.length === 0)) {
          add("any-of-mismatch", `matches none of the ${branches.length} alternatives`, branches);
        }
        break;
      }
      case "properties":
      case "required":
      case "additionalProperties":
        if (isObject(value)) issues.push(...checkObject(schema, keyword, arg, value, path, root, activeRefs));
        break;
      case "items":
      case "minItems":
      case "uniqueItems":
        if (Array.isArray(value)) issues.push(...checkArray(keyword, arg, value, path, root, activeRefs));
        break;
      case "minLength":
        if (typeof value === "string" && [...value].length < (arg as number)) {
          add("too-short", `${JSON.stringify(value)} is shorter than ${String(arg)} characters`);
        }
        break;
      case "pattern":
        if (typeof value === "string") {
          const regex = compile(arg);
          if (regex === undefined) add("invalid-pattern", `pattern ${JSON.stringify(arg)} is not a valid regular expression`);
          else if (!regex.test(value)) add("pattern-mismatch", `${JSON.stringify(value)} does not match ${JSON.stringify(arg)}`);
        }
        break;
      default:
        add("unknown-keyword", `the schema keyword ${JSON.stringify(keyword)} is not supported`);
    }
  }
  return issues;
}

function checkObject(
  schema: Obj,
  keyword: string,
  arg: Json | undefined,
  value: Obj,
  path: string,
  root: Json,
  activeRefs: Set<string>,
): Issue[] {
  const issues: Issue[] = [];
  const declared = isObject(schema.properties) ? schema.properties : {};
  if (keyword === "properties") {
    for (const [name, sub] of Object.entries(arg as Obj)) {
      if (Object.hasOwn(value, name)) issues.push(...check(sub, value[name] as Json, pointer(path, name), root, activeRefs));
    }
  } else if (keyword === "required") {
    for (const name of arg as string[]) {
      if (!Object.hasOwn(value, name)) issues.push({ path: pointer(path, name), reason: "missing-required", message: `required property ${JSON.stringify(name)} is missing` });
    }
  } else {
    for (const name of Object.keys(value)) {
      if (Object.hasOwn(declared, name)) continue;
      if (arg === false) issues.push({ path: pointer(path, name), reason: "unknown-property", message: `property ${JSON.stringify(name)} is not allowed here` });
      else issues.push(...check(arg as Json, value[name] as Json, pointer(path, name), root, activeRefs));
    }
  }
  return issues;
}

function checkArray(keyword: string, arg: Json | undefined, value: Json[], path: string, root: Json, activeRefs: Set<string>): Issue[] {
  if (keyword === "items") return value.flatMap((item, i) => check(arg as Json, item, pointer(path, i), root, activeRefs));
  if (keyword === "minItems") {
    return value.length < (arg as number) ? [{ path, reason: "too-few-items", message: `needs at least ${String(arg)} items, has ${value.length}` }] : [];
  }
  for (let i = 0; i < value.length; i++) {
    for (let j = 0; j < i; j++) {
      if (deepEqual(value[i] as Json, value[j] as Json)) {
        return [{ path: pointer(path, i), reason: "duplicate-items", message: `item ${i} repeats item ${j}` }];
      }
    }
  }
  return [];
}

function compile(pattern: Json | undefined): RegExp | undefined {
  try {
    return typeof pattern === "string" ? new RegExp(pattern, "u") : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Check that `schema` is a schema this checker can run. Two layers:
 * 1. the meta schema accepts it, which rejects unknown keywords and malformed keyword values;
 * 2. what a schema cannot say about itself: every $ref resolves, every pattern compiles, every
 *    required name is declared in the same `properties`.
 * Layer 2 runs only when layer 1 is clean.
 */
export function checkSchema(schema: Json): Issue[] {
  const shape = check(META_SCHEMA, schema, "", META_SCHEMA, new Set()).map((issue): Issue => (issue.reason === "unknown-property" ? { ...issue, reason: "unknown-keyword" } : issue));
  if (shape.length > 0) return shape;
  const issues: Issue[] = [];
  walk(schema, "", schema, issues);
  return issues;
}

function walk(schema: Json, path: string, root: Json, issues: Issue[]): void {
  if (!isObject(schema)) return;
  if (typeof schema.$ref === "string" && resolveRef(root, schema.$ref) === undefined) {
    issues.push({ path: pointer(path, "$ref"), reason: "unresolved-ref", message: `cannot resolve $ref ${JSON.stringify(schema.$ref)}` });
  }
  if (typeof schema.pattern === "string" && compile(schema.pattern) === undefined) {
    issues.push({ path: pointer(path, "pattern"), reason: "invalid-pattern", message: `pattern ${JSON.stringify(schema.pattern)} is not a valid regular expression` });
  }
  if (Array.isArray(schema.required)) {
    const declared = isObject(schema.properties) ? schema.properties : {};
    for (const name of schema.required) {
      if (typeof name === "string" && !Object.hasOwn(declared, name)) {
        issues.push({ path: pointer(path, "required"), reason: "required-not-declared", message: `required property ${JSON.stringify(name)} is not declared in properties` });
      }
    }
  }
  for (const map of ["properties", "$defs"] as const) {
    const entries = schema[map];
    if (isObject(entries)) for (const [name, sub] of Object.entries(entries)) walk(sub, pointer(pointer(path, map), name), root, issues);
  }
  for (const single of ["items", "additionalProperties"] as const) {
    if (isObject(schema[single])) walk(schema[single], pointer(path, single), root, issues);
  }
  if (Array.isArray(schema.anyOf)) schema.anyOf.forEach((sub, i) => walk(sub, pointer(pointer(path, "anyOf"), i), root, issues));
}

/** One line per issue, with an indented block per alternative of an `any-of-mismatch`. */
export function formatIssue<R extends string>(issue: Issue<R>, indent = ""): string {
  const lines = [`${indent}${issue.path === "" ? "/" : issue.path}: ${issue.reason}: ${issue.message}`];
  issue.branches?.forEach((branch, i) => {
    lines.push(`${indent}  alternative ${i + 1}:`);
    for (const inner of branch) lines.push(formatIssue(inner, `${indent}    `));
  });
  return lines.join("\n");
}
