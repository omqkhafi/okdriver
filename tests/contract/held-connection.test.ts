// Held connections behind shared backends (ADR 064 decisions 6 and 7) and the bound on a server message
// (ADR 068 decision 10), against real servers. The servers are direct: a transaction pooler is declared in
// `endpointProfile`, which only restricts. Variables as in postgres.test.ts and mysql.test.ts.
import { describe, expect, test } from "bun:test";
import { mariadb } from "../../src/engines/mariadb/index.ts";
import { mysql } from "../../src/engines/mysql/index.ts";
import { postgres } from "../../src/engines/postgres/index.ts";
import type { EndpointProfile, Queryable } from "../../src/platform/contracts/index.ts";
import { createWirePool, type WirePoolConfig } from "../../src/platform/index.ts";
import { tcpTransport } from "../../src/transports/index.ts";
import { failure } from "./conformance.ts";
import { faulty, server, serverVariable } from "./wire.ts";

const engines = [
  {
    name: "postgres",
    engine: postgres,
    at: server(serverVariable("OKDRIVER_PG")),
    pooler: "pgbouncer",
    refused: ["SET search_path = public", "  /* c */ set statement_timeout = 0", "RESET ALL", "LISTEN okd"],
    allowed: ["SET LOCAL statement_timeout = 0", "SET TRANSACTION ISOLATION LEVEL SERIALIZABLE", "SET CONSTRAINTS ALL DEFERRED"],
    large: "SELECT repeat('x', 2000000) AS v",
  },
  ...[
    { name: "mysql", engine: mysql, at: server(serverVariable("OKDRIVER_MYSQL")) },
    { name: "mariadb", engine: mariadb, at: server(serverVariable("OKDRIVER_MARIADB")) },
  ].map((e) => ({
    ...e,
    pooler: "proxysql",
    refused: ["SET @okd = 1", "-- c\n set names latin1", "USE information_schema"],
    allowed: ["SET TRANSACTION READ ONLY"],
    large: "SELECT repeat('x', 2000000) AS v",
  })),
];

for (const { name, engine, at, pooler, refused, allowed, large } of engines) {
  if (at === null) {
    describe.skip(`contract: held connections, ${name} (set OKDRIVER_${name === "postgres" ? "PG" : name.toUpperCase()})`, () => void test("real server", () => {}));
    continue;
  }
  const open = (o: Partial<WirePoolConfig> = {}) => {
    const fault = faulty(tcpTransport());
    return { fault, pool: createWirePool(engine, fault.open, { max: 1, ...o, endpoint: at.endpoint, credentials: at.credentials }) };
  };

  describe(`held connections behind shared backends: ${name}`, () => {
    /** A declared transaction pooler, and one that is named with no mode: the two ways to be shared. */
    for (const profile of [{ pooler, mode: "transaction" }, { pooler }] as EndpointProfile[]) {
      test(`session.state-refused-behind-shared-backends: ${profile.mode ?? "a pooler of unknown mode"}, nothing is sent`, async () => {
        const { fault, pool } = open({ endpointProfile: profile });
        const conn = await pool.connect();
        const refusedOn = async (q: Queryable): Promise<void> => {
          for (const sql of refused) {
            const before = fault.sent.length;
            const error = await failure(q.query(sql));
            expect([error.condition, error.class, error.statementOutcome]).toEqual(["session-state-refused", "capability", "not-sent"]);
            expect(fault.sent.length).toBe(before);
          }
        };
        await refusedOn(conn);
        await conn.transaction(refusedOn);
        conn.release();
        await pool.transaction(refusedOn);
        // A transaction-scoped form stays with the transaction. MySQL takes SET TRANSACTION only ahead of one.
        if (name === "postgres") for (const sql of allowed) await pool.transaction(async (tx) => void (await tx.query(sql)));
        else {
          const held = await pool.connect();
          for (const sql of allowed) await held.query(sql);
          held.release();
        }
        expect((await pool.query("select 1 as a")).rows.length).toBe(1);
        await pool.close();
      });
    }

    test("session.state-refused-behind-shared-backends: direct and session mode pass", async () => {
      for (const profile of [undefined, { pooler, mode: "session" }, { mode: "direct" }] as (EndpointProfile | undefined)[]) {
        const { pool } = open(profile === undefined ? {} : { endpointProfile: profile });
        const conn = await pool.connect();
        for (const sql of refused) await conn.query(sql);
        conn.release();
        await pool.close();
      }
    });
  });

  describe(`server message size: ${name}`, () => {
    test("connection.message-size-bound: a row over the limit fails, and the pool goes on", async () => {
      const { fault, pool } = open({ maxMessageBytes: 1_000_000 });
      const conn = await pool.connect();
      const error = await failure(conn.query(large));
      expect([error.condition, error.statementOutcome]).toEqual(["message-too-large", "unknown"]);
      expect(conn.state).toBe("broken");
      conn.release();
      expect((await pool.query("select 1 as a")).rows.length).toBe(1);
      expect(fault.opened).toBe(2);
      await pool.close();
    });

    test("connection.message-size-bound: the same row passes under the default", async () => {
      const { pool } = open();
      expect(((await pool.query(large)).rows[0] as { v: string }).v.length).toBe(2_000_000);
      await pool.close();
    });
  });
}
