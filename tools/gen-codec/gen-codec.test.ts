import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as mysql from "../../spec/mysql/types/generated/codec.ts";
import * as mariadb from "../../spec/mariadb/types/generated/codec.ts";
import * as postgres from "../../spec/postgres/types/generated/codec.ts";
import * as sqlite from "../../spec/sqlite/types/generated/codec.ts";
import type { Json } from "../schema/validate.ts";
import { checkTypes } from "./check.ts";
import { hasTextRows, jit } from "./generate.ts";
import { fromHex, random, revive, wireRow } from "./harness.ts";
import { generateAll, load, readJson, REPO_ROOT, typePath } from "./index.ts";
import { ENGINES, type Column, type Engine, type TypeFile } from "./model.ts";

const MODULES = { postgres, mysql, mariadb, sqlite };

describe("generated files", () => {
  const files = generateAll();
  test("are what the generator writes", () => {
    for (const [path, content] of Object.entries(files)) expect(readFileSync(join(REPO_ROOT, path), "utf8"), path).toBe(content);
  });
  test("are the only files in the generated folders", () => {
    for (const engine of ENGINES) {
      const dir = `spec/${engine}/types/generated`;
      expect(readdirSync(join(REPO_ROOT, dir)).map((f) => `${dir}/${f}`).sort()).toEqual(Object.keys(files).filter((p) => p.startsWith(`${dir}/`)).sort());
    }
  });
});

describe("type file checks", () => {
  const schema = readJson("spec/type-contract.schema.json");
  const planted = (change: (file: any) => void): string[] => {
    const file = structuredClone(readJson(typePath("postgres"))) as any;
    change(file);
    return checkTypes(schema, file as Json, REPO_ROOT).map((i) => i.reason);
  };
  test.each([
    ["an unknown field", "unknown-property", (f: any) => (f.extra = 1)],
    ["a type named twice", "duplicate-name", (f: any) => f.types.push(f.types[0])],
    ["a column of an unknown type", "unknown-type", (f: any) => (f.shapes[0].columns[0].type = "nope")],
    ["an unknown opt-in", "unknown-opt-in", (f: any) => (f.shapes[0].columns[0].optIn = "number")],
    ["a source that does not exist", "missing-source", (f: any) => (f.rules[0].sources = ["research/none.md"])],
    ["a vector without bytes", "missing-vector-input", (f: any) => delete f.types[0].vectors[0].wire],
    ["a binary array of text", "kind-mismatch", (f: any) => (f.types.find((t: any) => t.name === "int4[]").format = "text")],
  ])("reports %s", (_, reason, change) => {
    expect(planted(change)).toContain(reason);
  });
});

describe("decided rules", () => {
  const names = (file: TypeFile, format: string): string[] => file.types.filter((t) => t.format === format).map((t) => t.name);

  test("PostgreSQL binary list, with its arrays and ranges (FS-09, FS-21)", () => {
    const scalars = ["int4", "int8", "float8", "date", "timestamp", "timestamptz", "timetz", "interval", "bytea"];
    const ranges = ["int4range", "int8range", "daterange", "tsrange", "tstzrange"];
    expect(names(load("postgres"), "binary").sort()).toEqual([...scalars, ...scalars.map((s) => `${s}[]`), ...ranges].sort());
    expect(names(load("postgres"), "text").sort()).toEqual(["numeric", "text"]);
  });

  test.each(["mysql", "mariadb"] as const)("%s binary list and session pins (FS-09b)", (engine) => {
    const file = load(engine);
    const integers = ["tinyint", "smallint", "mediumint", "int", "bigint"].flatMap((n) => [n, `${n}_unsigned`]);
    expect(names(file, "binary").sort()).toEqual([...integers, "float", "double", "year", "date", "datetime", "time", "timestamp"].sort());
    expect(file.types.find((t) => t.name === "float")?.requiresBinaryProtocol).toBe(true);
    expect(file.session.map((s) => `${s.setting}=${s.value} ${s.task}`)).toEqual(["character_set_results=utf8mb4 P2-T10", "time_zone=+00:00 P2-T10"]);
  });

  test("every engine has the 2^51 to 2^53 boundary samples (WR-05)", () => {
    const wanted = [2n ** 51n - 1n, 2n ** 51n, 2n ** 52n + 1n, 2n ** 53n - 1n, 2n ** 53n, 2n ** 53n + 1n].map(String);
    for (const [engine, type] of [["postgres", "int8"], ["mysql", "bigint"], ["mariadb", "bigint"], ["sqlite", "bigint"], ["sqlite", "integer"]] as const) {
      const vectors = load(engine).types.find((t) => t.name === type)!.vectors;
      expect(vectors.map((v) => String(revive((engine === "sqlite" ? v.input : v.expect) as any)))).toEqual(expect.arrayContaining(wanted));
    }
  });
});

