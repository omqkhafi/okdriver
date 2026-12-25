// The wire recorder over real password logins (ADR 079). Our driver does not send a password yet, so the
// reference drivers of conformance/ run through the fault proxy, which feeds the recorder. Searched: every
// planted text, the password, the hashes of it, and what of the exchange crossed the wire.
//
// Needs `cd conformance && bun install`, and OKDRIVER_MYSQL or OKDRIVER_MARIADB as in postgres.test.ts. For
// PostgreSQL the server of OKDRIVER_PG also needs the lines of pg_hba.logins.conf in its pg_hba.conf, above
// any line that trusts every host.
//
// The CI job `contract` and the matrix set both up. Without them the suite is skipped, except with
// OKDRIVER_REQUIRE_SERVERS=1, where that is a failure; the matrix counts the skip as one.
//
// Every series of the matrix has each method tried on it: SCRAM, MD5 and cleartext on PostgreSQL 14 to 19,
// `caching_sha2_password` on MySQL, `mysql_native_password` on MariaDB. MySQL 9 removed
// `mysql_native_password`; it is not tried on MySQL.
import { describe, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { Script } from "../../conformance/record-script.ts";
import { compare, parseTrace, Recorder } from "../../src/verify/recorder/index.ts";
import { startProxy } from "../../tools/fault-proxy/proxy.ts";
import { validate, type Json } from "../../tools/schema/validate.ts";
import { leaked, random } from "../recorder/search.ts";
import { openObserver } from "./fault-observer.ts";
import { server, serverVariable } from "./wire.ts";

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const installed = existsSync(here("../../conformance/node_modules/mysql2"));
const schema = JSON.parse(readFileSync(here("../../spec/wire-trace.schema.json"), "utf8")) as Json;
/** The user that proves a password in each way, from the lines the server needs. */
const HBA = new Map(
  readFileSync(here("./pg_hba.logins.conf"), "utf8")
    .split("\n")
    .filter((line) => line.startsWith("host "))
    .map((line) => line.split(/\s+/))
    .map(([, , user, , method]) => [method!, user!]),
);
const HBA_METHOD = { scram: "scram-sha-256", md5: "md5", cleartext: "password" } as const;

type Name = "postgres" | "mysql" | "mariadb";
interface Login {
  readonly method: "scram" | "md5" | "cleartext" | "sha2-full" | "sha2-fast" | "native";
  readonly driver: Script["driver"];
}
const LOGINS: Record<Name, readonly Login[]> = {
  postgres: [
    { method: "scram", driver: "pg" },
    { method: "md5", driver: "pg" },
    { method: "cleartext", driver: "pg" },
  ],
  mysql: [
    { method: "sha2-full", driver: "mysql2" },
    { method: "sha2-fast", driver: "mysql2" },
    { method: "sha2-full", driver: "mariadb" },
    { method: "sha2-fast", driver: "mariadb" },
  ],
  mariadb: [
    { method: "native", driver: "mariadb" },
    { method: "native", driver: "mysql2" },
  ],
};

interface Wire {
  readonly up: Buffer[];
  readonly down: Buffer[];
}

/** Records through the proxy while the reference driver runs; the bytes themselves stay here. */
async function through(protocol: "postgres" | "mysql", to: { host: string; port: number }, script: Omit<Script, "host" | "port">, values = false) {
  const recorder = new Recorder({ protocol, values, source: "proxy" });
  const wires: Wire[] = [];
  const proxy = await startProxy({
    target: to,
    record: () => {
      const tap = recorder.connection();
      const wire: Wire = { up: [], down: [] };
      wires.push(wire);
      return {
        client: (chunk) => (wire.up.push(Buffer.from(chunk)), tap.client(chunk)),
        server: (chunk) => (wire.down.push(Buffer.from(chunk)), tap.server(chunk)),
      };
    },
  });
  try {
    const { stdout } = await promisify(execFile)("bun", [here("../../conformance/record.ts"), JSON.stringify({ ...script, host: proxy.host, port: proxy.port })]);
    return { trace: recorder.trace(), wires, refused: Number(stdout) };
  } finally {
    await proxy.close();
  }
}

/** What the exchange itself put on the wire, found by a framing of this test's own. */
function exchange(protocol: "postgres" | "mysql", wires: readonly Wire[]): { secrets: Record<string, Uint8Array>; asked: number[] } {
  const secrets: Record<string, Uint8Array> = {};
  /** PostgreSQL: the authentication codes. MySQL: the first byte of each login reply, and the second of 0x01. */
  const asked: number[] = [];
  const plant = (name: string, bytes: Uint8Array): void => void (bytes.length >= 4 && (secrets[`${name} ${Object.keys(secrets).length}`] = bytes));
  for (const wire of wires) {
    const [up, down] = [Buffer.concat(wire.up), Buffer.concat(wire.down)];
    if (protocol === "postgres") {
      for (let at = up.readInt32BE(0); at + 5 <= up.length; at += 1 + up.readInt32BE(at + 1)) {
        if (up[at] !== 0x70) continue;
        const body = up.subarray(at + 5, at + 1 + up.readInt32BE(at + 1));
        plant("client proof", body);
        // SCRAM: the nonce and the proof by themselves.
        for (const part of body.toString("latin1").split(",")) plant("client part", Buffer.from(part.slice(2), "latin1"));
      }
      for (let at = 0; at + 5 <= down.length; at += 1 + down.readInt32BE(at + 1)) {
        const body = down.subarray(at + 5, at + 1 + down.readInt32BE(at + 1));
        if (down[at] === 0x4b) plant("cancel key", body.subarray(4));
        if (down[at] !== 0x52) continue;
        asked.push(body.readInt32BE(0));
        plant("server challenge", body.subarray(4));
        if (body.readInt32BE(0) > 10) for (const part of body.subarray(4).toString("latin1").split(",")) plant("server part", Buffer.from(part.slice(2), "latin1"));
      }
    } else {
      // The greeting: after the version, the id, the first salt; the second behind the fixed fields.
      const version = down.indexOf(0, 5);
      plant("salt", down.subarray(version + 5, version + 13));
      plant("salt", down.subarray(version + 32, version + 44));
      let done = false;
      for (let at = 4 + down.readUIntLE(0, 3); !done && at + 4 < down.length; at += 4 + down.readUIntLE(at, 3)) {
        const first = down[at + 4]!;
        done = first === 0x00 || first === 0xff;
        asked.push(first === 0x01 && down.readUIntLE(at, 3) === 2 ? down[at + 5]! : first);
        if (first === 0xfe) plant("switch salt", down.subarray(down.indexOf(0, at + 5) + 1, at + 4 + down.readUIntLE(at, 3) - 1));
        if (first === 0x01) plant("server data", down.subarray(at + 5, at + 4 + down.readUIntLE(at, 3)));
      }
      // The response: the user ends at its zero byte, and the answer to the salt follows with its length.
      const user = up.indexOf(0, 36);
      plant("scramble", up.subarray(user + 2, user + 2 + up[user + 1]!));
      // What else the client sent before its first command, which starts at sequence 0.
      for (let at = 4 + up.readUIntLE(0, 3); at + 4 <= up.length && up[at + 3] !== 0; at += 4 + up.readUIntLE(at, 3)) plant("client data", up.subarray(at + 4, at + 4 + up.readUIntLE(at, 3)));
    }
  }
  return { secrets, asked };
}

/** Whether the server has the lines of pg_hba.logins.conf. */
async function asksForPasswords(at: NonNullable<ReturnType<typeof server>>): Promise<boolean> {
  const observer = await openObserver({ engine: "postgres", ...at.endpoint, user: at.credentials.user, database: at.credentials.database! });
  const rules = (await observer.run("select user_name[1], auth_method from pg_hba_file_rules")) as [string | null, string | null][];
  await observer.close();
  return [...HBA].every(([method, user]) => rules.some(([u, m]) => u === user && m === method));
}

const hash = (name: string, ...parts: (string | Buffer)[]): Buffer => parts.reduce((h, p) => h.update(p), createHash(name)).digest();

for (const name of Object.keys(LOGINS) as Name[]) {
  const at = server(serverVariable({ postgres: "OKDRIVER_PG", mysql: "OKDRIVER_MYSQL", mariadb: "OKDRIVER_MARIADB" }[name]));
  const missing =
    at === null
      ? "no server"
      : !installed
        ? "conformance/ is not installed"
        : name === "postgres" && !(await asksForPasswords(at))
          ? "pg_hba.conf lacks the lines of pg_hba.logins.conf"
          : null;
  if (missing !== null) {
    // A server that is named where servers are required has to be set up too.
    if (at !== null && process.env.OKDRIVER_REQUIRE_SERVERS === "1") throw new Error(`recorder: password logins on ${name} may not be skipped with OKDRIVER_REQUIRE_SERVERS=1: ${missing}`);
    describe.skip(`recorder: password logins on ${name} (see the head of this file)`, () => void test("real server", () => {}));
    continue;
  }
  const protocol = name === "postgres" ? "postgres" : "mysql";

  /** A user with that way of proving a password, and a database of its own. */
  async function account(method: Login["method"]) {
    const password = random();
    // PostgreSQL's pg_hba.conf picks the method by the user's name.
    const user = name === "postgres" ? HBA.get(HBA_METHOD[method as keyof typeof HBA_METHOD])! : `u${random()}`;
    const database = `d${random()}`;
    const admin = await openObserver({ engine: name, ...at!.endpoint, user: at!.credentials.user, database: at!.credentials.database! });
    if (name === "postgres") {
      // The name is the same every time: what a run that was cut off left behind goes first.
      for (const [left] of await admin.run(`select datname from pg_database d join pg_roles r on r.oid = d.datdba where rolname = '${user}'`)) await admin.run(`drop database "${String(left)}" with (force)`);
      await admin.run(`drop role if exists "${user}"`);
      await admin.run(`set password_encryption = '${method === "md5" ? "md5" : "scram-sha-256"}'`);
      await admin.run(`create role "${user}" login password '${password}'`);
      await admin.run(`create database "${database}" owner "${user}"`);
    } else {
      // The method by name: a series that has no longer got it fails here.
      const identified = name === "mysql" ? `with caching_sha2_password by '${password}'` : `via mysql_native_password using password('${password}')`;
      await admin.run(`create user \`${user}\`@'%' identified ${identified}`);
      await admin.run(`create database \`${database}\``);
      await admin.run(`grant all on \`${database}\`.* to \`${user}\`@'%'`);
    }
    return {
      user,
      password,
      database,
      /** MySQL: the next login of anyone proves the password in full again. */
      forget: () => admin.run("flush privileges"),
      async drop(): Promise<void> {
        if (name === "postgres") {
          await admin.run(`drop database "${database}" with (force)`);
          await admin.run(`drop role "${user}"`);
        } else {
          await admin.run(`drop database \`${database}\``);
          await admin.run(`drop user \`${user}\`@'%'`);
        }
        await admin.close();
      },
    };
  }

  const planted = () => ({ application: random(), statement: random(), parameter: random(), cell: random(), literal: random(), duplicate: random(), cast: `k${random()}`, notice: random(), column: `c${random()}` });

  describe(`recorder: password logins on ${name}`, () => {
    for (const { method, driver } of LOGINS[name]) {
      test(`${method} by ${driver}: no password, proof, salt or planted text`, async () => {
        const who = await account(method);
        const script = { driver, user: who.user, password: who.password, database: who.database, ...planted() };
        if (method === "sha2-full") await who.forget();
        // The server keeps what it needs for the short path after one login in full.
        if (method === "sha2-fast") await through(protocol, at!.endpoint, { ...script, only: "login" });
        const run = await through(protocol, at!.endpoint, script);
        await who.drop();

        const { secrets, asked } = exchange(protocol, run.wires);
        // The login was the one the test means: PostgreSQL's code, or MySQL's short or long path.
        const expected = { scram: 10, md5: 5, cleartext: 3, "sha2-full": 4, "sha2-fast": 3, native: 0 }[method];
        expect(asked.includes(expected)).toBe(true);
        expect(run.refused).toBe(name === "postgres" ? 2 : 3);
        expect(Object.keys(secrets).length >= 2).toBe(true);
        const { password, user } = who;
        const derived: Record<string, Uint8Array> = {
          "md5(password)": hash("md5", password),
          "md5(password user)": hash("md5", password, user),
          "sha1(password)": hash("sha1", password),
          "sha1(sha1(password))": hash("sha1", hash("sha1", password)),
          "sha256(password)": hash("sha256", password),
          "sha256(sha256(password))": hash("sha256", hash("sha256", password)),
        };
        const { driver: _d, ...texts } = script;
        const all = { ...texts, ...derived, ...secrets };
        const lines = run.trace.trimEnd().split("\n");
        expect(lines.filter((line) => validate(schema, JSON.parse(line) as Json).length > 0)).toEqual([]);
        expect(run.trace.includes('"lost"')).toBe(false);
        expect(leaked(run.trace, all)).toEqual([]);
        // No length in the login, the password's least of all.
        for (const line of parseTrace(run.trace).lines) if (line.m?.startsWith("Auth") || line.m === "HandshakeResponse41" || line.m === "Startup") expect([line.m, line.len]).toEqual([line.m, undefined]);
      }, 60_000);
    }

    test("with values, the values are kept and still nothing of the login", async () => {
      const { method, driver } = LOGINS[name][0]!;
      const who = await account(method);
      const script = { driver, user: who.user, password: who.password, database: who.database, ...planted() };
      if (method === "sha2-full") await who.forget();
      const run = await through(protocol, at!.endpoint, script, true);
      await who.drop();
      const { secrets } = exchange(protocol, run.wires);
      expect(run.trace.includes(script.cell)).toBe(true);
      expect(leaked(run.trace, { password: who.password, user: who.user, database: who.database, ...secrets })).toEqual([]);
    }, 60_000);

    test("a text result against a binary one: compare names the field", async () => {
      const { method, driver } = LOGINS[name].find((login) => login.method !== "sha2-full")!;
      const who = await account(method);
      const script = { driver, user: who.user, password: who.password, database: who.database, ...planted() };
      // So that both recordings log in by the same path.
      await through(protocol, at!.endpoint, { ...script, only: "login" });
      const text = await through(protocol, at!.endpoint, { ...script, only: "text" });
      const binary = await through(protocol, at!.endpoint, { ...script, only: "binary" });
      await who.drop();
      const difference = compare(text.trace, binary.trace)!;
      if (name === "postgres") expect([difference.message, difference.field, difference.a, difference.b]).toEqual(["Bind", "resultFormats.0", 0, 1]);
      else expect([difference.direction, difference.field, difference.a]).toEqual([">", "m", "ComQuery"]);
    }, 60_000);
  });
}
