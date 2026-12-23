// The planted-secret test (constitution principle 7, ADR 068, docs/security/threat-model.md). A password,
// a parameter value and a cell value are planted, the P2-T04 skeletons are driven through their failure
// paths, and none of the three may appear in any output. The peers are scripted TCP servers (peers.ts)
// and real SQLite, so CI runs all of it. Result rows are the one place a cell belongs, and are not scanned.
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import http from "node:http";
import net from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { inspect } from "node:util";
import { createPool as mariadbPool, mariadb } from "../../src/entry/mariadb/index.ts";
import { createPool as mysqlPool, mysql } from "../../src/entry/mysql/index.ts";
import { createPool as pgPool, postgres } from "../../src/entry/postgres/index.ts";
import { createPool as sqlitePool } from "../../src/entry/sqlite/index.ts";
import { createEmbeddedPool } from "../../src/platform/create-pool.ts";
import { seal } from "../../src/platform/credentials.ts";
import { AbortError, CommitOutcomeUnknownError, DriverError, NO_CAPABILITIES, type Connection, type EmbeddedEngine, type Pool, type PoolOptions, type ServicePool } from "../../src/platform/contracts/index.ts";
import { createPool as d1Pool, type D1Binding } from "../../src/entry/d1/index.ts";
import { createPool as durablePool, type DurableStorage } from "../../src/entry/durable-objects/index.ts";
import { createPool as libsqlPool } from "../../src/entry/libsql/index.ts";
import { createPool as tursoPool, type TursoDatabase } from "../../src/entry/turso/index.ts";
import { hranaPeer, mysqlPeer, postgresPeer, type Login, type Peer, type Planted } from "./peers.ts";

/** Made at run time, so that no source text holds a value that a scan could find. */
const planted: Planted = {
  password: `pw-${crypto.randomUUID()}`,
  param: `param-${crypto.randomUUID()}`,
  cell: `cell-${crypto.randomUUID()}`,
};

/** Every string reachable from a value, through hidden and symbol keys, maps, sets and byte arrays. */
function strings(value: unknown, seen = new Set<unknown>(), out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (typeof value === "symbol" || typeof value === "bigint" || typeof value === "number") out.push(String(value));
  if ((typeof value !== "object" && typeof value !== "function") || value === null || seen.has(value)) return out;
  seen.add(value);
  if (value instanceof Uint8Array) out.push(Buffer.from(value).toString("latin1"));
  else {
    if (value instanceof Map || value instanceof Set) for (const entry of value) strings(entry, seen, out);
    for (const key of Reflect.ownKeys(value)) {
      strings(key, seen, out);
      const property = Object.getOwnPropertyDescriptor(value, key)!;
      if ("value" in property) strings(property.value, seen, out);
    }
  }
  return out;
}

/** `JSON.stringify` of an object graph with cycles. */
function json(value: unknown): string {
  const seen = new WeakSet();
  return JSON.stringify(value, (_key, v: unknown) => {
    if (typeof v === "bigint") return String(v);
    if (typeof v !== "object" || v === null) return v;
    if (seen.has(v)) return "[seen]";
    seen.add(v);
    return v;
  });
}

/** What an application can turn a value into: a log line, a trace attribute, a JSON body. */
function renderings(value: unknown): string {
  const all = strings(value);
  all.push(inspect(value, { depth: Infinity, showHidden: true, breakLength: Infinity }));
  all.push(JSON.stringify(value, (_key, v: unknown) => (typeof v === "bigint" ? String(v) : v)) ?? "");
  if (value instanceof Error) {
    all.push(String(value), value.stack ?? "", value.message, value.name);
    if (value.cause !== undefined) all.push(renderings(value.cause));
  }
  return all.join("\n");
}

function leaks(text: string): string[] {
  return Object.entries(planted)
    .filter(([, secret]: [string, string]) =>
      [secret, Buffer.from(secret).toString("base64"), Buffer.from(secret).toString("hex")].some((form) => text.includes(form)),
    )
    .map(([kind]) => kind);
}

