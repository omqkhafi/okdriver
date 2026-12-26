// The version and pooler matrix (ADR 073). Needs Docker and bun.
//
//   bun tools/matrix/run.ts <target> [<target> ...]   starts one target, runs its suite, writes its result
//   bun tools/matrix/run.ts --list                    the target ids, as JSON
//   bun tools/matrix/run.ts --summary <dir>           one table from the results; fails per ADR 073
//
// Targets are in targets.json; `--targets <file>` reads another. Results go to `--out`, default .build/matrix.
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Stack, until, type Box } from "./docker.ts";
import { startPooler, type Pooler } from "./poolers.ts";
import { failing, parseJunit, rows, skipReason, table, type Case, type Result, type Target } from "./report.ts";
import { startServer, VARIABLE } from "./servers.ts";

const root = dirname(dirname(import.meta.dir));

interface Child {
  readonly code: number | null;
  readonly output: string;
}

function child(command: string, args: readonly string[], env: Readonly<Record<string, string>>, cwd = root): Promise<Child> {
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("OKDRIVER_")));
  return new Promise((done) => {
    const run = spawn(command, args, { cwd, env: { ...inherited, ...env }, timeout: 1_200_000 });
    let output = "";
    run.stdout.on("data", (chunk: Buffer) => (output += chunk));
    run.stderr.on("data", (chunk: Buffer) => (output += chunk));
    run.on("close", (code) => done({ code, output }));
    run.on("error", (error) => done({ code: null, output: String(error) }));
  });
}

interface Tally {
  passed: number;
  failed: number;
  skipped: Record<string, number>;
  known: string[];
  failures: string[];
}

const tally = (): Tally => ({ passed: 0, failed: 0, skipped: {}, known: [], failures: [] });
const skip = (into: Tally, why: string): void => void (into.skipped[why] = (into.skipped[why] ?? 0) + 1);
const fail = (into: Tally, what: string): void => {
  into.failed++;
  into.failures.push(what);
};

/** Runs test files and adds their cases. A run that ends badly without a failed case is a failure too. */
async function bunTest(files: readonly string[], env: Readonly<Record<string, string>>, into: Tally, why: (c: Case) => string | null): Promise<void> {
  const report = join(mkdtempSync(join(tmpdir(), "okdm-junit-")), "junit.xml");
  const done = await child("bun", ["test", ...files.map((f) => `./${f}`), "--timeout", "60000", "--reporter=junit", `--reporter-outfile=${report}`], env);
  process.stdout.write(done.output);
  const cases = existsSync(report) ? parseJunit(readFileSync(report, "utf8")) : [];
  const before = into.failed;
  for (const c of cases) {
    const name = `${c.suite} > ${c.name}`;
    if (c.outcome === "failed") fail(into, name);
    else if (c.outcome === "skipped") {
      const reason = why(c);
      if (reason === null) fail(into, `did not run: ${name}`);
      else skip(into, reason);
    } else {
      into.passed++;
      if (c.name.startsWith("known: ")) into.known.push(c.name.slice("known: ".length));
    }
  }
  if (cases.length === 0 || (done.code !== 0 && into.failed === before)) fail(into, `bun test ${files.join(" ")} exited ${done.code}: ${done.output.trim().slice(-400)}`);
}

/** The test files of tests/contract that ask for this engine's server. */
const contractFiles = (variable: string): string[] =>
  readdirSync(join(root, "tests/contract"))
    .filter((f) => f.endsWith(".test.ts") && f !== "servers.test.ts" && readFileSync(join(root, "tests/contract", f), "utf8").includes(`"${variable}"`))
    .map((f) => `tests/contract/${f}`)
    .sort();

