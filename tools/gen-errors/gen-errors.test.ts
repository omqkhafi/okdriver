import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checkSchema, validate, type Json } from "../schema/validate.ts";
import { check, load, REPO_ROOT, type Input } from "./check.ts";
import { CODE_FILE, DOC_FILE, generate, TEST_FILE } from "./generate.ts";
import { errorFromCondition, isOutcomeUnknown, mapPostgresError, TABLES } from "./generated/errors.ts";

type Obj = { [key: string]: Json };
const input = load();
const defs = (input.schema as Obj).$defs as { [name: string]: { enum?: Json[] } & Obj };
const sampleDoc = (engine: string): Obj => input.samples.find((d) => (d.value as Obj).engine === engine)!.value as Obj;

describe("documents", () => {
  test("the schema is in the supported subset and every document passes", () => {
    expect(checkSchema(input.schema)).toEqual([]);
    for (const doc of [input.taxonomy, ...input.tables, ...input.samples]) expect(validate(input.schema, doc.value)).toEqual([]);
    expect(check(input)).toEqual([]);
  });

  test("there are samples and a table for all four engines and four service targets", () => {
    const targets = ["postgres", "mysql", "mariadb", "sqlite", "d1", "durable-objects", "libsql", "turso"];
    expect(input.tables.map((d) => (d.value as Obj).target).sort()).toEqual([...targets].sort());
    expect(input.samples.map((d) => (d.value as Obj).engine).sort()).toEqual([...targets].sort());
  });

  test("the roadmap section 5 values come first, unchanged", () => {
    const roadmap: Record<string, string> = {
      class: "connection auth tls protocol syntax constraint serialization deadlock timeout cancelled resource capability internal",
      phase: "connect auth prepare bind execute fetch commit close",
      statementOutcome: "not-sent rejected-no-effects rejected-effects-possible applied partially-applied unknown",
      transactionState: "none open committed rolled-back implicitly-committed failed-open unknown",
      retry: "safe safe-in-new-transaction never caller-decides",
    };
    for (const [name, list] of Object.entries(roadmap)) {
      const values = list.split(" ");
      expect(defs[name]!.enum!.slice(0, values.length)).toEqual(values);
    }
    expect(Object.keys(defs.error!.properties as Obj)).toEqual(expect.arrayContaining(["class", "phase", "statementOutcome", "transactionState", "retry", "vendor", "redacted"]));
    expect(defs.class!.enum).toContain("data");
    expect(defs.phase!.enum).toContain("queue");
  });

  const planted = (change: (input: Input) => void): string => {
    const copy = structuredClone(input);
    change(copy);
    return check(copy).join("\n");
  };
  const table = (i: Input, target: string): Obj & { rules: Obj[] } => i.tables.find((d) => (d.value as Obj).target === target)!.value as Obj & { rules: Obj[] };
  const firstCase = (i: Input): Obj & { expected: Obj } => (i.samples.find((d) => (d.value as Obj).engine === "postgres")!.value as { cases: (Obj & { expected: Obj })[] }).cases[0]!;

  test("planted faults fail with a named reason", () => {
    expect(planted((i) => (firstCase(i).expected.class = "oops"))).toContain("enum-mismatch");
    expect(planted((i) => delete firstCase(i).expected.redacted)).toContain("missing-required");
    expect(planted((i) => (firstCase(i).expected.parameters = "x"))).toContain("unknown-property");
    expect(planted((i) => table(i, "postgres").rules.push(table(i, "postgres").rules[0]!))).toContain("duplicate-rule");
    expect(planted((i) => table(i, "mysql").rules.push({ match: { code: "1062" }, name: "x", class: "data", verification: "expected" }))).toContain("bad-code");
    expect(planted((i) => (table(i, "d1").inherits = "postgres"))).toContain("bad-inherits");
    expect(planted((i) => (table(i, "postgres").rules[0]!.namesInMessage = ["table"]))).toContain("bad-names");
    expect(planted((i) => Object.assign(firstCase(i).expected, { statementOutcome: "unknown", retry: "safe" }))).toContain("unsafe-retry");
  });
});

describe("generated files", () => {
  test("equal the regenerated output, so an edit by hand fails", () => {
    for (const [path, content] of Object.entries(generate())) expect(readFileSync(join(REPO_ROOT, path), "utf8")).toBe(content);
  });

  test("the generated folder holds nothing else", () => {
    expect(readdirSync(join(REPO_ROOT, "tools/gen-errors/generated")).map((f) => `tools/gen-errors/generated/${f}`).sort()).toEqual([TEST_FILE, CODE_FILE].sort());
    expect(Object.keys(generate()).sort()).toEqual([DOC_FILE, TEST_FILE, CODE_FILE].sort());
  });
});

describe("mapping rules", () => {
  test("no server free text reaches any field (ER-04)", () => {
    const secret = "PLANTED-9d1f";
    const raw = { code: "23505", message: secret, detail: secret, hint: secret, where: secret };
    const error = mapPostgresError(raw, { phase: "execute", sent: true, tx: "idle" });
    expect(JSON.stringify(error)).not.toContain(secret);
    expect(error.redacted).toBe(true);
    // The planted values of the samples are real inputs: without them the assertion would prove nothing.
    const cases = sampleDoc("postgres").cases as Obj[];
    expect(cases.some((c) => Array.isArray(c.planted) && JSON.stringify(c.raw).includes(c.planted[0] as string))).toBe(true);
  });

  test("an opt-in returns the server text unchanged, and redacted says that text was withheld", () => {
    const raw = { code: "22000", message: "got 'a' for $1 = 'a'", detail: "Key (k)=(a)", hint: "a", where: "a" };
    const context = { phase: "execute", sent: true, tx: "idle" } as const;
    const all = mapPostgresError(raw, { ...context, call: { includeServerText: true, includeServerDetail: true } });
    expect([all.serverMessage, all.serverDetail, all.serverHint, all.serverWhere]).toEqual([raw.message, raw.detail, raw.hint, raw.where]);
    expect(all.redacted).toBe(false);
    expect(mapPostgresError(raw, { ...context, call: { includeServerText: true } }).redacted).toBe(true);
    expect(mapPostgresError({ code: "22000" }, context).redacted).toBe(false);
  });

  test("a connect failure without attempts is refused (CP-05)", () => {
    const context = { phase: "connect", sent: false, tx: "idle" } as const;
    expect(() => errorFromCondition("connect-failed", context)).toThrow("at least one attempt");
    expect(() => errorFromCondition("connect-failed", context, [])).toThrow("at least one attempt");
  });

  test("an unknown outcome is never retried, whatever the code", () => {
    for (const rule of TABLES.postgres.rules) {
      if (typeof rule.match.code !== "string") continue;
      const error = mapPostgresError({ code: rule.match.code }, { phase: "commit", sent: true, tx: "in-tx" });
      if (isOutcomeUnknown(error)) expect(error.retry).toBe("never");
    }
  });
});
