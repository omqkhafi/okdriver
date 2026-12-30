// The trace format, `compare`, `count`, the memory bound and the command (ADR 079). Scripted bytes, no
// server; the drivers and the real servers are in tests/contract. Runs on Bun and Node.
import { describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { compare, count, HELD_BYTES, parseTrace, Recorder, type RecorderOptions } from "../../src/verify/recorder/index.ts";
import type { Json } from "../../tools/schema/validate.ts";
import { validate } from "../../tools/schema/validate.ts";
import { concat, mysqlConversation, pg, pgStartup, play, postgresConversation, type Turn } from "./conversations.ts";
import { leaked, random } from "./search.ts";

const schema = JSON.parse(readFileSync(new URL("../../spec/wire-trace.schema.json", import.meta.url), "utf8")) as Json;
const invalid = (trace: string): string[] =>
  trace
    .trimEnd()
    .split("\n")
    .filter((line) => validate(schema, JSON.parse(line) as Json).length > 0);

function record(options: RecorderOptions, turns: readonly Turn[], chunk?: number): string {
  const recorder = new Recorder(options);
  play(recorder, turns, chunk);
  return recorder.trace();
}

const int = (v: number): number[] => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const ready = pg("Z", "I");
const login: Turn[] = [
  [">", pgStartup({ user: "u" })],
  ["<", concat(pg("R", int(0)), ready)],
];
const text = (s: string): number[] => [...new TextEncoder().encode(s), 0];
/** Parse, Bind with one parameter and one result format, Execute, Sync: written out so the lengths are plain. */
const extended = (resultFormat: number): Turn => [">", concat(pg("P", text(""), text("select $1"), [0, 0]), pg("B", text(""), text(""), [0, 1, 0, 0], [0, 1], int(3), "abc", [0, 1, 0, resultFormat]), pg("E", text(""), int(0)), pg("S"))];
const answer: Turn = ["<", concat(pg("1"), pg("2"), pg("D", [0, 1], int(3), "abc"), pg("C", text("SELECT 1")), ready)];

describe("the format", () => {
  test("every line of every recording passes spec/wire-trace.schema.json", () => {
    for (const [protocol, conversation] of [["postgres", postgresConversation], ["mysql", mysqlConversation]] as const) {
      for (const values of [false, true]) {
        const planted = conversation();
        expect(invalid(record({ protocol, values }, planted.turns))).toEqual([]);
        // And one that ends in the middle of a message.
        const last = planted.turns[3]!;
        expect(invalid(record({ protocol, values }, [...planted.turns.slice(0, 3), [last[0], last[1].slice(0, 7)]]))).toEqual([]);
      }
    }
  });

  test("the schema refuses a text where only a mask may stand, and a field it does not name", () => {
    for (const line of [
      '{"c":0,"d":"<","m":"ErrorResponse","text":"duplicate key"}',
      '{"c":0,"d":"<","m":"RowDescription","columns":[{"name":"email","type":25,"format":0}]}',
      '{"c":0,"d":">","m":"Query","sql":"select 1"}',
      '{"c":0,"d":">","m":"AuthResponse","proof":"x"}',
    ])
      expect(invalid(line)).toEqual([line]);
  });

  test("one line for each message; the header says engine, server, runtime and what was masked", () => {
    const trace = record({ protocol: "postgres" }, [...login, extended(0), answer]);
    const { header, lines } = parseTrace(trace);
    expect(header.engine).toBe("postgres");
    expect(header.server).toBe("unknown");
    expect(header.runtime).toMatch(/^(bun|node) [0-9]+$/);
    expect(header.masked).toEqual(["credentials", "parameters", "cells", "statements", "server-text", "names", "session-parameters"]);
    expect(header.kept).toEqual([]);
    expect(lines.map((line) => line.m)).toEqual(["Startup", "AuthenticationOk", "ReadyForQuery", "Parse", "Bind", "Execute", "Sync", "ParseComplete", "BindComplete", "DataRow", "CommandComplete", "ReadyForQuery"]);
  });

  test("the server's version and the MariaDB of a greeting reach the header", () => {
    const planted = mysqlConversation();
    expect(parseTrace(record({ protocol: "mysql" }, planted.turns)).header).toEqual({ ...parseTrace(record({ protocol: "mysql" }, planted.turns)).header, engine: "mysql", server: "8.4.0" });
    expect(parseTrace(record({ protocol: "mysql", engine: "mariadb" }, planted.turns)).header.engine).toBe("mariadb");
  });
});

// MariaDB 11.5 and newer may answer COM_STMT_BULK_EXECUTE with a result: one binary row for each row sent.
test("MySQL: a bulk execute's results by row are binary rows, and the stream goes on", () => {
  const login = mysqlConversation().turns.slice(0, 9);
  const packet = (sequence: number, ...bytes: number[]): number[] => [bytes.length, 0, 0, sequence, ...bytes];
  const column = (sequence: number): number[] => packet(sequence, 3, 100, 101, 102, 0, 0, 0, 1, 105, 0, 12, 63, 0, 20, 0, 0, 0, 8, 0x81, 0, 0, 0, 0);
  const row = (sequence: number, id: number): number[] => packet(sequence, 0, 0, id, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0);
  const trace = record({ protocol: "mysql" }, [
    ...login,
    [">", concat(packet(0, 0xfa, 9, 0, 0, 0, 0xc0, 0))],
    // Two columns, two rows, and the OK that ends the rows.
    ["<", concat(packet(1, 2), column(2), column(3), row(4, 1), row(5, 2), packet(6, 0xfe, 0, 0, 2, 0, 0, 0))],
    [">", concat(packet(0, 0x0e))],
    ["<", concat(packet(1, 0, 0, 0, 2, 0, 0, 0))],
  ]);
  expect(trace.includes('"lost"')).toBe(false);
  expect(parseTrace(trace).lines.slice(-7).map((line) => line.m)).toEqual(["ColumnCount", "ColumnDefinition", "ColumnDefinition", "BinaryRow", "EndOfRows", "ComPing", "Ok"]);
});

// A result can have more columns than a table (ADR 081): the server's count has no largest value.
describe("MySQL: the count of a result's columns", () => {
  const login = mysqlConversation().turns.slice(0, 9);
  const packet = (sequence: number, bytes: number[]): number[] => [bytes.length & 0xff, bytes.length >> 8, 0, sequence & 0xff, ...bytes];
  const definition = [3, 100, 101, 102, 0, 0, 0, 1, 118, 0, 12, 45, 0, 4, 0, 0, 0, 253, 0, 0, 0, 0, 0];
  const query = concat(packet(0, [3, 115]));

  test("5000 columns are read, and the stream goes on", () => {
    const answer = concat(packet(1, [0xfc, 0x88, 0x13]), ...Array.from({ length: 5000 }, (_, i) => packet(2 + i, definition)), packet(5002, Array.from({ length: 5000 }, () => [1, 120]).flat()), packet(5003, [0xfe, 0, 0, 2, 0, 0, 0]));
    const lines = parseTrace(record({ protocol: "mysql" }, [...login, [">", query], ["<", answer], [">", concat(packet(0, [0x0e]))], ["<", concat(packet(1, [0, 0, 0, 2, 0, 0, 0]))]])).lines;
    expect(lines.some((line) => line.lost !== undefined)).toBe(false);
    expect(lines.filter((line) => line.m === "ColumnDefinition")).toHaveLength(5000);
    expect((lines.find((line) => line.m === "ColumnCount") as unknown as { columns: number }).columns).toBe(5000);
    expect(lines.slice(-4).map((line) => line.m)).toEqual(["Row", "EndOfRows", "ComPing", "Ok"]);
  });

  test("a count of 2^53 - 1 is a line, not memory; one that is no safe integer, or 0, loses the stream", () => {
    const counted = (count: number[]) => parseTrace(record({ protocol: "mysql" }, [...login, [">", query], ["<", concat(packet(1, count), packet(2, definition))]])).lines;
    const before = process.memoryUsage().rss;
    expect(counted([0xfe, 255, 255, 255, 255, 255, 255, 0x1f, 0]).slice(-2).map((line) => line.m)).toEqual(["ColumnCount", "ColumnDefinition"]);
    expect(counted([0xfd, 255, 255, 255]).slice(-2).map((line) => line.m)).toEqual(["ColumnCount", "ColumnDefinition"]);
    expect(process.memoryUsage().rss - before).toBeLessThan(64 * 1024 * 1024);
    for (const count of [[0xfe, 255, 255, 255, 255, 255, 255, 255, 255], [0]]) expect(counted(count).some((line) => line.lost !== undefined)).toBe(true);
  });
});

// The server's own ids differ from one server to the next, and our driver's login reads its own back (ADR 080).
describe("MySQL: a connection id read back or named by KILL is a placeholder", () => {
  const packet = (sequence: number, ...body: (number | Uint8Array)[]): Uint8Array => {
    const bytes = concat(...body.map((b) => (typeof b === "number" ? [b] : b)));
    return concat([bytes.length, 0, 0, sequence], bytes);
  };
  const text = (value: string): Uint8Array => concat([value.length], value);
  const column = (sequence: number): Uint8Array => packet(sequence, text("def"), 0, 0, 0, 0, 0, 12, 255, 0, 64, 0, 0, 0, 253, 0, 0, 0, 0, 0);
  const trace = (id: string): string =>
    record({ protocol: "mysql", values: true }, [
      // The greeting of this conversation says connection 77.
      ...mysqlConversation().turns.slice(0, 9),
      [">", packet(0, 3, new TextEncoder().encode("SHOW VARIABLES"))],
      ["<", concat(packet(1, 2), column(2), column(3), packet(4, text("pseudo_thread_id"), text(id)), packet(5, 0xfe, 0, 0, 2, 0, 0, 0))],
      [">", packet(0, 3, new TextEncoder().encode(`KILL QUERY ${id}`))],
      ["<", packet(1, 0, 0, 0, 2, 0, 0, 0)],
    ]);

  test("neither the id nor the length that follows from it is kept", () => {
    const lines = parseTrace(trace("77")).lines;
    const row = lines.find((line) => line.m === "Row")!;
    const kill = lines.find((line) => line.m === "ComQuery" && JSON.stringify(line.sql).includes("KILL"))!;
    expect([row.values, row.len, kill.sql, kill.len]).toEqual([[{ v: "pseudo_thread_id" }, { v: "<id:c0>" }], undefined, { v: "KILL QUERY <id:c0>" }, undefined]);
  });

  test("an id that no greeting of the recording gave: the row's is <id?>, the statement stays as sent", () => {
    const lines = parseTrace(trace("12345")).lines;
    expect(lines.find((line) => line.m === "Row")!.values).toEqual([{ v: "pseudo_thread_id" }, { v: "<id?>" }]);
    expect(lines.some((line) => JSON.stringify(line.sql) === JSON.stringify({ v: "KILL QUERY 12345" }))).toBe(true);
  });
});

test("MySQL: tracked system variables are written by name, whatever order the server sent", () => {
  const text = (value: string): Uint8Array => concat([value.length], value);
  const entry = (kind: number, body: Uint8Array): Uint8Array => concat([kind, body.length], body);
  const pair = (name: string): Uint8Array => concat(text(name), text("on"));
  const states = (...names: string[]): unknown => {
    const track = concat(entry(1, text("s")), entry(0, concat(...names.map(pair))), entry(5, text("T_______")));
    const body = concat([0, 0, 0, 0x02, 0x40, 0, 0, 0, track.length], track);
    const trace = record({ protocol: "mysql" }, [...mysqlConversation().turns.slice(0, 9), [">", concat([1, 0, 0, 0, 0x0e])], ["<", concat([body.length, 0, 0, 1], body)]]);
    return (parseTrace(trace).lines.at(-1)!.state as { kind: number; name?: string }[]).map((s) => s.name ?? s.kind);
  };
  expect(states("time_zone", "autocommit")).toEqual([1, "autocommit", "time_zone", 5]);
  expect(states("autocommit", "time_zone")).toEqual([1, "autocommit", "time_zone", 5]);
});

describe("count", () => {
  test("by hand: messages, bytes, writes and round trips of one extended query", () => {
    const recorder = new Recorder({ protocol: "postgres" });
    const tap = recorder.connection();
    for (const [from, bytes] of login) (from === ">" ? tap.client : tap.server)(bytes);
    recorder.mark("query");
    tap.client(extended(0)[1]);
    tap.server(answer[1]);
    recorder.mark("done");
    // Parse: 1 tag, 4 length, the name's 1, "select $1" and its zero 10, 2 for no types: 18. Bind: 5, two empty
    // names 2, one format 4, one value 2+4+3, one result format 4: 24. Execute 10, Sync 5.
    // ParseComplete 5, BindComplete 5, DataRow 14, CommandComplete 14, ReadyForQuery 6.
    expect(count(recorder.trace(), { from: "query", to: "done" })).toEqual({ messages: { client: 4, server: 5 }, bytes: { client: 18 + 24 + 10 + 5, server: 5 + 5 + 14 + 14 + 6 }, unsized: 0, writes: 1, roundTrips: 1, lost: 0 });
    // The login: 3 messages whose lengths are not written, 1 write, 1 round trip.
    expect(count(recorder.trace(), { to: "query" })).toEqual({ messages: { client: 1, server: 2 }, bytes: { client: 0, server: 0 }, unsized: 3, writes: 1, roundTrips: 1, lost: 0 });
    expect(count(recorder.trace()).roundTrips).toBe(2);
    expect(count(recorder.trace()).writes).toBe(2);
    // A mark that is not there is not the end of the trace.
    let refused = "";
    try {
      count(recorder.trace(), { from: "query", to: "Done" });
    } catch (error) {
      refused = (error as Error).message;
    }
    expect(refused).toBe("the trace has no mark of that name");
  });

  test("two commands in one flight are one round trip, one after the other two, and a command without an answer none", () => {
    const query = pg("Q", text("select 1"));
    const reply: Turn = ["<", concat(pg("C", text("SELECT 1")), ready)];
    const rounds = (turns: Turn[]) => count(record({ protocol: "postgres" }, [...login, ...turns])).roundTrips - 1;
    expect(rounds([[">", concat(query, query)], reply, reply])).toBe(1);
    expect(rounds([[">", query], reply, [">", query], reply])).toBe(2);
    expect(rounds([[">", query], reply, [">", pg("X")]])).toBe(1);
  });

  test("a message written in pieces counts each write; a mark between connections is in each", () => {
    const recorder = new Recorder({ protocol: "postgres" });
    const first = recorder.connection();
    first.client(login[0]![1]);
    recorder.mark("a");
    const second = recorder.connection();
    for (const byte of login[0]![1]) second.client(Uint8Array.of(byte));
    expect(count(recorder.trace(), { from: "a" })).toEqual({ messages: { client: 1, server: 0 }, bytes: { client: 0, server: 0 }, unsized: 1, writes: login[0]![1].length, roundTrips: 0, lost: 0 });
  });
});

describe("compare", () => {
  const base = record({ protocol: "postgres" }, [...login, extended(0), answer]);

  test("names the field: a result asked for in binary", () => {
    const binary = record({ protocol: "postgres" }, [...login, extended(1), answer]);
    expect(compare(base, binary)).toEqual({ connection: 0, direction: ">", index: 2, message: "Bind", field: "resultFormats.0", a: 0, b: 1 });
    expect(compare(base, base)).toBeUndefined();
  });

  test("a message missing, added or of another kind; the engine", () => {
    const shorter = record({ protocol: "postgres" }, [...login, extended(0)]);
    expect(compare(base, shorter)).toEqual({ connection: 0, direction: "<", index: 2, message: "ParseComplete", field: "m", a: "ParseComplete", b: undefined });
    expect(compare(base, base.replace('"engine":"postgres"', '"engine":"mysql"'))).toEqual({ field: "header.engine", a: "postgres", b: "mysql" });
  });

  test("not compared: runtime, server version, writes, and the length of a message with a masked field", () => {
    const other = base.replace(/"runtime":"[^"]+"/, '"runtime":"node 22"').replace('"server":"unknown"', '"server":"19.1"');
    expect(compare(base, other)).toBeUndefined();
    expect(compare(base, base.replace('"w":1', '"w":7'))).toBeUndefined();
    const longer: Turn = ["<", concat(pg("1"), pg("2"), pg("D", [0, 1], int(5), "abcde"), pg("C", text("SELECT 1")), ready)];
    expect(compare(base, record({ protocol: "postgres" }, [...login, extended(0), longer]))).toBeUndefined();
    // Kept, the same difference is seen.
    const kept = record({ protocol: "postgres", values: true }, [...login, extended(0), answer]);
    expect(compare(kept, record({ protocol: "postgres", values: true }, [...login, extended(0), longer]))!.field).toBe("values.0.v");
    expect(compare(base, kept)!.field).toBe("header.kept");
  });

  test("rows of a run: their number is compared", () => {
    const rows = (n: number): Turn => ["<", concat(...Array.from({ length: n }, () => pg("D", [0, 1], int(1), "a")), ready)];
    expect(compare(record({ protocol: "postgres" }, [...login, rows(3)]), record({ protocol: "postgres" }, [...login, rows(4)]))).toEqual({ connection: 0, direction: "<", index: 2, message: "DataRow", field: "n", a: 3, b: 4 });
  });
});

describe("large results are not held", () => {
  test("a hundred thousand rows are one line", () => {
    const recorder = new Recorder({ protocol: "postgres" });
    play(recorder, login);
    const tap = recorder.connection();
    tap.client(login[0]![1]);
    const row = pg("D", [0, 1], int(3), "abc");
    for (let i = 0; i < 100_000; i++) tap.server(row);
    const rows = parseTrace(recorder.trace()).lines.filter((line) => line.m === "DataRow");
    expect(rows).toEqual([{ c: 1, d: "<", m: "DataRow", values: ["*"], n: 100_000 }]);
  });

  test("a message over the held bytes is its name and length, and its stream goes on", () => {
    const big = pg("D", [0, 1], int(10 * HELD_BYTES), new Uint8Array(10 * HELD_BYTES));
    const lines = parseTrace(record({ protocol: "postgres" }, [...login, ["<", concat(big, ready)]], 1000)).lines.slice(-2);
    expect(lines).toEqual([
      { c: 0, d: "<", m: "DataRow", unread: 1, len: big.length },
      { c: 0, d: "<", m: "ReadyForQuery", status: "I", len: 6 },
    ]);
  });

  test("past the line limit, messages are only counted", () => {
    const turns: Turn[] = [...login, extended(0), answer, extended(0), answer];
    const full = record({ protocol: "postgres" }, turns);
    const capped = record({ protocol: "postgres", maxLines: 4 }, turns);
    expect(parseTrace(capped).lines.length < 12).toBe(true);
    expect(invalid(capped)).toEqual([]);
    expect(count(capped)).toEqual(count(full));
  });
});

describe("tools/wire-trace", () => {
  const main = fileURLToPath(new URL("../../tools/wire-trace/main.ts", import.meta.url));
  const runtime =
    typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
      ? [main]
      : ["--experimental-transform-types", "--no-warnings", main];

  /** Runs the command; `during` talks to it while it runs. */
  async function tool(args: string[], during?: (say: (line: string) => void, next: () => Promise<string>) => Promise<void>): Promise<{ code: number | null; out: string }> {
    const child = spawn(process.execPath, [...runtime, ...args], { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (chunk: Buffer) => (out += chunk));
    child.stderr.on("data", (chunk: Buffer) => (out += chunk));
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const ended = new Promise<number | null>((resolve) => child.on("close", resolve));
    await during?.((line) => child.stdin.write(`${line}\n`), async () => (await lines.next()).value as string);
    return { code: await ended, out };
  }

  test("records through the proxy, prints, counts and compares, and shows no planted secret", async () => {
    const secrets = { user: random(), literal: random(), cell: random(), mark: `${random()}\t` };
    const server = net.createServer((socket) => {
      socket.on("error", () => {});
      let turn = 0;
      socket.on("data", () => socket.write(turn++ === 0 ? concat(pg("R", int(0)), ready) : concat(pg("D", [0, 1], int(secrets.cell.length), secrets.cell), ready)));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const directory = mkdtempSync(join(tmpdir(), "okd-trace-"));
    const file = join(directory, "a.trace");
    const to = `127.0.0.1:${(server.address() as net.AddressInfo).port}`;
    const recorded = await tool(["record", "--protocol", "postgres", "--to", to, "--out", file], async (say, next) => {
      const port = Number((await next()).split(":")[1]);
      const client = net.connect(port, "127.0.0.1");
      const reply = () => new Promise((resolve) => client.once("data", resolve));
      client.write(pgStartup({ user: secrets.user }));
      await reply();
      say("one query");
      say(secrets.mark);
      await next();
      client.write(pg("Q", text(`select '${secrets.literal}'`)));
      await reply();
      say("stop");
      client.end();
    });
    server.close();
    const trace = readFileSync(file, "utf8");
    const other = join(directory, "b.trace");
    writeFileSync(other, trace.replace('"status":"I"', '"status":"T"'));
    const printed = await tool(["print", file]);
    const counted = await tool(["count", file, "--from", "one query"]);
    const same = await tool(["compare", file, file]);
    const differs = await tool(["compare", file, other]);
    const broken = await tool(["count", main]);
    expect([recorded.code, printed.code, counted.code, same.code, differs.code, broken.code]).toEqual([0, 0, 0, 0, 1, 2]);
    expect(JSON.parse(counted.out)).toEqual({ messages: { client: 1, server: 2 }, bytes: { client: pg("Q", text(`select '${secrets.literal}'`)).length, // DataRow: type, length, count, the cell's length and the cell; then ReadyForQuery.
      server: 1 + 4 + 2 + 4 + secrets.cell.length + 6 }, unsized: 0, writes: 1, roundTrips: 1, lost: 0 });
    expect(differs.out.trim()).toBe('connection 0, server message 1 (ReadyForQuery): status: "I" != "T"');
    expect(broken.out.trim()).toBe("line 1 is not a line of a wire trace");
    expect(parseTrace(trace).header.source).toBe("proxy");
    expect(leaked([trace, recorded.out, printed.out, counted.out, differs.out].join("\n"), secrets)).toEqual([]);
  }, 30_000);
});
