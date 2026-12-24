import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { trackedFiles } from "../evidence/load.ts";
import { parseStrictJson } from "../gen-matrix/strict-json.ts";
import { readJson } from "../schema/meta.ts";
import { checkSchema, formatIssue, type Json } from "../schema/validate.ts";
import { checkSessionContract, contractPath, type SessionReason } from "./check.ts";

const ROOT = resolve(import.meta.dir, "../..");
const SCHEMA = readJson(join(ROOT, "spec/session-contract.schema.json"));
const WIRE_ENGINES = ["postgres", "mysql", "mariadb"];
const ENGINES = [...WIRE_ENGINES, "sqlite"];
const FILES = new Set(trackedFiles(ROOT));
const CONDITIONS = new Set((readJson(join(ROOT, "spec/errors/taxonomy.json")) as { conditions: { id: string }[] }).conditions.map((c) => c.id));

type Doc = { [key: string]: any }; // test documents are edited freely, then checked
const load = (engine: string): Doc => structuredClone(readJson(join(ROOT, contractPath(engine)))) as Doc;
const check = (engine: string, doc: Doc) => checkSessionContract({ schema: SCHEMA, path: contractPath(engine), document: doc as Json, trackedFiles: FILES, conditions: CONDITIONS });
const reasons = (engine: string, doc: Doc): SessionReason[] => check(engine, doc).map((i) => i.reason);
const byId = (list: Doc[], id: string): Doc => list.find((x) => x.id === id) as Doc;

describe("the session contracts", () => {
  test("the schema is one the checker accepts", () => {
    expect(checkSchema(SCHEMA).map((i) => formatIssue(i))).toEqual([]);
  });

  for (const engine of ENGINES) {
    test(`${engine} is valid, has no duplicate key and names only tracked sources`, () => {
      const parsed = parseStrictJson(readFileSync(join(ROOT, contractPath(engine)), "utf8"));
      expect(parsed).toMatchObject({ ok: true, duplicates: [] });
      expect(check(engine, load(engine)).map((i) => formatIssue(i))).toEqual([]);
    });
  }
});

