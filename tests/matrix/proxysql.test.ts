// ProxySQL, run once per configuration that tools/matrix/run.ts loads (ADR 073): as its image ships it,
// with a `server_version` of its own, with a query cache rule over the login's read-back, and with the
// rules that keep multiplexing on. A test named `known: ` holds an open finding and fails once that is fixed.
import { describe, expect, test } from "bun:test";
import { failure } from "../contract/conformance.ts";
import { at, open, sharedBackend } from "./pooled.ts";

const variant = process.env.OKDRIVER_PROXYSQL_VARIANT;
const VERSION = variant === "default" || variant === undefined ? "5.5.30" : "8.4.13";

/** A login with no declaration: what the driver finds out by itself, and the two ids. */
async function login() {
  const { pool } = open({ endpointProfile: {}, connectTimeoutMs: 5000 });
  const conn = await pool.connect();
  const id = async (sql: string): Promise<string> => String(((await conn.query(sql, [], { rows: "array" })).rows[0] as unknown[])[0]);
  const seen = {
    version: conn.serverInfo.version,
    pooler: conn.serverInfo.pooler,
    cancel: conn.capabilities.cancel,
    // ProxySQL answers the first itself, with the id of its greeting; the second is the backend's.
    greeting: await id("select connection_id()"),
    backend: await id("select @@pseudo_thread_id"),
  };
  conn.release();
  await pool.close();
  return seen;
}

if (at === null || variant === undefined) describe.skip("proxysql (set by tools/matrix/run.ts)", () => void test("real pooler", () => {}));
else
  describe(`proxysql, ${variant}`, () => {
    test("capabilities.proxy-by-connection-id: the login is seen to be behind a proxy", async () => {
      const seen = await login();
      expect(seen.greeting).not.toBe(seen.backend);
      expect([seen.version, seen.pooler, seen.cancel]).toEqual([VERSION, variant === "default" ? "proxysql" : "proxy", "server-timeout-only"]);
    });

    if (variant === "default")
      test("known: F-1, the login ends multiplexing, so a second client gets no backend while the first holds its connection", async () => {
        const a = open();
        const b = open({ connectTimeoutMs: 3000 });
        await a.pool.query("select 1");
        expect((await failure(b.pool.query("select 1"))).condition).toBe("connect-failed");
        await a.pool.close();
        await b.pool.close();
      });

    if (variant === "version")
      test("known: F-2, a login whose two ids happen to be equal is taken for a direct server", async () => {
        let seen = await login();
        // ProxySQL counts its sessions up, one per login, towards the id of the one backend connection.
        for (let i = 0; i < 600 && Number(seen.greeting) < Number(seen.backend); i++) seen = await login();
        expect(seen.greeting).toBe(seen.backend);
        expect([seen.pooler, seen.cancel]).toEqual([null, "server-request"]);
      }, 60_000);

    if (variant === "cache")
      test("the cache rule answers for the backend: two clients read one value of uuid()", async () => {
        const read = async (): Promise<unknown> => {
          const { pool } = open();
          const rows = (await pool.query("select uuid() as u, connection_id() as c")).rows;
          await pool.close();
          return rows;
        };
        expect(await read()).toEqual(await read());
      });

    if (variant === "multiplex") test("two clients share one backend and neither sees the other's state, with the multiplex rules", sharedBackend);
  });
