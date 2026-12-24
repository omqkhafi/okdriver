// The defects that fault-proxy-faults.test.ts plants, one or more for each check of fault-script.ts. Run
// as a program, `bun tests/contract/fault-plants.ts <check>` runs the plant of one check and prints the
// checks that failed: `bun test` takes an unhandled rejection for itself, before the judge sees it.
import { DriverError, type Pool, type TransportFactory } from "../../src/platform/contracts/index.ts";
import type { Plan } from "../../tools/fault-proxy/plan.ts";
import { fixedSet, openGround, resolve, runScript, type Check, type Named, type Plant, type Report } from "./fault-script.ts";

type Query = Pool["query"];
const queries = (change: (query: Query, pool: Pool, ...call: Parameters<Query>) => ReturnType<Query>): Plant => ({
  pool: (pool) => ({ ...pool, query: (...call) => change(pool.query.bind(pool), pool, ...call), connect: pool.connect.bind(pool), transaction: pool.transaction.bind(pool), stats: pool.stats.bind(pool) }) as Pool,
});
const over = (pool: Pool, change: Partial<Pool>): Pool =>
  ({ query: pool.query.bind(pool), connect: pool.connect.bind(pool), transaction: pool.transaction.bind(pool), stats: pool.stats.bind(pool), resolveOutcome: pool.resolveOutcome.bind(pool), close: pool.close.bind(pool), ...change }) as Pool;

/** Every write goes to the last connection that ended as well: a broken connection handed out again. */
const reuse = (inner: TransportFactory): TransportFactory => {
  let ended: ReturnType<TransportFactory> | undefined;
  return () => {
    const transport = inner();
    const write = transport.write.bind(transport);
    transport.write = (chunk) => {
      if (ended !== undefined && ended !== transport) ended.write(chunk);
      write(chunk);
    };
    const open = transport.open.bind(transport);
    transport.open = (endpoint, events, signal) => open(endpoint, { data: (b, s, e) => events.data(b, s, e), end: (error) => ((ended = transport), events.end(error)) }, signal);
    return transport;
  };
};

export interface Planted {
  readonly what: string;
  readonly check: Check;
  /** A plan of the fixed set, by its step and kind; absent: no fault. */
  readonly under?: readonly [Named["label"], Named["fault"]["kind"], Named["direction"]];
  readonly plant: Plant;
}

export const PLANTED: readonly Planted[] = [
  {
    what: "a call that fails is never settled",
    check: "settles",
    under: ["query", "reset", "down"],
    plant: queries((query, _, ...call) => new Promise((resolve) => void query(...call).then(resolve, () => {}))),
  },
  {
    what: "a call settles long after its signal",
    check: "deadline",
    under: ["query", "reset", "down"],
    plant: queries((query, _, ...call) => query(...call).catch((e: unknown) => new Promise((_, reject) => setTimeout(reject, 9000, e)))),
  },
  {
    what: "a lost COMMIT is reported as committed",
    check: "outcome",
    under: ["commit:end", "reset", "up"],
    plant: { pool: (pool) => over(pool, { transaction: (work, o) => pool.transaction(work, o).catch(() => [{ tag: "c1" }] as never) }) },
  },
  {
    what: "a write that the server did is reported as not sent",
    check: "outcome",
    plant: queries(async (query, _, sql, ...rest) => {
      const result = await query(sql, ...rest);
      if (!sql.startsWith("insert")) return result;
      throw new DriverError({ class: "connection", phase: "execute", statementOutcome: "not-sent", transactionState: "none", retry: "safe", message: "planted", redacted: false });
    }),
  },
  {
    what: "a result loses its last row",
    check: "rows",
    plant: queries(async (query, _, ...call) => {
      const result = await query(...call);
      return { ...result, rows: result.rows.slice(0, -1) };
    }),
  },
  { what: "a broken connection is written again", check: "not-reused", under: ["query", "reset", "down"], plant: { transport: reuse } },
  { what: "a connection stays counted as busy", check: "recovers", plant: { pool: (pool) => over(pool, { stats: () => ({ ...pool.stats(), busy: 1 }) }) } },
  {
    what: "the pool answers no new query",
    check: "recovers",
    plant: queries((query, _, sql, ...rest) => (sql.includes("again") ? Promise.reject(new Error("planted")) : query(sql, ...rest))),
  },
  {
    what: "a rejection is left unhandled",
    check: "unhandled",
    under: ["query", "reset", "down"],
    plant: queries((query, _, ...call) => query(...call).catch((e: unknown) => (void Promise.reject(new Error("planted")), Promise.reject(e)))),
  },
  {
    what: "a slow reply makes a call fail",
    check: "unchanged",
    under: ["rollback", "delay", "down"],
    plant: queries((query, _, sql, ...rest) => (sql.includes("okd_fp_rows order") ? query("select nothing from nowhere") : query(sql, ...rest))),
  },
];

export function planOf(under: Planted["under"], clean: Report): Plan | undefined {
  if (under === undefined) return undefined;
  const [label, kind, direction] = under;
  return resolve(fixedSet("postgres").find((n) => n.label === label && n.fault.kind === kind && n.direction === direction)!, clean);
}

if (process.argv[1]?.endsWith("fault-plants.ts") === true) {
  const planted = PLANTED.find((p) => p.check === process.argv[2])!;
  const ground = await openGround("postgres", 2);
  const plan = planOf(planted.under, await runScript(ground));
  const checks = async (plant?: Plant): Promise<Check[]> => (await runScript(ground, plan, plant)).violations.map((v) => v.check);
  console.log(JSON.stringify({ without: await checks(), with: await checks(planted.plant) }));
  process.exit(0);
}
