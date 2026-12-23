// What an entry declares and what a connection has (ADR 066). No database server: the wire engines'
// capabilities() is a pure function of the login facts and the endpoint, and SQLite opens in memory.
import { describe, expect, test } from "bun:test";
import { CAPABILITY_MODEL, endpointRestrictions, isWithin, narrow, NO_CAPABILITIES, type CapabilityName, type CapabilitySet, type EndpointProfile, type LoginFacts } from "../../src/platform/contracts/index.ts";
import * as mariadbEntry from "../../src/entry/mariadb/index.ts";
import * as mysqlEntry from "../../src/entry/mysql/index.ts";
import * as postgresEntry from "../../src/entry/postgres/index.ts";
import * as sqliteEntry from "../../src/entry/sqlite/index.ts";

const ENTRIES = [
  { id: "postgres", declared: postgresEntry.capabilities, engine: postgresEntry.postgres },
  { id: "mysql", declared: mysqlEntry.capabilities, engine: mysqlEntry.mysql },
  { id: "mariadb", declared: mariadbEntry.capabilities, engine: mariadbEntry.mariadb },
  { id: "sqlite", declared: sqliteEntry.capabilities, engine: sqliteEntry.sqliteEngine() },
];
const NAMES = Object.keys(CAPABILITY_MODEL) as CapabilityName[];

const POOLERS = [undefined, "pgbouncer", "supavisor", "pgdog", "maxscale", "proxysql", "proxy", "unheard-of"];
const MODES = [undefined, "direct", "session", "transaction", "statement"] as const;
const ENDPOINTS = POOLERS.flatMap((pooler) => MODES.map((mode) => ({ ...(pooler === undefined ? {} : { pooler }), ...(mode === undefined ? {} : { mode }) }) as EndpointProfile));
const FACTS: LoginFacts[] = [
  { version: "19.0", params: {} },
  { version: "5.5.30", params: { connectionId: "1", greetingConnectionId: "2" } },
  { version: "19.0", params: { "pgbouncer.version": "1.26.1", "pgbouncer.pool_mode": "transaction" } },
];

describe("capabilities", () => {
  test("capabilities.declared-per-entry: frozen, complete and readable without a connection", () => {
    for (const { id, declared } of ENTRIES) {
      expect([id, Object.isFrozen(declared), Object.isFrozen(declared.tlsModes)]).toEqual([id, true, true]);
      expect(Object.keys(declared)).toEqual(NAMES);
    }
  });

  test("capabilities.declared-per-entry: the direct connection of each engine has exactly what its entry declares", () => {
    for (const { id, declared, engine } of ENTRIES) expect([id, engine.capabilities(FACTS[0]!, {})]).toEqual([id, declared]);
  });

  test("capabilities.declared-per-entry: the platform's rules agree with what is declared", () => {
    for (const { id, declared, engine } of ENTRIES) {
      expect([id, declared.verifiableCommit]).toEqual([id, engine.commitProbe !== undefined]);
      // What makes `transaction()` write one statement at a time: the MySQL family only (ADR 067).
      expect([id, declared.pipelining && !declared.pipeliningInTransaction]).toEqual([id, id === "mysql" || id === "mariadb"]);
    }
  });

  for (const { id, declared, engine } of ENTRIES) {
    test(`capabilities.connection-only-narrows: ${id}, over every endpoint declaration and login`, () => {
      for (const endpoint of ENDPOINTS) {
        for (const facts of FACTS) {
          const set = engine.capabilities(facts, endpoint);
          expect({ endpoint, within: isWithin(set, declared) }).toEqual({ endpoint, within: true });
          expect(Object.keys(set)).toEqual(NAMES);
        }
      }
    });
  }

  test("capabilities.connection-only-narrows: a sqlite connection", async () => {
    const pool = sqliteEntry.createPool();
    const conn = await pool.connect();
    expect([Object.isFrozen(conn.capabilities), isWithin(conn.capabilities, sqliteEntry.capabilities)]).toEqual([true, true]);
    conn.release();
    await pool.close();
  });

  test("capabilities.connection-only-narrows: narrow never raises a value, whatever the restriction says", () => {
    const everything = Object.fromEntries(
      NAMES.map((n) => {
        const rule = CAPABILITY_MODEL[n];
        return [n, "members" in rule ? rule.members : rule.values[0]];
      }),
    ) as unknown as CapabilitySet;
    expect(narrow(NO_CAPABILITIES, everything)).toEqual(NO_CAPABILITIES);
    expect(narrow(everything, {})).toEqual(everything);
    expect(narrow(everything, NO_CAPABILITIES)).toEqual(NO_CAPABILITIES);
    for (const name of NAMES) {
      expect([name, isWithin(everything, narrow(everything, { [name]: NO_CAPABILITIES[name] }))]).toEqual([name, false]);
    }
    expect(narrow(everything, { cancel: "a-new-word" as never }).cancel).toBe("none");
  });

  test("capabilities.connection-only-narrows: a cancel that asks no server reports no outcome", () => {
    expect(postgresEntry.postgres.capabilities(FACTS[0]!, { pooler: "supavisor" }).cancelOutcome).toBe("unknown");
  });

  test("capabilities.connection-only-narrows: a pooler takes named statements, and a shared one LISTEN", () => {
    const claimed: CapabilitySet = { ...NO_CAPABILITIES, namedStatements: "direct-opt-in", listen: true };
    const under = (endpoint: EndpointProfile) => {
      const { namedStatements, listen } = narrow(claimed, endpointRestrictions(endpoint));
      return [namedStatements, listen];
    };
    expect(under({})).toEqual(["direct-opt-in", true]);
    expect(under({ mode: "direct" })).toEqual(["direct-opt-in", true]);
    expect(under({ pooler: "pgbouncer", mode: "session" })).toEqual(["none", true]);
    expect(under({ pooler: "pgbouncer" })).toEqual(["none", false]);
    expect(under({ mode: "transaction" })).toEqual(["none", false]);
  });

  test("capabilities.declared-per-entry: sqlite sees a COMMIT written by hand inside transaction()", async () => {
    const pool = sqliteEntry.createPool();
    let later: unknown;
    const failed = await pool
      .transaction(async (tx) => {
        await tx.query("COMMIT");
        later = await tx.query("select 1").catch((e: unknown) => e);
      })
      .catch((e: unknown) => e);
    expect((later as { condition?: string }).condition).toBe("transaction-ended");
    expect((failed as { transactionState?: string }).transactionState).toBe("committed");
    await pool.close();
  });
});
