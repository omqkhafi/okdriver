// Failure semantics (ADR 067) against real servers, set as for the other contract tests. The faults are
// injected on the real transport or done by the server itself; nothing under test is replaced.
import { describe, expect, test } from "bun:test";
import { createPool as mariadbPool } from "../../src/entry/mariadb/index.ts";
import { createPool as mysqlPool, mysql } from "../../src/entry/mysql/index.ts";
import { createPool as pgPool, postgres } from "../../src/entry/postgres/index.ts";
import { mariadb } from "../../src/engines/mariadb/index.ts";
import { AbortError, CommitOutcomeUnknownError, DriverError, type Pool, type PoolOptions, type TransportFactory, type WireEngine } from "../../src/platform/contracts/index.ts";
import { createWirePool } from "../../src/platform/index.ts";
import { tcpTransport } from "../../src/transports/index.ts";
import { failure } from "./conformance.ts";
import { server, serverVariable, sleep } from "./wire.ts";

/** One live connection as the fault sees it. */
interface Line {
  /** Nothing from the server arrives any more. */
  deaf: boolean;
  /** Ends the connection for the driver; `socket: false` leaves the server's side open. */
  cut(socket?: boolean): void;
  close(): void;
}

interface Chaos {
  readonly open: TransportFactory;
  readonly lines: Line[];
  readonly sent: string[];
  /** Sees each write. Returns what is written instead, or null to drop it. */
  onWrite: ((text: string, line: Line) => string | null | void) | undefined;
  /** Sees each read. True: half of it arrives and the connection is lost. */
  cutRead: ((line: Line) => boolean) | undefined;
}

function chaos(): Chaos {
  const inner = tcpTransport();
  const self: Chaos = {
    lines: [],
    sent: [],
    onWrite: undefined,
    cutRead: undefined,
    open: () => {
      const transport = inner();
      let end!: (error: unknown) => void;
      let over = false;
      const close = transport.close.bind(transport);
      let keep = false;
      transport.close = () => {
        if (!keep) close();
      };
      const line: Line = {
        deaf: false,
        cut(socket = true) {
          if (over) return;
          over = true;
          line.deaf = true;
          keep = !socket;
          if (socket) close();
          end(new Error("cut"));
        },
        close,
      };
      self.lines.push(line);
      const open = transport.open.bind(transport);
      transport.open = (endpoint, events, signal) => {
        end = (error) => events.end(error);
        return open(
          endpoint,
          {
            data: (buf, start, stop) => {
              if (line.deaf) return;
              if (self.cutRead?.(line) === true) {
                events.data(buf, start, start + ((stop - start) >> 1));
                return line.cut();
              }
              events.data(buf, start, stop);
            },
            end: (error) => {
              if (!over) events.end(error);
            },
          },
          signal,
        );
      };
      const write = transport.write.bind(transport);
      transport.write = (chunk) => {
        const text = chunk.toString("latin1", 0, chunk.length);
        const instead = self.onWrite?.(text, line);
        if (instead === null) return;
        if (typeof instead === "string") chunk.write(instead, 0, "latin1");
        self.sent.push(instead ?? text);
        write(chunk);
      };
      return transport;
    },
  };
  return self;
}

/** Errors nobody handled, for as long as `work` runs and a little longer. */
async function unhandled(work: () => Promise<void>): Promise<unknown[]> {
  const seen: unknown[] = [];
  const see = (e: unknown): void => void seen.push(e);
  process.on("uncaughtException", see);
  process.on("unhandledRejection", see);
  try {
    await work();
    await sleep(200);
  } finally {
    process.off("uncaughtException", see);
    process.off("unhandledRejection", see);
  }
  return seen;
}

interface Target {
  readonly name: string;
  readonly engine: WireEngine;
  readonly createPool: typeof pgPool;
  readonly at: ReturnType<typeof server>;
  /** A statement that takes this long and answers one row. */
  sleep(seconds: number): string;
  /** Inserts one row after this long. */
  slowInsert(table: string, seconds: number): string;
  /** 200,000 rows. */
  readonly many: string;
  /** Ends every other session of the database, from the server's side. */
  killOthers(pool: Pool): Promise<void>;
  /** Text of a release step, and the same length of text that the server refuses or the driver rejects. */
  readonly breakReset: readonly [string, string];
}

