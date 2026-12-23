// The core on the generated reader tells the sink exactly what the hand-written core told it before it
// was deleted (ADR 070): fixtures/golden.json holds the hashes of what that core told, recorded from it.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cancelRequest, PostgresCore } from "../../src/engines/postgres/core.ts";
import { codecs } from "../../src/engines/postgres/codecs.ts";
import { seal } from "../../src/platform/credentials.ts";
import type { RowMode } from "../../src/platform/contracts/index.ts";
import { generate, type Plant } from "./generate.ts";
import { PostgresFrontendReader } from "./generated/postgres-frontend.ts";
import { fixed, recorded, small } from "./harness/chunks.ts";
import { allocator, core, trace, type Make } from "./harness/drive.ts";
import { golden, hashed } from "./harness/golden.ts";
import { POSTGRES_BACKEND } from "./targets.ts";

const int = (n: number, width: number): Buffer => {
  const b = Buffer.alloc(width);
  b.writeIntBE(n, 0, width);
  return b;
};
const z = (s: string): Buffer => Buffer.from(`${s}\0`);
const message = (tag: string, ...body: Buffer[]): Buffer => Buffer.concat([Buffer.from(tag), int(4 + body.reduce((n, b) => n + b.length, 0), 4), ...body]);
const column = (name: string, oid: number): Buffer => Buffer.concat([z(name), int(0, 4), int(0, 2), int(oid, 4), int(-1, 2), int(-1, 4), int(0, 2)]);
const cell = (s: string | null): Buffer => (s === null ? int(-1, 4) : Buffer.concat([int(Buffer.byteLength(s), 4), Buffer.from(s)]));
const description = (...columns: Buffer[]): Buffer => message("T", int(columns.length, 2), ...columns);
const row = (...cells: (string | null)[]): Buffer => message("D", int(cells.length, 2), ...cells.map(cell));
const ready = (status = "I"): Buffer => message("Z", Buffer.from(status));
const failure = (severity: string, code: string): Buffer => message("E", z(`S${severity}`), z(`V${severity}`), z(`C${code}`), z("Mboom"), Buffer.from([0]));

/** What a well-behaved server does not send in a recording: errors, refusals, odd and unknown messages. */
const synthetic: Buffer = Buffer.concat([
  message("R", int(0, 4)),
  message("S", z("server_version"), z("19.0")),
  message("K", int(7, 4), int(-9, 4)),
  ready(),
  description(column("__proto__", 23), column("näme", 25)),
  row("1", "é✓"),
  row(null, ""),
  message("C", z("SELECT 2")),
  ready("T"),
  message("G", Buffer.from([0]), int(1, 2), int(0, 2)),
  failure("ERROR", "57014"),
  ready("E"),
  description(column("b", 17)),
  row("not hex"),
  row("\\x00"),
  message("C", z("SELECT 2")),
  ready(),
  message("N", z("SNOTICE"), Buffer.from([0])),
  message("t", int(0, 2)),
  message("C", z("BEGIN")),
  message("C", z("INSERT 0 12")),
  ready("?"),
  message("H", Buffer.from([0]), int(0, 2)),
  message("c"),
  ready(),
  // The last command, with nothing behind it: this COPY is answered.
  message("G", Buffer.from([0]), int(0, 2)),
  message("R", int(5, 4), Buffer.from("salt")),
  failure("FATAL", "57P01"),
]);
const syntheticModes: RowMode[] = ["object", "array", "object", "raw", "array", "array"];

/** The core's whole-stream trace, which must be the recorded one; every other chunking is compared with it. */
const checked = (modes: RowMode[], stream: Buffer, name: string): string[] => {
  const whole = trace(core, modes, [stream]);
  expect(hashed(whole), name).toBe(golden[name]!);
  return whole;
};
const same = (whole: string[], modes: RowMode[], chunks: Buffer[], label: string): void => {
  expect(trace(core, modes, chunks), label).toEqual(whole);
};

