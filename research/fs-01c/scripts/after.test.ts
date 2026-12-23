// The redesigned shapes keep the behaviour. The core and structure tests are hermetic; the rest need the
// study's server (scripts/pg.sh up) and are skipped without it.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import net from "node:net";
import { join } from "node:path";
import { openClient } from "../src/after/entry/compose.ts";
import { postgresPackage } from "../src/after/entry/packages.ts";
import { newPgCore } from "../src/after/engines/postgres/index.ts";
import { SimpleCoordinator, type WireSink } from "../src/after/platform/index.ts";

const SRC = join(import.meta.dir, "../src/after");

test("platform and transports name no engine and import none", () => {
  for (const dir of ["platform", "platform/contracts", "transports"]) {
    for (const f of readdirSync(join(SRC, dir)).filter((n) => n.endsWith(".ts"))) {
      const text = readFileSync(join(SRC, dir, f), "utf8");
      expect(text).not.toMatch(/["'`](postgres|mysql|mariadb|sqlite|libsql)["'`]/);
      expect(text).not.toMatch(/from ["'][^"']*engines/);
    }
  }
});

const msg = (type: string, ...body: Buffer[]): Buffer => {
  const b = Buffer.concat(body);
  const head = Buffer.alloc(5);
  head.write(type, 0);
  head.writeUInt32BE(b.length + 4, 1);
  return Buffer.concat([head, b]);
};
const u16 = (n: number): Buffer => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const u32 = (n: number): Buffer => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };

test("the core reads a reply cut at any byte, and a repeated description", () => {
  const field = msg("T", u16(1), Buffer.from("n\0"), u32(0), u16(0), u32(20), u16(8), u32(-1), u16(0));
  const reply = Buffer.concat([msg("1"), msg("2"), field, msg("D", u16(1), u32(3), Buffer.from("123")), msg("C", Buffer.from("SELECT 1\0")), msg("Z", Buffer.from("I"))]);
  const login = Buffer.concat([msg("R", u32(0)), msg("Z", Buffer.from("I"))]);
  for (let cut = 1; cut < reply.length; cut++) {
    const got: unknown[] = [];
    const sink: WireSink = { ready() {}, result: (c, rows, n) => got.push([c, rows, n]), failure: (e) => got.push(e) };
    const core = newPgCore(sink);
    core.receive(login);
    for (let k = 0; k < 2; k++) {
      core.receive(reply.subarray(0, cut));
      core.receive(reply.subarray(cut));
    }
    expect(got).toEqual([[["n"], [[123n]], 1], [["n"], [[123n]], 1]]);
  }
});

const PORT = 55440;
const up = await new Promise<boolean>((resolve) => {
  const s = net.connect({ host: "127.0.0.1", port: PORT });
  s.once("connect", () => { s.destroy(); resolve(true); });
  s.once("error", () => resolve(false));
});
const open = (limit: number) => openClient(postgresPackage, { endpoint: { host: "127.0.0.1", port: PORT }, user: "postgres", database: "fs01" }, { limit });

test.skipIf(!up)("values, column names, affected rows", async () => {
  const { client, close } = open(1);
  const r = await client.query("SELECT $1::int8 AS a, $2::text AS b, $3::int4 AS c, $4::bool AS d, $5::bytea AS e", [5n, "héllo", null, true, new Uint8Array([0, 255])]);
  expect(r.columns).toEqual(["a", "b", "c", "d", "e"]);
  expect(r.rows).toEqual([[5n, "héllo", null, true, new Uint8Array([0, 255])]]);
  await client.query("DROP TABLE IF EXISTS fs01c_t");
  expect((await client.query("CREATE TABLE fs01c_t (id int primary key)")).columns).toEqual([]);
  expect((await client.query("INSERT INTO fs01c_t VALUES (1), (2), (3)")).affectedRows).toBe(3);
  expect((await client.query("SELECT id FROM fs01c_t WHERE id > $1", [9])).rows).toEqual([]);
  expect((await client.query("SELECT id FROM fs01c_t ORDER BY id")).rows).toEqual([[1], [2], [3]]);
  await close();
});

test.skipIf(!up)("errors, and the connection stays usable", async () => {
  const { client, close } = open(1);
  await expect(client.query("SELEC 1")).rejects.toMatchObject({ name: "DriverError", class: "syntax" });
  await client.query("DROP TABLE IF EXISTS fs01c_e");
  await client.query("CREATE TABLE fs01c_e (id int primary key)");
  await client.query("INSERT INTO fs01c_e VALUES ($1)", [1]);
  await expect(client.query("INSERT INTO fs01c_e VALUES ($1)", [1])).rejects.toMatchObject({ class: "constraint", redacted: true, statementOutcome: "rejected-no-effects" });
  expect((await client.query("SELECT 1::int4")).rows).toEqual([[1]]);
  await close();
});

test.skipIf(!up)("transactions", async () => {
  const { client, close } = open(2);
  await client.query("DROP TABLE IF EXISTS fs01c_x");
  await client.query("CREATE TABLE fs01c_x (id int)");
  const a = await client.begin();
  await a.query("INSERT INTO fs01c_x VALUES (1)");
  expect(await a.rollback()).toBe("rolled-back");
  const b = await client.begin();
  await b.query("INSERT INTO fs01c_x VALUES (2)");
  expect((await client.query("SELECT id FROM fs01c_x")).rows).toEqual([]);
  expect(await b.commit()).toBe("committed");
  expect((await client.query("SELECT id FROM fs01c_x")).rows).toEqual([[2]]);
  await expect(b.query("SELECT 1")).rejects.toThrow("ended");
  await close();
});

test.skipIf(!up)("64 callers over 2 connections each get their own answer", async () => {
  const { client, close } = open(2);
  const got = await Promise.all(Array.from({ length: 640 }, (_, i) => client.query("SELECT $1::int8", [BigInt(i)])));
  expect(got.map((r) => r.rows[0]![0])).toEqual(Array.from({ length: 640 }, (_, i) => BigInt(i)));
  await close();
});

test.skipIf(!up)("abort before and while queued leaks no slot", async () => {
  const { client, close } = open(1);
  const early = new AbortController();
  early.abort();
  await expect(client.query("SELECT 1", [], early.signal)).rejects.toMatchObject({ class: "cancelled" });
  const slow = client.query("SELECT pg_sleep(0.2)");
  const ac = new AbortController();
  const queued = client.query("SELECT 1", [], ac.signal);
  const after = client.query("SELECT 2::int4");
  ac.abort();
  await expect(queued).rejects.toMatchObject({ class: "cancelled", statementOutcome: "not-sent" });
  await slow;
  expect((await after).rows).toEqual([[2]]);
  expect((await client.query("SELECT 3::int4")).rows).toEqual([[3]]);
  await close();
});

test.skipIf(!up)("a killed connection is discarded and replaced", async () => {
  const { client, close } = open(1);
  const pid = (await client.query("SELECT pg_backend_pid()")).rows[0]![0] as number;
  const killer = open(1);
  const running = client.query("SELECT pg_sleep(5)").catch((e: unknown) => e);
  await new Promise((r) => setTimeout(r, 100));
  await killer.client.query("SELECT pg_terminate_backend($1)", [pid]);
  expect(await running).toMatchObject({ name: "DriverError" });
  await new Promise((r) => setTimeout(r, 100));
  expect((await client.query("SELECT 1::int4")).rows).toEqual([[1]]);
  await killer.close();
  await close();
});

test("a queued waiter leaves at its queue timeout and takes no slot", async () => {
  const c = new SimpleCoordinator(1);
  const got: string[] = [];
  c.admit({ signal: undefined, granted: () => got.push("first"), refused: () => {} });
  c.admit({ signal: undefined, queueTimeoutMs: 5, granted: () => got.push("late"), refused: (e) => got.push((e as { class: string }).class) });
  await new Promise((r) => setTimeout(r, 30));
  c.release();
  expect(got).toEqual(["first", "timeout"]);
  expect([c.active, c.queued]).toEqual([0, 0]);
});

test.skipIf(!up)("a long queue of statements that cannot be encoded drains without recursion", async () => {
  const { client, close } = open(1);
  const all = await Promise.allSettled(Array.from({ length: 20_000 }, () => client.query("SELECT $1", [{} as never])));
  expect(all.every((r) => r.status === "rejected")).toBe(true);
  expect((await client.query("SELECT 1::int4")).rows).toEqual([[1]]);
  await close();
});

test.skipIf(!up)("a value the codec cannot decode fails its statement and not the process", async () => {
  const { client, close } = open(1);
  // Swap the registry for one whose decoders throw.
  const codecs = postgresPackage.descriptor.codecs as { decoder: (c: { type: number }) => unknown };
  const real = codecs.decoder;
  codecs.decoder = () => () => { throw new Error("bad value"); };
  try {
    await expect(client.query("SELECT 1::int4 AS unusual_name")).rejects.toMatchObject({ class: "internal", phase: "fetch" });
  } finally {
    codecs.decoder = real;
  }
  expect((await client.query("SELECT 1::int4 AS other_name")).rows).toEqual([[1]]);
  await close();
});
