// No wait without an end (ADR 075), against real servers: a statement cut off on its way is given up, a
// slow one is not, and the signal of `transaction()` ends each of its waits. What became of a
// transaction is read by a second client. Variables as in postgres.test.ts.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import net from "node:net";
import { connect as tursoConnect } from "@tursodatabase/database";
import { libsqlEngine } from "../../src/engines/sqlite-service/libsql.ts";
import { createPool as sqlitePool } from "../../src/entry/sqlite/index.ts";
import { createPool as tursoPool, type TursoConnect, type TursoDatabase } from "../../src/entry/turso/index.ts";
import { mysql } from "../../src/entry/mysql/index.ts";
import { postgres } from "../../src/entry/postgres/index.ts";
import { mariadb } from "../../src/engines/mariadb/index.ts";
import { AbortError, CommitOutcomeUnknownError, DriverError, type Endpoint, type Pool, type ServiceEngine, type PoolOptions, type TransportFactory, type WireEngine } from "../../src/platform/contracts/index.ts";
import { createServicePool, createWirePool } from "../../src/platform/index.ts";
import { tcpTransport } from "../../src/transports/index.ts";
import type { Monitor, Target } from "../../src/verify/index.ts";
import type { Plan } from "../../tools/fault-proxy/plan.ts";
import { startProxy } from "../../tools/fault-proxy/proxy.ts";
import { failure } from "./conformance.ts";
import { openObserver } from "./fault-observer.ts";
import { server, serverVariable, sleep } from "./wire.ts";

/** A signal that counts its own listeners: every one the driver adds has to be gone again. */
function watched(): { signal: AbortSignal; abort(): void; readonly listening: number } {
  const controller = new AbortController();
  const { signal } = controller;
  const held = new Set<unknown>();
  const add = signal.addEventListener.bind(signal);
  const remove = signal.removeEventListener.bind(signal);
  signal.addEventListener = ((type: string, listener: () => void, options?: AddEventListenerOptions) => {
    held.add(listener);
    add(type, listener, options);
  }) as typeof signal.addEventListener;
  signal.removeEventListener = ((type: string, listener: () => void) => {
    held.delete(listener);
    remove(type, listener);
  }) as typeof signal.removeEventListener;
  return {
    signal,
    abort: () => controller.abort(),
    // A `once` listener is gone when the signal has fired.
    get listening() {
      return signal.aborted ? 0 : held.size;
    },
  };
}

/**
 * Fault injection on the real transport: from the write that holds `word` on, nothing is read any more.
 * `written` resolves at the write itself, before any answer can be read. After `dropAnswer`, the next
 * bytes that arrive are not delivered: the connection is reported lost in their place.
 */
function deafFrom(): { open: TransportFactory; arm(word: string): void; written(word: string): Promise<void>; dropAnswer(): void; readonly heard: Promise<void>; opened: number; after: (() => void) | undefined } {
  const inner = tcpTransport();
  let word: string | undefined;
  let sent!: () => void;
  let heard = Promise.resolve();
  let awaited: { word: string; resolve: () => void } | undefined;
  let drop = false;
  const self = {
    opened: 0,
    /** Once, right behind the next bytes that arrive. */
    after: undefined as (() => void) | undefined,
    get heard() {
      return heard;
    },
    arm(next: string): void {
      word = next;
      heard = new Promise((resolve) => (sent = resolve));
    },
    written: (next: string) => new Promise<void>((resolve) => (awaited = { word: next, resolve })),
    dropAnswer: (): void => void (drop = true),
    open: () => {
      const transport = inner();
      self.opened++;
      let deaf = false;
      const open = transport.open.bind(transport);
      transport.open = (endpoint, events, signal) =>
        open(
          endpoint,
          {
            data: (buf, start, end) => {
              if (deaf) return;
              if (drop) {
                drop = false;
                deaf = true;
                return events.end(new Error("injected: the connection is lost"));
              }
              events.data(buf, start, end);
              const after = self.after;
              self.after = undefined;
              after?.();
            },
            end: (error) => events.end(error),
          },
          signal,
        );
      const write = transport.write.bind(transport);
      transport.write = (chunk) => {
        if (word !== undefined && chunk.toString("latin1", 0, chunk.length).includes(word)) {
          word = undefined;
          deaf = true;
          setTimeout(sent, 100);
        }
        write(chunk);
        if (awaited !== undefined && chunk.toString("latin1", 0, chunk.length).includes(awaited.word)) {
          awaited.resolve();
          awaited = undefined;
        }
      };
      return transport;
    },
  };
  return self;
}