async function conformance(engine: string, env: Readonly<Record<string, string>>, into: Tally): Promise<void> {
  const out = mkdtempSync(join(tmpdir(), "okdm-conformance-"));
  const done = await child("bun", ["conformance/run.ts", "okdriver", "--engine", engine, "--check", "--out", out], env);
  process.stdout.write(done.output);
  const file = join(out, "report.json");
  const report = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { runs: { results: { id: string; verdict: string; seen?: string; reason?: string }[] }[] }) : { runs: [] };
  const results = report.runs.flatMap((r) => r.results);
  const before = into.failed;
  for (const r of results) {
    if (r.verdict === "pass") into.passed++;
    else if (r.verdict === "not-offered") skip(into, `conformance, not offered: ${r.reason}`);
    else fail(into, `conformance ${r.verdict} ${r.id}: ${r.seen ?? r.reason}`);
  }
  if (results.length === 0 || (done.code !== 0 && into.failed === before)) fail(into, `conformance runner exited ${done.code}: ${done.output.trim().slice(-400)}`);
}

async function server(stack: Stack, target: Target, into: Tally): Promise<{ server: string }> {
  const engine = target.engine!;
  const { address, version } = await startServer(stack, engine, target.image!);
  const env = { [VARIABLE[engine]]: address };
  // The reference drivers of the password logins.
  const installed = await child("bun", ["install", "--frozen-lockfile"], {}, join(root, "conformance"));
  if (installed.code !== 0) fail(into, `did not run: bun install in conformance/: ${installed.output.slice(-400)}`);
  await bunTest(contractFiles(VARIABLE[engine]), env, into, (c) => skipReason(engine, c));
  await conformance(engine, env, into);
  return { server: version };
}

async function pooled(stack: Stack, target: Target, all: readonly Target[], into: Tally): Promise<{ server: string; blocked: boolean; detail?: string }> {
  const behind = all.find((t) => t.id === target.backend)!;
  const engine = behind.engine!;
  const backend = await startServer(stack, engine, behind.image!);
  const name = `${target.pooler} ${target.version} (${target.mode}) on ${backend.version}`;
  const pooler = await startPooler(stack, target, { ...backend, image: behind.image! });
  const out = mkdtempSync(join(tmpdir(), "okdm-pooled-"));
  const env = {
    OKDRIVER_POOLED: pooler.address,
    OKDRIVER_DIRECT: backend.address,
    OKDRIVER_POOL_ENGINE: engine,
    OKDRIVER_POOLER: target.pooler!,
    OKDRIVER_POOL_MODE: target.mode!,
    OKDRIVER_POOL_ANSWER: join(out, "answer"),
  };
  const none = (): null => null;
  if (target.blocked !== undefined) {
      await bunTest(["tests/matrix/blocked.test.ts"], env, into, none);
      const answer = existsSync(env.OKDRIVER_POOL_ANSWER) ? readFileSync(env.OKDRIVER_POOL_ANSWER, "utf8") : undefined;
      return { server: name, blocked: into.failed === 0, ...(answer === undefined ? {} : { detail: answer }) };
    }
  // The pooler's port answers before its backend does: wait until a login and a query work.
    const waited = await child("bun", ["tests/matrix/wait.ts"], env);
    if (waited.code !== 0) throw new Error(`no answer through the pooler: ${waited.output.trim().slice(-500)}\n${pooler.box.log().slice(-800)}`);
    await bunTest(["tests/matrix/pooled.test.ts"], env, into, (c) => (/\(session mode\)|\(transaction mode\)|\(no sharing\)/.exec(c.name) === null ? null : `not this mode's test`));
  if (target.pooler === "proxysql") await proxysql(backend.box, pooler, env, into);
  return { server: name, blocked: false };
}

/**
 * ProxySQL's own suite, once per configuration. The variants build on each other. ProxySQL counts its
 * session ids up and the server its connection ids: before a variant whose login must see two ids, the
 * server's are moved well ahead, and only `version` brings them together.
 */
