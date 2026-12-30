// A value holds only its own bytes, in both directions (ADR 081, docs/security/threat-model.md, T10 and
// T19): what a length of the server claims, and what a name of the caller holds. The peers are scripted TCP
// servers (peers.ts).
import { afterEach, describe, expect, test } from "bun:test";
import { setTimeout as sleep } from "node:timers/promises";
import { createPool as mariadbPool } from "../../src/entry/mariadb/index.ts";
import { createPool as mysqlPool } from "../../src/entry/mysql/index.ts";
import { createPool as pgPool } from "../../src/entry/postgres/index.ts";
import { DriverError, type Pool, type PoolOptions } from "../../src/platform/contracts/index.ts";
import { DAMAGED, mysqlPeer, postgresPeer, type Damaged, type Peer } from "./peers.ts";

const planted = { password: "pw", param: "param", cell: "the-next-caller's" };
const open: (Peer | Pool)[] = [];
afterEach(async () => {
  for (const each of open.splice(0).reverse()) await each.close();
});

/** What a statement came to: its rows, or its error. A driver that waits for bytes that never come is neither. */
async function outcome(promise: Promise<{ rows: unknown }>): Promise<unknown> {
  const late = sleep(2000, "no answer in 2 s", { ref: false });
  return Promise.race([promise.then((r) => r.rows, (error: unknown) => error), late]);
}
const condition = (value: unknown): unknown => (value instanceof DriverError ? value.condition ?? value.class : value);

const wire = [
  { name: "postgres", createPool: pgPool, peer: postgresPeer, modes: ["object", "array", "raw"] },
  { name: "mysql", createPool: mysqlPool, peer: mysqlPeer, modes: ["object", "array"] },
  { name: "mariadb", createPool: mariadbPool, peer: mysqlPeer, modes: ["object", "array"] },
] as const;

for (const target of wire) {
  async function setup(o: PoolOptions = {}): Promise<{ peer: Peer; pool: Pool }> {
    const peer = await target.peer(planted);
    const pool = target.createPool({ endpoint: { host: "127.0.0.1", port: peer.port }, credentials: { user: "app", database: "app" }, max: 1, pingAfterIdleMs: false, suspectAfterMs: false, connectTimeoutMs: 1500, ...o });
    open.push(peer, pool);
    return { peer, pool };
  }

  describe(`a length past its message: ${target.name}`, () => {
    for (const what of Object.keys(DAMAGED) as Damaged[]) {
      for (const rowMode of target.modes) {
        test(`${what} (${rowMode}): a protocol violation, and the next caller gets a new connection`, async () => {
          const { peer, pool } = await setup();
          const conn = await pool.connect();
          const both = [outcome(conn.query(`damaged:${what}`, [], { rows: rowMode })), outcome(conn.query("cell", [], { rows: rowMode }))];
          const [damaged, behind] = await Promise.all(both);
          expect(condition(damaged)).toBe("protocol-violation");
          expect((damaged as DriverError).statementOutcome).toBe("unknown");
          // Everything in flight fails with it.
          expect(behind).toBeInstanceOf(DriverError);
          expect(conn.state).toBe("broken");
          conn.release();
          expect((await pool.query("cell")).rows).toEqual([{ v: planted.cell }]);
          expect(peer.logins).toBe(2);
        });
      }
    }

    test("a value that is whole and does not decode fails its statement only", async () => {
      const { peer, pool } = await setup();
      const conn = await pool.connect();
      const error = await outcome(conn.query("badint"));
      expect(error).toBeInstanceOf(DriverError);
      expect([(error as DriverError).class, (error as DriverError).condition]).toEqual(["data", undefined]);
      expect(conn.state).toBe("ready");
      expect((await conn.query("cell")).rows).toEqual([{ v: planted.cell }]);
      conn.release();
      expect(peer.logins).toBe(1);
    });

    if (target.name !== "postgres") {
      // No largest count is right for every server (ADR 081). An array of the first count takes over 100 MB.
      for (const count of [0xffffff, Number.MAX_SAFE_INTEGER]) {
        for (const [what, sent, end] of [["no definition", "", "dead-peer-in-flight"], ["one definition and a row", ":1", "protocol-violation"]] as const) {
          test(`a count of ${count} columns with ${what} behind it takes no memory for them and ends`, async () => {
            const { peer, pool } = await setup({ suspectAfterMs: 50 });
            const conn = await pool.connect();
            const before = process.memoryUsage().rss;
            const counted = await outcome(conn.query(`columns:${count}${sent}`));
            expect(process.memoryUsage().rss - before < 64 * 1024 * 1024).toBe(true);
            expect(condition(counted)).toBe(end);
            expect(conn.state).toBe("broken");
            conn.release();
            expect((await pool.query("cell")).rows).toEqual([{ v: planted.cell }]);
            // The check of the silent statement logged in as well (ADR 075).
            expect(peer.logins >= 2).toBe(true);
          });
        }
      }

      test("a count of no columns is a protocol violation", async () => {
        const { pool } = await setup();
        expect(condition(await outcome(pool.query("columns:0:0")))).toBe("protocol-violation");
      });
    }
  });

  describe(`a zero character in a name: ${target.name}`, () => {
    for (const field of ["user", "database"] as const) {
      test(`${field}: the pool is not made, and the error names the field and not its value`, () => {
        const credentials = { user: "app", database: "app", [field]: "tenant\0options\0-c work_mem=1234kB" };
        let thrown: unknown;
        try {
          target.createPool({ endpoint: { host: "127.0.0.1", port: 1 }, credentials });
        } catch (error) {
          thrown = error;
        }
        expect(thrown).toBeInstanceOf(RangeError);
        expect((thrown as RangeError).message).toBe(`credentials.${field} must not hold a NUL character`);
      });
    }
  });
}

test("a zero character in PostgreSQL's SQL text is refused, nothing of it is sent and the connection serves on", async () => {
  const peer = await postgresPeer(planted);
  const pool = pgPool({ endpoint: { host: "127.0.0.1", port: peer.port }, credentials: { user: "app" }, max: 1, suspectAfterMs: false });
  open.push(peer, pool);
  const conn = await pool.connect();
  const [refused, behind] = await Promise.all([outcome(conn.query("select 'secret\0'")), outcome(conn.query("cell"))]);
  expect(refused).toBeInstanceOf(DriverError);
  const error = refused as DriverError;
  expect([error.class, error.statementOutcome, error.phase]).toEqual(["data", "not-sent", "bind"]);
  expect(`${error.message}\n${error.stack ?? ""}`).not.toContain("secret");
  expect(behind).toEqual([{ v: planted.cell }]);
  expect(conn.state).toBe("ready");
  conn.release();
  expect(peer.logins).toBe(1);
});
