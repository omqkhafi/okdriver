// What the callers of a run do, and the judge of what came of it. Several callers share one pool and do
// pooled statements, transactions, held connections, aborts and cancels, at times the seed picks.
//
// The judge believes the server's state, and compares it with what the driver said:
//   settles      every call is answered.
//   outcome      what was reported as done is there, what was reported as not done is not.
//   atomic       a transaction is there whole or not at all, a two-row insert too.
//   own-result   a result is the call's own, and a read shows nothing that was never committed.
//   late-cancel  nobody who did not ask for it is cancelled.
//   handed-out   a connection given to a caller is ready and outside a transaction.
//   status       the transaction status of a held connection is the server's.
//   not-reused   nothing is written on a connection that has ended.
//   deadline     a call with a signal is over soon after it fires.
//   recovers     afterwards the pool answers, its counts return and no transaction stays open.
//   unexplained  without a fault, a call fails only for a reason the run itself gave.
//   typed        every error is the driver's.
//   unhandled    no rejection is left to nobody.
import { CommitOutcomeUnknownError, DriverError, type CommitOutcome, type Connection, type Pool, type Queryable, type QueryOptions, type Result } from "../../platform/contracts/index.ts";
import type { Random } from "./plan.ts";
import { pick } from "./plan.ts";
import type { Dialect, Statement, Store } from "./server.ts";
import type { Trace } from "./trace.ts";

export type Check = "settles" | "outcome" | "atomic" | "own-result" | "late-cancel" | "handed-out" | "status" | "not-reused" | "deadline" | "recovers" | "unexplained" | "typed" | "unhandled";

export interface Violation {
  readonly check: Check;
  readonly detail: string;
}

/** The pool's settings and the shape of the workload, drawn from the seed. */
export interface Configuration {
  readonly max: number;
  readonly callers: number;
  readonly operations: number;
  readonly faults: number;
  readonly latency: number;
  readonly queueTimeoutMs: number;
  readonly suspectAfterMs: number;
  readonly pingAfterIdleMs: number;
  readonly cancelTimeoutMs: number;
  readonly connectTimeoutMs: number;
}

export function configurationOf(next: Random, faults: boolean): Configuration {
  const share = pick(next, [0, 0, 0.15, 0.4]);
  return {
    max: 1 + next(3),
    callers: 2 + next(4),
    operations: 1 + next(4),
    faults: faults ? share : 0,
    latency: pick(next, [1, 4, 10]),
    queueTimeoutMs: pick(next, [60, 1000, 30_000, 30_000]),
    suspectAfterMs: pick(next, [200, 1000, 30_000]),
    pingAfterIdleMs: pick(next, [3, 30_000]),
    cancelTimeoutMs: pick(next, [2000, 10_000]),
    connectTimeoutMs: 5000,
  };
}

export interface World {
  readonly pool: Pool;
  readonly next: Random;
  readonly trace: Trace;
  readonly dialect: Dialect;
  readonly store: Store;
  readonly configuration: Configuration;
  readonly verifiable: boolean;
  now(): number;
  /** Connections of a live client on which the server still has a transaction or a statement. */
  unfinished(): readonly number[];
  /** No further fault is injected. */
  calm(): void;
}

interface Failure {
  readonly class: string;
  readonly condition: string | undefined;
  readonly statementOutcome: string;
  readonly transactionState: string;
}
type Said = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: unknown; readonly failure: Failure | undefined };

type Fate = "there" | "absent" | "either";
interface Claim {
  readonly tag: string;
  readonly rows: number;
  fate: Fate;
}

/** Whether the caller itself asked for a call to end. */
interface Asked {
  fired: boolean;
}

class GiveUp extends Error {}

export class Workload {
  readonly violations: Violation[] = [];
  private readonly claims: Claim[] = [];
  private readonly groups: Claim[][] = [];
  private readonly verdicts: { readonly claims: Claim[]; readonly verdict: CommitOutcome }[] = [];
  /** Tags that a read outside a transaction showed. */
  private readonly seen = new Set<string>();
  private unique = 0;

