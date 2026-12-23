// Checks the MySQL and MariaDB vectors against a real server. For every vector the server holds the
// value in a column of the type, and computes its own reference (CAST or HEX, as in FS-09b). The
// vector's `expect` must match that reference, its `wire` the bytes of a binary row and its
// `textWire` the bytes of a text row. An encode vector's bytes are bound as a parameter, and the
// server must then hold the value. The generated codec is never the source of an expected answer.
//
//   OKDRIVER_MYSQL_PORT=... OKDRIVER_MYSQL_PASSWORD=... bun tools/gen-codec/verify-mysql.ts mysql|mariadb
//
// Connects to 127.0.0.1 as root with the wire client of research/fs-09b. Not run in CI.
import { join } from "node:path";
import { load, REPO_ROOT } from "./index.ts";
import { fromHex, revive } from "./harness.ts";
import type { Column, Tagged, TypeEntry } from "./model.ts";

/** The parts of the FS-09b wire client used here. */
interface Definition { type: number; decimals: number; flags: number }
interface Response { kind: string; errno?: number; message?: string; columns?: Definition[]; rows?: Buffer[][] }
interface Client {
  rawRows: boolean;
  query(sql: string): Promise<Response>;
  prepare(sql: string): Promise<{ id: number; execute(): Promise<Response>; close(): Promise<void> }>;
  send(payload: Buffer, kind: "execute"): Promise<void>;
  receive(): Promise<Response[]>;
  close(): Promise<void>;
}

const engine = process.argv[2];
if (engine !== "mysql" && engine !== "mariadb") throw new Error("usage: verify-mysql.ts mysql|mariadb");
const file = load(engine);
const codec = (await import(join(REPO_ROOT, `spec/${engine}/types/generated/codec.ts`))) as unknown as { [name: string]: any };
const { connect } = (await import(join(REPO_ROOT, "research/fs-09b/wire/connect.ts"))) as { connect(options: object): Promise<Client> };
const client = await connect({ host: "127.0.0.1", port: Number(process.env.OKDRIVER_MYSQL_PORT), user: "root", password: process.env.OKDRIVER_MYSQL_PASSWORD });

const failures: string[] = [];
const counts = { binary: 0, text: 0, parameter: 0, shape: 0, refusal: 0 };

async function run(sql: string): Promise<Response> {
  const response = await client.query(sql);
  if (response.kind === "err") throw new Error(`${response.message}: ${sql}`);
  return response;
}

const FIXED: { [decode: string]: number } = { int1: 1, uint1: 1, int2: 2, uint2: 2, int4: 4, uint4: 4, int8: 8, uint8: 8, float4: 4, float8: 8 };
const INTEGERS: { [name: string]: string } = { tinyint: "TINYINT", smallint: "SMALLINT", mediumint: "MEDIUMINT", int: "INT", bigint: "BIGINT" };

/** The value of a tagged expectation or parameter as text: digits, the string, or hex for bytes. */
const plain = (value: Tagged): string => String(Object.values(value as object)[0]);
const hexOf = (text: string): string => Buffer.from(text, "utf8").toString("hex");
const isBytes = (value: Tagged): boolean => value !== null && "bytes" in value;

/** A column of the type that can hold the value. */
function columnType(type: TypeEntry, value: Tagged, decimals: number | undefined): string {
  const text = plain(value);
  const [base, unsigned] = [type.name.replace("_unsigned", ""), type.name.endsWith("_unsigned")];
  if (INTEGERS[base] !== undefined) return `${INTEGERS[base]}${unsigned ? " UNSIGNED" : ""}`;
  const fraction = decimals ?? /\.(\d+)$/.exec(text)?.[1]?.length ?? 0;
  const length = isBytes(value) ? text.length / 2 : [...text].length;
  // A member list takes no introducer. The session reads it as utf8mb4.
  const members = text === "" || text === "other" ? "'other'" : `'${text.replaceAll("'", "''")}', 'other'`;
  switch (type.name) {
    case "datetime":
      return `DATETIME(${fraction})`;
    case "timestamp":
      return `TIMESTAMP(${fraction}) NULL`;
    case "time":
      return `TIME(${fraction})`;
    case "decimal": {
      const [whole = "", part = ""] = text.replace("-", "").split(".");
      return `DECIMAL(${Math.max(1, whole.length + part.length)},${part.length})`;
    }
    case "varchar":
    case "char":
      return `${type.name.toUpperCase()}(100)`;
    case "enum":
    case "set":
      return `${type.name.toUpperCase()}(${type.name === "enum" && text === "" ? "'', " : ""}${members})`;
    case "binary":
    case "varbinary":
      return `${type.name.toUpperCase()}(${length})`;
    case "bit":
      return `BIT(${Math.max(1, length * 8)})`;
    default:
      return type.name.toUpperCase();
  }
}