async function proxysql(db: Box, pooler: Pooler, env: Readonly<Record<string, string>>, into: Tally): Promise<void> {
  const admin = pooler.admin!;
  const client = pooler.client!;
  const server = (sql: string): string => db.exec("mysql", "-N", "-e", sql);
  // The backend connections, as ProxySQL counts them and as the server lists them.
  const held = (): number => Number(admin("select sum(ConnUsed + ConnFree) from stats_mysql_connection_pool"));
  const listed = (): number[] => server("select id from information_schema.processlist where user = 'root' and host <> 'localhost'").split("\n").filter(Boolean).map(Number);
  // ProxySQL answers this itself, with the id of the session that asks.
  const session = (): number => Number(client("select connection_id()"));
  const status = (to: "OFFLINE_HARD" | "ONLINE"): void => {
    admin(`update mysql_servers set status='${to}'`);
    admin("load mysql servers to runtime");
  };

  /**
   * Closes every backend connection, then moves the server's next connection id `gap` past ProxySQL's
   * session ids. `OFFLINE_HARD` closes a connection some seconds later, and not at all when `ONLINE`
   * follows at once. Killed on the server instead, the dead one costs the next client its session.
   */
  const apart = async (gap: number): Promise<void> => {
    status("OFFLINE_HARD");
    await until("ProxySQL did not close its backend connections", () => {
      const [pool, ids] = [held(), listed()];
      if (pool !== 0 || ids.length !== 0) throw new Error(`ProxySQL holds ${pool}, the server lists [${ids.join(", ")}]`);
    }, 60_000);
    db.exec("sh", "-c", 'while [ "$(mysql -N -e "select connection_id()")" -lt "$1" ]; do :; done', "sh", String(session() + gap));
    status("ONLINE");
  };
  /** The id of the backend connection, which must be the only one. */
  const only = (): number => {
    const [pool, ids] = [held(), listed()];
    if (pool !== 1 || ids.length !== 1) throw new Error(`proxysql, version: one backend connection was set up, ProxySQL holds ${pool} and the server lists [${ids.join(", ")}]`);
    return ids[0]!;
  };

  const rule = (id: number, columns: string, values: string): string => `insert into mysql_query_rules (rule_id, active, apply, ${columns}) values (${id}, 1, 1, ${values})`;
  const backends = (n: number): string[] => [`update mysql_servers set max_connections=${n}`, "load mysql servers to runtime"];
  // The percentage of `max_connections` that ProxySQL keeps open when idle: its own 10 keeps none of one.
  const idle = (percent: number): string[] => [`update global_variables set variable_value='${percent}' where variable_name='mysql-free_connections_pct'`, "load mysql variables to runtime"];
  const variants: Readonly<Record<string, readonly string[]>> = {
    default: [],
    pool: backends(2),
    version: [...backends(1), ...idle(100), "update global_variables set variable_value='8.4.13' where variable_name='mysql-server_version'", "load mysql variables to runtime"],
    cache: [...idle(10), rule(1, "match_pattern, cache_ttl", "'CONNECTION_ID|pseudo_thread_id', 600000"), "load mysql query rules to runtime"],
    forward: ["delete from mysql_query_rules", "load mysql query rules to runtime", ...backends(10), "update mysql_users set fast_forward=1", "load mysql users to runtime"],
  };
  // How far ahead the server's ids are moved before a variant. In `version` the test logs in until
  // ProxySQL's session id reaches the backend's, at most 600 times.
  const gaps: Readonly<Record<string, number>> = { default: 400, version: 100, cache: 400 };
  for (const [variant, statements] of Object.entries(variants)) {
    const gap = gaps[variant];
    if (gap !== undefined) await apart(gap);
    for (const sql of statements) admin(sql);
    let backend: number | undefined;
    if (variant === "version") {
      // The driver's own login and query open it: one that the `mysql` client opened is replaced by the driver's first.
      const opened = await child("bun", ["tests/matrix/wait.ts"], env);
      if (opened.code !== 0) throw new Error(`proxysql, version: no login through ProxySQL: ${opened.output.trim().slice(-500)}`);
      backend = only();
      const ahead = backend - session();
      if (ahead <= 0 || ahead >= 600) throw new Error(`proxysql, version: the backend's id ${backend} is ${ahead} ahead of ProxySQL's session ids, not between 1 and 599`);
    }
    await bunTest(["tests/matrix/proxysql.test.ts"], { ...env, OKDRIVER_PROXYSQL_VARIANT: variant }, into, () => null);
    if (backend !== undefined && only() !== backend) throw new Error(`proxysql, version: the backend connection ${backend} was replaced by ${only()} while the test ran`);
  }
}