/** Deep inspection of a driver object, with every option that shows more. */
function inspected(object: unknown): string {
  const forced = { depth: Infinity, showHidden: true, getters: true, breakLength: Infinity, maxArrayLength: Infinity, maxStringLength: Infinity } as const;
  const all = [renderings(strings(object)), inspect(object), inspect(object, forced), inspect(object, { ...forced, customInspect: false }), json(object)];
  if (process.versions.bun !== undefined) all.push(Bun.inspect(object, { depth: 100 }));
  return all.join("\n");
}

/** Everything written to the console or the standard streams. The skeletons log nothing. */
const written: string[] = [];
const restore: (() => void)[] = [];
beforeAll(() => {
  for (const name of ["log", "info", "warn", "error", "debug", "trace"] as const) {
    const original = console[name];
    console[name] = (...args: unknown[]) => void written.push(args.map(renderings).join(" "));
    restore.push(() => (console[name] = original));
  }
  for (const stream of [process.stdout, process.stderr]) {
    const original = stream.write;
    stream.write = ((chunk: unknown) => (written.push(String(chunk)), true)) as typeof stream.write;
    restore.push(() => (stream.write = original));
  }
});
afterAll(() => {
  for (const undo of restore.splice(0)) undo();
});

const open: (Peer | Pool)[] = [];
afterEach(async () => {
  for (const each of open.splice(0).reverse()) await each.close();
  expect(leaks(written.splice(0).join("\n"))).toEqual([]);
});

async function failure(promise: Promise<unknown>): Promise<DriverError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(DriverError);
    return error as DriverError;
  }
  throw new Error("expected a failure");
}

/** The error passes through every output, and none holds a planted value. */
async function clean(promise: Promise<unknown>): Promise<DriverError> {
  const error = await failure(promise);
  expect(leaks(renderings(error))).toEqual([]);
  console.error(error);
  return error;
}

/** What the driver says about itself. */
function cleanStatus(pool: Pool, conn?: Connection): void {
  expect(leaks(renderings(pool.stats()))).toEqual([]);
  if (conn !== undefined) expect(leaks(renderings([conn.serverInfo, conn.capabilities, conn.state, conn.txStatus]))).toEqual([]);
}

test("the scan finds a value hidden in a cause, a hidden property and encoded bytes", () => {
  const error = new Error("x", { cause: new Error(planted.password) });
  Object.defineProperty(error, "hidden", { value: new Map([["k", new Set([Buffer.from(planted.cell)])]]), enumerable: false });
  Object.assign(error, { encoded: Buffer.from(planted.param).toString("base64") });
  expect(leaks(renderings(error))).toEqual(["password", "param", "cell"]);
});

const wire = [
  { name: "postgres", engine: postgres, createPool: pgPool, peer: postgresPeer },
  { name: "mysql", engine: mysql, createPool: mysqlPool, peer: mysqlPeer },
  { name: "mariadb", engine: undefined, createPool: mariadbPool, peer: mysqlPeer },
];