describe("equal to the hand-written core", () => {
  for (const name of ["data", "mixed"] as const) {
    test(`recorded ${name} stream: whole, 16 KB, 1 to 127 bytes, 1 byte`, () => {
      const { stream, modes } = recorded(name);
      const whole = checked(modes, stream, `postgres ${name}`);
      // Login and one event per command: the recording was read to its end.
      expect(whole.filter((e) => !e.startsWith("reply")).length).toBe(modes.length + 2);
      same(whole, modes, fixed(stream, 16 * 1024), "16 KB");
      for (const seed of [1, 2, 3]) same(whole, modes, small(stream, seed), `small, seed ${seed}`);
      same(whole, modes, fixed(stream, 1), "1 byte");
    });
  }

  test("synthetic stream: every split in two, one byte at a time, small chunks", () => {
    const whole = checked(syntheticModes, synthetic, "postgres synthetic");
    for (const seen of ["unsupported-auth", "the value is not in the form its type needs", "reply bytes(66", "57P01"]) expect(whole.join("\n")).toContain(seen);
    for (let i = 0; i <= synthetic.length; i++) same(whole, syntheticModes, [synthetic.subarray(0, i), synthetic.subarray(i)], `split at ${i}`);
    same(whole, syntheticModes, fixed(synthetic, 1), "1 byte");
    for (let seed = 1; seed <= 50; seed++) same(whole, syntheticModes, small(synthetic, seed, 17), `seed ${seed}`);
  });

  test("a bad length is refused", () => {
    for (const length of [-1, 0, 3]) {
      const bad = [Buffer.concat([ready(), Buffer.from("D"), int(length, 4)])];
      expect(trace(core, [], bad).join()).toContain("thrown Error(bad message length)");
    }
  });
});