// The cases the task names, asserted on the data so that an edit cannot quietly drop one.
describe("decided values", () => {
  for (const engine of ["mysql", "mariadb"]) {
    test(`${engine} pins utf8mb4 and +00:00 and refuses the four character sets (FS-09b)`, () => {
      const { variables, samples } = load(engine);
      expect(byId(variables, "time-zone").connect).toEqual({ action: "set-and-verify", value: "+00:00" });
      for (const id of ["character-set-client", "character-set-connection", "character-set-results"]) {
        expect(byId(variables, id).connect).toEqual({ action: "set-and-verify", value: "utf8mb4", statement: "SET NAMES utf8mb4" });
      }
      for (const id of ["character-set-client", "character-set-connection", "character-set-results", "result-collation"]) {
        expect(byId(variables, id).refuse.values).toEqual(["utf16", "utf32", "ucs2", "latin1"]);
      }
      expect(samples.map((s: Doc) => s.id)).toContain("init-connect-changes-state-after-login");
    });
  }

  test("PostgreSQL decoding reads none of DateStyle, IntervalStyle and bytea_output (FS-21)", () => {
    const { variables, samples } = load("postgres");
    for (const id of ["date-style", "interval-style", "bytea-output"]) expect(byId(variables, id).decoding).toBe("independent");
    expect(byId(variables, "bytea-output").report).toBe("none");
    for (const id of ["supavisor-stale-date-style", "bytea-output-never-reported", "supavisor-drops-startup-settings"]) expect(byId(samples, id)).toBeDefined();
  });

  test("Supavisor cancel is server-timeout-only in every mode (FS-19)", () => {
    const modes = load("postgres").endpoints.filter((e: Doc) => e.pooler === "supavisor");
    expect(modes.map((e: Doc) => e.cancel)).toEqual(["server-timeout-only", "server-timeout-only", "server-timeout-only"]);
  });

  test("SQLite sets busy_timeout first, checks the version floor and has no pooler (ADR 046)", () => {
    const { variables, endpoints, samples } = load("sqlite");
    expect(variables.slice(0, 4).map((v: Doc) => v.id)).toEqual(["busy-timeout", "journal-mode", "synchronous", "foreign-keys"]);
    expect(byId(variables, "library-version").refuse.when).toContain("3.51.3");
    expect(byId(samples, "library-below-floor")).toMatchObject({ driver: "refuses", facts: [{ variable: "library-version" }] });
    expect(endpoints.map((e: Doc) => [e.pooler, e.mode])).toEqual([["none", "direct"]]);
  });

  test("a PostgreSQL release is DISCARD ALL only, and only COMMIT behind a transaction pooler", () => {
    const { release } = load("postgres");
    const sends = (id: string): string[] => byId(release.samples, id).sends.map((s: Doc) => s.statement);
    expect(sends("commit-resets-in-one-flight")).toEqual(["COMMIT", "DISCARD ALL"]);
    expect(sends("pooled-commit-is-only-commit")).toEqual(["COMMIT"]);
    expect(byId(release.procedures, "own-backend").flights).toBe("one");
    expect(release.transactionSettings).toMatchObject({ statement: "SELECT set_config($1, $2, true)", flight: "with-begin", errorField: "batchIndex" });
  });

  test("pool.query refuses the same words on every PostgreSQL endpoint (ADR 064, ADR 074)", () => {
    const { release } = load("postgres");
    const endpoints: string[] = load("postgres").endpoints.map((e: Doc) => e.id);
    for (const endpoint of endpoints) {
      const rules = release.refusals.filter((r: Doc) => r.holders.includes("pool-statement") && r.endpoints.includes(endpoint));
      expect(rules.flatMap((r: Doc) => r.words).sort()).toEqual(["CREATE", "DECLARE", "LISTEN", "LOAD", "PREPARE", "RESET", "SELECT INTO", "SET"]);
    }
    expect(byId(release.samples, "set-on-pool-query")).toMatchObject({ error: "session-statement-on-pooled-query", sends: [] });
    expect(byId(release.samples, "listen-on-pool-query")).toMatchObject({ error: "listen-on-pooled-statement", sends: [] });
    expect(byId(release.samples, "dropped-timezone")).toMatchObject({ error: "timezone-not-supported-by-pooler", sends: [] });
  });

  for (const engine of ["mysql", "mariadb"]) {
    test(`${engine} resets with COM_RESET_CONNECTION, selects the connect database, then pins and reads back`, () => {
      const { release } = load(engine);
      const sends = (id: string): string[] => byId(release.samples, id).sends.map((s: Doc) => s.statement.split(" @@")[0]);
      expect(sends("commit-resets-and-repins")).toEqual(["COMMIT", "COM_RESET_CONNECTION", "COM_INIT_DB", "SET NAMES utf8mb4", "SET time_zone='+00:00'", "SET SESSION session_track_transaction_info='STATE'", "SHOW VARIABLES WHERE Variable_name IN ('character_set_client','character_set_connection','character_set_results','time_zone','pseudo_thread_id')"]);
      expect(sends("no-connect-database")).not.toContain("COM_INIT_DB");
      expect(sends("no-connect-database")).toContain("SET session_track_schema=1");
      expect(byId(release.samples, "changed-schema-without-database")).toMatchObject({ closes: true, sends: [{ statement: "COMMIT" }] });
    });
  }

  test("SQLite does not set journal_mode by default, and NORMAL is an opt-in (ADR 063)", () => {
    const { variables, release } = load("sqlite");
    expect(byId(variables, "journal-mode").connect).toEqual({ action: "set-and-verify-on-opt-in", value: "wal" });
    expect(byId(variables, "synchronous").connect).toEqual({ action: "set-and-verify", value: "2", optIn: ["1"] });
    expect(release.procedures.flatMap((p: Doc) => p.steps).filter((s: Doc) => s.statement?.includes("journal_mode"))).toEqual([]);
  });

  for (const engine of ENGINES) {
    test(`${engine}: a second release and a use after release are the same typed error`, () => {
      const { release } = load(engine);
      expect(release.guard).toMatchObject({ allocatesPerAcquire: false, secondRelease: "handle-released", useAfterRelease: "handle-released" });
      expect(byId(release.samples, "second-release")).toMatchObject({ error: "handle-released", sends: [] });
    });
  }

  for (const engine of WIRE_ENGINES) {
    test(`${engine}: liveness defaults (FS-22)`, () => {
      const { liveness } = load(engine);
      expect(Object.fromEntries(liveness.map((l: Doc) => [l.id, l.default]))).toMatchObject({
        "tcp-keepalive": "on",
        "connect-deadline": "on",
        "acquire-ping": "on",
        "statement-timeout": "off",
      });
    });
  }
});