async function pglite(target: Target, into: Tally): Promise<{ server: string }> {
  const at = join(root, dirname(target.packages!));
  const installed = await child("bun", ["install", "--frozen-lockfile"], {}, at);
  if (installed.code !== 0) throw new Error(`bun install: ${installed.output.slice(-400)}`);
  const socket = spawn("bun", ["server.mjs"], { cwd: at, stdio: ["ignore", "pipe", "inherit"] });
  try {
    const line = await new Promise<string>((done, lost) => {
      socket.stdout.once("data", (chunk: Buffer) => done(chunk.toString().trim()));
      socket.once("close", (code) => lost(new Error(`the PGlite socket server exited ${code}`)));
      setTimeout(() => lost(new Error("the PGlite socket server did not start")), 60_000).unref();
    });
    const { port, version } = JSON.parse(line) as { port: number; version: string };
    await bunTest(["tests/matrix/pglite.test.ts"], { OKDRIVER_PGLITE: `127.0.0.1:${port}/postgres/postgres` }, into, () => null);
    return { server: version };
  } finally {
    socket.kill();
  }
}

async function runTarget(target: Target, all: readonly Target[]): Promise<Result> {
  const into = tally();
  let stack: Stack | undefined;
  let name = target.id;
  let blocked = false;
  let detail: string | undefined;
  try {
    if (target.kind === "pglite") name = (await pglite(target, into)).server;
    else {
      stack = new Stack(target.id);
      if (target.kind === "server") name = (await server(stack, target, into)).server;
      else ({ server: name, blocked, detail } = await pooled(stack, target, all, into));
    }
  } catch (error) {
    fail(into, `did not run: ${(error as Error).message}`);
  } finally {
    stack?.down();
  }
  const status = into.failed > 0 ? "failed" : blocked ? "blocked" : "passed";
  // A blocked pooler passed nothing: what its check saw is in `detail`.
  return { id: target.id, status, server: name, ...into, ...(status === "blocked" ? { passed: 0 } : {}), ...(detail === undefined ? {} : { detail }) };
}

const args = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args.splice(i, 2)[1];
};
const targets = (JSON.parse(readFileSync(option("--targets") ?? join(import.meta.dir, "targets.json"), "utf8")) as { targets: Target[] }).targets;
const out = resolve(option("--out") ?? join(root, ".build/matrix"));
const summary = option("--summary");

if (args.includes("--list")) console.log(JSON.stringify(targets.map((t) => t.id)));
else if (summary !== undefined) {
  const at = resolve(summary);
  const files = existsSync(at) ? readdirSync(at, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".json")) : [];
  const all = rows(targets, files.map((f) => JSON.parse(readFileSync(join(at, f), "utf8")) as Result));
  const text = table(all);
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY !== undefined) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  const bad = failing(all);
  if (bad.length > 0) {
    console.error(`failed or missing: ${bad.join(", ")}`);
    process.exit(1);
  }
} else {
  const chosen = args.map((id) => targets.find((t) => t.id === id));
  if (args.length === 0 || chosen.includes(undefined)) {
    console.error(`targets: ${targets.map((t) => t.id).join(", ")}`);
    process.exit(2);
  }
  mkdirSync(out, { recursive: true });
  let failed = false;
  for (const target of chosen as Target[]) {
    rmSync(join(out, `${target.id}.json`), { force: true });
    const result = await runTarget(target, targets);
    writeFileSync(join(out, `${target.id}.json`), `${JSON.stringify(result, null, 2)}\n`);
    console.log(table(rows([target], [result])));
    failed ||= failing(rows([target], [result])).length > 0;
  }
  process.exit(failed ? 1 : 0);
}
