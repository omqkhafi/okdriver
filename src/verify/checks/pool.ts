// Waiting, counters, cancel, liveness, COPY.
import type { SubjectConnection } from "../adapter.ts";
import { settled, show, sleep, type Check, type Probe } from "../harness.ts";

const ALL = ["postgres", "mysql", "mariadb", "sqlite"] as const;
const WIRE = ["postgres", "mysql", "mariadb"] as const;

const ignore = (): void => {};

/** A statement in flight with another written behind it on the same held connection. */
async function twoInFlight(t: Probe) {
  const pool = await t.open();
  const conn: SubjectConnection = await t.connect(pool);
  const id = await t.sessionId(conn);
  const target = settled(conn.query(t.slow(1.2)), 8000);
  const behind = settled(conn.query("select 2 as b"), 8000);
  await sleep(200);
  return { conn, id, target, behind };
}

export const POOL_CHECKS: readonly Check[] = [
  {
    id: "waiters.every-waiter-settles",
    engines: ALL,
    needs: ["pool", "held-connection"],
    timeoutMs: 45_000,
    async run(t) {
      if (t.offers("signal")) {
        const pool = await t.open();
        const held = await t.connect(pool);
        const abort = new AbortController();
        const waiting = pool.query("select 1", [], { signal: abort.signal });
        abort.abort();
        await t.fails(waiting, "a queued call that was aborted");
        await t.answers(Promise.resolve(held.release()), "release()");
      }
      if (t.offers("queue-timeout")) {
        const pool = await t.open({ queueTimeoutMs: 200 });
        const held = await t.connect(pool);
        await t.fails(pool.query("select 1"), "a queued call over its queue timeout of 200 ms", 5000);
        await t.answers(Promise.resolve(held.release()), "release()");
      }
      if (t.wire) {
        const before = await t.sessions();
        const pool = await t.open();
        const running = settled(pool.query(t.slow(5)), 12_000);
        const queued = settled(pool.query("select 1"), 12_000);
        await sleep(300);
        for (const id of (await t.sessions()).filter((x) => !before.includes(x))) await t.kill(id);
        t.ok((await running).state === "rejected", "the statement whose server session ended fails", (await running).state);
        t.ok((await queued).state !== "pending", "the call queued behind it settles", "still pending");
      }
      const pool = await t.open();
      const held = await t.connect(pool);
      const waiting = settled(pool.query("select 1"), 8000);
      const closed = settled(Promise.resolve(pool.close()), 8000);
      await sleep(200);
      await settled(Promise.resolve(held.release()), 3000);
      t.ok((await waiting).state !== "pending", "a call queued when close() is called settles", "still pending");
      t.ok((await closed).state !== "pending", "close() settles", "still pending");
    },
  },
  {
    id: "waiters.default-acquire-deadline",
    engines: ALL,
    needs: ["pool", "held-connection"],
    policy: "a queue deadline of 30 seconds by default is OKDriver's (ADR 067)",
    timeoutMs: 50_000,
    async run(t) {
      const pool = await t.open();
      const held = await t.connect(pool);
      const started = Date.now();
      const got = await settled(pool.query("select 1"), 36_000);
      const after = Math.round((Date.now() - started) / 1000);
      t.ok(got.state === "rejected" && after >= 25, "a queued call with no deadline set is refused after 30 s", got.state === "pending" ? "still queued after 36 s" : `${got.state} after ${after} s`);
      await settled(Promise.resolve(held.release()), 3000);
    },
  },
  {
    id: "pool.stats",
    engines: ALL,
    policy: "the names of the five counters are OKDriver's own",
    needs: ["pool", "held-connection", "stats"],
    async run(t) {
      const pool = await t.open();
      const conn = await t.connect(pool);
      const waiting = pool.query("select 1");
      const got = settled(waiting, 8000);
      await sleep(50);
      const read = () => {
        const s = pool.stats!();
        return Object.fromEntries(["size", "idle", "busy", "connecting", "waiting"].map((k) => [k, s[k]]));
      };
      t.same(read(), { size: 1, idle: 0, busy: 1, connecting: 0, waiting: 1 }, "with one connection held and one call queued,");
      await t.answers(Promise.resolve(conn.release()), "release()");
      t.ok((await got).state === "resolved", "the queued call is served", (await got).state);
      await sleep(50);
      t.same(read(), { size: 1, idle: 1, busy: 0, connecting: 0, waiting: 0 }, "once all is done,");
    },
  },
  {
    id: "cancel.shared-signal-one-listener",
    engines: ALL,
    needs: ["signal"],
    async run(t) {
      const pool = await t.open();
      const abort = new AbortController();
      let listeners = 0;
      let most = 0;
      const add = abort.signal.addEventListener.bind(abort.signal);
      const remove = abort.signal.removeEventListener.bind(abort.signal);
      abort.signal.addEventListener = ((...args: Parameters<typeof add>) => ((most = Math.max(most, ++listeners)), add(...args))) as typeof add;
      abort.signal.removeEventListener = ((...args: Parameters<typeof remove>) => (listeners--, remove(...args))) as typeof remove;
      await t.answers(Promise.all(Array.from({ length: 50 }, () => pool.query("select 1", [], { signal: abort.signal }))), "50 calls on one signal");
      t.same([most, listeners], [1, 0], "listeners [most at once, left after]:");
    },
  },
  {
    id: "cancel.sole-statement-only",
    engines: WIRE,
    needs: ["held-connection", "cancel"],
    policy: "cancel() on a connection, with its outcomes, is OKDriver's (ADR 065)",
    async run(t) {
      const { conn, id, behind } = await twoInFlight(t);
      const outcome = await t.answers(conn.cancel!(), "cancel()");
      await sleep(200);
      t.ok(await t.running(id), "the server is not asked to cancel: the target still runs", `cancel() answered ${outcome} and the session runs nothing`);
      t.same(outcome, "detached", "cancel() with a statement behind the target to answer");
      t.ok((await behind).state === "resolved", "the statement behind succeeds", (await behind).state);
    },
  },
  {
    id: "cancel.detach-typed-abort-error",
    engines: WIRE,
    needs: ["held-connection", "cancel"],
    policy: "a typed AbortError with an unknown outcome is OKDriver's (ADR 065)",
    async run(t) {
      const { conn, target, behind } = await twoInFlight(t);
      await t.answers(conn.cancel!(), "cancel()");
      const got = await target;
      t.ok(got.state === "rejected", "the detached caller is rejected", got.state);
      const failure = t.failure((got as { error: unknown }).error);
      t.same([failure.name, failure.statementOutcome], ["AbortError", "unknown"], "[name, statement outcome]");
      t.ok((await behind).state === "resolved", "the connection goes on answering", (await behind).state);
    },
  },
  {
    id: "cancel.reports-real-outcome",
    engines: WIRE,
    needs: ["held-connection", "cancel"],
    policy: "cancel() on a connection, with its outcomes, is OKDriver's (ADR 065)",
    async run(t) {
      const pool = await t.open();
      const conn = await t.connect(pool);
      const id = await t.sessionId(conn);
      t.same(await t.answers(conn.cancel!(), "cancel()"), "idle", "cancel() with nothing running to answer");
      const target = settled(conn.query(t.slow(5)), 4000);
      await sleep(300);
      t.same(await t.answers(conn.cancel!(), "cancel()"), "canceled", "cancel() of the one running statement to answer");
      t.ok((await target).state === "rejected", "the canceled statement fails", (await target).state);
      t.ok(!(await t.running(id)), "the server no longer runs it", "it still runs");
    },
  },
  {
    id: "liveness.no-default-statement-timeout",
    engines: ["postgres"],
    policy: "setting no statement timeout is OKDriver's default",
    async run(t) {
      const pool = await t.open();
      const server = (await t.monitor.run("show statement_timeout"))[0]?.[0];
      t.same(t.cell(await t.answers(pool.query("show statement_timeout"), "show")), server, "the server's own statement_timeout,");
    },
  },
  {
    id: "liveness.connect-deadline",
    engines: WIRE,
    needs: ["connect-timeout"],
    async run(t) {
      const relay = await t.relay();
      relay.silent();
      const pool = await t.open({ connectTimeoutMs: 1000 }, relay.target);
      await t.fails(pool.query("select 1"), "a call to a peer that never answers, with a connect timeout of 1000 ms", 6000);
    },
  },
  {
    id: "liveness.ping-after-idle",
    engines: WIRE,
    needs: ["ping-after-idle"],
    async run(t) {
      const relay = await t.relay();
      const pool = await t.open({ pingAfterIdleMs: 50 }, relay.target);
      await t.answers(pool.query("select 1"), "the first query");
      await sleep(150);
      relay.freeze();
      await t.answers(pool.query("select 1"), "a query on a connection that went silent while idle");
    },
  },
  {
    id: "liveness.in-flight-suspect-check",
    engines: WIRE,
    needs: ["suspect-check"],
    async run(t) {
      const relay = await t.relay();
      const pool = await t.open({ suspectAfterMs: 500 }, relay.target);
      await t.answers(pool.query("select 1"), "the first query");
      await t.answers(pool.query(t.slow(2)), "a slow statement that is left alone");
      const lost = settled(pool.query(t.slow(1)), 12_000);
      await sleep(200);
      relay.freeze();
      t.ok((await lost).state === "rejected", "a statement whose answer the server sent and nothing delivered fails", (await lost).state);
    },
  },
  {
    id: "liveness.kill-storm",
    engines: WIRE,
    needs: ["pool"],
    timeoutMs: 45_000,
    async run(t) {
      const before = await t.sessions();
      const pool = await t.open({ max: 4 });
      const until = Date.now() + 2000;
      let pending = 0;
      const caller = async (): Promise<void> => {
        while (Date.now() < until && pending === 0) if ((await settled(pool.query(t.slow(0.05)), 8000)).state === "pending") pending++;
      };
      const killer = async (): Promise<void> => {
        while (Date.now() < until) {
          for (const id of (await t.sessions()).filter((x) => !before.includes(x))) await t.kill(id);
          await sleep(100);
        }
      };
      await Promise.all([killer(), ...Array.from({ length: 8 }, caller)]);
      t.same(pending, 0, "calls that never settled during the storm:");
      let last = "";
      for (let i = 0; i < 8; i++) {
        const got = await settled(pool.query("select 1"), 8000);
        if (got.state === "resolved") return;
        last = got.state === "rejected" ? t.failure(got.error).message : "still pending";
        await sleep(200);
      }
      t.ok(false, "the pool answers after the storm", last);
    },
  },
  {
    id: "query.copy-refused",
    engines: ["postgres"],
    policy: "refusing COPY until a COPY API exists is OKDriver's (ADR 067)",
    async run(t) {
      const table = await t.table();
      await t.monitor.run(`insert into ${table} values (1)`);
      const pool = await t.open();
      for (const sql of [`copy ${table} to stdout`, `copy ${table} from stdin`]) {
        const failure = await t.fails(pool.query(sql), `\`${sql.replace(table, "t")}\` through query()`);
        t.same(failure.class, "capability", "the failure's class to be");
        t.same(t.cell(await t.answers(pool.query("select 1 as a"), "the next query")), 1, `after ${show(sql.replace(table, "t"))}, the next query to give`);
      }
    },
  },
];
