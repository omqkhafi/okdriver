// The runner: one check at a time, each with its own pools, tables and monitor (ADR 072).
import type { Engine, Failure, Host, Monitor, OpenOptions, Part, Relay, Subject, SubjectConnection, SubjectPool, SubjectQueryable, Target } from "./adapter.ts";
import type { CheckResult, EngineRun } from "./report.ts";

export interface Check {
  readonly id: string;
  readonly engines: readonly Engine[];
  /** Engines the contract lists and this check cannot see from outside, each with the reason. */
  readonly unseen?: Readonly<Partial<Record<Engine, string>>>;
  /** Without one of these the verdict is `not-offered`. */
  readonly needs?: readonly Part[];
  /** Set where the behaviour is a choice of OKDriver that another driver may make differently. */
  readonly policy?: string;
  readonly timeoutMs?: number;
  run(t: Probe): Promise<void>;
}

class Differs extends Error {
  readonly expected: string;
  readonly seen: string;
  constructor(expected: string, seen: string) {
    super(`expected ${expected}; saw ${seen}`);
    this.expected = expected;
    this.seen = seen;
  }
}

/** What the subject threw, so that it is not mistaken for a failure of the check itself. */
class SubjectError extends Error {
  readonly error: unknown;
  constructor(error: unknown, text: string) {
    super(text);
    this.error = error;
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export type Settled<T> = { readonly state: "resolved"; readonly value: T } | { readonly state: "rejected"; readonly error: unknown } | { readonly state: "pending" };

/** Waits for a promise at most `ms`. The promise is handled either way. */
export function settled<T>(promise: PromiseLike<T>, ms: number): Promise<Settled<T>> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ state: "pending" }), ms);
    promise.then(
      (value) => (clearTimeout(timer), resolve({ state: "resolved", value })),
      (error: unknown) => (clearTimeout(timer), resolve({ state: "rejected", error })),
    );
  });
}

export const show = (value: unknown): string => {
  const text = JSON.stringify(value, (_, v: unknown) => (typeof v === "bigint" ? `${v}n` : v === undefined ? "undefined" : v));
  return (text ?? String(value)).slice(0, 240);
};

/** How long a call that should answer at once is waited for. */
const PATIENCE = 8000;

/** What a check works with. */
export class Probe {
  private readonly pools: SubjectPool[] = [];
  private readonly relays: Relay[] = [];
  private readonly tables: string[] = [];
  /** Parts of the behaviour that were not checked because the driver does not offer them. */
  readonly skipped: Part[] = [];

  readonly subject: Subject;
  readonly target: Target;
  readonly monitor: Monitor;
  private readonly host: Host;
  private readonly tag: string;

  constructor(subject: Subject, target: Target, monitor: Monitor, host: Host, tag: string) {
    this.subject = subject;
    this.target = target;
    this.monitor = monitor;
    this.host = host;
    this.tag = tag;
  }

  get engine(): Engine {
    return this.target.engine;
  }

  get wire(): boolean {
    return this.engine !== "sqlite";
  }

  /** True where the driver has the part; otherwise the result notes that it was not checked. */
  offers(part: Part): boolean {
    if (this.subject.notOffered[part] === undefined) return true;
    if (!this.skipped.includes(part)) this.skipped.push(part);
    return false;
  }

  ok(condition: boolean, expected: string, seen: unknown): void {
    if (!condition) throw new Differs(expected, typeof seen === "string" ? seen : show(seen));
  }

  same(seen: unknown, expected: unknown, what: string): void {
    this.ok(show(seen) === show(expected), `${what} ${show(expected)}`, seen);
  }

  /** The call answers in time, with what it gave. */
  async answers<T>(promise: PromiseLike<T>, what: string, ms = PATIENCE): Promise<T> {
    const got = await settled(promise, ms);
    if (got.state === "resolved") return got.value;
    if (got.state === "pending") throw new Differs(`${what} settles within ${ms} ms`, "still pending");
    throw got.error;
  }

  /** The call fails in time, with the failure as the driver reports it. */
  async fails(promise: PromiseLike<unknown>, what: string, ms = PATIENCE): Promise<Failure> {
    const got = await settled(promise, ms);
    if (got.state === "pending") throw new Differs(`${what} fails within ${ms} ms`, "still pending");
    if (got.state === "resolved") throw new Differs(`${what} fails`, `it succeeded${got.value === undefined ? "" : ` with ${show(got.value)}`}`);
    return this.failure(got.error);
  }

