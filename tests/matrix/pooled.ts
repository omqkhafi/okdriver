// What the suites of a pooled target share (ADR 073). The variables are set by tools/matrix/run.ts.
import { expect } from "bun:test";
import { builtInMonitor } from "../../conformance/host.ts";
import { mariadb } from "../../src/engines/mariadb/index.ts";
import { mysql } from "../../src/engines/mysql/index.ts";
import { postgres } from "../../src/engines/postgres/index.ts";
import type { EndpointProfile, Queryable, WireEngine } from "../../src/platform/contracts/index.ts";
import { createWirePool, type WirePoolConfig } from "../../src/platform/index.ts";
import { tcpTransport } from "../../src/transports/index.ts";
import type { Monitor } from "../../src/verify/index.ts";
import { failure } from "../contract/conformance.ts";
import { faulty, server, serverVariable } from "../contract/wire.ts";

export const at = server(serverVariable("OKDRIVER_POOLED", { ...process.env, OKDRIVER_REQUIRE_SERVERS: undefined }));
export const direct = server(process.env.OKDRIVER_DIRECT);
export const engineName = (process.env.OKDRIVER_POOL_ENGINE ?? "postgres") as "postgres" | "mysql" | "mariadb";
export const engine: WireEngine = { postgres, mysql, mariadb }[engineName];
export const pooler = process.env.OKDRIVER_POOLER ?? "";
export const mode = (process.env.OKDRIVER_POOL_MODE ?? "transaction") as "transaction" | "session";

/** As a user declares the endpoint. A declaration only restricts. */
export const declared: EndpointProfile = { pooler, mode };

export function open(options: Partial<WirePoolConfig> = {}) {
  const fault = faulty(tcpTransport());
  return { fault, pool: createWirePool(engine, fault.open, { max: 1, endpointProfile: declared, ...options, endpoint: at!.endpoint, credentials: at!.credentials }) };
}

/** A second client that is not the driver, connected to the database itself. */
export const second = (): Promise<Monitor> =>
  builtInMonitor({ engine: engineName, host: direct!.endpoint.host, port: direct!.endpoint.port, user: direct!.credentials.user, database: direct!.credentials.database! });

const PG = engineName === "postgres";
/**
 * Which backend answers. MySQL's `CONNECTION_ID()` alone is answered by ProxySQL with its own id, so it
 * is asked beside a constant. `@@pseudo_thread_id` would not do: an `@` ends ProxySQL's multiplexing.
 */
const BACKEND = PG ? "select pg_backend_pid() as id" : "select connection_id() as id, 1 as one";
export const backend = async (on: Queryable): Promise<string> => String(((await on.query(BACKEND)).rows[0] as { id: unknown }).id);
const STATE = PG ? "select current_setting('statement_timeout') as s" : "show variables where variable_name = 'sql_mode'";
export const state = async (on: Queryable): Promise<unknown> => Object.values((await on.query(STATE)).rows[0] as object).at(-1);
/** Changes what `state` reads, where the driver lets it through. */
export const CHANGE = PG ? "SET statement_timeout = 1234" : "SET SESSION sql_mode = 'ANSI'";

/** Two clients, one backend in the pooler: the same one answers both, and neither sees the other's state. */
export async function sharedBackend(): Promise<void> {
  const a = open();
  const b = open();
  const ids = new Set<string>();
  const clean = await state(a.pool);
  for (const [mine, other] of [[a, b], [b, a]] as const) {
    await mine.pool.transaction(async (tx) => {
      ids.add(await backend(tx));
      if (PG) {
        await tx.query("SET LOCAL statement_timeout = 1234");
        expect(await state(tx)).toBe("1234ms");
      }
    });
    expect((await failure(mine.pool.query(CHANGE))).statementOutcome).toBe("not-sent");
    ids.add(await backend(other.pool));
    expect(await state(other.pool)).toBe(clean);
  }
  expect(ids.size).toBe(1);
  await a.pool.close();
  await b.pool.close();
}