  private readonly w: World;

  constructor(w: World) {
    this.w = w;
  }

  private violate(check: Check, detail: string): void {
    this.violations.push({ check, detail: `t=${this.w.now()} ${detail}` });
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private chance(percent: number): boolean {
    return this.w.next(100) < percent;
  }

  /**
   * One call of the driver. `abortAfter`: the caller's signal fires then. `by`: what else may have asked
   * for the call to end (the signal of its transaction, a cancel of its connection). `expected` says
   * which failure the statement earns without a fault.
   */
  private async call(name: string, run: (options: QueryOptions) => Promise<unknown>, more: { abortAfter?: number; by?: readonly Asked[]; expected?: () => "syntax" | undefined; pooled?: () => boolean } = {}): Promise<Said> {
    const { trace } = this.w;
    const own: Asked = { fired: false };
    const abort = more.abortAfter === undefined ? undefined : new AbortController();
    let firedAt = 0;
    const timer =
      abort === undefined
        ? undefined
        : setTimeout(() => {
            own.fired = true;
            firedAt = this.w.now();
            trace.add(undefined, "-", `abort ${name}`);
            abort.abort();
          }, more.abortAfter);
    trace.add(undefined, "-", `call ${name}`);
    let said: Said;
    try {
      said = { ok: true, value: await run(abort === undefined ? {} : { signal: abort.signal }) };
    } catch (error) {
      const failure = error instanceof DriverError ? { class: error.class, condition: error.condition, statementOutcome: error.statementOutcome, transactionState: error.transactionState } : undefined;
      said = { ok: false, error, failure };
    }
    if (timer !== undefined) clearTimeout(timer);
    const f = said.ok ? undefined : said.failure;
    trace.add(undefined, "-", `done ${name} ${said.ok ? "ok" : f === undefined ? "thrown" : [f.class, f.condition ?? "-", f.statementOutcome, f.transactionState].join(" ")}`);

    const { cancelTimeoutMs, connectTimeoutMs, faults } = this.w.configuration;
    if (own.fired && this.w.now() - firedAt > cancelTimeoutMs + connectTimeoutMs + 1000) this.violate("deadline", `${name} settled ${this.w.now() - firedAt} ms after its signal`);
    if (said.ok) return said;
    if (f === undefined) {
      if (!(said.error instanceof GiveUp)) this.violate("typed", `${name} rejected with something other than a DriverError`);
      return said;
    }
    const asked = own.fired || more.by?.some((a) => a.fired) === true;
    if (f.class === "cancelled" && !asked) this.violate("late-cancel", `${name} was cancelled and nobody asked for it`);
    if (more.pooled?.() === true && f.condition === "dead-peer-waiter") this.violate("handed-out", `${name} was given a connection that was already dead`);
    if (faults === 0 && !asked && f.condition !== "admission-timeout" && f.class !== more.expected?.()) this.violate("unexplained", `${name} failed without a fault: ${f.class} ${f.condition ?? "-"} ${f.statementOutcome}`);
    return said;
  }

  private claim(said: Said, tag: string, rows: number): Claim {
    let fate: Fate = "there";
    if (!said.ok) {
      const outcome = said.failure?.statementOutcome;
      fate = outcome === "not-sent" || outcome === "rejected-no-effects" ? "absent" : outcome === "applied" ? "there" : "either";
    }
    const claim = { tag, rows, fate };
    this.claims.push(claim);
    return claim;
  }

  /** A signal for this call, or none. */
  private abortAfter(percent: number, within: number): { abortAfter?: number } {
    return this.chance(percent) ? { abortAfter: this.w.next(within) } : {};
  }

  /**
   * One statement of the workload on a pool, a connection or a transaction, with what it must give. A
   * claim is filed for a write and returned.
   */
  private async statement(on: Queryable, name: string, kind: "literal" | "insert" | "slow" | "rows" | "broken", context: { by?: readonly Asked[]; pooled?: boolean; inside?: boolean }): Promise<{ said: Said; claim?: Claim }> {
    const { dialect, next } = this.w;
    const tag = `t${++this.unique}`;
    const send = (statement: Statement) => (options: QueryOptions): Promise<Result> => on.query(statement.sql, statement.params, options);
    const rowsOf = (said: Said): readonly Record<string, unknown>[] => (said as { value: Result }).value.rows as Record<string, unknown>[];
    const at = `${name} ${kind}`;
    const more = { ...(context.by === undefined ? {} : { by: context.by }), ...(context.pooled === true ? { pooled: () => true } : {}) };
    switch (kind) {
      case "literal": {
        const said = await this.call(at, send(dialect.literal(tag)), { ...more, ...this.abortAfter(10, 20) });
        if (said.ok) {
          const rows = rowsOf(said);
          if (rows.length !== 1 || rows[0]!.v !== tag) this.violate("own-result", `${at} got another call's or a partial result`);
        }
        return { said };
      }
      case "insert":
      case "slow": {
        const slow = kind === "slow";
        const rows = slow ? dialect.slowRows : 1;
        const ms = 2 + next(40);
        const statement = slow ? dialect.slow(this.unique, tag, ms) : dialect.insert(this.unique, tag);
        // A signal near the statement's end: its answer and the cancel request are then on their way together.
        const signal = slow ? (this.chance(60) ? { abortAfter: Math.max(0, ms - 8 + next(16)) } : {}) : this.abortAfter(10, 20);
        const said = await this.call(at, send(statement), { ...more, ...signal });
        if (said.ok && (said.value as Result).affectedRows !== rows) this.violate("own-result", `${at} did not report ${rows} rows`);
        return { said, claim: this.claim(said, tag, rows) };
      }
      case "rows": {
        const said = await this.call(at, send(dialect.rows), more);
        if (said.ok && context.inside !== true) for (const row of rowsOf(said)) this.seen.add(String(row.tag));
        return { said };
      }
      case "broken": {
        const said = await this.call(at, send(dialect.broken), { ...more, expected: () => "syntax" as const });
        if (said.ok) this.violate("own-result", `${at} succeeded`);
        return { said };
      }
    }
  }

  private async pooled(name: string): Promise<void> {
    const kind = pick(this.w.next, ["literal", "insert", "slow", "slow", "rows", "broken"] as const);
    await this.statement(this.w.pool, name, kind, { pooled: true });
  }

  private async transaction(name: string): Promise<void> {
    const { pool, next } = this.w;
    const by: Asked = { fired: false };
    const verifiable = this.w.verifiable && this.chance(50);
    const signal = this.abortAfter(30, 60);
    const throws = this.chance(20);
    const unawaited = this.chance(10);
    const length = 1 + next(3);
    const claims: Claim[] = [];
    let returned = false;
    let broke = false;
    /** The callback has run: from then on the transaction's connection can die like any held one. */
    let entered = false;
    // A statement of the callback that was cancelled was judged by its own call; its error is the transaction's too.
    const inner: Asked = { fired: false };
    let loose: Promise<void> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The signal of transaction(), apart from the signals its statements have of their own.
    const abort = signal.abortAfter === undefined ? undefined : new AbortController();
    if (abort !== undefined) {
      timer = setTimeout(() => {
        by.fired = true;
        this.w.trace.add(undefined, "-", `abort ${name} transaction`);
        abort.abort();
      }, signal.abortAfter);
    }
    const run = (): Promise<unknown> =>
      pool.transaction(
        async (tx) => {
          entered = true;
          const work = async (kind: "literal" | "insert" | "slow" | "rows" | "broken"): Promise<void> => {
            const { said, claim } = await this.statement(tx, name, kind, { by: [by], inside: true });
            if (claim !== undefined) claims.push(claim);
            broke ||= kind === "broken";
            if (!said.ok) {
              inner.fired ||= said.failure?.class === "cancelled";
              throw said.error;
            }
          };
          if (unawaited) loose = work("insert").catch(() => {});
          for (let i = 0; i < length; i++) await work(pick(next, ["literal", "insert", "insert", "slow", "rows", "broken"] as const));
          if (throws) throw new GiveUp();
          returned = true;
        },
        { verifiableCommit: verifiable, ...(abort === undefined ? {} : { signal: abort.signal }) },
      );
    // Its failure is that of its broken statement, where it ran one.
    const said = await this.call(`${name} transaction`, run, { by: [by, inner], pooled: () => !entered, expected: () => (broke ? "syntax" : undefined) });
    if (timer !== undefined) clearTimeout(timer);
    await loose;
    // What the statements said holds only as far as the transaction was committed.
    const done = claims.filter((c) => c.fate === "there");
    if (said.ok) {
      this.groups.push(done);
      return;
    }
    if (said.error instanceof CommitOutcomeUnknownError) {
      if (!returned) this.violate("outcome", `${name} reported an unknown commit for a transaction that never reached COMMIT`);
      for (const claim of claims) claim.fate = "either";
      this.groups.push(done);
      if (said.error.token !== undefined) {
        const verdict = await pool.resolveOutcome(said.error.token);
        this.w.trace.add(undefined, "-", `resolved ${verdict}`);
        this.verdicts.push({ claims: done, verdict });
      }
      return;
    }
    for (const claim of claims) claim.fate = "absent";
  }

  private async held(name: string): Promise<void> {
    const { pool } = this.w;
    const connected = await this.call(`${name} connect`, ({ signal }) => pool.connect(signal === undefined ? {} : { signal }), this.abortAfter(20, 40));
    if (!connected.ok) return;
    const conn = connected.value as Connection;
    if (conn.state !== "ready") this.violate("handed-out", `${name} was given a connection that is ${conn.state}`);
    else if (conn.txStatus !== "idle") this.violate("handed-out", `${name} was given a connection that is in a transaction (${conn.txStatus})`);
    if (this.chance(50)) await this.pipeline(name, conn);
    else await this.byHand(name, conn);
  }

  private async pipeline(name: string, conn: Connection): Promise<void> {
    const { next } = this.w;
    const cancels: Asked = { fired: false };
    const calls = Array.from({ length: 1 + next(3) }, () => this.statement(conn, name, pick(next, ["literal", "insert", "slow", "rows"] as const), { by: [cancels] }));
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelling: Promise<unknown> | undefined;
    if (this.chance(30)) {
      timer = setTimeout(() => {
        cancels.fired = true;
        this.w.trace.add(undefined, "-", `cancel ${name}`);
        cancelling = conn.cancel().catch(() => {});
      }, next(30));
    }
    await Promise.all(calls);
    if (timer !== undefined) clearTimeout(timer);
    await cancelling;
    if (this.chance(15)) conn.discard();
    else conn.release();
  }

  /** BEGIN written by the caller: what the server says of the transaction is what the handle says. */
  private async byHand(name: string, conn: Connection): Promise<void> {
    const { dialect } = this.w;
    const status = (): void => {
      if (conn.state === "ready" && conn.txStatus !== "in-transaction") this.violate("status", `${name} is in a transaction and the handle says ${conn.txStatus}`);
    };
    const begun = await this.call(`${name} begin`, (o) => conn.query(dialect.begin.sql, [], o));
    if (begun.ok) {
      status();
      const { said, claim } = await this.statement(conn, name, "insert", { inside: true });
      let ending = said.ok ? pick(this.w.next, ["commit", "rollback", "release", "discard"] as const) : "release";
      if (said.ok) status();
      let fate: Fate = "absent";
      if (ending === "commit" || ending === "rollback") {
        const sql = ending === "commit" ? "COMMIT" : "ROLLBACK";
        const ended = await this.call(`${name} ${sql.toLowerCase()}`, (o) => conn.query(sql, [], o));
        if (ending === "commit" && said.ok) fate = ended.ok ? "there" : ended.failure?.statementOutcome === "not-sent" ? "absent" : "either";
        ending = "release";
      }
      if (claim !== undefined) claim.fate = fate;
      if (ending === "discard") return conn.discard();
    }
    conn.release();
  }

  private async caller(id: number): Promise<void> {
    for (let i = 0; i < this.w.configuration.operations; i++) {
      await this.sleep(this.w.next(12));
      const name = `${id}.${i}`;
      const kind = this.w.next(10);
      if (kind < 5) await this.pooled(name);
      else if (kind < 8) await this.transaction(name);
      else await this.held(name);
    }
  }

  /** The whole run: the callers, then a new query and the pool at rest. */
  async run(): Promise<void> {
    await Promise.all(Array.from({ length: this.w.configuration.callers }, (_, id) => this.caller(id)));
    this.w.calm();
    const { pool, dialect, configuration } = this.w;
    let answered = false;
    // A silent connection is found by the call that meets it, after the driver's own waits: tried again
    // for long enough for any of them, however short the queue's deadline is.
    for (const until = this.w.now() + 300_000; !answered && this.w.now() < until; ) {
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), 100_000);
      try {
        const result = await pool.query(dialect.literal("again").sql, [], { signal: abort.signal });
        answered = true;
        if ((result.rows[0] as Record<string, unknown> | undefined)?.v !== "again") this.violate("own-result", "the new query got another result");
      } catch (error) {
        this.w.trace.add(undefined, "-", `probe failed ${error instanceof DriverError ? error.condition : "thrown"}`);
        await this.sleep(1000);
      }
      clearTimeout(timer);
    }
    if (!answered) this.violate("recovers", "no new query was answered");
    const rest = (): boolean => {
      const s = pool.stats();
      return s.busy === 0 && s.waiting === 0 && s.connecting === 0 && s.size === s.idle && s.size <= configuration.max && this.w.unfinished().length === 0;
    };
    for (let waited = 0; !rest() && waited < 100_000; waited += 100) await this.sleep(100);
    if (!rest()) this.violate("recovers", `not at rest: ${JSON.stringify(pool.stats())}, the server holds connections ${JSON.stringify(this.w.unfinished())} in a transaction or busy`);
    await pool.close(1000);
  }

  /** After nothing is left to happen: the server's rows against every claim. */
  judge(): void {
    const counted = new Map<string, number>();
    for (const row of this.w.store.rows) counted.set(row.tag, (counted.get(row.tag) ?? 0) + 1);
    const count = (tag: string): number => counted.get(tag) ?? 0;
    for (const { tag, rows, fate } of this.claims) {
      const found = count(tag);
      if (found !== 0 && found !== rows) this.violate("atomic", `${tag}: ${found} rows where a write gives ${rows}`);
      else if (fate === "there" && found === 0) this.violate("outcome", `${tag}: reported as done and it is not there`);
      else if (fate === "absent" && found !== 0) this.violate("outcome", `${tag}: reported as not done and it is there`);
    }
    for (const group of this.groups) {
      const present = group.filter((c) => count(c.tag) > 0).length;
      if (present !== 0 && present !== group.length) this.violate("atomic", `${present} of ${group.length} writes of one transaction are there`);
    }
    for (const { claims, verdict } of this.verdicts) {
      const present = claims.some((c) => count(c.tag) > 0);
      if ((verdict === "committed" && !present && claims.length > 0) || (verdict === "not-committed" && present)) this.violate("outcome", `resolveOutcome said ${verdict} and the rows say otherwise`);
    }
    for (const tag of this.seen) if (count(tag) === 0) this.violate("own-result", `${tag} was read and never committed`);
  }
}