  failure(error: unknown): Failure {
    return this.subject.failure(error instanceof SubjectError ? error.error : error);
  }

  private async guard<T>(call: () => T | PromiseLike<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof SubjectError || error instanceof Differs) throw error;
      throw new SubjectError(error, this.subject.failure(error).message);
    }
  }

  private queryable(on: SubjectQueryable): SubjectQueryable {
    return { query: (sql, params, options) => this.guard(() => on.query(sql, params, options)) };
  }

  async open(options: Partial<OpenOptions> = {}, target: Target = this.target): Promise<SubjectPool> {
    const pool = await this.guard(() => this.subject.open(target, { max: 1, ...options }));
    this.pools.push(pool);
    const { connect, transaction, stats, resolveOutcome } = pool;
    return {
      query: this.queryable(pool).query,
      close: () => this.guard(() => pool.close()),
      ...(connect === undefined ? {} : { connect: () => this.guard(async () => this.held(await connect.call(pool))) }),
      ...(transaction === undefined
        ? {}
        : {
            transaction: (work, o) =>
              this.guard(() => transaction.call(pool, (tx) => work(this.subject.transactionCallback === "sync" ? tx : this.queryable(tx)), o)),
          }),
      ...(stats === undefined ? {} : { stats: () => stats.call(pool) }),
      ...(resolveOutcome === undefined ? {} : { resolveOutcome: (token: unknown) => this.guard(() => resolveOutcome.call(pool, token)) }),
    };
  }

  private held(conn: SubjectConnection): SubjectConnection {
    const { txStatus, cancel } = conn;
    return {
      query: this.queryable(conn).query,
      release: (o) => this.guard(() => conn.release(o)),
      ...(txStatus === undefined ? {} : { txStatus: () => txStatus.call(conn) }),
      ...(cancel === undefined ? {} : { cancel: () => this.guard(() => cancel.call(conn)) }),
    };
  }

  async connect(pool: SubjectPool): Promise<SubjectConnection> {
    return this.answers(pool.connect!(), "connect()");
  }

  async relay(): Promise<Relay> {
    const relay = await this.host.relay(this.target);
    this.relays.push(relay);
    return relay;
  }

  /** A table made and dropped by the monitor. */
  async table(columns = "i int"): Promise<string> {
    const name = `okdv_${this.tag}_${this.tables.length}`;
    await this.monitor.run(`create table ${name} (${columns})`);
    this.tables.push(name);
    return name;
  }

  /** The committed values of a table of `table()`, read by the monitor. */
  async values(table: string): Promise<number[]> {
    return (await this.monitor.run(`select i from ${table} order by i`)).map((row) => Number(row[0]));
  }

  /** The first cell of the first row, whatever the row's shape. */
  cell(result: { readonly rows: readonly unknown[] }): unknown {
    const row = result.rows[0];
    return row === null || typeof row !== "object" ? undefined : Object.values(row)[0];
  }

  /** The server's id of the session that answers. */
  async sessionId(on: SubjectQueryable): Promise<number> {
    const sql = this.engine === "postgres" ? "select pg_backend_pid() as id" : "select connection_id() as id";
    return Number(this.cell(await this.answers(on.query(sql), sql)));
  }

  async kill(id: number): Promise<void> {
    // A session that ended meanwhile is no fault of the check.
    await this.monitor.run(this.engine === "postgres" ? `select pg_terminate_backend(${id})` : `kill ${id}`).catch(() => {});
  }

  /** Ids of the client sessions of the server, the monitor's own excluded. */
  async sessions(): Promise<number[]> {
    const sql =
      this.engine === "postgres"
        ? "select pid from pg_stat_activity where datname = current_database() and backend_type = 'client backend' and pid <> pg_backend_pid()"
        : "select id from information_schema.processlist where id <> connection_id() and command <> 'Daemon' and user <> 'system user'";
    return (await this.monitor.run(sql)).map((row) => Number(row[0]));
  }

  /** Whether the session runs a statement now. */
  async running(id: number): Promise<boolean> {
    const sql = this.engine === "postgres" ? `select state from pg_stat_activity where pid = ${id}` : `select command from information_schema.processlist where id = ${id}`;
    const state = (await this.monitor.run(sql))[0]?.[0];
    return state !== undefined && (this.engine === "postgres" ? state === "active" : state !== "Sleep");
  }

  /** A statement that takes this long on the server, and fails where the server interrupts it. */
  slow(seconds: number): string {
    if (this.engine === "postgres") return `select pg_sleep(${seconds})`;
    // An interrupted SLEEP over one row returns 1 and no error; over several it is an error.
    return `select sleep(${seconds / 4}) from (select 1 union all select 2 union all select 3 union all select 4) q`;
  }

  async cleanUp(): Promise<void> {
    for (const pool of this.pools) await settled(Promise.resolve().then(() => pool.close()), 3000);
    for (const relay of this.relays) await settled(Promise.resolve().then(() => relay.close()), 1000);
    if (this.tables.length === 0) return;
    // A lock the subject left behind costs a table, not the run.
    const limit = this.engine === "postgres" ? "set lock_timeout = '2s'" : this.engine === "sqlite" ? "pragma busy_timeout = 2000" : "set lock_wait_timeout = 2";
    await settled(this.monitor.run(limit), 3000);
    for (const name of this.tables) await settled(this.monitor.run(`drop table if exists ${name}`), 3000);
  }
}

