// One script of our driver against a real server, recorded at its transport. Run by recorder.test.ts, and by
// Node on its own to print the trace there: `node ... recorder-run.ts <engine> <host:port/user/database>`.
import { pathToFileURL } from "node:url";
import { createPool as mariadbPool } from "../../src/entry/mariadb/index.ts";
import { createPool as mysqlPool } from "../../src/entry/mysql/index.ts";
import { createPool as postgresPool } from "../../src/entry/postgres/index.ts";
import { mariadb } from "../../src/engines/mariadb/index.ts";
import { mysql } from "../../src/engines/mysql/index.ts";
import { postgres } from "../../src/engines/postgres/index.ts";
import { DriverError, type Connection, type Param, type Pool } from "../../src/platform/contracts/index.ts";
import { createWirePool } from "../../src/platform/index.ts";
import { tcpTransport } from "../../src/transports/index.ts";
import { Recorder } from "../../src/verify/recorder/index.ts";
import { server } from "./wire.ts";

export const ENGINES = { postgres, mysql, mariadb } as const;
export const POOLS = { postgres: postgresPool, mysql: mysqlPool, mariadb: mariadbPool } as const;
export type EngineName = keyof typeof ENGINES;

/** Set up by the caller, and empty at the start of each run. */
export const TABLE = "okd_recorder";

/** A pool whose transport is recorded. Nothing in it depends on time: every checkout pings. */
export function recordedPool(name: EngineName, recorder: Recorder, at: NonNullable<ReturnType<typeof server>>): Pool {
  return createWirePool(ENGINES[name], recorder.wrap(tcpTransport()), { ...at, max: 1, suspectAfterMs: false, pingAfterIdleMs: -1 });
}

const quietly = (work: Promise<unknown>): Promise<unknown> =>
  work.catch((error: unknown) => {
    if (!(error instanceof DriverError)) throw error;
  });

export async function script(name: EngineName, pool: Pool): Promise<void> {
  const insert = (on: Connection | Pool, n: number): Promise<unknown> =>
    name === "postgres" ? on.query(`insert into ${TABLE} values ($1, $2)`, [n, `tag${n}`] as Param[]) : on.query(`insert into ${TABLE} values (${n}, 'tag${n}')`);
  await insert(pool, 1);
  await insert(pool, 2);
  await pool.query(`select n, tag from ${TABLE} order by n`);
  await quietly(pool.query("select nope"));
  await quietly(insert(pool, 1));
  await pool.transaction(async (tx) => {
    await tx.query(`update ${TABLE} set tag = 'x' where n = 2`);
    await tx.query(`select count(*) from ${TABLE}`);
  });
  await quietly(
    pool.transaction(async (tx) => {
      await tx.query(`delete from ${TABLE}`);
      await tx.query("select nope");
    }),
  );
  const conn = await pool.connect();
  await conn.query("BEGIN");
  await insert(conn, 3);
  await conn.query("ROLLBACK");
  conn.release();
  await pool.close();
}

export async function recordScript(name: EngineName, at: NonNullable<ReturnType<typeof server>>): Promise<string> {
  const recorder = new Recorder({ protocol: name === "postgres" ? "postgres" : "mysql" });
  await script(name, recordedPool(name, recorder, at));
  return recorder.trace();
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [name, spec] = process.argv.slice(2);
  process.stdout.write(await recordScript(name as EngineName, server(spec)!));
}
