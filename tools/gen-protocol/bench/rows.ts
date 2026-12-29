// The time a core takes to read rows, one source tree against another (ADR 081). Report only: no limit.
//   bun tools/gen-protocol/bench/rows.ts <tree of the base> <tree of the change> <runtime> [<pairs>]
// `runtime` is a path to bun or node. One tree per process; the two of a pair run one after the other and
// change places from pair to pair. The bytes are made once from fixed values; there is no socket, so this
// is the reader's share of a query alone.
import { spawnSync } from "node:child_process";
import { answers, bytesOf, rowsOf } from "../harness/damage.ts";

const CELLS = [
  { family: "postgres", shape: "small", columns: 2, rows: 1000 },
  { family: "postgres", shape: "wide", columns: 50, rows: 40 },
  { family: "mysql", shape: "small", columns: 2, rows: 1000 },
  { family: "mysql", shape: "wide", columns: 50, rows: 40 },
] as const;
const WARM_MS = 250;
const WINDOWS = 9;
const WINDOW_MS = 40;

/** Nanoseconds per row of each cell: the median window. */
async function measure(tree: string): Promise<number[]> {
  const load = async (path: string): Promise<Record<string, any>> => (await import(`${tree}/src/${path}`)) as Record<string, any>;
  const { seal } = await load("platform/credentials.ts");
  const { PostgresCore } = await load("engines/postgres/core.ts");
  const { codecs } = await load("engines/postgres/codecs.ts");
  const { MysqlFamilyCore } = await load("engines/mysql-family/core.ts");
  const allocator = { alloc: (n: number) => Buffer.allocUnsafe(n), byteLength: (s: string) => Buffer.byteLength(s) };
  const out: number[] = [];
  for (const { family, columns, rows } of CELLS) {
    let read = 0;
    let core: any;
    const sink = { reply() {}, loggedIn() {}, result: (r: { rows: unknown[] }) => void (read += r.rows.length), failure: (e: unknown) => { throw e; } };
    core = family === "postgres" ? new PostgresCore(sink, allocator, seal({ user: "u" }), codecs) : new MysqlFamilyCore(sink, allocator, seal({ user: "u", database: "d" }), { collation: 255 });
    const login = bytesOf(answers(family).login, family !== "postgres");
    core.receive(login, 0, login.length);
    const answer = bytesOf(rowsOf(family, columns, rows, "0123456789abcdef"), family !== "postgres");
    const run = (ms: number): number => {
      const from = process.hrtime.bigint();
      read = 0;
      let spent = 0;
      while (spent < ms * 1e6) {
        for (let i = 0; i < 8; i++) {
          core.query("select", [], "object");
          core.receive(answer, 0, answer.length);
        }
        spent = Number(process.hrtime.bigint() - from);
      }
      if (read === 0 || read % (8 * rows) !== 0) throw new Error(`${read} rows read`);
      return spent / read;
    };
    run(WARM_MS);
    out.push(Array.from({ length: WINDOWS }, () => run(WINDOW_MS)).sort((a, b) => a - b)[WINDOWS >> 1]!);
  }
  return out;
}

const [first = "", second = "", runtime = "", pairs = "12"] = process.argv.slice(2);
if (first === "--one") console.log(JSON.stringify(await measure(second)));
else {
  const flags = runtime.includes("node") ? ["--experimental-transform-types", "--no-warnings"] : [];
  const one = (tree: string): number[] => {
    const r = spawnSync(runtime, [...flags, import.meta.filename, "--one", tree], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
    return JSON.parse(r.stdout) as number[];
  };
  const base: number[][] = [];
  const change: number[][] = [];
  for (let i = 0; i < Number(pairs); i++) {
    for (const [tree, into] of i % 2 === 0 ? ([[first, base], [second, change]] as const) : ([[second, change], [first, base]] as const)) into.push(one(tree));
  }
  const sorted = (list: number[]): number[] => [...list].sort((a, b) => a - b);
  const median = (list: number[]): number => (sorted(list)[(list.length - 1) >> 1]! + sorted(list)[list.length >> 1]!) / 2;
  CELLS.forEach(({ family, shape }, c) => {
    const ratios = base.map((b, i) => (change[i]![c]! / b[c]! - 1) * 100);
    // The interval of the median of the pairs' ratios, by resampling with a fixed seed.
    let seed = 1;
    const next = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const medians = sorted(Array.from({ length: 4000 }, () => median(ratios.map(() => ratios[Math.floor(next() * ratios.length)]!))));
    const f = (n: number): string => n.toFixed(1);
    console.log(JSON.stringify({ cell: `${family} ${shape}`, pairs: base.length, baseNsPerRow: f(median(base.map((x) => x[c]!))), changeNsPerRow: f(median(change.map((x) => x[c]!))), differencePercent: f(median(ratios)), interval95: [f(medians[100]!), f(medians[3899]!)], spread: [f(Math.min(...ratios)), f(Math.max(...ratios))] }));
  });
}