describe("composed parameters", () => {
  const written = (encode: (v: unknown, out: Uint8Array, at: number) => number, v: unknown): string => {
    const out = new Uint8Array(4096);
    return new TextDecoder().decode(out.subarray(0, encode(v, out, 0)));
  };
  const range = { empty: false, lower: 1, upper: 5, lowerInclusive: true, upperInclusive: false };

  test("an element or bound longer than the scratch buffer is written whole", () => {
    const bytes = new Uint8Array(5000).fill(0xab);
    const out = new Uint8Array(20000);
    const end = postgres.encoders["bytea[]"]([bytes], out, 0);
    expect(new TextDecoder().decode(out.subarray(0, end))).toBe(`{"\\\\x${"ab".repeat(5000)}"}`);
  });

  test("an array or a range that cannot be written writes nothing", () => {
    const out = new Uint8Array(64).fill(0xaa);
    let deep: unknown = 1;
    for (let i = 0; i < 7; i++) deep = [deep];
    const cyclic: unknown[] = [];
    cyclic.push(cyclic);
    for (const value of [[1, "2"], [1, , 3], [[1], 2], deep, cyclic]) expect(() => postgres.encoders["int4[]"](value, out, 0)).toThrow(postgres.CodecError);
    expect(() => postgres.encoders.int4range({ ...range, upper: "5" }, out, 0)).toThrow(postgres.CodecError);
    expect(out.every((b) => b === 0xaa)).toBe(true);
  });

  test("six dimensions are written", () => {
    let six: unknown = 1;
    for (let i = 0; i < 6; i++) six = [six];
    expect(written(postgres.encoders["int4[]"], six)).toBe('{{{{{{"1"}}}}}}');
    expect(written(postgres.encoders.int4range, range)).toBe('["1","5")');
  });
});

describe("JIT and AOT give the same rows", () => {
  test.each(ENGINES)("%s", (engine: Engine) => {
    const file = load(engine);
    const module = MODULES[engine] as unknown as { [name: string]: (...args: unknown[]) => unknown };
    for (const shape of file.shapes) {
      for (const raw of [false, true]) {
        const aot = module[`${raw ? "raw" : "decode"}_${shape.name.replaceAll("-", "_")}`]!;
        const built = jit(file, shape.columns, module, raw);
        const args = rowsOf(file, shape.columns);
        expect(args.length).toBeGreaterThan(1);
        for (const row of args) expect(built(...row)).toStrictEqual(aot(...row));
        if (!hasTextRows(file, shape.columns)) {
          expect(module[`${raw ? "raw_text" : "text"}_${shape.name.replaceAll("-", "_")}`]).toBeUndefined();
          continue;
        }
        const textAot = module[`${raw ? "raw_text" : "text"}_${shape.name.replaceAll("-", "_")}`]!;
        const textBuilt = jit(file, shape.columns, module, raw, true);
        for (const row of rowsOf(file, shape.columns, true)) expect(textBuilt(...row)).toStrictEqual(textAot(...row));
      }
    }
  });
});

