// One short conversation per engine through tools/fault-proxy, and the judge of what came of it. The
// judge believes the database, read by a second client on a direct connection (fault-observer.ts), and
// compares it with what the driver said. A report holds check names, step names and error fields: no
// value of any row.
//
// The script runs on one pool of one connection, so that every step after a fault shows what the pool
// does with what the fault left. Variables as in postgres.test.ts.
import { mysql } from "../../src/entry/mysql/index.ts";
import { postgres } from "../../src/entry/postgres/index.ts";
import { mariadb } from "../../src/engines/mariadb/index.ts";
import { CommitOutcomeUnknownError, DriverError, type Bytes, type CommitOutcome, type Param, type Pool, type Result, type TransportFactory, type WireEngine } from "../../src/platform/contracts/index.ts";
import { createWirePool } from "../../src/platform/index.ts";
import { tcpTransport } from "../../src/transports/index.ts";
import type { Monitor, Target } from "../../src/verify/index.ts";
import type { Direction, Protocol } from "../../src/verify/recorder/framing.ts";
import type { Offset, Plan, Shape } from "../../tools/fault-proxy/plan.ts";
import { startProxy, type FaultProxy, type Fired } from "../../tools/fault-proxy/proxy.ts";
import { openObserver } from "./fault-observer.ts";
import { server, serverVariable, sleep } from "./wire.ts";

export const ENGINES = ["postgres", "mysql", "mariadb"] as const;
export type EngineName = (typeof ENGINES)[number];

const WIRE: Record<EngineName, { engine: WireEngine; protocol: Protocol; variable: string }> = {
  postgres: { engine: postgres, protocol: "postgres", variable: "OKDRIVER_PG" },
  mysql: { engine: mysql, protocol: "mysql", variable: "OKDRIVER_MYSQL" },
  mariadb: { engine: mariadb, protocol: "mysql", variable: "OKDRIVER_MARIADB" },
};

/**
 * The driver's bounds for these runs. A statement the server answers in milliseconds stays far inside.
 * The cancel bound is well above 2 s: MariaDB 11.4 was seen to answer a KILL QUERY only after 2,007 ms,
 * and the driver then rightly gives the connection up, which is not what a run is after.
 */
export const BOUNDS = { deadlineMs: 1000, abortMs: 150, cancelTimeoutMs: 5000, connectTimeoutMs: 2000, suspectAfterMs: 300, watchdogMs: 12_000, slackMs: 2000 } as const;

export const serverAt = (engine: EngineName): Target | null => {
  const at = server(serverVariable(WIRE[engine].variable));
  return at === null ? null : { engine, ...at.endpoint, user: at.credentials.user, database: at.credentials.database! };
};

/** A database of one engine that one run at a time owns. */
export interface Ground {
  readonly name: EngineName;
  readonly target: Target;
  readonly observer: Monitor;
  /** Server sessions that are not the run's: the observer's own and whatever was there before. */
  baseline: ReadonlySet<string>;
}

const SEED_ROWS = [1, 2, 3, 4, 5].map((n) => ({ n, tag: `row-${n}-${"abcdefgh".repeat(n)}` }));

const sessions = async (g: Pick<Ground, "name" | "observer">): Promise<string[]> => {
  const sql =
    g.name === "postgres"
      ? "select pid from pg_stat_activity where datname = current_database() and backend_type = 'client backend' and pid <> pg_backend_pid()"
      : "select id from information_schema.processlist where db = database() and id <> connection_id()";
  return (await g.observer.run(sql)).map((row) => String(row[0]));
};

/**
 * A database `okd_fp_<job>` of the run's own: the sessions in it are the run's, whatever other test files
 * leave open, and runs with different jobs go side by side.
 */
export async function openGround(name: EngineName, job = 0): Promise<Ground> {
  const at = serverAt(name);
  if (at === null) throw new Error(`${WIRE[name].variable} is not set`);
  const database = `okd_fp_${job}`;
  const main = await openObserver(at);
  if (name !== "postgres") await main.run(`create database if not exists ${database}`);
  else if ((await main.run(`select 1 from pg_database where datname = '${database}'`)).length === 0) await main.run(`create database ${database}`);
  await main.close();
  const target = { ...at, database };
  const observer = await openObserver(target);
  for (const sql of ["drop table if exists okd_fp", "drop table if exists okd_fp_rows", "create table okd_fp (n int, tag varchar(100))", "create table okd_fp_rows (n int, tag varchar(100))"]) await observer.run(sql);
  await observer.run(`insert into okd_fp_rows values ${SEED_ROWS.map((r) => `(${r.n}, '${r.tag}')`).join(", ")}`);
  return { name, target, observer, baseline: new Set(await sessions({ name, observer })) };
}

