// The scenarios of our own driver (ADR 080), recorded at its transport on Bun or Node. The engine is
// given by the caller, so that a change to one engine reaches only its own traces.
import { openObserver } from "../../tests/contract/fault-observer.ts";
import { DriverError, type Connection, type Pool, type WireEngine } from "../../src/platform/contracts/index.ts";
import { createWirePool } from "../../src/platform/index.ts";
import { tcpTransport } from "../../src/transports/index.ts";
import { Recorder } from "../../src/verify/recorder/index.ts";
import type { Address } from "./reference.ts";

type Monitor = Awaited<ReturnType<typeof openObserver>>;

const TABLE = "okd_trace_own";

async function refused(work: Promise<unknown>): Promise<void> {
  const error: unknown = await work.then(
    () => new Error("the server took what it should have refused"),
    (e: unknown) => (e instanceof DriverError ? undefined : e),
  );
  if (error !== undefined) throw error;
}

/** InnoDB renews what `innodb_trx` shows only when it was not read for 100 ms: a faster poll never sees it. */
async function until(there: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (await there()) return;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error("the statement was never seen to wait");
}

/** A statement that waits for a lock the observer holds is cancelled. */
async function cancel(engine: WireEngine, pool: Pool, observer: Monitor): Promise<void> {
  await observer.run("begin");
  await observer.run(`select n from ${TABLE} where n = 1 for update`);
  const waiting =
    engine.id === "postgres"
      ? `select 1 from pg_stat_activity where wait_event_type = 'Lock' and query like 'update ${TABLE}%'`
      : "select 1 from information_schema.innodb_trx where trx_state = 'LOCK WAIT'";
  const conn = await pool.connect();
  const stopped = refused(conn.query(`update ${TABLE} set n = 1 where n = 1`));
  await until(async () => (await observer.run(waiting)).length === 1);
  await conn.cancel();
  await stopped;
  conn.release();
  await observer.run("rollback");
}

const SCENARIOS: Readonly<Record<string, (pool: Pool, engine: WireEngine, observer: Monitor) => Promise<unknown>>> = {
  "okdriver-login": async (pool) => (await pool.connect()).release({ reset: "none" }),
  "okdriver-query": (pool) => pool.query("select 1 as a, 'made up' as b"),
  "okdriver-query-parameters": (pool) => pool.query("select $1::int4 + 1 as n, $2::text as t", [41, "made up"]),
  "okdriver-error": (pool) => refused(pool.query("select okd_absent")),
  "okdriver-transaction": (pool) =>
    pool.transaction(async (tx) => {
      await tx.query(`insert into ${TABLE} values (2)`);
      await tx.query(`select n from ${TABLE} order by n`);
    }),
  "okdriver-rollback": (pool) =>
    refused(
      pool.transaction(async (tx) => {
        await tx.query(`insert into ${TABLE} values (2)`);
        await tx.query("select okd_absent");
      }),
    ),
  "okdriver-checkout-release": async (pool) => {
    const use = async (conn: Connection): Promise<void> => {
      await conn.query("select 1 as a");
      conn.release();
    };
    await use(await pool.connect());
    await use(await pool.connect());
  },
  "okdriver-cancel": (pool, engine, observer) => cancel(engine, pool, observer),
};

export async function ownTrace(engine: WireEngine, scenario: string, at: Address): Promise<string> {
  const run = SCENARIOS[scenario];
  if (run === undefined) throw new Error(`no scenario ${scenario}`);
  const name = engine.id as "postgres" | "mysql" | "mariadb";
  const observer = await openObserver({ engine: name, ...at });
  try {
    await observer.run(`drop table if exists ${TABLE}`);
    await observer.run(`create table ${TABLE} (n int primary key)`);
    await observer.run(`insert into ${TABLE} values (1)`);
    const recorder = new Recorder({ protocol: name === "postgres" ? "postgres" : "mysql", values: true });
    // Nothing of the pool may depend on time: no ping for idleness and no check of a silent statement.
    const pool = createWirePool(engine, recorder.wrap(tcpTransport()), { endpoint: { host: at.host, port: at.port }, credentials: { user: at.user, database: at.database }, max: 1, pingAfterIdleMs: false, suspectAfterMs: false });
    try {
      await run(pool, engine, observer);
    } finally {
      await pool.close();
    }
    return recorder.trace();
  } finally {
    await observer.run(`drop table if exists ${TABLE}`);
    await observer.close();
  }
}
