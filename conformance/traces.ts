// The scenarios of the reference traces (ADR 080): the pinned drivers of this folder against a real
// server, each through the fault proxy that records it. tools/traces/record.ts runs one per process.
//
//   bun conformance/traces.ts '{"engine":"postgres","scenario":"login-scram", ...}'
//
// Nothing here may depend on a clock, a random value or the order of two connections, and nothing the
// server makes up is selected. Everything that creates a user or writes a password runs on the direct
// connection, which is not recorded.
import { once } from "node:events";
import { Readable } from "node:stream";
import { finished } from "node:stream/promises";
import mariadb from "mariadb";
import mysql from "mysql2/promise";
import pg from "pg";
import postgres from "postgres";
import { PASSWORDS, type TraceScript } from "./trace-script.ts";

const s = JSON.parse(process.argv[2]!) as TraceScript;
type Any = any;

/** The scenario is about this error: without it the trace would show something else. */
async function refused(work: PromiseLike<unknown>): Promise<void> {
  try {
    await work;
  } catch {
    return;
  }
  throw new Error(`${s.scenario}: the server took what it should have refused`);
}

async function until(what: string, there: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 2000; i++) {
    if (await there()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`${s.scenario}: ${what} never happened`);
}

// ---------------------------------------------------------------- PostgreSQL, with pg and postgres.js

const PG_LOGINS = { scram: ["okd_login_scram", "scram-sha-256"], md5: ["okd_login_md5", "md5"], cleartext: ["okd_login_clear", "scram-sha-256"] } as const;

