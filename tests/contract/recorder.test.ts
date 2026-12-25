// The wire recorder against real servers (ADR 079), with our driver: secrets planted where a server sees
// them, the same script recorded twice and on Node, and the counts against the server's own. The reference
// drivers, which authenticate with a password, are in recorder-auth.test.ts. Variables as in
// postgres.test.ts.
import { describe, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { DriverError, type Param, type Pool } from "../../src/platform/contracts/index.ts";
import { createWirePool } from "../../src/platform/index.ts";
import { tcpTransport } from "../../src/transports/index.ts";
import { compare, count, parseTrace, Recorder } from "../../src/verify/recorder/index.ts";
import { concat } from "../recorder/conversations.ts";
import { leaked, random } from "../recorder/search.ts";
import { openObserver } from "./fault-observer.ts";
import { ENGINES, recordedPool, recordScript, TABLE, type EngineName } from "./recorder-run.ts";
import { server, serverVariable } from "./wire.ts";

const VARIABLES: Record<EngineName, string> = { postgres: "OKDRIVER_PG", mysql: "OKDRIVER_MYSQL", mariadb: "OKDRIVER_MARIADB" };

type At = NonNullable<ReturnType<typeof server>>;

const observe = (name: EngineName, at: At) => openObserver({ engine: name, ...at.endpoint, user: at.credentials.user, database: at.credentials.database! });

async function emptyTable(name: EngineName, at: At): Promise<void> {
  const observer = await observe(name, at);
  await observer.run(`drop table if exists ${TABLE}`);
  await observer.run(`create table ${TABLE} (n int primary key, tag varchar(100))`);
  await observer.close();
}

/** Past a length edge of the connection ids, which the login of the MySQL family reads back as text. */
async function steadyIds(name: EngineName, at: At): Promise<void> {
  if (name === "postgres") return;
  const next = async (): Promise<number> => {
    const observer = await observe(name, at);
    const [[id]] = (await observer.run("select connection_id()")) as [[unknown]];
    await observer.close();
    return Number(id);
  };
  let id = await next();
  const edge = 10 ** String(id).length;
  if (edge - id > 100) return;
  while (id < edge) id = await next();
}

/** Quotes a name as the engine does. */
const quoted = (name: EngineName, id: string): string => (name === "postgres" ? `"${id}"` : `\`${id}\``);

async function plantedRun(name: EngineName, at: At, values: boolean) {
  const secrets = { user: `u${random()}`, database: `d${random()}`, parameter: random(), cell: random(), literal: random(), duplicate: random(), /* A letter first: the MySQL family then says the value is no integer, and quotes it. */ cast: `k${random()}`, notice: random(), column: `c${random()}`, application: random() };
  const admin = await observe(name, at);
  const [user, database] = [quoted(name, secrets.user), quoted(name, secrets.database)];
  if (name === "postgres") {
    await admin.run(`create role ${user} login`);
    await admin.run(`create database ${database} owner ${user}`);
  } else {
    await admin.run(`create user ${user}@'%'`);
    await admin.run(`create database ${database}`);
    await admin.run(`grant all on ${database}.* to ${user}@'%'`);
  }
  const recorder = new Recorder({ protocol: name === "postgres" ? "postgres" : "mysql", values });
  // What really crossed the wire, held here only: the test is nothing if a secret never reached it.
  const raw: Uint8Array[] = [];
  const captured = tcpTransport();
  const pool = createWirePool(
    ENGINES[name],
    recorder.wrap(() => {
      const transport = captured();
      const open = transport.open.bind(transport);
      const write = transport.write.bind(transport);
      transport.write = (chunk) => (raw.push(chunk.slice()), write(chunk));
      transport.open = (endpoint, events, signal) => open(endpoint, { data: (b, s, e) => (raw.push(b.slice(s, e)), events.data(b, s, e)), end: (error) => events.end(error) }, signal);
      return transport;
    }),
    { endpoint: at.endpoint, credentials: { user: secrets.user, database: secrets.database }, max: 1 },
  );
  const failed: (string | number)[] = [];
  const refused = async (p: Pool, sql: string): Promise<void> => {
    await p.query(sql).catch((error: unknown) => void failed.push((error as DriverError).vendor?.code ?? "?"));
  };
  await pool.query("create table t (n int, tag varchar(100) unique)");
  if (name === "postgres") await pool.query("insert into t values (1, $1)", [secrets.cell] as Param[]);
  else await pool.query(`insert into t values (1, '${secrets.cell}')`);
  await pool.query(`insert into t values (2, '${secrets.duplicate}')`);
  await pool.query(`select tag from t where n = 1`);
  await pool.query(`select '${secrets.literal}' as ${quoted(name, secrets.column)}`);
  if (name === "postgres") await pool.query("select $1::text as p", [secrets.parameter]);
  await refused(pool, `insert into t values (3, '${secrets.duplicate}')`);
  if (name === "postgres") {
    await refused(pool, `select '${secrets.cast}'::int`);
    await pool.query(`do $$ begin raise notice '%', '${secrets.notice}'; end $$`);
    // A session statement is refused on the pool: on a held connection, and the server reports it back.
    const conn = await pool.connect();
    await conn.query(`set application_name = '${secrets.application}'`);
    conn.release();
  } else await refused(pool, `insert into t values ('${secrets.cast}', 'z')`);
  await pool.close();
  await admin.run(`drop database ${database}${name === "postgres" ? " with (force)" : ""}`);
  await admin.run(name === "postgres" ? `drop role ${user}` : `drop user ${user}@'%'`);
  await admin.close();
  // The server has no notice, parameter or application name in the MySQL family.
  if (name !== "postgres") for (const absent of ["parameter", "notice", "application"] as const) delete (secrets as Partial<typeof secrets>)[absent];
  return { secrets, trace: recorder.trace(), wire: String.fromCharCode(...concat(...raw)), failed };
}

for (const name of Object.keys(VARIABLES) as EngineName[]) {
  const at = server(serverVariable(VARIABLES[name]));
  if (at === null) {
    describe.skip(`recorder: ${name} (set ${VARIABLES[name]})`, () => void test("real server", () => {}));
    continue;
  }
  describe(`recorder: ${name}`, () => {
    test("no planted secret is in a trace: values, errors that quote them, notices and names", async () => {
      const run = await plantedRun(name, at, false);
      expect(run.failed).toEqual(name === "postgres" ? ["23505", "22P02"] : [1062, 1366]);
      for (const [what, secret] of Object.entries(run.secrets)) expect([what, run.wire.includes(secret)]).toEqual([what, true]);
      expect(run.trace.includes('"lost"')).toBe(false);
      expect(leaked(run.trace, run.secrets)).toEqual([]);
    }, 60_000);

    test("with values, statements and values are kept and names and server text are not", async () => {
      const run = await plantedRun(name, at, true);
      const { user, database, column, notice, application, cast, duplicate, ...kept } = run.secrets;
      for (const [what, secret] of Object.entries(kept)) expect([what, run.trace.includes(secret)]).toEqual([what, true]);
      // A column's name, the failed cast and the duplicate are statement text too, so kept with it. Apart
      // from that, nothing the server says in its own words and no name of the login is there.
      expect(leaked(run.trace, { user, database })).toEqual([]);
      for (const line of parseTrace(run.trace).lines) if (line.d === "<") expect(leaked(JSON.stringify(line), { notice: notice ?? "", application: application ?? "", cast, duplicate: line.m === "DataRow" || line.m === "Row" ? "" : duplicate, column })).toEqual([]);
    }, 60_000);

    test("the same script gives the same trace, here and on Node", async () => {
      await steadyIds(name, at);
      await emptyTable(name, at);
      const first = await recordScript(name, at);
      await emptyTable(name, at);
      const second = await recordScript(name, at);
      expect(second).toBe(first);
      expect(compare(first, second)).toBeUndefined();
      expect(first.includes('"lost"')).toBe(false);
      await emptyTable(name, at);
      const spec = `${at.endpoint.host}:${at.endpoint.port}/${at.credentials.user}/${at.credentials.database}`;
      const file = (path: string) => fileURLToPath(new URL(path, import.meta.url));
      const { stdout } = await promisify(execFile)("node", ["--experimental-transform-types", "--no-warnings", file("recorder-run.ts"), name, spec], { maxBuffer: 1 << 24 });
      // The header names the runtime, and is the one line that may differ.
      const body = (trace: string) => trace.slice(trace.indexOf("\n"));
      expect(body(stdout)).toBe(body(first));
      expect(parseTrace(stdout).header.runtime).toMatch(/^node /);
    }, 60_000);

    test("one thing changed is named by compare", async () => {
      const one = async (params: Param[], sql: string): Promise<string> => {
        const recorder = new Recorder({ protocol: name === "postgres" ? "postgres" : "mysql" });
        const pool = recordedPool(name, recorder, at);
        await pool.query(sql, params);
        await pool.close();
        return recorder.trace();
      };
      await steadyIds(name, at);
      if (name === "postgres") {
        const difference = compare(await one(["a"], "select $1::bytea as b"), await one([new Uint8Array([97])], "select $1::bytea as b"));
        expect([difference?.message, difference?.field, difference?.a, difference?.b]).toEqual(["Bind", "paramFormats.0", 0, 1]);
      } else {
        const difference = compare(await one([], "select 'a' as a"), await one([], "select 1 as a"));
        expect([difference?.message, difference?.field]).toEqual(["ColumnDefinition", "charset"]);
      }
    }, 60_000);

    // PostgreSQL has no such counter for a session.
    if (name !== "postgres") test("the bytes counted are those the server counted", async () => {
      const recorder = new Recorder({ protocol: "mysql" });
      const pool = recordedPool(name, recorder, at);
      const conn = await pool.connect();
      const counters = async (): Promise<{ received: number; sent: number }> => {
        const { rows } = await conn.query("show session status where Variable_name in ('Bytes_received', 'Bytes_sent')");
        const of = (which: string) => Number((rows as { Variable_name: string; Value: string }[]).find((row) => row.Variable_name === which)!.Value);
        return { received: of("Bytes_received"), sent: of("Bytes_sent") };
      };
      recorder.mark("first");
      const before = await counters();
      recorder.mark("work");
      for (let i = 0; i < 20; i++) await conn.query(`select repeat('x', ${i * 37}) as a, ${i} as b`);
      await conn.query("select nope").catch(() => {});
      recorder.mark("second");
      const after = await counters();
      recorder.mark("end");
      conn.release();
      await pool.close();
      const trace = recorder.trace();
      const [first, work, second] = [count(trace, { from: "first", to: "work" }), count(trace, { from: "work", to: "second" }), count(trace, { from: "second", to: "end" })];
      // A counter is read while its own statement runs: the command has come, the answer has not gone.
      expect(after.received - before.received).toBe(work.bytes.client + second.bytes.client);
      expect(after.sent - before.sent).toBe(first.bytes.server + work.bytes.server);
      expect([work.messages.client, work.writes, work.roundTrips]).toEqual([21 + 1, 21 + 1, 21 + 1]);
    }, 60_000);
  });
}