const cut = (text: string): string => text.replaceAll(/\s+/g, " ").slice(0, 300);

async function serverVersion(subject: Subject, target: Target, monitor: Monitor): Promise<string> {
  if (target.engine === "sqlite") {
    // The library is the subject's own, so the subject is asked.
    const pool = await subject.open(target, { max: 1 });
    try {
      const row = (await pool.query("select sqlite_version() as v")).rows[0] as object;
      return `SQLite ${String(Object.values(row)[0])}`;
    } finally {
      await settled(Promise.resolve().then(() => pool.close()), 3000);
    }
  }
  const row = (await monitor.run(target.engine === "postgres" ? "show server_version" : "select version()"))[0];
  return `${target.engine} ${String(row?.[0])}`;
}

async function runCheck(check: Check, subject: Subject, target: Target, host: Host, tag: string): Promise<CheckResult> {
  const base = { id: check.id, ...(check.policy === undefined ? {} : { policy: check.policy }) };
  const missing = (check.needs ?? []).find((part) => subject.notOffered[part] !== undefined);
  if (missing !== undefined) return { ...base, verdict: "not-offered", reason: `${missing}: ${subject.notOffered[missing]}` };

  host.unhandled();
  let monitor: Monitor | undefined;
  let probe: Probe | undefined;
  let result: CheckResult;
  try {
    monitor = await host.monitor(target);
    probe = new Probe(subject, target, monitor, host, tag);
    const ms = check.timeoutMs ?? 30_000;
    const got = await settled(check.run(probe), ms);
    if (got.state === "pending") result = { ...base, verdict: "error", reason: `the check did not finish within ${ms} ms` };
    else if (got.state === "rejected") throw got.error;
    else result = { ...base, verdict: "pass", ...(probe.skipped.length === 0 ? {} : { reason: `not checked, not offered: ${probe.skipped.join(", ")}` }) };
  } catch (error) {
    if (error instanceof Differs) result = { ...base, verdict: "differs", expected: cut(error.expected), seen: cut(error.seen) };
    else if (error instanceof SubjectError) result = { ...base, verdict: "differs", expected: "the call succeeds", seen: cut(`it failed: ${error.message}`) };
    else result = { ...base, verdict: "error", reason: cut(String(error)) };
  }
  await probe?.cleanUp();
  await monitor?.close();
  const loose = host.unhandled();
  if (loose.length > 0 && result.verdict === "pass") result = { ...base, verdict: "differs", expected: "no error reaches the process unhandled", seen: cut(String(loose[0])) };
  return result;
}

export async function run(subject: Subject, target: Target, host: Host, checks: readonly Check[]): Promise<EngineRun> {
  const monitor = await host.monitor(target);
  let server: string;
  try {
    server = await serverVersion(subject, target, monitor);
  } finally {
    await monitor.close();
  }
  const results: CheckResult[] = [];
  // Unique among runs against one server.
  const tag = `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
  for (const [i, check] of checks.entries()) {
    if (!check.engines.includes(target.engine)) continue;
    results.push(await runCheck(check, subject, target, host, `${tag}_${i}`));
  }
  return { driver: subject.driver, version: subject.version, engine: target.engine, runtime: host.runtime, server, monitor: monitor.client, options: subject.options, results };
}
