// The condition a session contract names for a refusal is the one the driver raises, for every engine,
// holder, endpoint and first word of the contract's `release.refusals`. A pooled statement is refused
// before anything is sent, so those rows need no server; the held holders do. Variables as in
// postgres.test.ts and mysql.test.ts.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { mariadb } from "../../src/engines/mariadb/index.ts";
import { mysql } from "../../src/engines/mysql/index.ts";
import { postgres } from "../../src/engines/postgres/index.ts";
import { createPool as sqlitePool } from "../../src/entry/sqlite/index.ts";
import type { EndpointProfile, Pool, WireEngine } from "../../src/platform/contracts/index.ts";
import { createWirePool } from "../../src/platform/index.ts";
import { tcpTransport } from "../../src/transports/index.ts";
import { server, serverVariable } from "./wire.ts";

interface Release {
  readonly refusals: readonly { id: string; holders: string[]; endpoints: string[]; words: string[]; error: string }[];
  readonly errors: readonly { id: string; condition: string }[];
}

const release = (engine: string): Release => JSON.parse(readFileSync(join(import.meta.dir, `../../spec/${engine}/session-contract/contract.json`), "utf8")).release;

const STATEMENTS: Readonly<Record<string, string>> = {
  SET: "SET @okd = 1",
  RESET: "RESET ALL",
  LISTEN: "LISTEN okd",
  USE: "USE information_schema",
  ATTACH: "ATTACH ':memory:' AS okd",
  DETACH: "DETACH okd",
  PRAGMA: "PRAGMA foreign_keys = 0",
  CREATE: "CREATE TEMPORARY TABLE okd (i int)",
  LOAD: "LOAD 'auto_explain'",
  PREPARE: "PREPARE okd FROM 'select 1'",
  DECLARE: "DECLARE okd CURSOR WITH HOLD FOR SELECT 1",
  "SELECT INTO": "SELECT 1 INTO @okd",
  LOCK: "LOCK TABLES okd READ",
  FLUSH: "FLUSH TABLES WITH READ LOCK",
  BACKUP: "BACKUP STAGE START",
  HANDLER: "HANDLER okd OPEN",
  GET: "GET DIAGNOSTICS @okd = NUMBER",
};
/** Where PostgreSQL writes the same word another way. */
const POSTGRES: Readonly<Record<string, string>> = {
  SET: "SET statement_timeout = 0",
  PREPARE: "PREPARE okd AS SELECT 1",
  "SELECT INTO": "SELECT 1 AS a INTO TEMP okd",
};
const statement = (engine: string, word: string): string => (engine === "postgres" ? (POSTGRES[word] ?? STATEMENTS[word]!) : STATEMENTS[word]!);

/** `proxysql-transaction` is a declared ProxySQL in transaction mode. */
function profile(endpoint: string): EndpointProfile {
  if (endpoint === "direct") return {};
  const at = endpoint.lastIndexOf("-");
  return { pooler: endpoint.slice(0, at), mode: endpoint.slice(at + 1) as "session" | "transaction" | "statement" };
}

async function raised(pool: Pool, holder: string, sql: string): Promise<string | undefined> {
  const condition = (e: unknown): string => (e as { condition?: string }).condition ?? String(e);
  const ran = (p: Promise<unknown>): Promise<string | undefined> => p.then(() => undefined, condition);
  if (holder === "pool-statement") return ran(pool.query(sql));
  if (holder === "pool-transaction") return ran(pool.transaction((tx) => tx.query(sql)));
  const conn = await pool.connect();
  try {
    return await ran(conn.query(sql));
  } finally {
    conn.release();
  }
}

/** What the contract names and what the driver does, row by row. */
async function compare(engine: string, open: (endpoint: string) => Pool, holders: (holder: string) => boolean): Promise<{ named: string[]; raised: string[] }> {
  const { refusals, errors } = release(engine);
  const out = { named: [] as string[], raised: [] as string[] };
  for (const rule of refusals) {
    const named = errors.find((e) => e.id === rule.error)!.condition;
    for (const endpoint of rule.endpoints) {
      const pool = open(endpoint);
      for (const holder of rule.holders.filter(holders)) {
        for (const word of rule.words) {
          const row = `${rule.id} ${endpoint} ${holder} ${word}`;
          out.named.push(`${row}: ${named}`);
          out.raised.push(`${row}: ${await raised(pool, holder, statement(engine, word))}`);
        }
      }
      await pool.close();
    }
  }
  return out;
}

const WIRE: readonly [string, WireEngine, string][] = [
  ["postgres", postgres, "OKDRIVER_PG"],
  ["mysql", mysql, "OKDRIVER_MYSQL"],
  ["mariadb", mariadb, "OKDRIVER_MARIADB"],
];

describe("session contract conditions are the driver's", () => {
  for (const [name, engine, variable] of WIRE) {
    const at = server(serverVariable(variable));
    const open =
      (endpoint: { host: string; port: number }, credentials: { user: string; database?: string }) =>
      (id: string): Pool =>
        createWirePool(engine, tcpTransport(), { max: 1, endpoint, credentials, endpointProfile: profile(id) });

    test(`${name}: on pool.query`, async () => {
      // Port 1 answers nobody: a statement the driver does not refuse fails to connect and differs.
      const got = await compare(name, open({ host: "127.0.0.1", port: 1 }, { user: "okd" }), (h) => h === "pool-statement");
      expect(got.named.length).toBeGreaterThan(0);
      expect(got.raised).toEqual(got.named);
    });

    test.skipIf(at === null)(`${name}: on a held connection and in a transaction`, async () => {
      const got = await compare(name, open(at!.endpoint, at!.credentials), (h) => h !== "pool-statement");
      expect(got.raised).toEqual(got.named);
    });
  }

  test("sqlite: on pool.query", async () => {
    const got = await compare("sqlite", () => sqlitePool(), () => true);
    expect(got.named.length).toBeGreaterThan(0);
    expect(got.raised).toEqual(got.named);
  });
});