/** Waits until every server session of the last run is gone: then nothing of it can still change a row. */
async function quiet(g: Ground): Promise<void> {
  const end = Date.now() + 15_000;
  for (;;) {
    const left = (await sessions(g)).filter((id) => !g.baseline.has(id));
    if (left.length === 0) return;
    if (Date.now() > end) throw new Error(`${g.name}: ${left.length} server sessions of a run did not end`);
    await sleep(20);
  }
}

/**
 * Takes the server's counters that show in a reply's length past a power of ten, where one is near, so
 * that two runs of one plan get replies of one length: the connection id that MySQL and MariaDB answer
 * at login, and PostgreSQL's transaction id that a verifiable commit reads.
 */
export async function stableCounters(g: Ground, room = 200): Promise<void> {
  const next = async (): Promise<number> => {
    if (g.name === "postgres") return Number((await g.observer.run("select pg_current_xact_id()::text"))[0]![0]);
    const other = await openObserver(g.target);
    const id = Number((await other.run("select connection_id()"))[0]![0]);
    await other.close();
    return id;
  };
  let at = await next();
  const edge = 10 ** String(at).length;
  if (edge - at > room) return;
  while (at < edge) at = await next();
}

export type StepName = "login" | "query" | "write" | "pipeline" | "commit" | "rollback" | "cancel";
export const STEPS: readonly StepName[] = ["login", "query", "write", "pipeline", "commit", "rollback", "cancel"];
/** A step, and the part of a transaction from its last statement on. `probe`: after the script. */
export type Label = StepName | "commit:end" | "rollback:end" | "probe";

export type Check = "settles" | "deadline" | "outcome" | "rows" | "not-reused" | "recovers" | "unhandled" | "unchanged";
export interface Violation {
  readonly check: Check;
  readonly step: Label | "end";
  readonly detail: string;
}

interface Failure {
  readonly name: string;
  readonly class?: string;
  readonly statementOutcome?: string;
  readonly transactionState?: string;
  readonly condition?: string | undefined;
}
type Said = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: unknown; readonly failure: Failure };

export interface Placed {
  readonly connection: number;
  readonly direction: Direction;
  readonly index: number;
  readonly label: Label;
}

export interface Report {
  readonly violations: readonly Violation[];
  readonly fired: Fired | undefined;
  /** Messages per connection and direction: what a plan is drawn from. */
  readonly shape: Shape;
  /** Which step each message passed in. */
  readonly placed: readonly Placed[];
  /** How each call ended, as error fields only. */
  readonly ends: Readonly<Record<string, string>>;
}

/** A defect planted around the driver, to show that a check can fail. */
export interface Plant {
  transport?(inner: TransportFactory): TransportFactory;
  pool?(pool: Pool): Pool;
}

class RolledBack extends Error {}

const describe = (error: unknown): Failure =>
  error instanceof DriverError
    ? { name: error.name, class: error.class, statementOutcome: error.statementOutcome, transactionState: error.transactionState, condition: error.condition }
    : { name: error instanceof RolledBack ? "RolledBack" : ((error as Error | null)?.constructor?.name ?? typeof error) };

const settled = (call: () => Promise<unknown>): Promise<Said> =>
  new Promise<unknown>((resolve) => resolve(call())).then(
    (value): Said => ({ ok: true, value }),
    (error: unknown): Said => ({ ok: false, error, failure: describe(error) }),
  );

const plain = (value: unknown): string => JSON.stringify(value, (_, v: unknown) => (typeof v === "bigint" ? Number(v) : v)) ?? "undefined";
const shown = (said: Said): string => (said.ok ? "ok" : Object.values(said.failure).filter((v) => v !== undefined).join(" "));
const rowsOf = (result: unknown): unknown => (result as Result | undefined)?.rows;