for (const target of wire) {
  const isPostgres = target.name === "postgres";
  // The skeletons of the MySQL family refuse a password and take no parameters: the value is then SQL text.
  const failing = isPostgres ? "fail" : `fail '${planted.param}'`;
  const params = isPostgres ? [planted.param] : [];

  async function setup(o: PoolOptions & { login?: Login; password?: string } = {}): Promise<{ peer: Peer; pool: Pool }> {
    const peer = await target.peer(planted, o.login);
    open.push(peer);
    // PostgreSQL's skeleton logs in by trust and carries a configured password without sending it.
    const password = o.password ?? (isPostgres ? planted.password : undefined);
    const pool = target.createPool({
      endpoint: { host: "127.0.0.1", port: peer.port },
      credentials: { user: "app", database: "app", ...(password === undefined ? {} : { password }) },
      max: 2,
      pingAfterIdleMs: false,
      suspectAfterMs: false,
      ...o,
    });
    open.push(pool);
    return { peer, pool };
  }

  describe(`planted secrets: ${target.name}`, () => {
    test("connect failure", async () => {
      const server = net.createServer();
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const { port } = server.address() as net.AddressInfo;
      await new Promise((resolve) => server.close(resolve));
      const pool = target.createPool({ endpoint: { host: "127.0.0.1", port }, credentials: { user: "app", password: planted.password }, connectTimeoutMs: 2000 });
      open.push(pool);
      expect((await clean(pool.query(failing, params))).class).toBe("connection");
      await clean(pool.connect());
      cleanStatus(pool);
    });

    test("authentication failure, with the server quoting the secrets back", async () => {
      const { pool } = await setup({ login: "refuse" });
      expect((await clean(pool.query(failing, params))).class).toBe("auth");
      cleanStatus(pool);
    });

    test("authentication the driver does not do: the password is never sent or quoted", async () => {
      const { pool } = isPostgres ? await setup({ login: "cleartext-password" }) : await setup({ password: planted.password });
      expect((await clean(pool.query("select 1"))).class).toBe("auth");
    });

    test("server error, on the pool, on a held connection and in a transaction", async () => {
      const { pool } = await setup();
      expect((await clean(pool.query(failing, params))).redacted).toBe(true);
      const conn = await pool.connect();
      await clean(conn.query(failing, params));
      cleanStatus(pool, conn);
      conn.release();
      await clean(pool.transaction(async (tx) => void (await tx.query(failing, params))));
      cleanStatus(pool);
    });

    test("a cell the decoder is not made for", async () => {
      const { pool } = await setup();
      // Node's BigInt quotes its input, so the message is the driver's own and the library's error is dropped.
      const error = await clean(pool.query("badint"));
      expect(error.class).toBe("data");
      expect(error.message).toBe(`${target.name}: cannot decode column 0 (type ${isPostgres ? "OID 20" : "8"}): the value is not in the form its type needs`);
      expect(error.cause).toBeUndefined();
      expect((await pool.query("cell")).rows).toEqual([{ v: planted.cell }]);
      cleanStatus(pool);
    });

    test("cancel: the server is asked and answers with the secrets", async () => {
      const { peer, pool } = await setup();
      const conn = await pool.connect();
      const running = clean(conn.query("hang"));
      await sleep(20);
      expect(await conn.cancel()).toBe("canceled");
      expect(await running).toBeInstanceOf(AbortError);
      expect(peer.cancels).toBe(1);
      cleanStatus(pool, conn);
      conn.release();
    });

    test("abort: before send, while queued, after send and detached", async () => {
      const { pool } = await setup({ max: 1 });
      // A caller's abort reason is its own and is not copied into the driver's error.
      const reason = new Error(planted.param);
      expect(await clean(pool.query(failing, params, { signal: AbortSignal.abort(reason) }))).toBeInstanceOf(AbortError);

      const running = new AbortController();
      const queued = new AbortController();
      const first = clean(pool.query("hang", [], { signal: running.signal }));
      const second = clean(pool.query(failing, params, { signal: queued.signal }));
      await sleep(20);
      queued.abort(reason);
      expect((await second).condition).toBe("abort-while-queued");
      cleanStatus(pool);
      running.abort(reason);
      expect(await first).toBeInstanceOf(AbortError);

      const pooled = await setup({ endpointProfile: { pooler: "other", mode: "transaction" } });
      const detach = new AbortController();
      const detached = clean(pooled.pool.query("silent", [], { signal: detach.signal }));
      await sleep(20);
      detach.abort(reason);
      expect((await detached).condition).toBe("abort-after-send");
      await pooled.pool.close(10);
    });

    test("a lost connection and broken protocol bytes", async () => {
      const { pool } = await setup();
      await clean(pool.query("drop", params));
      if (isPostgres) expect((await clean(pool.query("junk", params))).class).toBe("protocol");
      cleanStatus(pool);
    });

    test("G6: a statement that waits or is unanswered shows no parameter and no row", async () => {
      const { pool } = await setup({ max: 1 });
      const pending: Promise<unknown>[] = [];
      const ask = (promise: Promise<unknown>): void => void pending.push(promise.catch(() => {}));
      // Waiting for the first connection, then sent and unanswered with a second one queued behind it.
      ask(pool.query(isPostgres ? "silent" : `silent '${planted.param}'`, params));
      if (isPostgres) expect(leaks(inspected(pool))).toEqual([]);
      await sleep(20);
      ask(pool.query("select 1", params));
      if (isPostgres) expect(leaks(inspected(pool))).toEqual([]);
      await pool.close(10);
      await Promise.all(pending);

      for (const statement of isPostgres ? ["stall-row", "stall-error", "half-row"] : ["stall-row", "half-row"]) {
        const stalled = await setup();
        const conn = await stalled.pool.connect();
        ask(conn.query(statement, params));
        await sleep(20);
        expect(leaks(inspected(stalled.pool))).toEqual([]);
        expect(leaks(inspected(conn))).toEqual([]);
        await stalled.pool.close(10);
        await Promise.all(pending);
      }

      if (!isPostgres) return;
      // Held behind a cancel fence: not yet written.
      const fenced = await setup();
      const conn = await fenced.pool.connect();
      ask(conn.query("hang", params));
      await sleep(20);
      ask(conn.cancel());
      ask(conn.query("select 1", params));
      expect(leaks(inspected(fenced.pool))).toEqual([]);
      expect(leaks(inspected(conn))).toEqual([]);
      await Promise.all(pending);
      conn.release();
    });

    test("CommitOutcomeUnknownError and its token", async () => {
      const { pool } = await setup();
      const error = await clean(
        pool.transaction(
          async (tx) => void (await tx.query(isPostgres ? "cell" : `insert '${planted.param}'`, params)),
          { verifiableCommit: target.engine?.commitProbe !== undefined },
        ),
      );
      expect(error).toBeInstanceOf(CommitOutcomeUnknownError);
      const { token } = error as CommitOutcomeUnknownError;
      if (token !== undefined) {
        expect(leaks(renderings(token))).toEqual([]);
        expect(leaks(renderings(await pool.resolveOutcome(token)))).toEqual([]);
      }
      cleanStatus(pool);
    });
  });
}

