// Both directions of ADR 081 against real servers: the one writer of a zero-terminated string refuses by
// itself, with the pool's own check left out, and what a right server does send is still read. Variables as
// in postgres.test.ts and mysql.test.ts.
import { describe, expect, test } from "bun:test";
import { mariadb } from "../../src/engines/mariadb/index.ts";
import { mysql } from "../../src/engines/mysql/index.ts";
import { postgres } from "../../src/engines/postgres/index.ts";
import { DriverError, type Credentials } from "../../src/platform/contracts/index.ts";
import { seal } from "../../src/platform/credentials.ts";
import { createWirePool } from "../../src/platform/index.ts";
import { WireSession } from "../../src/platform/wire-session.ts";
import { tcpTransport } from "../../src/transports/index.ts";
import { failure } from "./conformance.ts";
import { faulty, server, serverVariable } from "./wire.ts";

const TARGETS = [
  { engine: postgres, at: server(serverVariable("OKDRIVER_PG")) },
  { engine: mysql, at: server(serverVariable("OKDRIVER_MYSQL")) },
  { engine: mariadb, at: server(serverVariable("OKDRIVER_MARIADB")) },
];
const INJECTED = "\0options\0-c default_transaction_read_only=on -c work_mem=1234kB";

for (const { engine, at } of TARGETS) {
  describe.skipIf(at === null)(`${engine.id}: a zero character`, () => {
    /** The session as the pool makes it, without the pool's look at the credentials. */
    async function bypass(change: Partial<Credentials>): Promise<{ session: Promise<WireSession>; sent: string[] }> {
      const link = faulty(tcpTransport());
      const session = WireSession.connect({ engine, openTransport: link.open, endpoint: at!.endpoint, credentials: seal({ ...at!.credentials, ...change }), profile: {}, connectTimeoutMs: 5000, cancelTimeoutMs: 1000, suspectAfterMs: false, maxMessageBytes: 1 << 26 });
      return { session, sent: link.sent };
    }

    test("the names as they are log in", async () => {
      const session = await (await bypass({})).session;
      expect(session.state).toBe("ready");
      session.close();
    });

    for (const field of ["user", "database"] as const) {
      test(`in ${field}: the writer refuses by itself, and the server gets no login`, async () => {
        const { session, sent } = await bypass({ [field]: at!.credentials[field] + INJECTED });
        const error = await failure(session);
        expect(error).toBeInstanceOf(DriverError);
        expect([error.class, error.phase, error.statementOutcome]).toEqual(["data", "bind", "not-sent"]);
        expect(error.message).toContain(field);
        expect(`${error.message}\n${error.stack ?? ""}`).not.toContain("work_mem");
        expect(sent).toEqual([]);
      });
    }

    test(engine === postgres ? "in SQL text: refused before anything is sent, and the connection serves on" : "in SQL text: sent by its length, and read back", async () => {
      const link = faulty(tcpTransport());
      const pool = createWirePool(engine, link.open, { ...at!, max: 1 });
      const conn = await pool.connect();
      const before = link.sent.length;
      if (engine === postgres) {
        const error = await failure(conn.query("select 'a\0b' as v"));
        expect([error.class, error.phase, error.statementOutcome]).toEqual(["data", "bind", "not-sent"]);
        expect(link.sent.length).toBe(before);
      } else expect((await conn.query("select 'a\0b' as v")).rows).toEqual([{ v: "a\0b" }]);
      expect((await conn.query("select 1 as v", [], { rows: "array" })).rows).toHaveLength(1);
      expect(link.opened).toBe(1);
      conn.release();
      await pool.close();
    });
  });
}

for (const { engine, at } of TARGETS.slice(1)) {
  describe.skipIf(at === null)(`${engine.id}: what a right server sends`, () => {
    test("a last insert id past 2^53 is stepped over: the driver does not hand it on", async () => {
      const pool = createWirePool(engine, tcpTransport(), { ...at!, max: 1 });
      const conn = await pool.connect();
      await conn.query("create temporary table okd_ids (id bigint unsigned not null auto_increment primary key, v int)");
      for (const id of ["9007199254740993", "18446744073709551610"]) {
        expect((await conn.query(`insert into okd_ids values (${id}, 1)`)).affectedRows).toBe(1);
      }
      expect((await conn.query("select count(*) as n from okd_ids")).rows).toHaveLength(1);
      expect(conn.state).toBe("ready");
      conn.release();
      await pool.close();
    });

    test("a result of 5000 columns, more than a table can have, is read, and the connection serves on", async () => {
      const pool = createWirePool(engine, tcpTransport(), { ...at!, max: 1 });
      const conn = await pool.connect();
      const values = Array.from({ length: 5000 }, (_, i) => String(i));
      const { rows } = await conn.query(`select ${values.map((v) => `'${v}'`).join(",")}`, [], { rows: "array" });
      expect(rows).toEqual([values]);
      expect((await conn.query("select 'next'", [], { rows: "array" })).rows).toEqual([["next"]]);
      conn.release();
      await pool.close();
    });
  });
}