async function postgresScenario(): Promise<void> {
  const through = { host: s.host, port: s.port, user: s.direct.user, database: s.direct.database };
  const admin = new pg.Client({ ...s.direct });
  await admin.connect();
  const setup = async (...statements: string[]): Promise<void> => {
    for (const sql of statements) await admin.query(sql);
  };
  const table = (columns: string): Promise<void> => setup("drop table if exists okd_trace_t", `create table okd_trace_t (${columns})`);
  const open = async (options: Record<string, unknown> = {}): Promise<pg.Client> => {
    const client = new pg.Client({ ...through, ...options });
    await client.connect();
    return client;
  };
  const withPg = async (work: (client: Any) => Promise<unknown>): Promise<void> => {
    const client = await open();
    await work(client);
    await client.end();
  };
  const withPostgresJs = async (work: (sql: Any) => Promise<unknown>): Promise<void> => {
    const sql = postgres({ host: s.host, port: s.port, user: through.user, database: through.database, max: 1, fetch_types: false, onnotice: () => {} });
    await work(sql);
    await sql.end();
  };

  const login = async (method: keyof typeof PG_LOGINS): Promise<void> => {
    const [user, encryption] = PG_LOGINS[method];
    // A role that another run left may own a database.
    const owned = await admin.query("select datname from pg_database d join pg_roles r on r.oid = d.datdba where rolname = $1", [user]);
    for (const row of owned.rows) await setup(`drop database "${row.datname}" with (force)`);
    await setup(`drop role if exists ${user}`, `set password_encryption = '${encryption}'`, `create role ${user} login password '${PASSWORDS[method]}'`);
    await (await open({ user, password: PASSWORDS[method] })).end();
    await setup(`drop role ${user}`);
  };

  /**
   * A statement the server refuses, and then its ReadyForQuery: pg says the error first, and what the
   * client did next could reach the server before or behind the rest of the answer.
   */
  const fails = async (client: Any, sql: string, values?: readonly unknown[]): Promise<void> => {
    const ready = once(client.connection, "readyForQuery");
    await refused(client.query(sql, values));
    await ready;
  };
  const types = "$1::int4 as i4, 9000000000::int8 as i8, 1.5::float8 as f8, true as b, 'made up'::text as t, '\\x00ff'::bytea as y, 12.50::numeric as n, null::int4 as z";
  const scenarios: Record<string, () => Promise<unknown>> = {
    "login-scram": () => login("scram"),
    "login-md5": () => login("md5"),
    "login-cleartext": () => login("cleartext"),
    "query-multi-statement": () => withPg((c) => c.query("select 1 as a; select 'two' as b; set extra_float_digits = 1; select 3 as c")),
    "extended-unnamed": () => withPg((c) => c.query("select $1::int4 + 1 as n, $2::text as t", [41, "made up"])),
    "extended-named-twice": () =>
      withPg(async (c) => {
        await c.query({ name: "okd_named", text: "select $1::int4 as n", values: [1] });
        await c.query({ name: "okd_named", text: "select $1::int4 as n", values: [2] });
      }),
    "result-text": () => withPg((c) => c.query({ text: `select ${types}`, values: [7] })),
    "result-binary": () => withPg((c) => c.query({ text: `select ${types}`, values: [7], binary: true } as Any)),
    "error-startup": () => refused(open({ database: "okd_trace_absent" })),
    "error-simple": () => withPg((c) => fails(c, "select 1 as a; select 1/0 as b; select 2 as c")),
    "error-parse": () => withPg((c) => fails(c, "select okd_absent from", [1])),
    "error-bind": () => withPg((c) => fails(c, "select $1::int4 as n", ["not a number"])),
    "error-execute": () => withPg((c) => fails(c, "select 1 / $1::int4 as n", [0])),
    "error-commit": async () => {
      await table("n int unique deferrable initially deferred");
      await withPg(async (c) => {
        await c.query("begin");
        await c.query("insert into okd_trace_t values (1), (1)");
        await fails(c, "commit");
      });
    },
    "error-in-pipeline": () =>
      withPostgresJs(async (sql) => {
        const [a, b, c] = await Promise.allSettled([sql`select 1 as a`, sql`select 1 / ${0}::int4 as b`, sql`select 2 as c`]);
        if (a!.status !== "fulfilled" || b!.status !== "rejected" || c!.status !== "fulfilled") throw new Error("the pipeline did not fail in its middle only");
      }),
    notice: () => withPg((c) => c.query("do $$ begin raise notice 'made up'; end $$")),
    "transaction-commit": async () => {
      await table("n int");
      await withPg(async (c) => {
        await c.query("begin");
        await c.query("insert into okd_trace_t values ($1)", [1]);
        await c.query("commit");
      });
    },
    "transaction-rollback": async () => {
      await table("n int");
      await withPg(async (c) => {
        await c.query("begin");
        await c.query("insert into okd_trace_t values ($1)", [1]);
        await c.query("rollback");
      });
    },
    "transaction-savepoint": async () => {
      await table("n int");
      await withPg(async (c) => {
        await c.query("begin");
        await c.query("savepoint a");
        await c.query("insert into okd_trace_t values (1)");
        await c.query("rollback to savepoint a");
        await c.query("release savepoint a");
        await c.query("commit");
      });
    },
    "transaction-failed": () =>
      withPg(async (c) => {
        await c.query("begin");
        await fails(c, "select 1/0");
        await fails(c, "select 1");
        await c.query("commit");
      }),
    "cursor-in-parts": () =>
      withPostgresJs(async (sql) => {
        for await (const _ of sql`select g from generate_series(1, 7) as g`.cursor(3));
      }),
    "copy-in": async () => {
      await table("n int, t text");
      await withPostgresJs(async (sql) => {
        const into = await sql`copy okd_trace_t from stdin`.writable();
        Readable.from(["1\tone\n", "2\ttwo\n"]).pipe(into);
        await finished(into);
      });
    },
    "copy-out": async () => {
      await table("n int, t text");
      await setup("insert into okd_trace_t values (1, 'one'), (2, 'two')");
      await withPostgresJs(async (sql) => {
        for await (const _ of await sql`copy (select n, t from okd_trace_t order by n) to stdout`.readable());
      });
    },
    // With no source for the rows, pg answers the server's request for them with CopyFail.
    "copy-fail": async () => {
      await table("n int, t text");
      await withPg((c) => fails(c, "copy okd_trace_t from stdin"));
    },
    "listen-notify": async () => {
      const listener = await open();
      const notifier = await open();
      await listener.query("listen okd_trace");
      const heard = once(listener, "notification");
      await notifier.query("notify okd_trace, 'made up'");
      await heard;
      await listener.query("unlisten okd_trace");
      await notifier.end();
      await listener.end();
    },
    cancel: async () => {
      const client = await open();
      const sleeping = new pg.Query("select pg_sleep(30)");
      const failed = once(sleeping as Any, "error");
      client.query(sleeping as Any);
      await until("the statement", async () => (await admin.query("select 1 from pg_stat_activity where query = 'select pg_sleep(30)' and wait_event = 'PgSleep'")).rowCount === 1);
      (new pg.Client(through) as Any).cancel(client, sleeping);
      await failed;
      await client.end();
    },
  };
  await run(scenarios);
  await setup("drop table if exists okd_trace_t");
  await admin.end();
}