function literal(type: TypeEntry, value: Tagged): string {
  const text = plain(value);
  if (isBytes(value)) return `X'${text}'`;
  if (type.name === "float" || type.name === "double") return text === "-0" ? "-0e0" : `${text}${text.includes("e") ? "" : "e0"}`;
  if (value !== null && ("number" in value || "bigint" in value)) return text;
  return `_utf8mb4 X'${hexOf(text)}'`;
}

/** What the server says the column holds, in the same terms as `plain`. */
async function reference(type: TypeEntry, value: Tagged): Promise<void> {
  const byHex = isBytes(value) || ["varchar", "char", "text", "enum", "set", "json"].includes(type.name);
  // HEX of a BIT is the hex of its number, without the leading zero bytes.
  const expression = type.name === "bit" ? "HEX(CAST(c AS BINARY))" : byHex ? "HEX(c)" : type.name === "float" ? "CAST(CAST(c AS DOUBLE) AS CHAR)" : "CAST(c AS CHAR)";
  client.rawRows = false;
  const got = String((await run(`SELECT ${expression} FROM t`)).rows![0]![0]);
  const text = plain(value);
  const want = isBytes(value) ? text : byHex ? hexOf(text) : text;
  const same =
    byHex ? got.toLowerCase() === want.toLowerCase() : value !== null && "number" in value ? Object.is(Number(got), Number(want)) : got === want;
  if (!same) failures.push(`${type.name}: the server's reference is ${byHex ? Buffer.from(got, "hex").toString(isBytes(value) ? "hex" : "utf8") : got}, the vector says ${text}`);
}

/** The length-encoded string at `o`: its value and where it ends. */
function lenenc(b: Buffer, o: number): [Buffer, number] {
  const first = b[o]!;
  const [n, start] = first < 0xfb ? [first, o + 1] : first === 0xfc ? [b.readUInt16LE(o + 1), o + 3] : [b.readUIntLE(o + 1, 3), o + 4];
  return [b.subarray(start, start + n), start + n];
}

async function textRow(): Promise<{ definition: Definition[]; row: Buffer }> {
  client.rawRows = true;
  const response = await run("SELECT * FROM t");
  return { definition: response.columns!, row: response.rows![0]![0]! };
}
async function binaryRow(sql = "SELECT * FROM t"): Promise<{ definition: Definition[]; row: Buffer }> {
  client.rawRows = true;
  const statement = await client.prepare(sql);
  const response = await statement.execute();
  await statement.close();
  return { definition: response.columns!, row: response.rows![0]![0]! };
}

async function store(type: TypeEntry, column: string, value: Tagged): Promise<void> {
  await run("DROP TABLE IF EXISTS t");
  await run(`CREATE TABLE t (c ${column}) CHARACTER SET utf8mb4`);
  await run(`INSERT INTO t VALUES (${literal(type, value)})`);
}

/** COM_STMT_EXECUTE with one parameter whose value bytes are given. */
async function bind(type: TypeEntry, wire: Buffer): Promise<string | undefined> {
  const statement = await client.prepare("INSERT INTO t VALUES (?)");
  const head = Buffer.alloc(14);
  head[0] = 0x17;
  head.writeUInt32LE(statement.id, 1);
  head.writeUInt32LE(1, 6);
  head[11] = 1;
  head[12] = type.parameterTypeId ?? (type.typeId as number);
  head[13] = type.name.endsWith("_unsigned") ? 0x80 : 0;
  await client.send(Buffer.concat([head, wire]), "execute");
  const error = (await client.receive()).find((r) => r.kind === "err");
  await statement.close();
  return error === undefined ? undefined : `${error.errno} ${error.message}`;
}

function check(label: string, expected: string, got: Buffer): void {
  if (got.toString("hex") !== expected) failures.push(`${label}: the server sends ${got.toString("hex")}, the vector says ${expected}`);
}

await run("CREATE DATABASE IF NOT EXISTS okverify");
await run("USE okverify");
await run("SET NAMES utf8mb4");
await run("SET time_zone = '+00:00'");
await run("SET sql_mode = ''");
const version = String((await run("SELECT VERSION()")).rows![0]![0]);