/** A relay that reads the client's bytes at `bytesPerMs`, so that a large request stays long on its way. */
async function slowLink(target: Endpoint, bytesPerMs: number): Promise<{ endpoint: Endpoint; stopReading(): void; close(): void }> {
  const sockets: net.Socket[] = [];
  const upstreams: net.Socket[] = [];
  const relay = net.createServer((client) => {
    const upstream = net.connect(target);
    sockets.push(client, upstream);
    upstreams.push(upstream);
    for (const s of [client, upstream]) s.on("error", () => {});
    let owed = 0;
    client.on("data", (bytes) => {
      upstream.write(bytes);
      owed += bytes.length / bytesPerMs;
      if (owed < 5) return;
      client.pause();
      setTimeout(() => client.resume(), owed);
      owed = 0;
    });
    client.on("close", () => upstream.end());
    upstream.on("data", (bytes) => client.write(bytes));
    upstream.on("close", () => client.end());
  });
  await new Promise<void>((resolve) => relay.listen(0, "127.0.0.1", resolve));
  return {
    endpoint: { host: "127.0.0.1", port: (relay.address() as net.AddressInfo).port },
    stopReading: () => upstreams.forEach((s) => s.pause()),
    close: () => {
      sockets.forEach((s) => s.destroy());
      relay.close();
    },
  };
}

const until = async (done: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !done(); i++) await sleep(10);
};

const rejected = async (work: Promise<unknown>): Promise<DriverError> => (await failure(work)) as DriverError;

const ENGINES: readonly { name: "postgres" | "mysql" | "mariadb"; engine: WireEngine; variable: string; sleep: (s: number) => string }[] = [
  { name: "postgres", engine: postgres, variable: "OKDRIVER_PG", sleep: (s) => `select pg_sleep(${s})` },
  { name: "mysql", engine: mysql, variable: "OKDRIVER_MYSQL", sleep: (s) => `select sleep(${s})` },
  { name: "mariadb", engine: mariadb, variable: "OKDRIVER_MARIADB", sleep: (s) => `select sleep(${s})` },
];