interface Wire {
  /** The step of each write, the closing message of the protocol left out. */
  readonly writes: Label[];
  over: boolean;
  late: number;
}

const unhandled: unknown[] = [];
let listening = 0;
const note = (error: unknown): void => void unhandled.push(error);

export async function runScript(g: Ground, plan?: Plan, plant: Plant = {}): Promise<Report> {
  const spec = WIRE[g.name];
  const pg = g.name === "postgres";
  const violations: Violation[] = [];
  const violate = (check: Check, step: Label | "end", detail: string): void => void violations.push({ check, step, detail });
  const benign = plan === undefined || plan.fault.kind === "delay" || plan.fault.kind === "fragment";

  await quiet(g);
  await g.observer.run("delete from okd_fp");
  if (listening++ === 0) process.on("uncaughtException", note).on("unhandledRejection", note);
  const looseFrom = unhandled.length;

  let label: Label = "login";
  const placed: Placed[] = [];
  const proxy: FaultProxy = await startProxy({
    target: { host: g.target.host!, port: g.target.port! },
    protocol: spec.protocol,
    ...(plan === undefined ? {} : { plan }),
    onMessage: (connection, direction, index) => void placed.push({ connection, direction, index, label }),
  });

  // What the driver writes, per transport, in the order the transports were opened: the proxy's order.
  const wires: Wire[] = [];
  const record = (inner: TransportFactory): TransportFactory => () => {
    const transport = inner();
    const wire: Wire = { writes: [], over: false, late: 0 };
    wires.push(wire);
    const open = transport.open.bind(transport);
    transport.open = (endpoint, events, signal) =>
      open(endpoint, { data: (b, s, e) => events.data(b, s, e), end: (error) => ((wire.over = true), events.end(error)) }, signal);
    const close = transport.close.bind(transport);
    transport.close = () => ((wire.over = true), close());
    const write = transport.write.bind(transport);
    transport.write = (chunk: Bytes) => {
      const terminate = pg ? chunk[0] === 0x58 : chunk.length === 5 && chunk[4] === 0x01;
      if (!terminate) {
        if (wire.over) wire.late++;
        wire.writes.push(label);
      }
      write(chunk);
    };
    return transport;
  };
  const transports = tcpTransport();
  const real = createWirePool(spec.engine, (plant.transport ?? ((t) => t))(record(transports)), {
    endpoint: { host: proxy.host, port: proxy.port },
    credentials: { user: g.target.user!, database: g.target.database! },
    max: 1,
    suspectAfterMs: BOUNDS.suspectAfterMs,
    cancelTimeoutMs: BOUNDS.cancelTimeoutMs,
    connectTimeoutMs: BOUNDS.connectTimeoutMs,
  });
  const pool = plant.pool?.(real) ?? real;

  const ends: Record<string, string> = {};
  /** Steps that did not end as they do without a fault. */
  const deviated: Label[] = [];
  let stuck = false;

  /** One call with the caller's own deadline: it has to be over soon after it. */
  const call = async (name: string, run: (signal: AbortSignal) => Promise<unknown>, deadlineMs: number = BOUNDS.deadlineMs): Promise<Said> => {
    const abort = new AbortController();
    const started = performance.now();
    const timer = setTimeout(() => abort.abort(), deadlineMs);
    const said = await settled(() => run(abort.signal));
    clearTimeout(timer);
    const took = performance.now() - started;
    if (took > deadlineMs + BOUNDS.cancelTimeoutMs + BOUNDS.slackMs) violate("deadline", label, `${name} settled ${Math.round(took)} ms after a ${deadlineMs} ms deadline began`);
    ends[name] = shown(said);
    return said;
  };
  const query = (on: Pick<Pool, "query">, name: string, sql: string, params: readonly Param[] = [], deadlineMs?: number): Promise<Said> =>
    call(name, (signal) => on.query(sql, params, { signal }), deadlineMs);

  /** What a call gave, against what it gives without a fault. */
  const expect = (name: string, said: Said, value: unknown, of: (result: unknown) => unknown = rowsOf): void => {
    if (said.ok) {
      if (plain(of(said.value)) === plain(value)) return;
      violate("rows", label, `${name} resolved with other than its own whole result`);
    } else if (!(said.error instanceof DriverError)) violate("outcome", label, `${name} rejected with an untyped ${said.failure.name}`);
    deviated.push(label);
  };

  /** A step ends when its calls are settled and the connection is given back, or the watchdog fires. */
  const step = async (name: StepName, work: () => Promise<void>): Promise<void> => {
    if (stuck) return;
    label = name;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const over = await Promise.race([
      work().then(() => true),
      new Promise<boolean>((resolve) => (timer = setTimeout(resolve, BOUNDS.watchdogMs, false))),
    ]);
    clearTimeout(timer);
    if (!over) {
      stuck = true;
      return violate("settles", label, `not settled after ${BOUNDS.watchdogMs} ms`);
    }
    for (const end = Date.now() + 500; real.stats().busy > 0 && Date.now() < end; ) await sleep(2);
  };

  /** What became of a write, per tag: how the driver said it, checked against the database at the end. */
  const claims = new Map<string, "there" | "absent" | "either">();
  const claim = (tag: string, said: Said): void => {
    if (said.ok) return void claims.set(tag, "there");
    const outcome = said.failure.statementOutcome;
    claims.set(tag, outcome === "not-sent" || outcome === "rejected-no-effects" ? "absent" : outcome === "applied" ? "there" : "either");
  };

  const insert = (n: number, tag: string): [string, readonly Param[]] => (pg ? ["insert into okd_fp (n, tag) values ($1, $2)", [n, tag]] : [`insert into okd_fp (n, tag) values (${n}, '${tag}')`, []]);
  const one = (result: unknown): unknown => (result as Result).affectedRows;

  let commit: Said | undefined;
  let commitVerdict: CommitOutcome | undefined;

  await step("login", async () => {
    expect("login", await query(pool, "login", "select 'hello' as v"), [{ v: "hello" }]);
  });
  await step("query", async () => {
    expect("query", await query(pool, "query", "select n, tag from okd_fp_rows order by n"), SEED_ROWS);
  });
  await step("write", async () => {
    const said = await query(pool, "write", ...insert(1, "w"));
    expect("write", said, 1, one);
    claim("w", said);
  });
  await step("pipeline", async () => {
    const connected = await call("pipeline:connect", (signal) => pool.connect({ signal }));
    if (!connected.ok) {
      deviated.push(label);
      claims.set("p", "absent");
      return;
    }
    const conn = connected.value as Awaited<ReturnType<Pool["connect"]>>;
    const [a, b, c] = await Promise.all([
      query(conn, "pipeline:a", "select 'pipe-a' as v"),
      query(conn, "pipeline:b", ...insert(2, "p")),
      query(conn, "pipeline:c", "select n, tag from okd_fp_rows where n > 3 order by n"),
    ]);
    expect("pipeline:a", a, [{ v: "pipe-a" }]);
    expect("pipeline:b", b, 1, one);
    expect("pipeline:c", c, SEED_ROWS.slice(3));
    claim("p", b);
    conn.release();
  });
  const transaction = async (name: "commit" | "rollback", work: Parameters<Pool["transaction"]>[0], options?: Parameters<Pool["transaction"]>[1]): Promise<Said> => {
    const said = await settled(() =>
      pool.transaction(async (tx) => {
        const value = await work(tx);
        label = `${name}:end`;
        if (name === "rollback") throw new RolledBack();
        return value;
      }, options),
    );
    ends[name] = shown(said);
    return said;
  };
  await step("commit", async () => {
    commit = await transaction(
      "commit",
      async (tx) => {
        const must = async (name: string, sql: string, params: readonly Param[] = []): Promise<unknown> => {
          const said = await query(tx, name, sql, params);
          if (!said.ok) throw said.error;
          return said.value;
        };
        await must("commit:first", ...insert(3, "c1"));
        const read = await must("commit:read", "select tag from okd_fp where tag like 'c%' order by tag");
        await must("commit:second", ...insert(4, "c2"));
        return read;
      },
      pg ? { verifiableCommit: true } : {},
    );
    expect("commit", commit, [{ tag: "c1" }]);
    if (!commit.ok && commit.error instanceof CommitOutcomeUnknownError && commit.error.token !== undefined) commitVerdict = await real.resolveOutcome(commit.error.token);
  });
  await step("rollback", async () => {
    const said = await transaction("rollback", async (tx) => {
      const inserted = await query(tx, "rollback:first", ...insert(5, "r"));
      if (!inserted.ok) throw inserted.error;
    });
    if (said.ok) violate("outcome", label, "a transaction whose callback threw resolved");
    else if (said.error instanceof CommitOutcomeUnknownError) violate("outcome", label, "a rollback reported an unknown commit");
    else if (!(said.error instanceof RolledBack)) {
      if (!(said.error instanceof DriverError)) violate("outcome", label, `rejected with an untyped ${said.failure.name}`);
      deviated.push(label);
    }
  });
  await step("cancel", async () => {
    const sql = pg ? "insert into okd_fp select 6, 'x' from pg_sleep(1)" : "insert into okd_fp select sleep(0.5) + 1, 'x' from (select 1 union all select 2) q";
    const said = await query(pool, "cancel", sql, [], BOUNDS.abortMs);
    if (said.ok || said.failure.name !== "AbortError") {
      if (!said.ok && !(said.error instanceof DriverError)) violate("outcome", label, `rejected with an untyped ${said.failure.name}`);
      deviated.push(label);
    }
    claim("x", said);
  });

  // The pool answers again. A silence that no call has met yet is met by the first of these.
  label = "probe";
  if (!stuck) {
    let good = false;
    for (let attempt = 0; attempt < (benign ? 1 : 2) && !good; attempt++) {
      const said = await query(pool, "probe", "select 'again' as v", [], 4000);
      if (said.ok && plain(rowsOf(said.value)) !== plain([{ v: "again" }])) violate("rows", label, "the new query resolved with other than its own result");
      good = said.ok;
    }
    if (!good) violate("recovers", label, `no new query was answered: ${ends.probe}`);
    const resting = (): boolean => {
      const s = pool.stats();
      return s.busy === 0 && s.waiting === 0 && s.connecting === 0 && s.size === s.idle && s.size <= 1;
    };
    for (const end = Date.now() + 3000; !resting() && Date.now() < end; ) await sleep(10);
    if (!resting()) violate("recovers", label, `the pool's counts did not return: ${plain(pool.stats())}`);
  }
  label = "probe";
  await real.close(1000);
  const fired = proxy.fired;
  await proxy.close();

  // A broken connection is not handed out again: after the first step that met the fault, no later step
  // writes on the connection it broke, and nothing is ever written on a transport after its end.
  if (wires.some((w) => w.late > 0)) violate("not-reused", "end", "a transport was written after it had ended");
  if (!benign && fired !== undefined) {
    const order: Label[] = [...STEPS, "probe"];
    const at = (l: Label): number => order.indexOf(l.split(":")[0] as Label);
    const met = deviated.length === 0 ? undefined : deviated[0]!;
    const broken = wires[fired.connection];
    if (met !== undefined && broken !== undefined && broken.writes.some((l) => at(l) > at(met))) violate("not-reused", met, "a later step wrote on the connection that the fault broke");
  }

  await quiet(g);
  const counted = new Map((await g.observer.run("select tag, count(*) from okd_fp group by tag")).map((row) => [String(row[0]), Number(row[1])]));
  const whole = (tag: string): number => (tag === "x" && !pg ? 2 : 1);
  const verify = (tag: string, said: "there" | "absent" | "either", at: Label): void => {
    const count = counted.get(tag) ?? 0;
    if (count !== 0 && count !== whole(tag)) violate("outcome", at, `${tag}: ${count} rows where a write gives ${whole(tag)}`);
    else if (said === "there" && count === 0) violate("outcome", at, `${tag}: reported as done and it is not there`);
    else if (said === "absent" && count !== 0) violate("outcome", at, `${tag}: reported as not done and it is there`);
  };
  if (claims.has("w")) verify("w", claims.get("w")!, "write");
  if (claims.has("p")) verify("p", claims.get("p")!, "pipeline");
  if (commit !== undefined) {
    const unknown = !commit.ok && commit.error instanceof CommitOutcomeUnknownError;
    const said = commit.ok ? "there" : unknown ? "either" : "absent";
    verify("c1", said, "commit");
    verify("c2", said, "commit");
    if ((counted.get("c1") ?? 0) !== (counted.get("c2") ?? 0)) violate("outcome", "commit", "half of a transaction is there");
    if (commitVerdict === "committed") verify("c1", "there", "commit");
    if (commitVerdict === "not-committed") verify("c1", "absent", "commit");
    if (commitVerdict !== undefined) ends["commit:resolved"] = commitVerdict;
  }
  verify("r", "absent", "rollback");
  if (claims.has("x")) verify("x", claims.get("x")!, "cancel");

  await sleep(10);
  if (--listening === 0) process.off("uncaughtException", note).off("unhandledRejection", note);
  if (unhandled.length > looseFrom) violate("unhandled", "end", `${unhandled.length - looseFrom} errors nobody handled: ${unhandled.slice(looseFrom).map((e) => describe(e).name).join(", ")}`);

  // Delay and fragment change nothing but time.
  if (benign) {
    if (deviated.length > 0) violate("unchanged", deviated[0]!, `a step did not end as without a fault: ${plain(ends)}`);
    const there = plain(["w", "p", "c1", "c2", "r", "x"].map((tag) => counted.get(tag) ?? 0));
    if (there !== "[1,1,1,1,0,0]") violate("unchanged", "end", `the database holds ${there} rows per tag`);
  }

  const shape = proxy.connections.map((_, connection) => ({
    up: placed.filter((p) => p.connection === connection && p.direction === "up").length,
    down: placed.filter((p) => p.connection === connection && p.direction === "down").length,
  }));
  return { violations, fired, shape, placed, ends };
}