// ------------------------------------------------- MySQL with mysql2, MariaDB with its own connector

const DATABASE = "okd_trace";

async function familyScenario(): Promise<void> {
  const MARIA = s.engine === "mariadb";
  const root = { user: "root", password: "", database: DATABASE };
  const admin: Any = await mysql.createConnection({ host: s.direct.host, port: s.direct.port, user: s.direct.user, database: s.direct.database, multipleStatements: true });
  const setup = async (...statements: string[]): Promise<void> => {
    for (const sql of statements) await admin.query(sql);
  };
  await setup(`drop database if exists ${DATABASE}`, `create database ${DATABASE}`, `use ${DATABASE}`);
  const table = (columns: string): Promise<void> => setup(`create table t (${columns})`);

  /** The pinned driver of this engine, or the one asked for. */
  const open = async (options: Record<string, unknown> = {}, driver: "mysql2" | "mariadb" = MARIA ? "mariadb" : "mysql2"): Promise<Any> => {
    const all = { host: s.host, port: s.port, ...root, allowPublicKeyRetrieval: true, ...options };
    return driver === "mysql2" ? await mysql.createConnection(all as Any) : await mariadb.createConnection({ prepareCacheLength: 0, ...all });
  };
  const using = async (work: (c: Any) => Promise<unknown>, options: Record<string, unknown> = {}, driver?: "mysql2" | "mariadb"): Promise<void> => {
    const c = await open(options, driver);
    await work(c);
    await c.end();
  };

  /** How each plugin is named in `CREATE USER`, and what the server needs before it. */
  const identified: Record<string, { load?: string; by: (password: string) => string }> = {
    sha2: MARIA ? { load: "auth_mysql_sha2", by: (p) => `via caching_sha2_password using password('${p}')` } : { by: (p) => `with caching_sha2_password by '${p}'` },
    native: MARIA ? { by: (p) => `via mysql_native_password using password('${p}')` } : { by: (p) => `with mysql_native_password by '${p}'` },
    sha256: { by: (p) => `with sha256_password by '${p}'` },
    ed25519: { load: "auth_ed25519", by: (p) => `via ed25519 using password('${p}')` },
    parsec: { load: "auth_parsec", by: (p) => `via parsec using password('${p}')` },
  };
  const account = async (method: keyof typeof PASSWORDS): Promise<{ user: string; password: string }> => {
    const { load, by } = identified[method]!;
    if (load !== undefined) await admin.query(`install soname '${load}'`).catch((e: Any) => void (e.errno === 1968 || /already/i.test(e.message) || Promise.reject(e)));
    const user = `okd_trace_${method}`;
    const password = PASSWORDS[method];
    await setup(`drop user if exists ${user}@'%'`, `create user ${user}@'%' identified ${by(password)}`, `grant all on ${DATABASE}.* to ${user}@'%'`);
    return { user, password };
  };
  const login = async (method: keyof typeof PASSWORDS, cache?: "full" | "fast"): Promise<void> => {
    const who = await account(method);
    if (cache !== undefined) await setup("flush privileges");
    // One login on the direct connection, and the server keeps what the short path needs.
    if (cache === "fast") await (await open({ ...who, host: s.direct.host, port: s.direct.port })).end();
    await (await open(who)).end();
    await setup(`drop user ${who.user}@'%'`);
  };

  const infile = async (accepted: boolean): Promise<void> => {
    await table("n int, t text");
    await setup("set global local_infile = 1");
    const sql = "load data local infile 'made-up.tsv' into table t";
    const rows = (): Readable => Readable.from(["1\tone\n2\ttwo\n"]);
    if (MARIA) {
      // `permitLocalInfile` turns the client's capability on; without it the server is never asked for a file.
      await using(async (c) => (accepted ? await c.query({ sql, infileStreamFactory: rows }) : await refused(c.query(sql))), { permitLocalInfile: accepted, infileStreamFactory: rows });
    } else {
      await using(async (c) => (accepted ? await c.query({ sql, infileStreamFactory: rows }) : await refused(c.query({ sql, infileStreamFactory: rows }))), accepted ? {} : { flags: ["-LOCAL_FILES"] });
    }
  };

  const prepared = async (c: Any, sql: string): Promise<Any> => c.prepare(sql);
  const scenarios: Record<string, () => Promise<unknown>> = {
    "login-caching-sha2-full": () => login("sha2", "full"),
    "login-caching-sha2-fast": () => login("sha2", "fast"),
    "login-native": () => login("native"),
    "login-sha256": () => login("sha256"),
    "login-ed25519": () => login("ed25519"),
    "login-parsec": () => login("parsec"),
    "query-text": async () => {
      await table("n int primary key, t varchar(20), d decimal(6,2), b varbinary(4), z int");
      await setup("insert into t values (1, 'made up', 12.50, x'00ff', null)");
      await using((c) => c.query("select n, t, d, b, z from t order by n"));
    },
    "query-several-results": () => using((c) => c.query("select 1 as a; select 'two' as b; do 1; select 3 as c"), { multipleStatements: true }),
    "call-procedure": async () => {
      await setup("create procedure p() begin select 1 as a; select 2 as b; end");
      await using((c) => c.query("call p()"));
    },
    "statement-prepare-execute-close": () =>
      using(async (c) => {
        const statement = await prepared(c, "select ? + 1 as n, ? as t");
        await statement.execute([1, "one"]);
        await statement.execute([2, "two"]);
        await statement.close();
        // Answered after the close, which the server does not answer.
        await c.ping();
      }),
    "statement-execute-behind-prepare": () => using((c) => c.execute("select ? + 1 as n", [1])),
    "bulk-execute": async () => {
      await table("n int, t varchar(20)");
      await using((c) => c.batch("insert into t values (?, ?)", [[1, "one"], [2, "two"], [3, "three"]]));
    },
    "error-prepare": () => using((c) => refused(prepared(c, "select okd_absent from"))),
    "error-execute": async () => {
      await table("n int primary key");
      await setup("insert into t values (1)");
      await using(async (c) => {
        const statement = await prepared(c, "insert into t values (?)");
        await refused(statement.execute([1]));
        await statement.close();
        await c.ping();
      });
    },
    "transaction-flags": async () => {
      await table("n int");
      await using(async (c) => {
        for (const sql of ["begin", "insert into t values (1)", "savepoint a", "insert into t values (2)", "rollback to savepoint a", "commit", "set autocommit = 0", "insert into t values (3)", "rollback", "set autocommit = 1", "start transaction read only", "commit"])
          await c.query(sql);
      });
    },
    "session-tracking": () =>
      using(async (c) => {
        for (const sql of ["set session session_track_transaction_info = 'STATE'", "set session session_track_schema = 1", "set session session_track_system_variables = 'autocommit,time_zone'", "set time_zone = '+00:00'", "begin", "select 1 as a", "commit", "set autocommit = 0", "set autocommit = 1", `use ${DATABASE}`]) await c.query(sql);
      }),
    "local-infile-accepted": () => infile(true),
    "local-infile-refused": () => infile(false),
    "change-user": async () => {
      // With no plugin named: the server's own default, `mysql_native_password` or caching_sha2_password.
      const who = await account(MARIA ? "native" : "sha2");
      await setup("flush privileges");
      await using(async (c) => {
        await c.changeUser(who);
        await c.query("select 1 as a");
      });
      await setup(`drop user ${who.user}@'%'`);
    },
    // mysql2 has no reset: the MariaDB connector sends it to a MySQL server too.
    "reset-connection": () =>
      using(
        async (c) => {
          await c.query("set @made_up = 1");
          await c.reset();
          await c.query("select @made_up as v");
        },
        {},
        "mariadb",
      ),
    ping: () =>
      using(async (c) => {
        await c.ping();
        await c.ping();
      }),
  };
  await run(scenarios);
  await setup(`drop database if exists ${DATABASE}`);
  await admin.end();
}

async function run(scenarios: Readonly<Record<string, () => Promise<unknown>>>): Promise<void> {
  const scenario = scenarios[s.scenario];
  if (scenario === undefined) throw new Error(`no scenario ${s.scenario}`);
  await scenario();
}

await (s.engine === "postgres" ? postgresScenario() : familyScenario());
process.exit(0);
