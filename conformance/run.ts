// Runs the runner of src/verify on the subjects named on the command line.
//
//   bun run.ts okdriver [--check] [--only id,id] [--engine postgres,mysql]
//   bun run.ts all --out results/<date>           (writes report.json and report.md)
//   node run.ts better-sqlite3 --out <dir>        (Node 24: better-sqlite3 does not load on Bun)
//
// `--check` fails on any `differs` or `error`. Without it only an `error` or a subject that could not be
// run fails. Servers: OKDRIVER_PG, OKDRIVER_MYSQL, OKDRIVER_MARIADB as host:port/user/database.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CHECKS, LEFT_OUT, MEANING, renderMarkdown, run, type Engine, type EngineRun, type Monitor, type Report, type Subject, type Target } from "../src/verify/index.ts";
import { builtInMonitor, createHost } from "./host.ts";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const onBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined";

const SUBJECTS: Readonly<Record<string, { engines: readonly Engine[]; load(engine: Engine): Promise<Subject> }>> = {
  okdriver: {
    engines: ["postgres", "mysql", "mariadb", "sqlite"],
    load: async (engine) => (await import("./adapters/okdriver.ts")).okdriver(engine, `0.0.0+${execFileSync("git", ["-C", root, "rev-parse", "--short", "HEAD"]).toString().trim()}`),
  },
  // Names in variables, so that a run of OKDriver needs no installed package.
  pg: { engines: ["postgres"], load: async () => (await import(`./adapters/${"pg"}.ts`)).nodePostgres() },
  "postgres.js": { engines: ["postgres"], load: async () => (await import(`./adapters/${"postgres-js"}.ts`)).postgresJs() },
  "bun.sql": { engines: ["postgres"], load: async () => (await import(`./adapters/${"bun-sql"}.ts`)).bunSql() },
  drizzle: { engines: ["postgres"], load: async () => (await import(`./adapters/${"drizzle"}.ts`)).drizzlePostgres() },
  mysql2: { engines: ["mysql"], load: async () => (await import(`./adapters/${"mysql2"}.ts`)).mysql2() },
  mariadb: { engines: ["mariadb"], load: async () => (await import(`./adapters/${"mariadb"}.ts`)).mariadbConnector() },
  "better-sqlite3": { engines: ["sqlite"], load: async () => (await import(`./adapters/${"better-sqlite3"}.ts`)).betterSqlite3() },
};

const VARIABLE = { postgres: "OKDRIVER_PG", mysql: "OKDRIVER_MYSQL", mariadb: "OKDRIVER_MARIADB" } as const;

function target(engine: Engine, directory: string, name: string): Target {
  if (engine === "sqlite") return { engine, path: join(directory, `${name}.db`) };
  const value = process.env[VARIABLE[engine]];
  if (value === undefined || value === "") throw new Error(`${VARIABLE[engine]} is not set`);
  const [address = "", user = "", database = ""] = value.split("/");
  const [host = "127.0.0.1", port = "0"] = address.split(":");
  return { engine, host, port: Number(port), user, database };
}

/** The second client is never the subject: pg watches Bun.sql, and Bun.sql or SQLite's own the rest. */
function monitorFor(subject: string): (t: Target) => Promise<Monitor> {
  if (subject !== "bun.sql") return builtInMonitor;
  return async (t) => {
    const { default: pg } = await import(`${"pg"}`);
    const client = new pg.Client({ host: t.host, port: t.port, user: t.user, database: t.database });
    client.on("error", () => {});
    await client.connect();
    return { client: "pg", run: async (sql) => (await client.query({ text: sql, rowMode: "array" })).rows, close: () => client.end() };
  };
}

const args = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args.splice(i, 2)[1];
};
const out = option("--out");
const only = option("--only")?.split(",");
const engines = option("--engine")?.split(",");
const strict = args.includes("--check");
const named = args.filter((a) => !a.startsWith("--"));
// better-sqlite3 is a Node addon; of the others only these two and it need no Bun.
const runsHere = (n: string): boolean => (onBun ? n !== "better-sqlite3" : n === "better-sqlite3" || n === "pg" || n === "postgres.js");
const names = named.includes("all") ? Object.keys(SUBJECTS).filter(runsHere) : named;
const unknown = names.filter((n) => SUBJECTS[n] === undefined);
if (names.length === 0 || unknown.length > 0) {
  console.error(`subjects: ${Object.keys(SUBJECTS).join(", ")}, or all${unknown.length > 0 ? `; unknown: ${unknown.join(", ")}` : ""}`);
  process.exit(2);
}
const elsewhere = names.filter((n) => !runsHere(n));
if (elsewhere.length > 0) {
  console.error(`not on this runtime: ${elsewhere.join(", ")}`);
  process.exit(2);
}

const directory = mkdtempSync(join(tmpdir(), "okd-conformance-"));
const checks = only === undefined ? CHECKS : CHECKS.filter((c) => only.includes(c.id));
const runs: EngineRun[] = [];
const notRun: { driver: string; engine: Engine; error: string }[] = [];

// One engine after another for one subject; the engines of a subject share no server, so they run together.
for (const name of names) {
  const subject = SUBJECTS[name]!;
  const results = await Promise.all(
    subject.engines.filter((e) => engines === undefined || engines.includes(e)).map(async (engine) => {
      try {
        return await run(await subject.load(engine), target(engine, directory, `${name}-${engine}`), createHost(monitorFor(name)), checks);
      } catch (error) {
        notRun.push({ driver: name, engine, error: String(error).slice(0, 300) });
        return undefined;
      }
    }),
  );
  for (const r of results) {
    if (r === undefined) continue;
    runs.push(r);
    const count = (v: string): number => r.results.filter((x) => x.verdict === v).length;
    console.log(`${r.driver} ${r.version} on ${r.server}: ${count("pass")} pass, ${count("differs")} differs, ${count("not-offered")} not-offered, ${count("error")} error`);
    for (const x of r.results) if (x.verdict === "differs" || x.verdict === "error") console.log(`  ${x.verdict} ${x.id}: ${x.seen ?? x.reason}`);
  }
}
for (const n of notRun) console.log(`${n.driver} on ${n.engine} could not be run: ${n.error}`);

if (out !== undefined) {
  const directoryOut = resolve(out);
  mkdirSync(directoryOut, { recursive: true });
  const file = join(directoryOut, "report.json");
  // A second runtime adds its runs to the document the first one wrote.
  const before: Report | undefined = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Report) : undefined;
  const contract = JSON.parse(readFileSync(join(root, "spec/driver-contract/contract.json"), "utf8")) as { contractVersion: string };
  const same = (a: { driver: string; engine: string }) => (b: { driver: string; engine: string }) => a.driver === b.driver && a.engine === b.engine;
  const report: Report = {
    format: "okdriver-conformance-report/1",
    contractVersion: contract.contractVersion,
    meaning: MEANING,
    runs: [...(before?.runs ?? []).filter((r) => !runs.some(same(r))), ...runs],
    notRun: [...(before?.notRun ?? []).filter((n) => !notRun.some(same(n))), ...notRun],
    leftOut: LEFT_OUT,
  };
  writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(join(directoryOut, "report.md"), renderMarkdown(report));
}

rmSync(directory, { recursive: true, force: true });
const verdicts = runs.flatMap((r) => r.results.map((x) => x.verdict));
// A driver's socket or timer left open must not keep the run alive.
process.exit(notRun.length > 0 || verdicts.includes("error") || (strict && verdicts.includes("differs")) ? 1 : 0);
