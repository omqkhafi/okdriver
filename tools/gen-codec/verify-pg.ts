// Checks the PostgreSQL vectors against a real server: the server's own send functions give the
// wire bytes of each `sql` literal, under several settings that change its text output.
//
//   PGHOST=... PGPORT=... PGUSER=... bun tools/gen-codec/verify-pg.ts [--write]
//
// `--write` fills the wire bytes of the type file from the server. Needs `psql`; not run in CI.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { load, REPO_ROOT, typePath } from "./index.ts";
import type { TypeEntry } from "./model.ts";

const SETTINGS = [
  "SET datestyle = 'ISO, MDY'; SET intervalstyle = 'postgres'; SET timezone = 'UTC'; SET bytea_output = 'hex'",
  "SET datestyle = 'SQL, DMY'; SET intervalstyle = 'sql_standard'; SET timezone = 'Asia/Kathmandu'; SET bytea_output = 'escape'",
  "SET datestyle = 'German'; SET intervalstyle = 'iso_8601'; SET timezone = 'America/New_York'",
];

function psql(settings: string, query: string): string {
  const run = Bun.spawnSync(["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-c", settings, "-c", query], { env: { ...process.env, PGCLIENTENCODING: "UTF8" } });
  if (run.exitCode !== 0) throw new Error(`${query}\n${run.stderr.toString()}`);
  return run.stdout.toString().replace(/\n$/, "");
}

const literal = (text: string): string => `'${text.replaceAll("'", "''")}'`;

function send(type: TypeEntry, expression: string): string {
  if (type.format === "text") return `convert_to((${expression})::text, 'UTF8')`;
  if (type.kind === "array") return `array_send(${expression})`;
  if (type.kind === "range") return `range_send(${expression})`;
  // The server names its send functions two ways: int4send, date_send.
  return `${["int4", "int8", "float8", "bytea"].includes(type.name) ? `${type.name}send` : `${type.name}_send`}(${expression})`;
}

const write = process.argv.includes("--write");
const file = load("postgres");
const failures: string[] = [];
let checked = 0;
for (const type of file.types) {
  for (const vector of type.vectors) {
    if (vector.sql === undefined) continue;
    const query = `SELECT encode(${send(type, vector.sql)}, 'hex')`;
    const wires = SETTINGS.map((settings) => psql(settings, query));
    if (new Set(wires).size !== 1 && type.format === "binary") failures.push(`${type.name} ${vector.name}: the bytes change with the settings`);
    if (write) vector.wire = wires[0] as string;
    else if (vector.wire !== wires[0]) failures.push(`${type.name} ${vector.name}: server sends ${wires[0]}`);
    // A string result is also the server's own ISO text under UTC.
    const expected = vector.expect?.string;
    if (typeof expected === "string" && type.kind === "scalar" && type.name !== "bytea") {
      const text = psql(SETTINGS[0] as string, `SELECT (${vector.sql})::text`);
      if (text !== expected) failures.push(`${type.name} ${vector.name}: server text is ${text}`);
    }
    checked++;
  }
  // What the encoder writes must be read by the server as the value, under every setting.
  for (const vector of type.encodeVectors ?? []) {
    if (vector.error !== undefined) continue;
    const { encoders } = await import("../../spec/postgres/types/generated/codec.ts").catch(() => ({ encoders: undefined }));
    if (encoders === undefined) break;
    const { revive } = await import("./harness.ts");
    const out = new Uint8Array(4096);
    const encode = encoders[type.name as keyof typeof encoders] as (v: unknown, out: Uint8Array, at: number) => number;
    const sent = new TextDecoder().decode(out.subarray(0, encode(revive(vector.value), out, 0)));
    const wire = Buffer.from(sent).toString("hex");
    if (write) vector.wire = wire;
    else if (vector.wire !== wire) failures.push(`${type.name} ${vector.name}: the encoder writes ${sent}`);
    const query = `SELECT encode(${send(type, `${literal(sent)}::${type.name}`)}, 'hex')`;
    const read = SETTINGS.map((settings) => psql(settings, query));
    if (new Set(read).size !== 1) failures.push(`${type.name} ${vector.name}: the server reads ${sent} differently under other settings`);
    // Where a decode vector has the same value, the server must read the literal as its `sql`.
    const sql = type.vectors.find((v) => JSON.stringify(v.expect) === JSON.stringify(vector.value))?.sql;
    if (sql !== undefined && read[0] !== psql(SETTINGS[0] as string, `SELECT encode(${send(type, sql)}, 'hex')`)) failures.push(`${type.name} ${vector.name}: the server does not read ${sent} as ${sql}`);
    else if (sql === undefined && type.kind !== "scalar") failures.push(`${type.name} ${vector.name}: no server value to compare with`);
    checked++;
  }
}
if (write) writeFileSync(join(REPO_ROOT, typePath("postgres")), `${JSON.stringify(file, null, 2)}\n`);
console.log(`${psql("SELECT 1", "SHOW server_version").split("\n").at(-1)}: ${checked} vectors checked, ${failures.length} failures`);
for (const failure of failures) console.log(failure);
process.exit(failures.length === 0 ? 0 : 1);
