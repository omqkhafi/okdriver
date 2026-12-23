// Target fault checks of rules.json: harness code per target, not above the contract.
import { generateKeyPairSync, sign } from "node:crypto";
import { writeFileSync, rmSync } from "node:fs";
import { $ } from "bun";
import { connect } from "@tursodatabase/database";
import type { ServiceCore } from "../contracts/service-core.ts";
import { httpCarrier } from "../src/engines/hrana-http.ts";
import { wsCarrier } from "../src/engines/hrana-ws.ts";
import { hranaCore } from "../src/engines/hrana.ts";
import { tursoCore } from "../src/engines/turso.ts";
import { SQL } from "../src/platform/statements.ts";
import { startSqld, stopSqld } from "./sqld.ts";

const root = new URL("..", import.meta.url).pathname;
const never = () => new AbortController().signal;
const make = (kind: "http" | "ws", s: { http: string; ws: string }, token?: string): ServiceCore =>
  hranaCore(kind === "http" ? httpCarrier({ url: s.http, ...(token ? { token } : {}) }) : wsCarrier({ url: s.ws, ...(token ? { token } : {}) }));
const outcome = async (p: () => Promise<unknown>) => {
  const started = Date.now();
  try {
    await p();
    return { resolved: true, ms: Date.now() - started };
  } catch (e: any) {
    return { class: e.class, outcome: e.outcome, code: e.code, ms: Date.now() - started, message: String(e.message).slice(0, 120) };
  }
};
const stmt = (sql: string, ...params: number[]) => ({ sql, params });
const count = async (c: ServiceCore, sql: string) => Number((await c.query(stmt(sql), never())).rows[0]![0]);
// Long enough that a fault 300 ms after the send lands inside it.
const LONG = "WITH RECURSIVE c(i) AS (VALUES(1) UNION ALL SELECT i + 1 FROM c WHERE i < 3000000) INSERT INTO slow SELECT i FROM c";
const results: Record<string, unknown> = {};

// ---- auth ----
{
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
  const jwt = (key: typeof privateKey) => {
    const body = `${b64('{"alg":"EdDSA","typ":"JWT"}')}.${b64(JSON.stringify({ a: "rw", exp: Math.floor(Date.now() / 1000) + 600 }))}`;
    return `${body}.${b64(sign(null, Buffer.from(body), key))}`;
  };
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  const s = await startSqld("fs23-auth", { SQLD_AUTH_JWT_KEY: raw.toString("base64url") });
  for (const kind of ["http", "ws"] as const) {
    const open = (token?: string) => outcome(async () => {
      const c = make(kind, s, token);
      await c.open(AbortSignal.timeout(5000));
      await c.close();
    });
    results[`auth.sqld-${kind}`] = { missing: await open(), wrongKey: await open(jwt(generateKeyPairSync("ed25519").privateKey)), valid: await open(jwt(privateKey)) };
  }
  await stopSqld("fs23-auth");
}

// ---- server killed and paused during a statement ----
for (const kind of ["http", "ws"] as const) {
  for (const fault of ["kill", "pause"] as const) {
    const s = await startSqld("fs23-fault");
    const c = make(kind, s);
    await c.open(never());
    await c.run(stmt(SQL.createSlow), never());
    const running = outcome(() => c.run(stmt(LONG), AbortSignal.timeout(8000)));
    await Bun.sleep(300);
    await $`docker ${fault} fs23-fault`.quiet();
    const inFlight = await running;
    const next = await outcome(() => c.query(stmt("SELECT 1"), AbortSignal.timeout(3000)));
    results[`${fault}.sqld-${kind}`] = { inFlight, nextCall: next, callerDeadlineMs: 8000 };
    if (fault === "pause") await $`docker unpause fs23-fault`.quiet();
    await c.close();
    await stopSqld("fs23-fault");
  }
}

const s = await startSqld("fs23-tx");
// ---- abort in flight, repeated: was the abandoned statement applied? ----
for (const kind of ["http", "ws"] as const) {
  const trials: { delayMs: number; rowsAfter: number }[] = [];
  const c = make(kind, s);
  await c.open(never());
  for (const delayMs of [20, 100, 300]) {
    for (let i = 0; i < 5; i++) {
      await c.run(stmt("DROP TABLE IF EXISTS slow"), never());
      await c.run(stmt(SQL.createSlow), never());
      await outcome(() => c.run(stmt(LONG), AbortSignal.timeout(delayMs)));
      // Wait for the writer to be free, then read what the abandoned statement did.
      await Bun.sleep(6000);
      trials.push({ delayMs, rowsAfter: await count(c, SQL.countSlow) });
    }
  }
  results[`abort.sqld-${kind}`] = trials;
  await c.close();
}
// ---- interactive transaction left idle ----
for (const kind of ["http", "ws"] as const) {
  for (const contended of [false, true]) {
    const c = make(kind, s);
    await c.open(never());
    await c.run(stmt("DROP TABLE IF EXISTS idle"), never());
    await c.run(stmt("CREATE TABLE idle(a INTEGER)"), never());
    const tx = await c.openTransaction!(never());
    await tx.run(stmt("INSERT INTO idle VALUES (1)"), never());
    let other: unknown = null;
    if (contended) other = await outcome(() => c.run(stmt("INSERT INTO idle VALUES (2)"), AbortSignal.timeout(20000)));
    else await Bun.sleep(12000);
    const after = await outcome(() => tx.query(stmt("SELECT count(*) FROM idle"), AbortSignal.timeout(5000)));
    const rows = (await c.query(stmt("SELECT a FROM idle ORDER BY a"), never())).rows.map((r) => Number(r[0]));
    results[`idle-transaction.sqld-${kind}.${contended ? "second-writer" : "12s-alone"}`] = { otherWriter: other, nextInTransaction: after, committedRows: rows };
    await c.close();
  }
}
await stopSqld("fs23-tx");

// ---- turso: the binding's statement timeout, the only limit on a running statement ----
{
  const file = `${root}work/turso-timeout.db`;
  rmSync(file, { force: true });
  const c = await tursoCore(() => connect(file, { defaultQueryTimeout: 100 }) as any, { statementTimeout: true });
  const facts = await c.open(never());
  await c.run(stmt(SQL.createSlow), never());
  const long = await outcome(() => c.run(stmt(LONG), never()));
  results["timeout.turso-local"] = { cancel: facts.capabilities.cancel, limitMs: 100, long, rowsAfter: await count(c, SQL.countSlow) };
  await c.close();
}

writeFileSync(`${root}results/faults.json`, `${JSON.stringify({ runtime: `Bun ${Bun.version}`, ...results }, null, 1)}\n`);
