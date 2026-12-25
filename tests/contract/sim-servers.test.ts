// The scripted servers of the simulator are not our own opinion: one script runs against the real server,
// through tools/fault-proxy with no fault, and against the scripted one, and the two must give the same
// messages with the same transaction status on every connection, and the same answers to the caller. The
// scripted PostgreSQL plays the series of the real one.
// Variables as in postgres.test.ts.
import { describe, expect, test } from "bun:test";
import { DriverError, type Connection, type Pool, type Queryable, type TransportFactory } from "../../src/platform/contracts/index.ts";
import { createWirePool } from "../../src/platform/index.ts";
import { tcpTransport } from "../../src/transports/index.ts";
import { drive, installTime, Network, random, Store, Time, Trace, type Statement } from "../../src/verify/sim/index.ts";
import { startProxy } from "../../tools/fault-proxy/proxy.ts";
import { TARGETS, TARGET_NAMES, type TargetName } from "../../tools/sim/targets.ts";
import { openObserver } from "./fault-observer.ts";
import { tapped, type Conversation, type Protocol } from "./sim-wire.ts";
import { server, serverVariable } from "./wire.ts";

const VARIABLES: Record<TargetName, string> = { postgres: "OKDRIVER_PG", mysql: "OKDRIVER_MYSQL", mariadb: "OKDRIVER_MARIADB" };

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Every kind of exchange the scripted servers speak. Returns what each call gave, as the caller sees it. */
async function script(name: TargetName, pool: Pool): Promise<string[]> {
  const { dialect } = TARGETS[name].server;
  const said: string[] = [];
  const call = async (label: string, work: () => Promise<unknown>): Promise<void> => {
    try {
      const result = (await work()) as { rows?: unknown; affectedRows?: number | null } | string | undefined;
      said.push(`${label} ${JSON.stringify(typeof result === "object" ? [result.rows, result.affectedRows] : (result ?? null))}`);
    } catch (error) {
      const e = error instanceof DriverError ? [error.class, error.statementOutcome, error.transactionState, error.vendor?.code] : [(error as Error).message];
      said.push(`${label} ${JSON.stringify(e)}`);
    }
  };
  const run = (on: Queryable, label: string, statement: Statement, signal?: AbortSignal): Promise<void> =>
    call(label, () => on.query(statement.sql, statement.params, signal === undefined ? {} : { signal }));
  const held = async (work: (conn: Connection) => Promise<void>): Promise<void> => {
    const conn = await pool.connect();
    await work(conn);
    conn.release();
  };

  await run(pool, "literal", dialect.literal("a"));
  await run(pool, "insert", dialect.insert(1, "w"));
  await run(pool, "rows", dialect.rows);
  await run(pool, "broken", dialect.broken);
  await run(pool, "after-error", dialect.literal("b"));
  await call("commit", () =>
    pool.transaction(
      async (tx) => {
        await run(tx, "tx-insert", dialect.insert(2, "c1"));
        await run(tx, "tx-rows", dialect.rows);
        await run(tx, "tx-insert", dialect.insert(3, "c2"));
      },
      { verifiableCommit: name === "postgres" },
    ),
  );
  await call("rollback", () =>
    pool.transaction(async (tx) => {
      await run(tx, "tx-insert", dialect.insert(4, "r"));
      throw new Error("rolled back");
    }),
  );
  await call("failed", () =>
    pool.transaction(async (tx) => {
      await run(tx, "tx-literal", dialect.literal("c"));
      await tx.query(dialect.broken.sql);
    }),
  );
  await held(async (conn) => {
    await run(conn, "begin", dialect.begin);
    await run(conn, "insert", dialect.insert(5, "h"));
    await run(conn, "broken", dialect.broken);
    await run(conn, "literal", dialect.literal("d"));
    await run(conn, "commit", { sql: "COMMIT" });
  });
  await held(async (conn) => {
    await run(conn, "rollback-outside", { sql: "ROLLBACK" });
    await run(conn, "commit-outside", { sql: "COMMIT" });
    await run(conn, "begin", dialect.begin);
    await run(conn, "insert", dialect.insert(6, "left"));
  });
  await run(pool, "rows-after-release", dialect.rows);
  await held(async (conn) => {
    const running = run(conn, "slow", dialect.slow(7, "s", 600));
    await sleep(200);
    await call("probe", () => conn.probeInFlight());
    await running;
    const cancelled = run(conn, "slow-cancelled", dialect.slow(8, "x", 3000));
    await sleep(200);
    await call("cancel", () => conn.cancel());
    await cancelled;
    await run(conn, "after-cancel", dialect.literal("e"));
  });
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 200);
  await run(pool, "slow-aborted", dialect.slow(9, "y", 3000), abort.signal);
  clearTimeout(timer);
  await run(pool, "rows-at-end", dialect.rows);
  await pool.close();
  return said;
}

