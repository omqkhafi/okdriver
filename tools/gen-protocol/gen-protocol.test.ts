// The tables, and what the generator makes of them (ADR 070).
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { checkSchema, type Json } from "../schema/validate.ts";
import { readJson } from "../schema/meta.ts";
import { check, SCHEMA_PATH } from "./check.ts";
import { generate } from "./generate.ts";
import { select, type Table } from "./model.ts";
import { MYSQL_BACKEND, OUTPUTS, POSTGRES_BACKEND } from "./targets.ts";

const root = new URL("../../", import.meta.url).pathname;
const text = (path: string): string => readFileSync(root + path, "utf8");
const tables = readdirSync(`${root}spec/protocol`).filter((f) => f.endsWith(".json") && !f.endsWith(".schema.json")).sort();
const postgres = text("spec/protocol/postgres.json");

describe("tables", () => {
  test("the schema is in the supported subset and every table passes", () => {
    expect(checkSchema(readJson(SCHEMA_PATH))).toEqual([]);
    expect(tables).toEqual(["mysql-family.json", "postgres.json"]);
    for (const file of tables) expect(check(JSON.parse(text(`spec/protocol/${file}`)) as Json)).toEqual([]);
  });

  test("planted faults fail with a named reason", () => {
    type Mutable = { messages: { name: string; tag: string | null; fields: Record<string, unknown>[] }[] };
    const planted = (change: (t: Mutable, message: (name: string) => Mutable["messages"][number]) => void): string => {
      const copy = JSON.parse(postgres) as Mutable;
      change(copy, (name) => copy.messages.find((m) => m.name === name)!);
      return check(copy as unknown as Json).join("\n");
    };
    expect(planted((_, m) => (m("DataRow").tag = "T"))).toContain("duplicate-tag");
    expect(planted((t) => t.messages.push(t.messages[0]!))).toContain("duplicate-message");
    expect(planted((_, m) => (m("DataRow").fields[1]!.count = "rows"))).toContain("bad-count");
    expect(planted((_, m) => delete m("DataRow").fields[1]!.of)).toContain("bad-of");
    expect(planted((_, m) => m("CommandComplete").fields.unshift({ name: "rest", type: "bytes" }))).toContain("open-bytes");
    expect(planted((_, m) => (m("ReadyForQuery").fields[0]!.type = "u64"))).toContain("enum-mismatch");
    expect(planted((_, m) => Object.assign(m("CommandComplete"), { closed: true }))).toContain("bad-closed");
    for (const bound of [{ min: 1 }, { max: 1 }, { spans: true }, { same: "context:x" }]) expect(planted((_, m) => Object.assign(m("CommandComplete").fields[0]!, bound))).toContain("bad-bound");
    expect(planted((_, m) => (m("ReadyForQuery").fields[0]!.since = "9.9"))).toContain("unknown-version");
  });

  test("versions and engine forks are resolved by selection", () => {
    const fields = (file: string, engine: string, version: string, message: string): string[] =>
      select(JSON.parse(text(`spec/protocol/${file}`)) as Table, { engine, version }).find((m) => m.name === message)!.fields.map((f) => `${f.name}:${f.type}:${f.size ?? ""}`);
    expect(fields("postgres.json", "postgres", "3.0", "BackendKeyData")).toEqual(["pid:i32:", "secret:i32:"]);
    expect(fields("postgres.json", "postgres", "3.2", "BackendKeyData")).toEqual(["pid:i32:", "secretKey:bytes:"]);
    expect(fields("mysql-family.json", "mysql", "10", "Greeting")).toContain("reserved:bytes:10");
    expect(fields("mysql-family.json", "mariadb", "10", "Greeting")).toContain("extendedCapabilities:u32:");
    expect(fields("mysql-family.json", "mysql", "10", "Greeting")).not.toContain("extendedCapabilities:u32:");
  });
});

describe("generator", () => {
  test("the committed files are what the generator writes", () => {
    for (const { target, file } of OUTPUTS) expect(text(file)).toBe(generate(text(target.table), target));
  });

  const once = (): string => OUTPUTS.map(({ target }) => generate(text(target.table), target)).join("");
  /** The bytes another process writes, from another directory, time zone and locale. */
  const elsewhere = (env: { [name: string]: string }): string => {
    const script = `import { readFileSync } from "node:fs"; import { generate } from "${root}tools/gen-protocol/generate.ts"; import { OUTPUTS } from "${root}tools/gen-protocol/targets.ts"; for (const { target } of OUTPUTS) process.stdout.write(generate(readFileSync("${root}" + target.table, "utf8"), target));`;
    const run = Bun.spawnSync([process.execPath, "-e", script], { cwd: tmpdir(), env });
    expect(run.exitCode, run.stderr.toString()).toBe(0);
    return run.stdout.toString();
  };

  test("same bytes in another process and environment", () => {
    expect(elsewhere({ TZ: "Pacific/Kiritimati", LANG: "tr_TR.UTF-8", LC_ALL: "tr_TR.UTF-8" })).toBe(once());
    expect(elsewhere({ TZ: "UTC", LANG: "C" })).toBe(once());
  });

  test("a planted clock and random number are seen", () => {
    const planted = (): string => generate(postgres, POSTGRES_BACKEND, "nondeterministic");
    expect(planted()).not.toBe(planted());
  });

  test("the generator reads no clock, random number, environment or directory", () => {
    for (const file of ["generate.ts", "model.ts"]) {
      // The planted stamp is the one place that may.
      const source = text(`tools/gen-protocol/${file}`).replace(/^.*plant === "nondeterministic".*$/m, "");
      expect(source).not.toMatch(/\bDate\b|Math\.random|performance\.|process\.|Bun\.|readdir|localeCompare|toLocale|crypto\.random/);
    }
  });

  test("another version gives another reader, and what cannot be read is refused", () => {
    const consume = { BackendKeyData: ["pid", "secretKey"] };
    expect(generate(postgres, { ...POSTGRES_BACKEND, version: "3.2", consume, cached: [], guarded: [] })).toContain("const secretKeyEnd = e;");
    expect(() => generate(postgres, { ...POSTGRES_BACKEND, consume })).toThrow("no field secretKey");
    expect(() => generate(postgres, { ...POSTGRES_BACKEND, consume: { Nope: [] } })).toThrow("unknown message");
    // A conditional field is read behind its test.
    expect(generate(postgres, { ...POSTGRES_BACKEND, consume: { Authentication: ["data"] }, cached: [], guarded: [] })).toContain("if (code === 8 || code === 11 || code === 12) {");
    const mysql = text("spec/protocol/mysql-family.json");
    // A capability the generator was not told about, and no flags in the message itself.
    const { capabilities: _, ...untold } = MYSQL_BACKEND;
    expect(() => generate(mysql, { ...untold, consume: { Ok: ["status"] } })).toThrow("cannot be resolved");
    // One the client does not have: the field is never there.
    expect(generate(mysql, { ...MYSQL_BACKEND, capabilities: 0, consume: { Ok: ["status", "info"] } })).toContain("this.onOk(b, infoStart, infoEnd)");
    expect(() => generate(mysql.replace('"framing": "int24-sequence"', '"framing": "tagged-int32"'), MYSQL_BACKEND)).toThrow("no emitter");
  });
});
