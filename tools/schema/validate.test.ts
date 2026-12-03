import { describe, expect, test } from "bun:test";
import { readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { META_SCHEMA, readJson } from "./meta.ts";
import { checkSchema, formatIssue, KEYWORDS, validate, type Json, type Reason } from "./validate.ts";

const SPEC = resolve(import.meta.dir, "../../spec");

/** `[path, reason]` pairs, so a test names what failed and where. */
const named = (schema: Json, instance: Json): [string, Reason][] => validate(schema, instance).map((i) => [i.path, i.reason]);
const namedSchema = (schema: Json): [string, Reason][] => checkSchema(schema).map((i) => [i.path, i.reason]);

describe("validate: one keyword at a time", () => {
  test("type", () => {
    expect(named({ type: "string" }, "a")).toEqual([]);
    expect(named({ type: "string" }, 1)).toEqual([["", "type-mismatch"]]);
    expect(named({ type: "object" }, [])).toEqual([["", "type-mismatch"]]);
    expect(named({ type: "array" }, {})).toEqual([["", "type-mismatch"]]);
    expect(named({ type: "integer" }, 3)).toEqual([]);
    expect(named({ type: "integer" }, 3.5)).toEqual([["", "type-mismatch"]]);
    expect(named({ type: "integer" }, "3")).toEqual([["", "type-mismatch"]]);
    expect(named({ type: "string" }, null)).toEqual([["", "type-mismatch"]]);
  });

  test("properties, required and additionalProperties false", () => {
    const schema: Json = { type: "object", properties: { a: { type: "string" }, b: { type: "integer" } }, required: ["a"], additionalProperties: false };
    expect(named(schema, { a: "x", b: 1 })).toEqual([]);
    expect(named(schema, { b: 1 })).toEqual([["/a", "missing-required"]]);
    expect(named(schema, { a: "x", c: 1 })).toEqual([["/c", "unknown-property"]]);
    expect(named(schema, { a: 1 })).toEqual([["/a", "type-mismatch"]]);
  });

  test("additionalProperties as a schema", () => {
    const schema: Json = { type: "object", properties: { a: { type: "string" } }, additionalProperties: { type: "integer" } };
    expect(named(schema, { a: "x", b: 1 })).toEqual([]);
    expect(named(schema, { a: "x", b: "no" })).toEqual([["/b", "type-mismatch"]]);
  });

  test("an object without additionalProperties accepts extra properties", () => {
    expect(named({ type: "object", properties: { a: { type: "string" } } }, { a: "x", z: 1 })).toEqual([]);
  });

  test("items, minItems and uniqueItems", () => {
    expect(named({ type: "array", items: { type: "string" } }, ["a", "b"])).toEqual([]);
    expect(named({ type: "array", items: { type: "string" } }, ["a", 2])).toEqual([["/1", "type-mismatch"]]);
    expect(named({ type: "array", minItems: 1 }, [])).toEqual([["", "too-few-items"]]);
    expect(named({ type: "array", uniqueItems: true }, ["a", "b", "a"])).toEqual([["/2", "duplicate-items"]]);
    expect(named({ type: "array", uniqueItems: true }, [{ x: [1] }, { x: [1] }])).toEqual([["/1", "duplicate-items"]]);
    expect(named({ type: "array", uniqueItems: true }, [{ x: [1] }, { x: [2] }])).toEqual([]);
  });

  test("minLength counts characters, not UTF-16 units", () => {
    expect(named({ type: "string", minLength: 1 }, "")).toEqual([["", "too-short"]]);
    expect(named({ type: "string", minLength: 2 }, "😀")).toEqual([["", "too-short"]]);
    expect(named({ type: "string", minLength: 1 }, "😀")).toEqual([]);
  });

  test("pattern is not anchored unless the pattern anchors it", () => {
    expect(named({ type: "string", pattern: "^a+$" }, "aab")).toEqual([["", "pattern-mismatch"]]);
    expect(named({ type: "string", pattern: "a" }, "bab")).toEqual([]);
  });

  test("enum and const compare deeply", () => {
    expect(named({ enum: ["a", { x: 1 }] }, { x: 1 })).toEqual([]);
    expect(named({ enum: ["a", "b"] }, "c")).toEqual([["", "enum-mismatch"]]);
    expect(named({ const: [1, 2] }, [1, 2])).toEqual([]);
    expect(named({ const: [1, 2] }, [2, 1])).toEqual([["", "const-mismatch"]]);
    expect(named({ const: false }, false)).toEqual([]);
    expect(named({ const: false }, 0)).toEqual([["", "const-mismatch"]]);
  });

  test("anyOf passes on one match and reports every alternative on none", () => {
    const schema: Json = { anyOf: [{ const: false }, { type: "string" }] };
    expect(named(schema, "a")).toEqual([]);
    expect(named(schema, false)).toEqual([]);
    const issues = validate(schema, 5);
    expect(issues.map((i) => i.reason)).toEqual(["any-of-mismatch"]);
    expect(issues[0]?.branches?.map((branch) => branch.map((i) => i.reason))).toEqual([["const-mismatch"], ["type-mismatch"]]);
    expect(formatIssue(issues[0] as NonNullable<(typeof issues)[0]>)).toContain("alternative 2:");
  });

  test("$ref to the root and to $defs, and the title and description annotations", () => {
    const tree: Json = {
      title: "tree",
      description: "a node with children",
      type: "object",
      properties: { name: { $ref: "#/$defs/text" }, children: { type: "array", items: { $ref: "#" } } },
      required: ["name"],
      additionalProperties: false,
      $defs: { text: { type: "string", minLength: 1 } },
    };
    expect(named(tree, { name: "a", children: [{ name: "b" }] })).toEqual([]);
    expect(named(tree, { name: "a", children: [{ name: "" }] })).toEqual([["/children/0/name", "too-short"]]);
  });

  test("a $ref that loops without consuming the instance is reported, not run forever", () => {
    const schema: Json = { $ref: "#/$defs/a", $defs: { a: { $ref: "#/$defs/a" } } };
    expect(named(schema, 1)).toEqual([["", "ref-cycle"]]);
  });

  test("pointer paths escape ~ and /", () => {
    const schema: Json = { type: "object", properties: { "a/b": { type: "string" }, "c~d": { type: "string" } } };
    expect(named(schema, { "a/b": 1, "c~d": 2 })).toEqual([
      ["/a~1b", "type-mismatch"],
      ["/c~0d", "type-mismatch"],
    ]);
  });
});

describe("unknown keywords fail", () => {
  const withUnknown: Json = { type: "object", properties: { a: { type: "string", format: "date" } } };

  test("checkSchema names the keyword's place", () => {
    expect(namedSchema(withUnknown)).toEqual([["/properties/a/format", "unknown-keyword"]]);
    expect(namedSchema({ type: "object", minimum: 1 })).toEqual([["/minimum", "unknown-keyword"]]);
    expect(namedSchema({ type: "object", oneOf: [] })).toEqual([["/oneOf", "unknown-keyword"]]);
  });

  test("validate refuses to run with such a schema", () => {
    expect(() => validate(withUnknown, {})).toThrow(/unknown-keyword/);
  });

  test("a type that is not supported fails", () => {
    expect(namedSchema({ type: "number" })).toEqual([["/type", "enum-mismatch"]]);
  });

  test("a schema that is not an object fails", () => {
    expect(() => validate(true, 1)).toThrow(/must be an object/);
    expect(namedSchema({ properties: { a: true } })).toEqual([["/properties/a", "type-mismatch"]]);
  });
});

describe("checkSchema: what a schema cannot say about itself", () => {
  test("a $ref that does not resolve", () => {
    expect(namedSchema({ type: "object", properties: { a: { $ref: "#/$defs/missing" } } })).toEqual([["/properties/a/$ref", "unresolved-ref"]]);
  });

  test("a $ref outside the two supported forms", () => {
    expect(namedSchema({ $ref: "other.json#/x" })).toEqual([["/$ref", "pattern-mismatch"]]);
  });

  test("a pattern that is not a regular expression", () => {
    expect(namedSchema({ type: "string", pattern: "(" })).toEqual([["/pattern", "invalid-pattern"]]);
  });

  test("a required name that is not declared", () => {
    expect(namedSchema({ type: "object", properties: { a: { type: "string" } }, required: ["a", "b"] })).toEqual([["/required", "required-not-declared"]]);
    expect(namedSchema({ type: "object", required: ["a"] })).toEqual([["/required", "required-not-declared"]]);
  });

  test("a keyword value of the wrong shape", () => {
    expect(namedSchema({ type: "array", minItems: "1" })).toEqual([["/minItems", "type-mismatch"]]);
    expect(namedSchema({ type: "object", required: ["a", "a"], properties: { a: {} } })).toEqual([["/required/1", "duplicate-items"]]);
    expect(namedSchema({ type: "array", uniqueItems: false })).toEqual([["/uniqueItems", "const-mismatch"]]);
    expect(namedSchema({ $schema: "http://json-schema.org/draft-07/schema#" })).toEqual([["/$schema", "const-mismatch"]]);
  });

  test("an unknown keyword is reported inside anyOf and additionalProperties too", () => {
    expect(checkSchema({ type: "object", additionalProperties: { type: "string", format: "x" } }).map((i) => i.reason)).toEqual(["any-of-mismatch"]);
    expect(namedSchema({ anyOf: [{ format: "x" }] })).toEqual([["/anyOf/0/format", "unknown-keyword"]]);
  });
});

describe("the checker validates itself", () => {
  test("the meta schema is accepted by the meta schema", () => {
    expect(validate(META_SCHEMA, META_SCHEMA)).toEqual([]);
    expect(checkSchema(META_SCHEMA)).toEqual([]);
  });

  test("the meta schema lists exactly the supported keywords", () => {
    const schemaDef = (META_SCHEMA as { $defs: { schema: { properties: Record<string, Json> } } }).$defs.schema;
    expect(Object.keys(schemaDef.properties).sort()).toEqual([...KEYWORDS].sort());
  });

  test("every supported keyword is used by the meta schema or by a schema under spec/", () => {
    const used = new Set<string>();
    const collect = (node: Json, inMap: boolean): void => {
      if (Array.isArray(node)) return node.forEach((item) => collect(item, false));
      if (typeof node !== "object" || node === null) return;
      for (const [key, child] of Object.entries(node)) {
        // Keys of a `properties` or `$defs` map are names, not keywords.
        if (!inMap) used.add(key);
        collect(child, !inMap && (key === "properties" || key === "$defs"));
      }
    };
    collect(META_SCHEMA, false);
    for (const file of schemaFiles(SPEC)) collect(readJson(file), false);
    const unused = KEYWORDS.filter((keyword) => !used.has(keyword));
    expect(unused).toEqual([]);
  });

  test("every schema under spec/ passes checkSchema", () => {
    const files = schemaFiles(SPEC);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) expect(checkSchema(readJson(file)).map((i) => formatIssue(i))).toEqual([]);
  });
});

function schemaFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return schemaFiles(path);
    return name.endsWith(".schema.json") ? [path] : [];
  });
}