interface Heard {
  readonly said: string[];
  readonly conversations: Conversation[];
  /** PostgreSQL's major version, as the real server says it. */
  readonly series?: number;
}

const poolOf = (name: TargetName, transport: TransportFactory, endpoint: { host: string; port: number }, user: string, database: string): Pool =>
  // Every checkout pings, and no silent statement is asked about: what is sent does not depend on time.
  createWirePool(TARGETS[name].engine, transport, { endpoint, credentials: { user, database }, max: 1, suspectAfterMs: false, pingAfterIdleMs: -1 });

async function real(name: TargetName, protocol: Protocol, at: NonNullable<ReturnType<typeof server>>): Promise<Heard> {
  const user = at.credentials.user;
  const main = await openObserver({ engine: name, ...at.endpoint, user, database: at.credentials.database! });
  if (name !== "postgres") await main.run("create database if not exists okd_sim_db");
  else if ((await main.run("select 1 from pg_database where datname = 'okd_sim_db'")).length === 0) await main.run("create database okd_sim_db");
  await main.close();
  const own = await openObserver({ engine: name, ...at.endpoint, user, database: "okd_sim_db" });
  await own.run("drop table if exists okd_sim");
  await own.run("create table okd_sim (n int, tag varchar(100))");
  const series = name === "postgres" ? Math.floor(Number((await own.run("select current_setting('server_version_num')"))[0]![0]) / 10_000) : undefined;
  await own.close();
  const proxy = await startProxy({ target: at.endpoint, protocol });
  const tap = tapped(protocol, tcpTransport());
  const said = await script(name, poolOf(name, tap.transport, proxy, user, "okd_sim_db"));
  // The last terminate has left before the proxy goes.
  await sleep(100);
  await proxy.close();
  return { said, conversations: tap.read(), ...(series === undefined ? {} : { series }) };
}

async function scripted(name: TargetName, protocol: Protocol, series: number | undefined): Promise<Heard> {
  const target = TARGETS[name];
  const time = new Time();
  const trace = new Trace(() => time.now);
  const fakes = target.server.create({ time, next: random(2), trace, store: new Store(), ...(series === undefined ? {} : { series }) });
  const network = new Network(time, random(3), trace, fakes, { faults: 0, latency: 1 }, (chunk) => target.server.terminate(chunk));
  const tap = tapped(protocol, network.transport);
  let said: string[] = [];
  const restore = installTime(time, () => {});
  try {
    const driven = await drive(time, random(4), async () => {
      said = await script(name, poolOf(name, tap.transport, { host: "sim", port: 1 }, "okd", "okd"));
    });
    expect([driven.over, driven.crashed, driven.runaway]).toEqual([true, undefined, false]);
  } finally {
    restore();
  }
  return { said, conversations: tap.read() };
}

for (const name of TARGET_NAMES) {
  const at = server(serverVariable(VARIABLES[name]));
  const protocol: Protocol = name === "postgres" ? "postgres" : "mysql";
  describe.skipIf(at === null)(`the scripted ${name} server against the real one`, () => {
    test("says the same: message types, transaction status and answers", async () => {
      const truth = await real(name, protocol, at!);
      const fake = await scripted(name, protocol, truth.series);
      expect(fake.said).toEqual(truth.said);
      // A stream the recorder gave up would compare equal to another given up at the same place.
      expect(truth.conversations.flatMap((c) => [...c.up, ...c.down]).filter((m) => m.startsWith("lost"))).toEqual([]);
      expect(fake.conversations).toEqual(truth.conversations);
    }, 60_000);
  });
}
