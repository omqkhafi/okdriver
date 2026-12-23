// Hermetic: no server, no dependency. The planted faults show that the conformance checks can fail.
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { ServiceCore, Statement, Value } from "./contracts/service-core.ts";
import { LEAK, members, scan } from "./scripts/count.ts";
import { decode, encode } from "./src/engines/hrana.ts";
import { classOfCode, closedError, fromMessage, throwIfAborted } from "./src/engines/shared.ts";
import { conformance } from "./src/platform/conformance.ts";
import { failure } from "./src/platform/failure.ts";

const here = (p: string) => new URL(p, import.meta.url);

type Fault = "none" | "rounds-integers" | "batch-not-atomic" | "stale-affected-rows" | "drops-duplicate-columns";

/** A core over a real SQLite database, correct or with one planted fault. */
function control(fault: Fault): ServiceCore {
  const db = new Database(":memory:", { safeIntegers: true });
  let closed = false;
  let stale = 0;
  const call = async <T>(signal: AbortSignal, f: () => T): Promise<T> => {
    if (closed) throw closedError();
    throwIfAborted(signal);
    try {
      return f();
    } catch (e) {
      const code = (e as { code?: string }).code ?? "SQLITE_ERROR";
      throw failure(classOfCode(code), "rejected", (e as Error).message, code);
    }
  };
  const run = (s: Statement) => {
    const r = db.query(s.sql).run(...(s.params as never[]));
    const changes = Number(r.changes);
    if (fault === "stale-affected-rows") {
      stale = changes === 0 ? stale : changes;
      return { affectedRows: stale, lastInsertId: r.lastInsertRowid };
    }
    return { affectedRows: /^(create|drop)/i.test(s.sql) ? 0 : changes, lastInsertId: r.lastInsertRowid };
  };
  return {
    open: async () => ({
      version: null,
      capabilities: { interactiveTransactions: false, atomicBatch: true, cancel: "none", abortReleasesCaller: false, int64: "exact" },
    }),
    query: (s, signal) =>
      call(signal, () => {
        const statement = db.query(s.sql);
        let rows = statement.values(...(s.params as never[])) as Value[][];
        let names = statement.columnNames as string[];
        if (fault === "drops-duplicate-columns") names = [...new Set(names)];
        if (fault === "rounds-integers") rows = rows.map((r) => r.map((v) => (typeof v === "bigint" ? Number(v) : v)));
        return { columns: names.map((name) => ({ name, reportedType: null })), rows };
      }),
    run: (s, signal) => call(signal, () => run(s)),
    batch: (list, signal) =>
      call(signal, () => (fault === "batch-not-atomic" ? list.map(run) : db.transaction(() => list.map(run))())),
    close: async () => {
      closed = true;
      db.close();
    },
  };
}

const failed = async (fault: Fault) => (await conformance(control(fault), { settleMs: 0 })).checks.filter((c) => c.verdict === "fail").map((c) => c.name);

describe("conformance", () => {
  test("a correct core passes every check", async () => {
    expect(await failed("none")).toEqual([]);
  }, 30_000);
  test.each([
    ["rounds-integers", "values"],
    ["batch-not-atomic", "batch-atomic"],
    ["stale-affected-rows", "effects"],
    ["drops-duplicate-columns", "query"],
  ] as const)("planted %s fails %s", async (fault, check) => {
    expect(await failed(fault)).toContain(check);
  }, 30_000);
});

test("the rule file is the one that was hashed", async () => {
  const hash = new Bun.CryptoHasher("sha256").update(readFileSync(here("rules.json"))).digest("hex");
  expect(readFileSync(here("results/rules.sha256"), "utf8")).toStartWith(hash);
});

test("the rule file's leak words are the scanned words", () => {
  const rule: string = JSON.parse(readFileSync(here("rules.json"), "utf8")).transport_leak;
  expect(rule.match(/: (.*)\.$/)![1]!.split(", ")).toEqual([...LEAK]);
});

test("the counting scan finds each planted hit", () => {
  const rules = (source: string) => scan("x.ts", source).map((h) => h.rule);
  expect(rules(`const a = "sqld";`)).toEqual(["engine-name-literal"]);
  expect(rules(`const tursoThing = 1;`)).toEqual(["engine-name-identifier"]);
  expect(rules(`run("SELECT 1");`)).toEqual(["sql-keyword-literal"]);
  expect(rules(`core.baton;`)).toEqual(["transport-leak"]);
  expect(rules(`if (target.id === "x") {}`)).toEqual(["branch-on-descriptor-id-or-class"]);
  expect(rules(`// sqld transport url\nconst ok = 1;`)).toEqual([]);
  expect(members("export interface A {\n  readonly b: number;\n  c?(d: string): void;\n}\n")).toEqual([
    { iface: "A", name: "b" },
    { iface: "A", name: "c" },
  ]);
});

test("Hrana values round-trip", () => {
  for (const v of [null, 9007199254740993n, -(2n ** 63n), 1.5, "é"]) expect(decode(encode(v))).toEqual(v);
  expect(decode(encode(7))).toBe(7n);
  expect(decode(encode(new Uint8Array([0, 255])))).toEqual(new Uint8Array([0, 255]));
});

test("an error code is read from the message, the primary one", () => {
  const e = fromMessage(new Error("D1_ERROR: UNIQUE constraint failed: t.a: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_UNIQUE)"));
  expect([e.class, e.code, e.outcome]).toEqual(["constraint", "SQLITE_CONSTRAINT", "rejected"]);
  expect(fromMessage(new Error("boom")).outcome).toBe("unknown");
});