/** A plan of the fixed set: a message named by the step it passes in, resolved against a clean run. */
export interface Named {
  readonly label: Label;
  readonly direction: Direction;
  readonly connection?: number;
  /** Among the messages of that step, direction and connection. -1: the last. */
  readonly message: number;
  readonly offset: Offset;
  readonly fault: Plan["fault"];
}

export function resolve(named: Named, clean: Report): Plan {
  const connection = named.connection ?? 0;
  const mine = clean.placed.filter((p) => p.label === named.label && p.direction === named.direction && p.connection === connection);
  const found = mine.at(named.message);
  if (found === undefined) throw new Error(`no message ${named.message} ${named.direction} in ${named.label} on connection ${connection}`);
  return { connection, direction: named.direction, at: { message: found.index, offset: named.offset }, fault: named.fault };
}

const reset = { kind: "reset" } as const;
const close = { kind: "close" } as const;
const silence = { kind: "silence" } as const;

/** Every kind of fault and every step of the script once, and the places around COMMIT. */
export function fixedSet(engine: EngineName): readonly Named[] {
  // The D of a row on PostgreSQL follows 1, 2 and T; on the MySQL family it follows the column count and
  // the two column definitions.
  const row = engine === "postgres" ? 3 : 3;
  return [
    { label: "login", direction: "down", message: 0, offset: "middle", fault: silence },
    { label: "login", direction: "up", message: 0, offset: "middle", fault: close },
    { label: "query", direction: "down", message: row, offset: "middle", fault: reset },
    { label: "query", direction: "down", message: 0, offset: 0, fault: { kind: "fragment", size: 1 } },
    { label: "write", direction: "up", message: 0, offset: "last", fault: reset },
    { label: "write", direction: "down", message: 0, offset: 0, fault: close },
    { label: "pipeline", direction: "up", message: 0, offset: 0, fault: { kind: "fragment", size: 3 } },
    { label: "pipeline", direction: "down", message: 1, offset: 1, fault: silence },
    { label: "commit:end", direction: "up", message: 0, offset: "last", fault: reset },
    { label: "commit:end", direction: "down", message: 0, offset: 0, fault: reset },
    { label: "commit:end", direction: "down", message: 0, offset: 0, fault: silence },
    { label: "rollback", direction: "down", message: 0, offset: 0, fault: { kind: "delay", ms: 40 } },
    { label: "rollback:end", direction: "up", message: 0, offset: 1, fault: close },
    { label: "cancel", direction: "down", message: 0, offset: 0, fault: silence },
    // The side connection that carries the cancel.
    { label: "cancel", direction: "up", connection: 1, message: 0, offset: "middle", fault: reset },
  ];
}