describe("planted secrets: sqlite", () => {
  test("server errors and stats, with the value bound, stored and named in the SQL", async () => {
    const pool = sqlitePool();
    open.push(pool);
    await pool.query("create table t (v text unique)");
    await pool.query("insert into t values (?)", [planted.param]);
    await pool.query("insert into t values (?)", [planted.cell]);
    expect((await clean(pool.query("insert into t values (?)", [planted.param]))).class).toBe("constraint");
    await clean(pool.query(`select "${planted.param}" from t where`));
    await clean(pool.query(`select * from [${planted.cell}]`));
    await clean(pool.transaction(async (tx) => void (await tx.query("insert into t values (?)", [planted.cell]))));
    cleanStatus(pool);
    const conn = await pool.connect();
    cleanStatus(pool, conn);
    conn.release();
  });

  test("a value the engine cannot encode or decode: the message names the place, never the value", async () => {
    const pool = sqlitePool();
    open.push(pool);
    // Bun's binding quotes a bigint it cannot bind.
    const wide = 123456789012345678901234567890n;
    const bound = await clean(pool.query("select ?", [wide]));
    expect(bound.message).toBe("sqlite: cannot encode parameter $1 (type bigint): an integer outside the 64-bit range");
    expect([bound.class, bound.phase, bound.statementOutcome]).toEqual(["data", "bind", "not-sent"]);
    const read = await clean(pool.query("select 1, 9007199254740993"));
    expect(read.message).toBe("sqlite: cannot decode column 1 (type INTEGER): an integer beyond 2^53-1 in a column not declared BIGINT");
    expect(read.class).toBe("data");
    for (const error of [bound, read]) {
      expect(renderings(error)).not.toContain(String(wide));
      expect(renderings(error)).not.toContain("9007199254740993");
      expect(error.cause).toBeUndefined();
    }
  });
});

describe("planted secrets: an engine in this process that answers later", () => {
  test("G6: a running and a queued statement show no parameter", async () => {
    let answer: (() => void) | undefined;
    const engine: EmbeddedEngine = {
      id: "later",
      class: "embedded",
      contractVersion: "0.1.0",
      transactions: { begin: "BEGIN", commit: "COMMIT", rollback: "ROLLBACK" },
      newCore: () => ({
        open: async () => ({ version: "1", params: {} }),
        execute: () => new Promise((resolve) => (answer = () => resolve({ fields: [], rows: [], affectedRows: 0 }))),
        txStatus: () => "idle",
        reset: () => {},
        close: () => {},
      }),
      capabilities: () => NO_CAPABILITIES,
      pooler: () => null,
      mapError: () => ({ class: "internal", phase: "execute", statementOutcome: "not-sent", transactionState: "none", retry: "never", redacted: false, message: "later" }),
    };
    const pool = createEmbeddedPool(engine, {});
    open.push(pool);
    const conn = await pool.connect();
    const running = conn.query("select ?", [planted.param]);
    const queued = conn.query("select ?", [planted.param]);
    expect(leaks(inspected(pool))).toEqual([]);
    expect(leaks(inspected(conn))).toEqual([]);
    answer!();
    await running;
    answer!();
    await queued;
    conn.release();
  });
});