describe("planted faults are seen", () => {
  const src = new URL("../../src/", import.meta.url).pathname;
  const contracts = `${src}platform/contracts/index.ts`;
  /** The core of src/ on a reader generated with a fault in it. */
  async function planted(plant: Plant): Promise<Make> {
    const dir = mkdtempSync(join(tmpdir(), "okd-proto-"));
    try {
      const file = join(dir, `${plant}.ts`);
      const copy = join(dir, "core.ts");
      writeFileSync(file, generate(readFileSync(new URL("../../spec/protocol/postgres.json", import.meta.url), "utf8"), { ...POSTGRES_BACKEND, contracts }, plant));
      writeFileSync(copy, readFileSync(`${src}engines/postgres/core.ts`, "utf8").replaceAll("../../platform/", `${src}platform/`).replace("./reader.ts", file));
      const { PostgresCore: Planted } = (await import(copy)) as { PostgresCore: typeof PostgresCore };
      return (sink, modes) => {
        const made = new Planted(sink, allocator, seal({ user: "u" }), codecs);
        for (const mode of modes) made.query("select", [], mode);
        return made;
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  for (const plant of ["drop-field", "mis-dispatch", "short-skip"] as const) {
    test(plant, async () => {
      const make = await planted(plant);
      const { stream, modes } = recorded("mixed");
      expect(hashed(trace(make, modes, [stream]))).not.toBe(golden["postgres mixed"]!);
    });
  }
});

/** The client's messages: the reader generated from the tables takes apart what the core writes. */
describe("frontend tables against what the core sends", () => {
  class Recorder extends PostgresFrontendReader<unknown, unknown, unknown, unknown, unknown> {
    seen: unknown[] = [];
    private text = (b: Buffer, s: number, e: number): string => b.toString("utf8", s, e);
    protected onStartup() {}
    protected beginStartupParameters(protocol: number) {
      this.seen.push(["Startup", protocol]);
    }
    protected itemStartupParameters(_: unknown, b: Buffer, ns: number, ne: number, vs: number, ve: number) {
      this.seen.push([this.text(b, ns, ne), this.text(b, vs, ve)]);
    }
    protected endStartupParameters() {}
    protected onCancelRequest(code: number, pid: number, secret: number) {
      this.seen.push(["CancelRequest", code, pid, secret]);
    }
    protected onParse() {}
    protected beginParseTypes(b: Buffer, ss: number, se: number, qs: number, qe: number, count: number) {
      this.seen.push(["Parse", this.text(b, ss, se), this.text(b, qs, qe), count]);
    }
    protected itemParseTypes() {}
    protected endParseTypes() {}
    protected beginBindFormats(b: Buffer, ps: number, pe: number, ss: number, se: number, count: number) {
      this.seen.push(["Bind", this.text(b, ps, pe), this.text(b, ss, se), count]);
    }
    protected itemBindFormats(_: unknown, _i: number, format: number) {
      this.seen.push(["format", format]);
    }
    protected endBindFormats() {}
    protected beginBindParameters(count: number) {
      this.seen.push(["parameters", count]);
    }
    protected itemBindParameters(_: unknown, _i: number, b: Buffer, s: number, length: number) {
      this.seen.push(["value", length < 0 ? null : b.subarray(s, s + length).toString("hex")]);
    }
    protected endBindParameters() {}
    protected beginBindResultFormats(count: number) {
      this.seen.push(["results", count]);
    }
    protected itemBindResultFormats(_: unknown, _i: number, format: number) {
      this.seen.push(["format", format]);
    }
    protected endBindResultFormats() {}
    protected onDescribe(b: Buffer, kind: number, s: number, e: number) {
      this.seen.push(["Describe", String.fromCharCode(kind), this.text(b, s, e)]);
    }
    protected onExecute(b: Buffer, s: number, e: number, maxRows: number) {
      this.seen.push(["Execute", this.text(b, s, e), maxRows]);
    }
    protected onSync() {
      this.seen.push(["Sync"]);
    }
    protected onCopyFail(b: Buffer, s: number, e: number) {
      this.seen.push(["CopyFail", this.text(b, s, e)]);
    }
    protected onTerminate() {
      this.seen.push(["Terminate"]);
    }
  }
  const sink = { loggedIn() {}, result() {}, failure() {}, reply() {} };
  const sender = new PostgresCore(sink, allocator, seal({ user: "ü", database: "d" }), codecs);

  test("untagged: startup and cancel request", () => {
    const reader = new Recorder(allocator);
    const start = sender.start() as Buffer;
    expect(start.readInt32BE(0)).toBe(start.length);
    reader.untaggedStartup(start, 4, start.length);
    reader.untaggedCancelRequest(cancelRequest(allocator, { pid: 5, secret: -6 }) as Buffer, 4, 16);
    expect(reader.seen).toEqual([["Startup", 196608], ["user", "ü"], ["database", "d"], ["client_encoding", "UTF8"], ["CancelRequest", 80877102, 5, -6]]);
  });

  test("Parse, Bind, Describe, Execute, Sync, CopyFail, Terminate, one byte at a time", () => {
    const reader = new Recorder(allocator);
    const replies: Buffer[] = [];
    const copying = new PostgresCore({ ...sink, reply: (b) => void replies.push(b as Buffer) }, allocator, seal({ user: "u" }), codecs);
    copying.receive(message("G", Buffer.from([0]), int(0, 2)), 0, 8);
    const bytes = Buffer.concat([sender.query("select $1, $2, $3", ["é", null, new Uint8Array([0, 255])], "array") as Buffer, ...replies, sender.terminate() as Buffer]);
    for (const chunk of fixed(bytes, 1)) reader.receive(chunk, 0, chunk.length);
    expect(reader.seen).toEqual([
      ["Parse", "", "select $1, $2, $3", 0],
      ["Bind", "", "", 3], ["format", 0], ["format", 0], ["format", 1],
      ["parameters", 3], ["value", "c3a9"], ["value", null], ["value", "00ff"],
      ["results", 1], ["format", 0],
      ["Describe", "P", ""], ["Execute", "", 0], ["Sync"], ["CopyFail", ""], ["Sync"], ["Terminate"],
    ]);
  });
});