for (const { name, engine, variable, sleep: sleeping } of ENGINES) {
  const at = server(serverVariable(variable));
  const pg = name === "postgres";

  describe.skipIf(at === null)(`waits: ${name}`, () => {
    let observer: Monitor;
    /** A role that is not a superuser: what it sees of its own sessions is what the check has to work with. */
    const user = "okd_waits";
    const pools: Pool[] = [];
    const open = (options: PoolOptions = {}, transport: TransportFactory = tcpTransport(), endpoint: Endpoint = at!.endpoint): Pool => {
      const pool = createWirePool(engine, transport, { max: 1, ...options, endpoint, credentials: { user, database: at!.credentials.database! } });
      pools.push(pool);
      return pool;
    };
    const rows = async (): Promise<number> => Number((await observer.run("select count(*) from okd_waits"))[0]![0]);
    const empty = async (): Promise<void> => void (await observer.run("delete from okd_waits"));

    beforeAll(async () => {
      observer = await openObserver({ engine: name, ...at!.endpoint, user: at!.credentials.user, database: at!.credentials.database! } as Target);
      await observer.run("drop table if exists okd_waits");
      await observer.run("create table okd_waits (n int)");
      if (pg) {
        if ((await observer.run(`select 1 from pg_roles where rolname = '${user}'`)).length === 0) await observer.run(`create role ${user} login`);
        await observer.run(`grant all on okd_waits to ${user}`);
      } else {
        await observer.run(`create user if not exists ${user}`);
        await observer.run(`grant all on ${at!.credentials.database}.* to ${user}`);
      }
    });
    afterAll(async () => {
      for (const pool of pools) await pool.close(10);
      await observer.run("drop table if exists okd_waits");
      await observer.close();
    });

    describe("a slow upload is not given up", () => {
      // About six seconds with no byte from the server, which says all that time that it runs nothing. The
      // check asks every 1.5 s. The kernel's buffers, which the driver cannot see, hold 3 to 5 MiB here
      // and drain well inside two checks. The family's statements end below 16 MiB.
      const big = "x".repeat(pg ? 48 << 20 : 15 << 20);
      const rate = pg ? 8 * 1024 : 2 * 1024;
      const uploads = [
        { what: "a large statement", sql: `select length('${big}') as n`, params: [] as string[] },
        // PostgreSQL has read the Parse by then and says `active`, waiting for the client.
        ...(pg ? [{ what: "a large parameter", sql: "select length($1) as n", params: [big] }] : []),
      ];
      for (const { what, sql, params } of uploads) {
        test(`liveness.in-flight-suspect-check: ${what} outlives the check; without sending() it is given up`, async () => {
          const link = await slowLink(at!.endpoint, rate);
          const pool = open({ suspectAfterMs: 1500 }, tcpTransport(), link.endpoint);
          const started = performance.now();
          expect(Number(((await pool.query(sql, params)).rows[0] as { n: unknown }).n)).toBe(big.length);
          expect(performance.now() - started).toBeGreaterThan(4500);

          const blind = tcpTransport();
          const unseen = open({ suspectAfterMs: 1500 }, () => Object.assign(blind(), { sending: undefined }), link.endpoint);
          expect((await rejected(unseen.query(sql, params))).condition).toBe("dead-peer-in-flight");
          link.close();
        }, 60_000);
      }
    });

    describe("what runs is left alone", () => {
      test("a long query, past many checks", async () => {
        const pool = open({ suspectAfterMs: 100 });
        const conn = await pool.connect();
        const slow = conn.query(sleeping(1.5));
        await sleep(400);
        expect(await conn.probeInFlight()).toBe("running");
        await slow;
        conn.release();
      });

      test("a lock wait", async () => {
        const holder = await openObserver({ engine: name, ...at!.endpoint, user: at!.credentials.user, database: at!.credentials.database! } as Target);
        await empty();
        await observer.run("insert into okd_waits values (1)");
        await holder.run("begin");
        await holder.run("update okd_waits set n = 2");
        const pool = open({ suspectAfterMs: 100 });
        const conn = await pool.connect();
        const waiting = conn.query("update okd_waits set n = 3");
        await sleep(600);
        expect(await conn.probeInFlight()).toBe("running");
        await holder.run("rollback");
        await waiting;
        conn.release();
        await holder.close();
      });

      test("a large result that the client does not read", async () => {
        const link = await slowLink(at!.endpoint, 1 << 20);
        const pool = open({ suspectAfterMs: false }, tcpTransport(), link.endpoint);
        const conn = await pool.connect();
        const sql = pg ? "select repeat('x', 1000) from generate_series(1, 100000)" : "with recursive g(n) as (select 1 union all select n + 1 from g where n < 500) select repeat('x', 1000) from g a, g b";
        link.stopReading();
        const result = conn.query(sql);
        result.catch(() => {});
        await sleep(1500);
        // The side connection goes through the relay too and is read: only the first one's was stopped.
        expect(await conn.probeInFlight()).toBe("running");
        conn.discard();
        await rejected(result);
        link.close();
      }, 30_000);
    });

    describe("the signal of transaction()", () => {
      const work = async (tx: Parameters<Parameters<Pool["transaction"]>[0]>[0]): Promise<string> => {
        await tx.query("insert into okd_waits values (1)");
        return "done";
      };
      /** A pool whose one connection is up, on a transport that can stop hearing. */
      const warm = async (options: PoolOptions = {}) => {
        await empty();
        const line = deafFrom();
        const pool = open({ suspectAfterMs: false, ...options }, line.open);
        await pool.query("select 1");
        return { line, pool };
      };
      /** The next call has a connection that answers, and nothing was left open or locked. */
      const recovered = async (pool: Pool, expected: number): Promise<void> => {
        await pool.transaction(async (tx) => void (await tx.query("select 1")));
        // The reset behind COMMIT is answered after the caller.
        await until(() => pool.stats().busy === 0);
        expect(pool.stats()).toMatchObject({ busy: 0, waiting: 0 });
        expect(await rows()).toBe(expected);
      };

      test("a signal that never fires leaves no listener, committed, rolled back or refused", async () => {
        const { pool } = await warm();
        const s = watched();
        await pool.transaction(work, { signal: s.signal });
        await pool.transaction(async () => Promise.reject(new Error("no")), { signal: s.signal }).catch(() => {});
        await rejected(pool.transaction(async (tx) => void (await tx.query("select * from okd_waits_absent")), { signal: s.signal }));
        const conn = await pool.connect({ signal: s.signal });
        await conn.transaction(work, { signal: s.signal });
        conn.release();
        expect(s.listening).toBe(0);
        await recovered(pool, 2);
      });

      test("fired before the call: nothing is sent", async () => {
        const { pool } = await warm();
        const s = watched();
        s.abort();
        let ran = false;
        const error = await rejected(pool.transaction(async () => void (ran = true), { signal: s.signal }));
        expect([error.name, error.condition, ran]).toEqual(["AbortError", "abort-before-send", false]);
        const conn = await pool.connect();
        expect((await rejected(conn.transaction(work, { signal: s.signal }))).condition).toBe("abort-before-send");
        conn.release();
        await recovered(pool, 0);
      });

      test("while waiting for a connection", async () => {
        const { pool } = await warm();
        const held = await pool.connect();
        const s = watched();
        const waiting = rejected(pool.transaction(work, { signal: s.signal }));
        await sleep(50);
        s.abort();
        expect((await waiting).condition).toBe("abort-while-queued");
        expect(s.listening).toBe(0);
        held.release();
        await recovered(pool, 0);
      });

      test("while the connection is pinged: the caller does not wait for the ping", async () => {
        const { line, pool } = await warm({ pingAfterIdleMs: 0, pingTimeoutMs: 1000 });
        await sleep(20);
        // A ping of PostgreSQL is a bare Sync, of the MySQL family COM_PING.
        line.arm(pg ? "S\0\0\0\u0004" : "\u0001\0\0\0\u000e");
        const s = watched();
        const started = performance.now();
        const waiting = rejected(pool.transaction(work, { signal: s.signal }));
        await line.heard;
        s.abort();
        expect((await waiting).name).toBe("AbortError");
        expect(performance.now() - started).toBeLessThan(800);
        await recovered(pool, 0);
        await sleep(20);
        line.arm(pg ? "S\0\0\0\u0004" : "\u0001\0\0\0\u000e");
        const again = watched();
        const query = rejected(pool.query("select 1", [], { signal: again.signal }));
        await line.heard;
        again.abort();
        expect((await query).condition).toBe("abort-while-queued");
        // The session and the slot come back when the ping gives up.
        await recovered(pool, 0);
      });

      test("during BEGIN", async () => {
        const { line, pool } = await warm();
        line.arm(engine.transactions.begin);
        const s = watched();
        let ran = false;
        const call = rejected(pool.transaction(async () => void (ran = true), { signal: s.signal }));
        await line.heard;
        s.abort();
        const error = await call;
        expect(error).toBeInstanceOf(AbortError);
        expect([error.condition, error.statementOutcome, error.transactionState, ran]).toEqual(["transaction-aborted", "rejected-no-effects", "rolled-back", false]);
        expect(s.listening).toBe(0);
        await recovered(pool, 0);
      });

      test("during the callback: its statement is not canceled, the next one is not sent", async () => {
        const { pool } = await warm();
        const s = watched();
        const seen: string[] = [];
        const error = await rejected(
          pool.transaction(
            async (tx) => {
              await work(tx);
              setTimeout(s.abort, 50);
              await tx.query(sleeping(0.3));
              seen.push("the running statement was answered");
              seen.push((await rejected(tx.query("insert into okd_waits values (2)"))).condition!);
              return "ignored";
            },
            { signal: s.signal },
          ),
        );
        expect(seen).toEqual(["the running statement was answered", "abort-before-send"]);
        expect([error.name, error.condition, error.transactionState]).toEqual(["AbortError", "transaction-aborted", "rolled-back"]);
        expect(s.listening).toBe(0);
        await recovered(pool, 0);
      });

      test("transaction.signal: during COMMIT the outcome is unknown, never an abort, and the server did commit", async () => {
        for (const options of [{}, { endpointProfile: { pooler: "pgbouncer", mode: "transaction" as const } }]) {
          const { line, pool } = await warm(options);
          line.arm("COMMIT");
          const s = watched();
          const call = rejected(pool.transaction(work, { signal: s.signal, ...(pg ? { verifiableCommit: true } : {}) }));
          await line.heard;
          const before = line.opened;
          s.abort();
          const error = (await call) as CommitOutcomeUnknownError;
          expect(error).toBeInstanceOf(CommitOutcomeUnknownError);
          expect(error.name).not.toBe("AbortError");
          expect([error.phase, error.statementOutcome, error.retry]).toEqual(["commit", "unknown", "never"]);
          expect(s.listening).toBe(0);
          // No connection was opened to cancel it.
          expect(line.opened).toBe(before);
          if (pg) expect(await pool.resolveOutcome(error.token!)).toBe("committed");
          await recovered(pool, 1);
        }
      });

      if (pg) {
        test("during a COMMIT that is slow on the server: no cancel reaches it", async () => {
          await observer.run("create or replace function okd_waits_slow() returns trigger language plpgsql as 'begin perform pg_sleep(0.5); return null; end'");
          await observer.run("create constraint trigger okd_waits_slow after insert on okd_waits deferrable initially deferred for each row execute function okd_waits_slow()");
          const { pool } = await warm();
          const s = watched();
          const call = rejected(pool.transaction(async (tx) => (await work(tx), void setTimeout(s.abort, 150)), { signal: s.signal }));
          expect(await call).toBeInstanceOf(CommitOutcomeUnknownError);
          await sleep(900);
          expect(await rows()).toBe(1);
          await observer.run("drop trigger okd_waits_slow on okd_waits");
          await observer.run("drop function okd_waits_slow()");
        });
      }

      test("behind the answer to COMMIT: that answer stands", async () => {
        const { line, pool } = await warm();
        const s = watched();
        // The signal fires in the turn in which COMMIT is answered, before the caller has run again.
        const value = await pool.transaction(async (tx) => (await work(tx), (line.after = s.abort), "committed"), { signal: s.signal });
        expect(value).toBe("committed");
        expect(s.listening).toBe(0);
        await recovered(pool, 1);
      });

      test("during ROLLBACK", async () => {
        const { line, pool } = await warm();
        line.arm("ROLLBACK");
        const s = watched();
        const own = new Error("the callback's own");
        const call = rejected(pool.transaction(async (tx) => {
          await work(tx);
          throw own;
        }, { signal: s.signal }));
        await line.heard;
        s.abort();
        const error = await call;
        expect([error.name, error.condition]).toEqual(["AbortError", "transaction-aborted"]);
        expect(error.cause).toBe(own);
        expect(s.listening).toBe(0);
        await recovered(pool, 0);
      });

      test("fired before ROLLBACK, whose answer is lost: waited for no longer than a cancel", async () => {
        const { line, pool } = await warm({ cancelTimeoutMs: 500 });
        const s = watched();
        const started = performance.now();
        const error = await rejected(
          pool.transaction(
            async (tx) => {
              await work(tx);
              line.arm("ROLLBACK");
              s.abort();
            },
            { signal: s.signal },
          ),
        );
        expect(error.condition).toBe("transaction-aborted");
        expect(performance.now() - started).toBeGreaterThanOrEqual(450);
        await recovered(pool, 0);
      });

      test("on a held connection: kept where nothing is owed, discarded where an answer is", async () => {
        const { line, pool } = await warm();
        let conn = await pool.connect();
        const s = watched();
        expect((await rejected(conn.transaction(async (tx) => (await work(tx), s.abort()), { signal: s.signal }))).condition).toBe("transaction-aborted");
        expect([conn.state, conn.txStatus]).toEqual(["ready", "idle"]);
        line.arm("COMMIT");
        const again = watched();
        const call = rejected(conn.transaction(work, { signal: again.signal }));
        await line.heard;
        again.abort();
        expect(await call).toBeInstanceOf(CommitOutcomeUnknownError);
        expect(conn.state).toBe("closed");
        expect(again.listening).toBe(0);
        conn = await pool.connect();
        conn.release();
        await recovered(pool, 1);
      });

      // A statement of the callback that ends the transaction by itself. The row is in the table in every
      // case, so `rolled-back` would be false. MySQL and MariaDB also commit at DDL.
      const ends = [
        { what: "a hand-written COMMIT", sql: "commit", said: "committed" },
        ...(pg ? [] : [{ what: "an implicit commit", sql: "create table okd_waits_ddl (n int)", said: "implicitly-committed" }]),
      ];
      for (const { what, sql, said } of ends) {
        for (const lost of [true, false]) {
          for (const throws of [true, false]) {
            test(`transaction.signal: ${what} nobody awaited, ${lost ? "its answer lost" : "a healthy server"}, the callback ${throws ? "throws" : "returns"}: never rolled-back`, async () => {
              await observer.run("drop table if exists okd_waits_ddl");
              const { line, pool } = await warm({ cancelTimeoutMs: 500 });
              const s = watched();
              const own = new Error("the callback's own");
              const error = await rejected(
                pool.transaction(
                  async (tx) => {
                    await work(tx);
                    const written = line.written(sql);
                    if (lost) line.arm(sql);
                    tx.query(sql).catch(() => {});
                    // MySQL and MariaDB write a statement a turn after it is asked for.
                    await written;
                    s.abort();
                    if (throws) throw own;
                  },
                  { signal: s.signal },
                ),
              );
              await sleep(300);
              expect(await rows()).toBe(1);
              expect(error.transactionState).toBe(lost ? "unknown" : (said as DriverError["transactionState"]));
              if (lost) expect([error.name, error.condition, error.statementOutcome, error.retry]).toEqual(["AbortError", "transaction-aborted", "unknown", "never"]);
              expect(error.cause).toBe(throws ? own : undefined);
              expect(s.listening).toBe(0);
              await recovered(pool, 1);
              await observer.run("drop table if exists okd_waits_ddl");
            });
          }
        }
      }

      // The signal fires later, while the answer is waited for: behind a ROLLBACK on PostgreSQL, which
      // is cut short, and ahead of it on MySQL and MariaDB.
      test("transaction.signal: fired while a hand-written COMMIT's lost answer is waited for: unknown", async () => {
        const { line, pool } = await warm();
        const s = watched();
        const own = new Error("the callback's own");
        const written = line.written("commit");
        const call = rejected(
          pool.transaction(
            async (tx) => {
              await work(tx);
              line.arm("commit");
              tx.query("commit").catch(() => {});
              throw own;
            },
            { signal: s.signal },
          ),
        );
        await written;
        await line.heard;
        s.abort();
        const error = await call;
        await sleep(300);
        expect(await rows()).toBe(1);
        expect([error.condition, error.statementOutcome, error.transactionState]).toEqual(["transaction-aborted", "unknown", "unknown"]);
        expect(error.cause).toBe(own);
        await recovered(pool, 1);
      });

      // The same where the statement was awaited and failed because its connection was lost: the server ran
      // it, and the driver saw no answer.
      test("transaction.signal: a COMMIT whose connection is lost before the answer: unknown, with a signal and without", async () => {
        for (const abort of [true, false]) {
          const { line, pool } = await warm();
          const s = watched();
          const error = await rejected(
            pool.transaction(
              async (tx) => {
                await work(tx);
                line.dropAnswer();
                await tx.query("commit").catch(() => {});
                if (abort) s.abort();
              },
              { signal: s.signal },
            ),
          );
          await sleep(300);
          expect(await rows()).toBe(1);
          expect([error.statementOutcome, error.transactionState]).toEqual(["unknown", "unknown"]);
          await recovered(pool, 1);
        }
      });

      test("transaction.signal: an ordinary abort, every statement answered, still says rolled-back", async () => {
        const { pool } = await warm();
        const s = watched();
        const error = await rejected(pool.transaction(async (tx) => (await work(tx), s.abort()), { signal: s.signal }));
        expect([error.name, error.condition, error.statementOutcome, error.transactionState]).toEqual(["AbortError", "transaction-aborted", "rejected-no-effects", "rolled-back"]);
        expect(await rows()).toBe(0);
        await recovered(pool, 0);
      });

      if (!pg) {
        test("a statement nobody awaited is still unanswered: the outcome is unknown", async () => {
          const { line, pool } = await warm();
          line.arm("insert into okd_waits values (7)");
          const s = watched();
          const call = rejected(pool.transaction(async (tx) => void tx.query("insert into okd_waits values (7)").catch(() => {}), { signal: s.signal }));
          await line.heard;
          s.abort();
          const error = await call;
          expect([error.condition, error.statementOutcome, error.transactionState]).toEqual(["transaction-aborted", "unknown", "unknown"]);
          await recovered(pool, 0);
        });
      }
    });
  });
}