// The service class (ADR 071): the token is the planted password, and the service quotes all three back.
function servicePaths(open_: () => Promise<ServicePool>, params: unknown[] = [planted.param]) {
  return async (): Promise<void> => {
    const pool = await open_();
    open.push(pool);
    const values = params as string[];
    await clean(pool.query("fail", values));
    await clean(pool.run("fail", values));
    await clean(pool.batch([{ sql: "ok" }, { sql: "fail", params: values }]));
    await clean(pool.query("BEGIN", values));
    // A refused parameter is named by its place and type only.
    await clean(pool.query("ok", [{ value: planted.param } as never]));
    await clean(pool.run("ok", [2n ** 80n]));
    const conn = await pool.connect();
    await clean(conn.query("fail", values));
    cleanStatus(pool, conn);
    expect(leaks(inspected(conn))).toEqual([]);
    conn.release();
    cleanStatus(pool);
    expect(leaks(inspected(pool))).toEqual([]);
  };
}

const thrower = () => new Error(`SQLITE_ERROR password=${planted.password} parameter=${planted.param} cell=${planted.cell}: syntax error`);
const boom = (): never => {
  throw thrower();
};

describe("planted secrets: services with a binding", () => {
  const prepared = (sql: string): any => ({
    bind: () => prepared(sql),
    raw: async () => (sql.startsWith("fail") ? boom() : [[]]),
    run: async () => (sql.startsWith("fail") ? boom() : { meta: { changes: 0, last_row_id: 0 } }),
  });
  const d1: D1Binding = { prepare: prepared, batch: async () => boom() };
  test("d1", servicePaths(async () => d1Pool({ binding: d1 })));

  const storage: DurableStorage = {
    sql: {
      exec: (sql) => {
        if (sql.startsWith("fail")) boom();
        return { columnNames: [], raw: () => [], toArray: () => [{ n: 0, c: 0, r: 0 }] };
      },
    },
    transactionSync: (work) => work(),
  };
  test("durable objects", servicePaths(async () => durablePool({ storage })));

  const turso: TursoDatabase = {
    inTransaction: false,
    prepare: (sql) => (sql.startsWith("fail") ? boom() : { safeIntegers: () => {}, raw: () => {}, columns: () => [], all: async () => [["3.50.4"]], run: async () => ({ changes: 0, lastInsertRowid: 0 }) }),
    exec: async () => {},
    batch: async () => boom(),
    close: async () => {},
  };
  test("turso", servicePaths(async () => tursoPool({ connect: async () => turso })));
  test("turso: the connect fails", async () => {
    const pool = tursoPool({ connect: async () => boom() });
    open.push(pool);
    await clean(pool.query("select 1"));
    cleanStatus(pool);
  });
});

for (const scheme of ["http", "ws"]) {
  describe(`planted secrets: libsql over ${scheme}`, () => {
    async function setup(login: "ok" | "refuse" = "ok", max = 2) {
      const peer = await hranaPeer(planted, login);
      open.push(peer);
      const pool = libsqlPool({ url: `${scheme}://127.0.0.1:${peer.port}`, tls: "disable", token: planted.password, max });
      return { peer, pool };
    }

    test(
      "server errors, with the token sent to the server and nowhere else",
      servicePaths(async () => (await setup()).pool),
    );

    test("authentication failure, a lost connection and a cell", async () => {
      const refused = await setup("refuse");
      open.push(refused.pool);
      expect((await clean(refused.pool.query("select 1", [planted.param]))).class).toBe("auth");
      // The token did reach the server: the scan is not passing for lack of one.
      expect(refused.peer.tokens.length > 0 && refused.peer.tokens.every((t) => t.includes(planted.password))).toBe(true);
      const { pool } = await setup();
      open.push(pool);
      await clean(pool.query("drop", [planted.param]));
      expect((await pool.query("cell")).rows).toEqual([{ v: planted.cell }]);
      cleanStatus(pool);
    });

    test("G6: an unanswered statement and a queued batch show no parameter", async () => {
      const { pool } = await setup("ok", 1);
      open.push(pool);
      const conn = await pool.connect();
      const running = clean(conn.query("silent", [planted.param]));
      // Behind it: one on the same session, and a batch and a run that wait for admission.
      const behind = clean(conn.query("ok", [planted.param]));
      const queued = clean(pool.batch([{ sql: "ok", params: [planted.param] }]));
      const second = clean(pool.run("ok", [planted.param]));
      await sleep(20);
      expect(leaks(inspected(pool))).toEqual([]);
      expect(leaks(inspected(conn))).toEqual([]);
      await pool.close(10);
      await Promise.all([running, behind, queued, second]);
    });
  });
}