/** A row per vector index, and one row of NULLs. */
function rowsOf(file: TypeFile, columns: Column[], textRow = false): unknown[][] {
  const WIDE = ["tinyint", "smallint", "mediumint", "int", "bigint", "float", "double", "year"];
  const rows: unknown[][] = [];
  for (let index = -1; index < 4; index++) {
    const cells = columns.map((column) => {
      if (index < 0) return null;
      const type = file.types.find((t) => t.name === column.type)!;
      const ok = type.vectors.filter((v) => {
        const expected = column.optIn === undefined ? v.expect : v.optIn?.[column.optIn];
        return expected !== undefined && !(expected !== null && "error" in expected) && (column.decimals === undefined || v.decimals === column.decimals) && (file.engine !== "sqlite" || v.input !== null);
      });
      return ok[index % ok.length]!;
    });
    if (file.engine === "sqlite") rows.push([cells.map((c) => (c === null ? null : revive(c.input as any)))]);
    else {
      const fixed = columns.map((c) => WIDE.includes(c.type.replace("_unsigned", "")) && file.engine !== "postgres");
      const bytes = wireRow(textRow ? "mysql-text" : file.engine, cells.map((c) => (c === null ? null : fromHex((textRow ? c.textWire : undefined) ?? c.wire!))), fixed);
      rows.push([bytes, 0, bytes.length]);
    }
  }
  return rows;
}

