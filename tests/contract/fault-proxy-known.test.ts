// Open findings of the fault runs, each as the shortest plan that shows it (ADR 073 decision 9): a test
// named `known: ` passes while the defect is there and fails once it is fixed. Then turn it into the test
// of the right behaviour, and take `isKnown` out of fault-run.ts. Variables as in postgres.test.ts.
import { describe, expect, test } from "bun:test";
import { postgres } from "../../src/entry/postgres/index.ts";
import { CommitOutcomeUnknownError, type Pool, type PoolOptions } from "../../src/platform/contracts/index.ts";
import { createWirePool } from "../../src/platform/index.ts";
import { tcpTransport } from "../../src/transports/index.ts";
import type { Plan } from "../../tools/fault-proxy/plan.ts";
import { startProxy, type FaultProxy } from "../../tools/fault-proxy/proxy.ts";
import { server, serverVariable, sleep } from "./wire.ts";

const at = server(serverVariable("OKDRIVER_PG"));

async function through(plan: Plan | undefined, options: PoolOptions): Promise<{ proxy: FaultProxy; pool: Pool }> {
  const proxy = await startProxy({ target: at!.endpoint, protocol: "postgres", ...(plan === undefined ? {} : { plan }) });
  const pool = createWirePool(postgres, tcpTransport(), { ...options, endpoint: proxy, credentials: at!.credentials, max: 1, suspectAfterMs: 200 });
  return { proxy, pool };
}

/** `pending`, or how the promise ended, after this long. */
const after = async (ms: number, work: Promise<unknown>): Promise<unknown> => {
  let ended: unknown = "pending";
  void work.then(
    () => (ended = "resolved"),
    (error: unknown) => (ended = error),
  );
  await sleep(ms);
  return ended;
};

describe.skipIf(at === null)("fault proxy: open findings on postgres", () => {
  // The client's bytes stop between Parse and Sync. PostgreSQL has read the Parse and says `active` for
  // as long as it waits for the rest, so the check of a silent statement never calls the backend gone.
  test("known: a send cut off behind Parse is never given up: transaction() hangs and its connection stays busy", async () => {
    // Up: the startup message, then Parse of BEGIN. Silence from the Bind on.
    const { proxy, pool } = await through({ connection: 0, direction: "up", at: { message: 2, offset: 0 }, fault: { kind: "silence" } }, {});
    // 200 ms between checks, two of them: a dead connection would be gone well inside this.
    expect(await after(2500, pool.transaction(async () => {}))).toBe("pending");
    expect(proxy.fired!.messages.map((m) => m.type)).toEqual(["startup", "P"]);
    expect(pool.stats().busy).toBe(1);
    await pool.close(10);
    await proxy.close();
  }, 30_000);

  // Behind a declared pooler the check of a silent statement is off, by design (ADR 067), and
  // transaction() takes no signal for its BEGIN and COMMIT: the caller has nothing to end the wait with.
  test("known: transaction() takes no signal, so a lost COMMIT answer behind a pooler is waited for without end", async () => {
    const profile = { pooler: "pgbouncer", mode: "transaction" } as const;
    const first = await through(undefined, { endpointProfile: profile });
    await first.pool.transaction(async () => {});
    // The reply to COMMIT is the last five messages of the run without a fault.
    const reply = first.proxy.connections[0]!.down.messages.length - 5;
    await first.pool.close(10);
    await first.proxy.close();

    const plan: Plan = { connection: 0, direction: "down", at: { message: reply, offset: 0 }, fault: { kind: "silence" } };
    const behind = await through(plan, { endpointProfile: profile });
    expect(await after(2500, behind.pool.transaction(async () => {}))).toBe("pending");
    await behind.pool.close(10);
    await behind.proxy.close();

    // The same plan without the declaration: the check ends the wait and says that the outcome is unknown.
    const direct = await through(plan, {});
    expect(await after(2500, direct.pool.transaction(async () => {}))).toBeInstanceOf(CommitOutcomeUnknownError);
    await direct.pool.close(10);
    await direct.proxy.close();
  }, 30_000);
});