for (const type of file.types) {
  for (const vector of type.vectors) {
    const label = `${type.name} ${vector.name}`;
    const expect = vector.expect;
    if (expect !== null && "error" in expect) {
      // The one refused result a server can produce: a DECIMAL under a UTF-16 result set.
      // A computed DECIMAL: MySQL converts it to the result character set, a stored one not (FS-09b).
      await run("SET character_set_results = utf16");
      check(`${label} (binary)`, vector.wire!, lenenc((await binaryRow("SELECT CAST(12 AS DECIMAL(2,0))")).row, 2)[0]);
      await run("SET character_set_results = utf8mb4");
      counts.binary++;
      continue;
    }
    try {
      await store(type, columnType(type, expect, vector.decimals), expect);
      await reference(type, expect);
      const binary = await binaryRow();
      const definition = binary.definition[0]!;
      if (definition.type !== type.typeId) failures.push(`${label}: the column type code is ${definition.type}, the type file says ${type.typeId}`);
      if (vector.decimals !== undefined && definition.decimals !== vector.decimals) failures.push(`${label}: the column has ${definition.decimals} decimals`);
      const bytes = FIXED[type.decode!] !== undefined ? binary.row.subarray(2) : lenenc(binary.row, 2)[0];
      check(`${label} (binary)`, vector.wire!, bytes);
      counts.binary++;
      if (type.requiresBinaryProtocol !== true) {
        const text = lenenc((await textRow()).row, 0)[0];
        check(`${label} (text)`, vector.textWire ?? vector.wire!, text);
        counts.text++;
      }
    } catch (error) {
      failures.push(`${label}: ${(error as Error).message}`);
    }
  }
  for (const vector of type.encodeVectors ?? []) {
    if (vector.error !== undefined) {
      counts.refusal++;
      continue;
    }
    const label = `${type.name} parameter ${vector.name}`;
    try {
      await run("DROP TABLE IF EXISTS t");
      await run(`CREATE TABLE t (c ${columnType(type, vector.value, undefined)}) CHARACTER SET utf8mb4`);
      const error = await bind(type, Buffer.from(vector.wire!, "hex"));
      if (error !== undefined) failures.push(`${label}: ${error}`);
      else await reference(type, vector.value);
      counts.parameter++;
    } catch (error) {
      failures.push(`${label}: ${(error as Error).message}`);
    }
  }
}

// Whole rows: each shape's decoders on the rows the server really sends.
for (const shape of file.shapes) {
  const pick = (column: Column): { type: TypeEntry; value: Tagged; expect: Tagged } => {
    const type = file.types.find((t) => t.name === column.type)!;
    for (const vector of type.vectors) {
      const expect = column.optIn === undefined ? vector.expect : vector.optIn?.[column.optIn];
      if (expect === null || expect === undefined || "error" in expect) continue;
      if (column.decimals === undefined || column.decimals === vector.decimals) return { type, value: vector.expect, expect };
    }
    throw new Error(`no vector for ${column.name}`);
  };
  const cells = shape.columns.map(pick);
  const names = shape.columns.map((c) => `\`${c.name}\``);
  await run("DROP TABLE IF EXISTS t");
  await run(`CREATE TABLE t (${cells.map((c, i) => `${names[i]} ${columnType(c.type, c.value, shape.columns[i]!.decimals)}`).join(", ")}) CHARACTER SET utf8mb4`);
  await run(`INSERT INTO t VALUES (${cells.map((c) => literal(c.type, c.value)).join(", ")})`);
  const want = Object.fromEntries(shape.columns.map((c, i) => [c.name, revive(cells[i]!.expect)]));
  const id = shape.name.replaceAll("-", "_");
  const rows = [["decode", await binaryRow()], ...(codec[`text_${id}`] === undefined ? [] : [["text", await textRow()]])] as [string, { row: Buffer }][];
  for (const [prefix, { row }] of rows) {
    const got = codec[`${prefix}_${id}`](row, 0, row.length);
    if (!Bun.deepEquals(got, want, true)) failures.push(`shape ${shape.name} (${prefix}): ${Bun.inspect(got)}`);
    counts.shape++;
  }
}

await run("DROP DATABASE okverify");
await client.close();
console.log(`${version}: ${counts.binary} binary, ${counts.text} text, ${counts.parameter} parameter vectors and ${counts.shape} shape rows checked; ${counts.refusal} refusals not sent; ${failures.length} failures`);
for (const failure of failures) console.log(failure);
process.exit(failures.length === 0 ? 0 : 1);