// The two findings of the fault runs that ADR 073 held as `known: `.
describe.skipIf(server(serverVariable("OKDRIVER_PG")) === null)("waits: postgres through the fault proxy", () => {
  const at = server(serverVariable("OKDRIVER_PG"))!;
  const through = async (plan: Plan | undefined, options: PoolOptions) => {
    const proxy = await startProxy({ target: at.endpoint, protocol: "postgres", ...(plan === undefined ? {} : { plan }) });
    const pool = createWirePool(postgres, tcpTransport(), { ...options, endpoint: proxy, credentials: at.credentials, max: 1, suspectAfterMs: 200 });
    return { proxy, pool };
  };

  // The client's bytes stop between Parse and Sync: the backend says `active`, waiting for its client.
  test("a send cut off behind Parse is given up: transaction() rejects and the pool is free", async () => {
    const { proxy, pool } = await through({ connection: 0, direction: "up", at: { message: 2, offset: 0 }, fault: { kind: "silence" } }, {});
    const error = await rejected(pool.transaction(async () => {}));
    expect([error.condition, error.statementOutcome]).toEqual(["dead-peer-in-flight", "unknown"]);
    expect(proxy.fired!.messages.map((m) => m.type)).toEqual(["startup", "P"]);
    expect(pool.stats().busy).toBe(0);
    await pool.transaction(async () => {});
    await pool.close(10);
    await proxy.close();
  }, 30_000);

  // Behind a declared pooler the check of a silent statement is off, by design (ADR 067): the caller's
  // signal is what ends the wait.
  test("behind a pooler a lost COMMIT answer is waited for until the signal ends it", async () => {
    const profile = { pooler: "pgbouncer", mode: "transaction" } as const;
    const first = await through(undefined, { endpointProfile: profile });
    await first.pool.transaction(async () => {});
    // The reply to COMMIT is the last five messages of the run without a fault.
    const reply = first.proxy.connections[0]!.down.messages.length - 5;
    await first.pool.close(10);
    await first.proxy.close();

    const plan: Plan = { connection: 0, direction: "down", at: { message: reply, offset: 0 }, fault: { kind: "silence" } };
    const behind = await through(plan, { endpointProfile: profile });
    const s = watched();
    let ended = false;
    const call = rejected(behind.pool.transaction(async () => {}, { signal: s.signal })).finally(() => (ended = true));
    await sleep(1500);
    expect(ended).toBe(false);
    s.abort();
    expect(await call).toBeInstanceOf(CommitOutcomeUnknownError);
    expect(behind.pool.stats().busy).toBe(0);
    expect(s.listening).toBe(0);
    await behind.pool.close(10);
    await behind.proxy.close();
  }, 30_000);
});