describe("planted faults fail by name", () => {
  const plants: [string, string, (doc: Doc) => void, SessionReason][] = [
    ["an unknown field", "postgres", (d) => (d.extra = "x"), "unknown-property"],
    ["a duplicate variable", "postgres", (d) => d.variables.push(structuredClone(d.variables[1])), "duplicate-id"],
    ["a pooler mode left out", "postgres", (d) => (d.endpoints = d.endpoints.filter((e: Doc) => e.id !== "odyssey-statement")), "missing-pooler-mode"],
    ["a pooler in mode direct", "postgres", (d) => (d.endpoints[1].mode = "direct"), "direct-mismatch"],
    ["an effect on no variable", "postgres", (d) => (byId(d.endpoints, "pgbouncer-transaction").effects[0].variable = "nope"), "unknown-variable"],
    ["an effect that says nothing", "postgres", (d) => byId(d.endpoints, "pgbouncer-transaction").effects.push({ variable: "role", sources: ["README.md"] }), "effect-without-fact"],
    ["a sample that says more than the endpoint", "postgres", (d) => (byId(d.samples, "supavisor-stale-date-style").facts[0].report = "accurate"), "fact-not-in-effect"],
    ["a sample on no endpoint", "postgres", (d) => (d.samples[0].endpoint = "nope"), "unknown-endpoint"],
    ["a wrong escaping example", "postgres", (d) => (d.sessionDefaults[0].examples[2].encoded = '"my schema", "a"b"'), "encoding-mismatch"],
    ["a NUL in a default", "postgres", (d) => d.sessionDefaults[1].examples.push({ input: ["a\0b"], encoded: "a\0b" }), "encoding-mismatch"],
    ["a list sent verbatim", "postgres", (d) => (d.sessionDefaults[0].encoding = "verbatim"), "encoding-type-mismatch"],
    ["a source that is not a file", "mysql", (d) => (d.variables[0].sources = ["research/nope.md"]), "missing-source"],
    ["a pin the driver also refuses", "mysql", (d) => (byId(d.variables, "character-set-results").connect.value = "latin1"), "pinned-value-refused"],
    ["a pin without a value", "mariadb", (d) => delete byId(d.variables, "time-zone").connect.value, "pin-without-value"],
    ["refusing without the role", "mariadb", (d) => (byId(d.variables, "result-collation").roles = ["tracked"]), "refuse-mismatch"],
    ["a refusal sample for an allowed value", "mariadb", (d) => (byId(d.samples, "refuse-utf16-results").value = "utf8mb4"), "sample-unsupported"],
    ["a pin sample for an unpinned variable", "mysql", (d) => d.samples[0].facts.push({ variable: "sql-mode" }), "sample-unsupported"],
    ["an endpoint with no release procedure", "postgres", (d) => d.release.procedures[0].endpoints.shift(), "release-coverage"],
    ["a reset behind a transaction pooler", "postgres", (d) => d.release.procedures[1].steps.push({ id: "x", runs: "reset-all", statement: "DISCARD ALL" }), "state-behind-pooler"],
    ["a release need nothing meets", "mysql", (d) => (d.release.procedures[0].meets = []), "need-unmet"],
    ["a sample that skips the reset", "postgres", (d) => byId(d.release.samples, "commit-resets-in-one-flight").sends.pop(), "release-sample-mismatch"],
    ["a release that forgets the database", "mysql", (d) => byId(d.release.samples, "commit-resets-and-repins").sends.splice(2, 1), "release-sample-mismatch"],
    ["a changed schema that is pooled", "mysql", (d) => delete byId(d.release.samples, "changed-schema-without-database").closes, "release-sample-mismatch"],
    ["schema tracking that is no variable", "mariadb", (d) => (d.release.closeOnSchemaChange.variable = "nope"), "unknown-variable"],
    ["a refused default that is no default", "postgres", (d) => (d.release.startupValues.refused[0].key = "role"), "unknown-default"],
    ["a refused default that connects", "postgres", (d) => delete byId(d.release.samples, "dropped-timezone").error, "release-sample-mismatch"],
    ["a refused call that sends", "mariadb", (d) => byId(d.release.samples, "second-release").sends.push({ statement: "ROLLBACK" }), "release-sample-mismatch"],
    ["an error nothing declares", "sqlite", (d) => (d.release.guard.secondRelease = "nope"), "unknown-error"],
    ["a condition outside the taxonomy", "postgres", (d) => (d.release.errors[1].condition = "nope"), "unknown-condition"],
    ["a refusal for no holder", "sqlite", (d) => (d.release.refusals[0].holders = ["nobody"]), "unknown-holder"],
    ["a reset to a startup value nothing sends", "postgres", (d) => (byId(d.variables, "role").resetTarget = "startup-value"), "reset-without-startup-role"],
  ];
  for (const [name, engine, plant, reason] of plants) {
    test(name, () => {
      const doc = load(engine);
      plant(doc);
      expect(reasons(engine, doc)).toContain(reason);
    });
  }

  test("a contract in the wrong folder", () => {
    const issues = checkSessionContract({ schema: SCHEMA, path: contractPath("mysql"), document: load("mariadb") as Json, trackedFiles: FILES, conditions: CONDITIONS });
    expect(issues.map((i) => i.reason)).toEqual(["path-mismatch"]);
  });
});