// Random values against references the codecs do not use: Buffer, Date and BigInt.
describe("property tests", () => {
  const next = random(1234);
  const bytes = (n: number): Buffer => Buffer.from(Array.from({ length: n }, () => next(256)));
  const rounds = 500;

  test("PostgreSQL int4, int8 and float8", () => {
    for (let i = 0; i < rounds; i++) {
      const b = bytes(8);
      expect(postgres.d_int4(b, 0, 4)).toBe(b.readInt32BE(0));
      expect(postgres.d_int8(b, 0, 8)).toBe(b.readBigInt64BE(0));
      expect(postgres.d_float8(b, 0, 8)).toBe(b.readDoubleBE(0));
      const out = new Uint8Array(32);
      const value = b.readBigInt64BE(0);
      expect(BigInt(Buffer.from(out.subarray(0, postgres.e_int8(value, out, 0))).toString())).toBe(value);
    }
  });

  test("PostgreSQL date, timestamp and timestamptz against Date", () => {
    const epoch = Date.UTC(2000, 0, 1);
    for (let i = 0; i < rounds; i++) {
      // Years 1 to 9999.
      const days = next(3_652_059) - 730_119;
      const date = Buffer.alloc(4);
      date.writeInt32BE(days);
      expect(postgres.d_date(date, 0, 4)).toBe(new Date(epoch + days * 86_400_000).toISOString().slice(0, 10));
      const micros = BigInt(days) * 86_400_000_000n + BigInt(next(86_400)) * 1_000_000n + BigInt(next(1_000_000));
      const stamp = Buffer.alloc(8);
      stamp.writeBigInt64BE(micros);
      const fraction = ((micros % 1_000_000n) + 1_000_000n) % 1_000_000n;
      const seconds = new Date(epoch + Number((micros - fraction) / 1000n)).toISOString().slice(0, 19).replace("T", " ");
      const tail = fraction === 0n ? "" : `.${String(fraction).padStart(6, "0").replace(/0+$/, "")}`;
      expect(postgres.d_timestamp(stamp, 0, 8)).toBe(`${seconds}${tail}`);
      expect(postgres.d_timestamptz(stamp, 0, 8)).toBe(`${seconds}${tail}+00`);
    }
  });

  test("text and bytea parameters", () => {
    for (let i = 0; i < rounds; i++) {
      const points = Array.from({ length: next(20) }, () => 1 + next([0x7f, 0x800, 0xd7ff, 0x10ffff][next(4)]!));
      const value = String.fromCodePoint(...points.filter((p) => p < 0xd800 || p > 0xdfff));
      const out = new Uint8Array(200).fill(0xaa);
      const end = postgres.e_text(value, out, 0);
      expect(Buffer.from(out.subarray(0, end))).toEqual(Buffer.from(value, "utf8"));
      expect(out.subarray(end).every((b) => b === 0xaa)).toBe(true);
      expect(postgres.d_text(out, 0, end)).toBe(value);
      const raw = bytes(next(20));
      const hex = new Uint8Array(64);
      expect(Buffer.from(hex.subarray(0, postgres.e_bytea(raw, hex, 0))).toString()).toBe(`\\x${raw.toString("hex")}`);
    }
  });

  test.each([["mysql", mysql], ["mariadb", mariadb]] as const)("%s integers, double, temporals and lengths", (_, m) => {
    for (let i = 0; i < rounds; i++) {
      const b = bytes(8);
      expect(m.d_int(b, 0, 4)).toBe(b.readInt32LE(0));
      expect(m.d_smallint_unsigned(b, 0, 2)).toBe(b.readUInt16LE(0));
      expect(m.d_bigint(b, 0, 8)).toBe(b.readBigInt64LE(0));
      expect(m.d_bigint_unsigned(b, 0, 8)).toBe(b.readBigUInt64LE(0));
      const out = new Uint8Array(1024);
      m.e_bigint(b.readBigInt64LE(0), out, 0);
      expect(Buffer.from(out.subarray(0, 8)).toString("hex")).toBe(b.toString("hex"));

      const two = (n: number): string => String(n).padStart(2, "0");
      const stamp = `${String(next(10_000)).padStart(4, "0")}-${two(1 + next(12))}-${two(1 + next(28))} ${two(next(24))}:${two(next(60))}:${two(next(60))}.${String(next(1_000_000)).padStart(6, "0")}`;
      expect(m.d_datetime(out, 1, m.e_datetime(stamp, out, 0), 6)).toBe(stamp);
      const time = `${next(2) ? "-" : ""}${two(next(839))}:${two(next(60))}:${two(next(60))}.${String(next(1_000_000)).padStart(6, "0")}`;
      expect(m.d_time(out, 1, m.e_time(time, out, 0), 6)).toBe(time);

      const value = "x".repeat(next(600));
      const end = m.e_varchar(value, out, 0);
      const n = m.lenenc(out, 0, end);
      expect([n, m.valueStart() + n]).toEqual([value.length, end]);
    }
  });

  test.each([["mysql", mysql], ["mariadb", mariadb]] as const)("%s text integers and doubles", (_, m) => {
    for (let i = 0; i < rounds; i++) {
      const b = bytes(8);
      for (const [decode, value] of [
        [m.t_int, b.readInt32LE(0)],
        [m.t_int_unsigned, b.readUInt32LE(0)],
        [m.t_bigint, b.readBigInt64LE(0)],
        [m.t_bigint_unsigned, b.readBigUInt64LE(0)],
      ] as const) {
        const text = Buffer.from(String(value));
        expect(decode(text, 0, text.length)).toBe(value as never);
      }
      const double = b.readDoubleLE(0);
      if (Number.isFinite(double)) {
        const text = Buffer.from(String(double).replace("e+", "e"));
        expect(m.t_double(text, 0, text.length)).toBe(double);
      }
    }
    for (const [decode, text] of [[m.t_tinyint, "128"], [m.t_int_unsigned, "-1"], [m.t_bigint, "9223372036854775808"], [m.t_int, "1.0"], [m.t_double, "nan"], [m.t_date, "2024-1-1"]] as const) {
      const raw = Buffer.from(text);
      expect(() => decode(raw, 0, raw.length), text).toThrow(m.CodecError);
    }
  });

  test("SQLite integers through bun:sqlite (ADR 046, WR-05)", () => {
    const db = new Database(":memory:", { safeIntegers: true });
    try {
      db.run("CREATE TABLE t (i INTEGER)");
      const edges = [2n ** 51n - 1n, 2n ** 51n, 2n ** 52n + 1n, 2n ** 53n - 1n, -(2n ** 53n - 1n), 2n ** 53n + 1n, 2n ** 63n - 1n, -(2n ** 63n)];
      for (const edge of edges) {
        const safe = edge <= 9007199254740991n && edge >= -9007199254740991n;
        // A safe integer is bound both as a number and as a bigint.
        for (const bound of safe ? [edge, Number(edge)] : [edge]) {
          db.run("DELETE FROM t");
          db.query("INSERT INTO t VALUES (?)").run(sqlite.e_integer(bound) as number | bigint);
          const row = db.query("SELECT i, typeof(i) AS kind, CAST(i AS TEXT) AS printed FROM t").get() as { i: unknown; kind: string; printed: string };
          expect([row.kind, row.printed]).toEqual(["integer", String(edge)]);
          expect(sqlite.d_bigint(row.i)).toBe(edge);
          if (safe) expect(sqlite.d_integer(row.i)).toBe(Number(edge));
          else expect(() => sqlite.d_integer(row.i)).toThrow(sqlite.CodecError);
        }
      }
    } finally {
      db.close();
    }
  });
});