// The same option where no server answers a BEGIN over a socket. d1 and Durable Objects have no
// `transaction()` to take it: it is refused with `unsupported-capability`, as without the option.
describe("waits: embedded and service pools", () => {
  const open: TursoConnect = () => tursoConnect(":memory:") as unknown as Promise<TursoDatabase>;
  const sqld = serverVariable("OKDRIVER_SQLD");
  const pools: readonly [string, (() => Pool) | null][] = [
    ["sqlite", () => sqlitePool({})],
    ["turso", () => tursoPool({ connect: open })],
    ["libsql", sqld === undefined ? null : () => createServicePool(libsqlEngine(sqld, { tls: "disable" }), { max: 1 })],
  ];

  for (const [name, create] of pools) {
    test.skipIf(create === null)(`${name}: an abort in the callback commits nothing and leaves the pool usable`, async () => {
      const pool = create!();
      await pool.query("drop table if exists okd_waits_embedded");
      await pool.query("create table okd_waits_embedded (n integer)");
      const s = watched();
      let refused: string | undefined;
      const error = await rejected(
        pool.transaction(
          async (tx) => {
            await tx.query("insert into okd_waits_embedded values (1)");
            s.abort();
            refused = (await rejected(tx.query("insert into okd_waits_embedded values (2)"))).condition;
          },
          { signal: s.signal },
        ),
      );
      expect([refused, error.name, error.condition]).toEqual(["abort-before-send", "AbortError", "transaction-aborted"]);
      expect((await pool.query("select count(*) from okd_waits_embedded", [], { rows: "array" })).rows.map((r) => Number((r as unknown[])[0]))).toEqual([0]);
      expect(s.listening).toBe(0);
      await pool.query("drop table okd_waits_embedded");
      await pool.close(10);
    });
  }

  // Fault injection on the real core: the service commits and its answer never reaches the platform.
  test.skipIf(sqld === undefined)("libsql: an abort while COMMIT is unanswered says that the outcome is unknown", async () => {
    const real = libsqlEngine(sqld!, { tls: "disable" });
    let committed!: () => void;
    const done = new Promise<void>((resolve) => (committed = resolve));
    const lost: ServiceEngine = {
      ...real,
      newCore: (credentials) => {
        const core = real.newCore(credentials);
        const begin = core.openTransaction!.bind(core);
        core.openTransaction = async (signal) => {
          const tx = await begin(signal);
          return Object.assign(Object.create(tx) as typeof tx, {
            query: tx.query,
            rollback: tx.rollback,
            commit: async (sig: AbortSignal) => {
              await tx.commit(sig);
              committed();
              await new Promise<never>(() => {});
            },
          });
        };
        return core;
      },
    };
    const pool = createServicePool(lost, { max: 1 });
    await pool.query("drop table if exists okd_waits_embedded");
    await pool.query("create table okd_waits_embedded (n integer)");
    const s = watched();
    const call = rejected(pool.transaction(async (tx) => void (await tx.query("insert into okd_waits_embedded values (1)")), { signal: s.signal }));
    await done;
    s.abort();
    expect(await call).toBeInstanceOf(CommitOutcomeUnknownError);
    expect((await pool.query("select count(*) from okd_waits_embedded", [], { rows: "array" })).rows.map((r) => Number((r as unknown[])[0]))).toEqual([1]);
    expect(pool.stats().busy).toBe(0);
    await pool.query("drop table okd_waits_embedded");
    await pool.close(10);
  });
});