const SERIES = "with recursive r(n) as (select 1 union all select n + 1 from r where n < 1000) select a.n from r a, r b limit 200000";
const family = (name: string, engine: WireEngine, createPool: typeof pgPool, spec: string | undefined): Target => ({
  name,
  engine,
  createPool,
  at: server(spec),
  sleep: (s) => `select sleep(${s}) as s`,
  // Two rows: an interrupted SLEEP over one row is not an error on MySQL (FS-24).
  slowInsert: (table, s) => `insert into ${table} select sleep(${s / 2}) + 1 from (select 1 union all select 2) q`,
  many: SERIES,
  async killOthers(pool) {
    const ids = await pool.query("select id from information_schema.processlist where db = database() and id <> connection_id()", [], { rows: "array" });
    for (const [id] of ids.rows as [bigint | number][]) await pool.query(`kill connection ${id}`).catch(() => {});
  },
  breakReset: ["SET time_zone='+00:00'", "SET time_zone='+03:00'"],
});

const targets: Target[] = [
  {
    name: "postgres",
    engine: postgres,
    createPool: pgPool,
    at: server(serverVariable("OKDRIVER_PG")),
    sleep: (s) => `select 1 as s from pg_sleep(${s})`,
    slowInsert: (table, s) => `insert into ${table} select 1 from pg_sleep(${s})`,
    many: "select g from generate_series(1, 200000) g",
    async killOthers(pool) {
      await pool.query("select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and backend_type = 'client backend' and pid <> pg_backend_pid()");
    },
    breakReset: ["DISCARD ALL", "DISCARD AL)"],
  },
  family("mysql", mysql, mysqlPool, serverVariable("OKDRIVER_MYSQL")),
  family("mariadb", mariadb, mariadbPool, serverVariable("OKDRIVER_MARIADB")),
];