test("a libsql URL that holds a secret is refused without quoting it", () => {
  for (const url of [`http://user:${planted.password}@127.0.0.1:1`, `http://127.0.0.1:1?authToken=${planted.password}`, `${planted.password}`]) {
    let error: unknown;
    try {
      libsqlPool({ url, tls: "disable" });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(TypeError);
    expect(leaks(renderings(error))).toEqual([]);
  }
});

test("a plaintext libsql URL needs tls disable, and a redirect is not followed with the token", async () => {
  for (const url of ["http://127.0.0.1:1", "ws://127.0.0.1:1"]) {
    let error: unknown;
    try {
      libsqlPool({ url, token: planted.password });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(TypeError);
    expect(leaks(renderings(error))).toEqual([]);
  }
  const target = await hranaPeer(planted);
  const redirect = http.createServer((_request, response) => void response.writeHead(307, { location: `http://127.0.0.1:${target.port}/v3/pipeline` }).end());
  await new Promise<void>((resolve) => redirect.listen(0, "127.0.0.1", resolve));
  const pool = libsqlPool({ url: `http://127.0.0.1:${(redirect.address() as net.AddressInfo).port}`, tls: "disable", token: planted.password });
  expect((await clean(pool.query("select 1"))).class).toBe("connection");
  expect(target.tokens.length).toBe(0);
  await pool.close();
  redirect.closeAllConnections();
  await new Promise((resolve) => redirect.close(resolve));
  await target.close();
});

// The two leaks that P2-T08 found (docs/security/threat-model.md, G1 and G2).
describe("planted secrets: closed gaps", () => {
  test("G1: a library error's message is not copied, also where it quotes a cell", () => {
    const raw = new SyntaxError(`Cannot convert ${planted.cell} to a BigInt`);
    for (const engine of [postgres, mysql, mariadb]) {
      for (const phase of ["bind", "execute"] as const) {
        const fields = engine.mapError(raw, { phase, tx: "idle" });
        expect(fields.class).toBe("data");
        expect(leaks(renderings(fields))).toEqual([]);
      }
    }
  });

  test("G2: no inspection of a pool or a connection handle shows the password or the cancel key", async () => {
    const peer = await postgresPeer(planted);
    open.push(peer);
    const pool = pgPool({ endpoint: { host: "127.0.0.1", port: peer.port }, credentials: { user: "app", password: planted.password }, suspectAfterMs: false });
    open.push(pool);
    const conn = await pool.connect();
    for (const object of [pool, conn]) {
      const all = inspected(object);
      expect(leaks(all)).toEqual([]);
      // The peer's cancel secret is 7.
      expect(all).not.toMatch(/secret"?: ?7\b/);
    }
    conn.release();
  });

  test("G2: the credentials the driver holds print as [credentials]", () => {
    const held = seal({ user: "app", database: "app", password: planted.password });
    expect(held.password()).toBe(planted.password);
    expect(JSON.stringify({ held })).toBe('{"held":"[credentials]"}');
    expect(inspect(held)).toBe("[credentials]");
    if (process.versions.bun !== undefined) expect(Bun.inspect(held)).toBe("[credentials]");
    expect(leaks(renderings([held, { ...held }, inspect(held, { customInspect: false, showHidden: true, getters: true })]))).toEqual([]);
  });
});
