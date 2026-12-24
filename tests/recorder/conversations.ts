// Scripted conversations, built byte by byte from the protocol documentation, with a secret of its own in
// every place where one can stand.
import { random } from "./search.ts";
import type { Recorder, Tap } from "../../src/verify/recorder/index.ts";

export type Bytes = Uint8Array;
/** One write of the client (`>`), or one chunk from the server (`<`). */
export type Turn = readonly [from: ">" | "<", bytes: Bytes];

const encoder = new TextEncoder();
export const concat = (...parts: (Bytes | number[] | string)[]): Bytes => {
  const all = parts.map((p) => (typeof p === "string" ? encoder.encode(p) : Uint8Array.from(p)));
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const be32 = (v: number): number[] => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const be16 = (v: number): number[] => [(v >>> 8) & 255, v & 255];
const le = (v: number, n: number): number[] => Array.from({ length: n }, (_, i) => Math.floor(v / 256 ** i) & 255);
const z = (s: string): Bytes => concat(s, [0]);

/** A typed PostgreSQL message. */
export const pg = (type: string, ...body: (Bytes | number[] | string)[]): Bytes => {
  const b = concat(...body);
  return concat(type, be32(b.length + 4), b);
};
export const pgStartup = (params: Record<string, string>): Bytes => {
  const body = concat(be32(196608), ...Object.entries(params).flatMap(([k, v]) => [z(k), z(v)]), [0]);
  return concat(be32(body.length + 4), body);
};
const pgColumns = (...names: string[]): Bytes => pg("T", be16(names.length), ...names.flatMap((name) => [z(name), concat(be32(0), be16(0), be32(25), be16(-1), be32(-1), be16(0))]));
const pgCells = (type: string, ...values: (string | Bytes | null)[]): (Bytes | number[])[] => [be16(values.length), ...values.flatMap((v) => (v === null ? [be32(-1)] : [be32(concat(v).length), concat(v)]))];
export const pgError = (type: "E" | "N", code: string, message: string, detail: string): Bytes => pg(type, "S", z("ERROR"), "V", z("ERROR"), "C", z(code), "M", z(message), "D", z(detail), [0]);

/** A MySQL-protocol packet. */
export const my = (sequence: number, ...body: (Bytes | number[] | string)[]): Bytes => {
  const b = concat(...body);
  return concat(le(b.length, 3), [sequence], b);
};
const lenenc = (s: string | Bytes): Bytes => concat([concat(s).length], s);

export interface Planted {
  /** Never in a trace, with any option. */
  readonly credentials: Record<string, string | Uint8Array>;
  /** In a trace only with `values`. */
  readonly values: Record<string, string>;
  /** Never in a trace: server text and names. */
  readonly others: Record<string, string>;
  readonly turns: readonly Turn[];
}

export function postgresConversation(): Planted {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const secret = crypto.getRandomValues(new Uint8Array(16));
  const credentials = { password: random(), proof: random(44), verifier: random(44), nonce: random(), salt, cancelKey: secret };
  const values = { parameter: random(), cell: random(), literal: random() };
  const others = { user: random(), database: random(), application: random(), column: random(), statement: random(), portal: random(), errorMessage: random(), errorDetail: random(), notice: random(), channel: random(), payload: random(), setting: random(), tag: random().toUpperCase(), unknown: random(), copyFail: random() };
  const pid = 4_000_123;
  const turns: Turn[] = [
    [">", pgStartup({ user: others.user, database: others.database, application_name: others.application, client_encoding: "UTF8" })],
    ["<", pg("R", be32(10), z("SCRAM-SHA-256"), [0])],
    [">", pg("p", z("SCRAM-SHA-256"), be32(30), `n,,n=,r=${credentials.nonce}`)],
    ["<", pg("R", be32(11), `r=${credentials.nonce},s=`, salt, ",i=4096")],
    [">", pg("p", `c=biws,r=${credentials.nonce},p=${credentials.proof}`)],
    ["<", concat(pg("R", be32(12), `v=${credentials.verifier}`), pg("R", be32(0)))],
    [">", pg("p", z(credentials.password))],
    ["<", pg("R", be32(5), salt.subarray(0, 4))],
    ["<", concat(pg("S", z("application_name"), z(others.application)), pg("S", z(others.setting), z(others.setting)), pg("S", z("server_version"), z("19.0")), pg("K", be32(pid), secret), pg("Z", "I"))],
    [">", concat(pg("P", z(others.statement), z(`select '${values.literal}', $1`), be16(1), be32(25)), pg("B", z(others.portal), z(others.statement), be16(1), be16(0), ...pgCells("B", values.parameter), be16(1), be16(0)), pg("D", "S", z(others.statement)), pg("E", z(others.portal), be32(0)), pg("S"))],
    ["<", concat(pg("1"), pg("2"), pg("t", be16(1), be32(25)), pgColumns(others.column, "b"), pg("D", ...pgCells("D", values.literal, values.cell)), pg("D", ...pgCells("D", null, values.cell)), pg("C", z("SELECT 2")), pg("Z", "I"))],
    [">", pg("Q", z(`insert into t values ('${values.literal}')`))],
    ["<", concat(pgError("E", "23505", others.errorMessage, others.errorDetail), pg("Z", "I"))],
    ["<", concat(pgError("N", "00000", others.notice, others.notice), pg("A", be32(pid), z(others.channel), z(others.payload)), pg("C", z(others.tag)))],
    ["<", pg("y", others.unknown)],
    [">", concat(pg("y", others.unknown), pg("f", z(others.copyFail)), pg("d", values.cell), pg("c"), pg("C", "P", z(others.portal)), pg("H"), pg("X"))],
    [">", concat(be32(32), be32(80877102), be32(pid), secret, be32(0))],
  ];
  // The last is a connection of its own: see `play`.
  return { credentials, values, others, turns };
}

const columnDefinition = (sequence: number, name: string, type: number): Bytes => my(sequence, lenenc("def"), lenenc("db"), lenenc("t"), lenenc("t"), lenenc(name), lenenc(name), [0x0c], le(45, 2), le(1024, 4), [type], le(0, 2), [0, 0, 0]);
const ok = (sequence: number, header = 0, state: Bytes = new Uint8Array()): Bytes => my(sequence, [header, 0, 0], le(state.length > 0 ? 0x4002 : 0x0002, 2), le(0, 2), state.length > 0 ? concat([0, state.length], state) : new Uint8Array());

export function mysqlConversation(): Planted {
  const salt = random(20);
  const credentials = { salt: salt.slice(0, 8), salt2: salt.slice(8), scramble: random(32), password: random(), publicKey: random(80), switchSalt: random(20) };
  const values = { literal: random(), parameter: random(), cell: random(), longData: random() };
  const others = { user: random(), database: random(), attribute: random(), column: random(), errorMessage: random(), schema: random(), variable: random(), unknown: random(), file: random(), localData: random(), statistics: random() };
  // PROTOCOL_41, CONNECT_WITH_DB, SECURE_CONNECTION, PLUGIN_AUTH, CONNECT_ATTRS, SESSION_TRACK, DEPRECATE_EOF, LONG_PASSWORD.
  const flags = 0x1 | 0x8 | 0x200 | 0x8000 | 0x80000 | 0x100000 | 0x800000 | 0x1000000;
  const attributes = concat(lenenc("_client_name"), lenenc(others.attribute));
  const track = concat([0], lenenc(concat(lenenc(others.variable), lenenc(others.variable))), [1], lenenc(lenenc(others.schema)));
  const turns: Turn[] = [
    ["<", my(0, [10], z("8.4.0"), le(77, 4), credentials.salt, [0], le(flags & 0xffff, 2), [255], le(2, 2), le(flags >>> 16, 2), [21], new Uint8Array(10), credentials.salt2, [0], z("caching_sha2_password"))],
    [">", my(1, le(flags, 4), le(1 << 24, 4), [45], new Uint8Array(23), z(others.user), [credentials.scramble.length], credentials.scramble, z(others.database), z("caching_sha2_password"), [attributes.length], attributes)],
    ["<", my(2, [0xfe], z("caching_sha2_password"), credentials.switchSalt, [0])],
    [">", my(3, credentials.scramble)],
    ["<", my(4, [1, 4])],
    [">", my(5, [2])],
    ["<", my(6, [1], credentials.publicKey)],
    [">", my(7, z(credentials.password))],
    ["<", ok(8, 0, track)],
    [">", my(0, [0x03], `select '${values.literal}'`)],
    ["<", concat(my(1, [1]), columnDefinition(2, others.column, 253), my(3, lenenc(values.cell)), my(4, [0xfb]), ok(5, 0xfe))],
    [">", my(0, [0x16], `select ?, '${values.literal}'`)],
    ["<", concat(my(1, [0], le(9, 4), le(1, 2), le(1, 2), [0], le(0, 2)), columnDefinition(2, "?", 253), columnDefinition(3, others.column, 253))],
    [">", my(0, [0x18], le(9, 4), le(0, 2), values.longData)],
    [">", my(0, [0x17], le(9, 4), [0], le(1, 4), [0], [1], le(253, 2), lenenc(values.parameter))],
    ["<", concat(my(1, [1]), columnDefinition(2, others.column, 253), my(3, [0, 0], lenenc(values.cell)), ok(4, 0xfe))],
    [">", my(0, [0x19], le(9, 4))],
    [">", my(0, [0x03], `load data local infile 'x' into table t`)],
    ["<", my(1, [0xfb], others.file)],
    [">", my(2, others.localData)],
    [">", my(3)],
    ["<", ok(4)],
    [">", my(0, [0x09])],
    ["<", my(1, others.statistics)],
    [">", my(0, [0x03], `insert into t values ('${values.literal}')`)],
    ["<", my(1, [0xff], le(1062, 2), "#23000", others.errorMessage)],
    [">", my(0, [0x02], others.database)],
    ["<", ok(1)],
    [">", my(0, [0x55], others.unknown)],
    ["<", my(1, others.unknown)],
    [">", my(0, [0x11], z(others.user), [credentials.scramble.length], credentials.scramble, z(others.database))],
    ["<", my(1, [0xfe], z("mysql_native_password"), credentials.switchSalt, [0])],
    [">", my(2, credentials.scramble)],
    ["<", ok(3)],
    [">", my(0, [0x01])],
  ];
  return { credentials, values, others, turns };
}

/** Feeds `turns` to the recorder, `chunk` bytes at a time. A PostgreSQL cancel request is a connection of its own. */
export function play(recorder: Recorder, turns: readonly Turn[], chunk = Number.MAX_SAFE_INTEGER): void {
  let tap: Tap = recorder.connection();
  turns.forEach(([from, bytes], i) => {
    if (i > 0 && from === ">" && bytes[0] === 0 && bytes[4] === 0x04 && bytes[5] === 0xd2) tap = recorder.connection();
    for (let at = 0; at < bytes.length; at += chunk) {
      // A copy that is overwritten behind the call, as the transport's buffer is.
      const piece = bytes.slice(at, at + chunk);
      if (from === ">") tap.client(piece);
      else tap.server(piece);
      piece.fill(0x21);
    }
  });
}