for (const t of targets) {
  const { at, name } = t;
  if (at === null) {
    describe.skip(`failures: ${name}`, () => void test("real server", () => {}));
    continue;
  }
  const config = (o: PoolOptions = {}) => ({ ...o, endpoint: at.endpoint, credentials: at.credentials });
  const table = "okd_f";
  const fresh = async (pool: Pool): Promise<void> => {
    await pool.query(`drop table if exists ${table}`);
    await pool.query(`create table ${table} (i int)`);
  };
  const rows = async (pool: Pool): Promise<number> => Number(((await pool.query(`select count(*) from ${table}`, [], { rows: "array" })).rows[0] as unknown[])[0]);

  describe(`failures: ${name}`, () => {
    test("transaction.rollback-never-overtakes: ROLLBACK asked while a write is in flight leaves no row", async () => {
      const pool = t.createPool(config({ max: 2 }));
      await fresh(pool);
      const conn = await pool.connect();
      await conn.query("BEGIN");
      const write = conn.query(t.slowInsert(table, 0.3));
      await conn.query("ROLLBACK");
      await write;
      expect(await rows(pool)).toBe(0);

      // Released while the write is in flight.
      await conn.query("BEGIN");
      const abandoned = conn.query(t.slowInsert(table, 0.3));
      conn.release();
      await abandoned;
      expect(await rows(pool)).toBe(0);

      // Aborted while in flight: the cancel fence holds the ROLLBACK until both are answered.
      const abort = new AbortController();
      await failure(
        pool.transaction(async (tx) => {
          await tx.query(`insert into ${table} values (1)`);
          setTimeout(() => abort.abort(), 50);
          await tx.query(t.slowInsert(table, 2), [], { signal: abort.signal });
        }),
      );
      expect(await rows(pool)).toBe(0);
      await pool.close();
    });

    test("release.behind-cancel-fence: statements held by a fence keep their row mode across a release", async () => {
      const fault = chaos();
      const pool = createWirePool(t.engine, fault.open, config({ max: 1 }));
      const conn = await pool.connect();
      const target = conn.query(t.sleep(1)).catch(() => {});
      await sleep(50);
      const outcome = conn.cancel();
      const after = conn.query("select 2 as b");
      conn.release();
      await target;
      await outcome;
      expect(Object.keys((await after).rows[0] as object)).toEqual(["b"]);
      expect(Object.keys((await pool.query("select 3 as c")).rows[0] as object)).toEqual(["c"]);
      await pool.close();
    });

    test("handle.broken-never-reconnects: after socket loss every call on the handle fails, typed", async () => {
      const fault = chaos();
      const pool = createWirePool(t.engine, fault.open, config({ max: 1 }));
      const conn = await pool.connect();
      await conn.query("BEGIN");
      fault.lines[0]!.cut();
      for (const call of [() => conn.query("select 1"), () => conn.query("COMMIT"), () => conn.transaction(async (tx) => void (await tx.query("select 1")))]) {
        const error = await failure(call());
        expect([error.class, error.statementOutcome]).toEqual(["connection", "not-sent"]);
      }
      expect(conn.state).toBe("broken");
      expect(conn.txStatus).toBe("unknown");
      expect(await conn.cancel()).toBe("idle");
      expect(await conn.probeInFlight()).toBe("unknown");
      // No new backend stood in for the lost one.
      expect(fault.lines.length).toBe(1);
      expect(conn.release()).toBeUndefined();
      expect((await pool.query("select 1 as a")).rows.length).toBe(1);
      expect(fault.lines.length).toBe(2);
      await pool.close();
    });

    test("release.never-fails-the-committed: a reset that fails after COMMIT is not the caller's error", async () => {
      const fault = chaos();
      const pool = createWirePool(t.engine, fault.open, config({ max: 1 }));
      await fresh(pool);
      const [from, to] = t.breakReset;
      fault.onWrite = (text) => (text.includes(from) ? text.replace(from, to) : undefined);
      expect(await pool.transaction(async (tx) => (await tx.query(`insert into ${table} values (1)`)).affectedRows)).toBe(1);
      fault.onWrite = undefined;
      expect(await rows(pool)).toBe(1);
      // The connection whose reset failed was not pooled.
      expect(fault.lines.length).toBe(2);

      // Lost behind the COMMIT's answer.
      const conn = await pool.connect();
      await conn.query("BEGIN");
      await conn.query(`insert into ${table} values (2)`);
      await conn.query("COMMIT");
      fault.lines.at(-1)!.cut();
      expect(conn.release()).toBeUndefined();
      expect(await rows(pool)).toBe(2);
      await pool.close();
    });

    test("result-modes.cut-result-fails: a connection lost among the rows never completes a result", async () => {
      const fault = chaos();
      const pool = createWirePool(t.engine, fault.open, config({ max: 1 }));
      await pool.query("select 1");
      let reads = 0;
      fault.cutRead = () => ++reads === 3;
      const error = await failure(pool.query(t.many));
      expect([error.class, error.statementOutcome, error.condition]).toEqual(["connection", "unknown", "dead-peer-in-flight"]);
      fault.cutRead = undefined;
      expect((await pool.query(t.many)).rows.length).toBe(200_000);
      await pool.close();
    });

    test("result-modes.affected-rows-from-server: the number is the server's completion message", async () => {
      const pool = t.createPool(config({ max: 1 }));
      await fresh(pool);
      const affected = async (sql: string): Promise<number | null> => (await pool.query(sql)).affectedRows;
      expect(await affected(`insert into ${table} values (1), (1), (2)`)).toBe(3);
      expect(await affected(`update ${table} set i = 9 where i = 7`)).toBe(0);
      // MySQL and MariaDB report the rows they changed, not those they matched.
      expect(await affected(`update ${table} set i = 1 where i = 1`)).toBe(name === "postgres" ? 2 : 0);
      expect(await affected(`delete from ${table} where i = 1`)).toBe(2);
      // Only PostgreSQL's completion message counts the rows of a SELECT; nothing is counted here.
      expect(await affected(`select i from ${table}`)).toBe(name === "postgres" ? 1 : null);
      await pool.close();
    });

    test("liveness.kill-storm: nothing is unhandled, every call settles and the pool recovers", async () => {
      const escaped = await unhandled(async () => {
        const pool = t.createPool(config({ max: 4 }));
        const killer = t.createPool(config({ max: 1 }));
        await fresh(pool);
        let storm = true;
        let answered = 0;
        const errors: unknown[] = [];
        const note = (e: unknown): void => void errors.push(e);
        const worker = async (kind: number): Promise<void> => {
          while (storm) {
            if (kind === 0) await pool.query("select 1").then(() => answered++, note);
            else if (kind === 1) await pool.transaction((tx) => tx.query(`insert into ${table} values (1)`)).then(() => answered++, note);
            else {
              const conn = await pool.connect().catch(note);
              if (conn === undefined) continue;
              await conn.query(t.sleep(0.02)).then(() => answered++, note);
              conn.release();
            }
          }
        };
        const workers = Array.from({ length: 12 }, (_, i) => worker(i % 3));
        for (let i = 0; i < 15; i++) {
          await sleep(60);
          await t.killOthers(killer);
        }
        storm = false;
        await Promise.all(workers);
        expect(errors.filter((e) => !(e instanceof DriverError))).toEqual([]);
        expect(errors.length).toBeGreaterThan(0);
        expect(answered).toBeGreaterThan(0);
        // Once the dead idle connections are gone, nothing answers the old error again.
        for (let i = 0; i < 4; i++) await pool.query("select 1").catch(() => {});
        for (let i = 0; i < 8; i++) await pool.query("select 1");
        expect(pool.stats().waiting).toBe(0);
        await pool.close();
        await killer.close();
      });
      expect(escaped).toEqual([]);
    }, 30_000);

    test("transaction.commit-outcome-unknown: COMMIT sent and its answer lost", async () => {
      const fault = chaos();
      const pool = createWirePool(t.engine, fault.open, config({ max: 2 }));
      await fresh(pool);
      fault.onWrite = (text, line) => {
        if (!text.includes("COMMIT")) return;
        line.deaf = true;
        setTimeout(() => line.cut(), 100);
      };
      const error = await failure(pool.transaction((tx) => tx.query(`insert into ${table} values (1)`)));
      expect(error).toBeInstanceOf(CommitOutcomeUnknownError);
      expect([error.name, error.condition, error.phase, error.statementOutcome, error.transactionState, error.retry]).toEqual(["CommitOutcomeUnknownError", "commit-outcome-unknown", "commit", "unknown", "unknown", "never"]);
      expect((error as CommitOutcomeUnknownError).token).toBeUndefined();
      fault.onWrite = undefined;
      // It did commit: the error claims nothing either way.
      expect(await rows(pool)).toBe(1);
      if (name !== "postgres") {
        const refused = await failure(pool.transaction(async () => {}, { verifiableCommit: true }));
        expect([refused.condition, refused.statementOutcome]).toEqual(["unsupported-capability", "not-sent"]);
      }
      await pool.close();
    });

    test("session.refused-on-pooled-query: SET is refused before anything is sent", async () => {
      const fault = chaos();
      const pool = createWirePool(t.engine, fault.open, config({ max: 1 }));
      await pool.query("select 1");
      const before = fault.sent.length;
      const other = name === "postgres" ? ["reset all", "LISTEN ch"] : ["use okd", "# why\nSET @a = 1"];
      for (const sql of ["SET statement_timeout = 1", "  -- why\n /* and */ sEt x = 1", ...other]) {
        const error = await failure(pool.query(sql));
        expect([error.condition, error.class, error.statementOutcome]).toEqual([/listen/i.test(sql) ? "listen-on-pooled-statement" : "session-statement-on-pooled-query", "capability", "not-sent"]);
      }
      expect(fault.sent.length).toBe(before);
      await pool.query(name === "postgres" ? "set local statement_timeout = 0" : "set transaction isolation level read committed").catch(() => {});
      await pool.query("select 'set' as settings");
      const conn = await pool.connect();
      await conn.query(name === "postgres" ? "set statement_timeout = 0" : "set @a = 1");
      conn.release();
      await pool.close();
    });

    test("liveness.in-flight-suspect-check: a slow statement is left alone", async () => {
      const fault = chaos();
      const pool = createWirePool(t.engine, fault.open, config({ max: 1, suspectAfterMs: 150 }));
      const conn = await pool.connect();
      const running = conn.query(t.sleep(1.2));
      await sleep(100);
      expect(await conn.probeInFlight()).toBe("running");
      expect((await running).rows.length).toBe(1);
      // The driver asked by itself as well.
      expect(fault.lines.length).toBeGreaterThan(2);
      conn.release();
      await pool.close();
    });

    test("liveness.in-flight-suspect-check: an answer that never arrives ends when the server says it is done", async () => {
      const fault = chaos();
      const pool = createWirePool(t.engine, fault.open, config({ max: 1, suspectAfterMs: 150 }));
      const conn = await pool.connect();
      fault.lines[0]!.deaf = true;
      const started = performance.now();
      const error = await failure(conn.query("select 1"));
      expect([error.condition, error.statementOutcome]).toEqual(["dead-peer-in-flight", "unknown"]);
      expect(performance.now() - started).toBeLessThan(3000);
      conn.release();
      expect((await pool.query("select 1 as a")).rows.length).toBe(1);
      await pool.close();
    });

    if (name === "postgres") {
      test("transaction.resolve-outcome: the token tells a commit that landed from one that did not", async () => {
        const fault = chaos();
        const pool = createWirePool(t.engine, fault.open, config({ max: 2 }));
        await fresh(pool);
        const lose = async (delivered: boolean, closeSocket = true): Promise<CommitOutcomeUnknownError> => {
          let held: Line | undefined;
          fault.onWrite = (text, line) => {
            // What leaves behind a dropped COMMIT (the reset) is dropped with it.
            if (line === held && !delivered) return null;
            if (!text.includes("COMMIT")) return;
            held = line;
            line.deaf = true;
            setTimeout(() => line.cut(closeSocket), 100);
            if (!delivered) return null;
          };
          const error = await failure(pool.transaction((tx) => tx.query(`insert into ${table} values (1)`), { verifiableCommit: true }));
          fault.onWrite = undefined;
          if (!closeSocket) setTimeout(() => held?.close(), 3000);
          expect(error).toBeInstanceOf(CommitOutcomeUnknownError);
          return error as CommitOutcomeUnknownError;
        };
        const landed = await lose(true);
        expect(Object.keys(landed.token!)).toEqual(["engine", "id"]);
        expect(await pool.resolveOutcome(JSON.parse(JSON.stringify(landed.token)))).toBe("committed");
        const gone = await lose(false);
        await sleep(100);
        expect(await pool.resolveOutcome(gone.token!)).toBe("not-committed");
        // The server still holds the transaction open: nothing is claimed.
        const pending = await lose(false, false);
        expect(await pool.resolveOutcome(pending.token!)).toBe("unknown");
        expect(await pool.resolveOutcome({ engine: "mysql", id: "1" })).toBe("unknown");
        expect(await pool.resolveOutcome({ engine: "postgres", id: "not a number" })).toBe("unknown");
        await sleep(4000);
        expect(await rows(pool)).toBe(1);
        await pool.close();
      }, 20_000);

      test("waiters.default-acquire-deadline: a queued call with no options is refused after 30 seconds", async () => {
        const pool = t.createPool(config({ max: 1 }));
        const held = await pool.connect();
        const started = performance.now();
        const error = await failure(pool.query("select 1"));
        expect([error.condition, error.phase, error.statementOutcome]).toEqual(["admission-timeout", "queue", "not-sent"]);
        expect(performance.now() - started).toBeGreaterThan(29_000);
        held.release();
        await pool.close();
      }, 40_000);
    } else {
      test("transaction.cancel-state: a canceled write leaves the transaction open with what came before", async () => {
        const pool = t.createPool(config({ max: 1 }));
        await fresh(pool);
        const conn = await pool.connect();
        await conn.query("BEGIN");
        await conn.query(`insert into ${table} values (1)`);
        const write = conn.query(t.slowInsert(table, 3)).then(
          () => undefined,
          (e: unknown) => e,
        );
        await sleep(100);
        await conn.cancel();
        const error = await write;
        expect([error instanceof AbortError, (error as AbortError).transactionState]).toEqual([true, "open"]);
        expect(conn.txStatus).toBe("in-transaction");
        // The server's own status flags, on the next answer, agree.
        await conn.query("select 1");
        expect(conn.txStatus).toBe("in-transaction");
        await conn.query("ROLLBACK");
        expect(conn.txStatus).toBe("idle");
        conn.release();
        expect(await rows(pool)).toBe(0);
        await pool.close();
      });
    }
  });
}
