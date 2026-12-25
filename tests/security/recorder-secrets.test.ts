// The wire recorder keeps by list: a planted secret never appears in a trace, on a whole stream, on a
// broken one, or from a rule that is wrong without this test failing (ADR 079). Scripted bytes, no server;
// the drivers and the real servers are in tests/contract. Runs on Bun and Node.
import { describe, expect, test } from "bun:test";
import { compare, count, parseTrace, Recorder, RULES, type Disposition, type RecorderOptions, type Rules } from "../../src/verify/recorder/index.ts";
import { concat, mysqlConversation, pg, play, postgresConversation, type Planted, type Turn } from "../recorder/conversations.ts";
import { leaked } from "../recorder/search.ts";

const CASES = [
  ["postgres", postgresConversation],
  ["mysql", mysqlConversation],
] as const;

function record(options: RecorderOptions, turns: readonly Turn[], chunk?: number): string {
  const recorder = new Recorder(options);
  play(recorder, turns, chunk);
  return recorder.trace();
}

const secretsOf = (planted: Planted, values: boolean): Record<string, string | Uint8Array> => ({ ...planted.credentials, ...planted.others, ...(values ? {} : planted.values) });

/** Every part of every secret, whatever the options: what a broken stream may not show. */
const everything = (planted: Planted): Record<string, string | Uint8Array> => secretsOf(planted, false);

const mutated = (rule: Record<string, Disposition>): Rules => ({ ...RULES, fields: { ...RULES.fields, ...rule } });

for (const [protocol, conversation] of CASES) {
  describe(`${protocol}: planted secrets`, () => {
    const planted = conversation();

    test("none is in a trace: not as it is, in hex, in base64 or in pieces", () => {
      const trace = record({ protocol }, planted.turns);
      expect(trace.includes('"lost"')).toBe(false);
      expect(leaked(trace, secretsOf(planted, false))).toEqual([]);
    });

    test("with values, the statements and values are kept and nothing else: no credential, name or server text", () => {
      const trace = record({ protocol, values: true }, planted.turns);
      expect(leaked(trace, secretsOf(planted, true))).toEqual([]);
      for (const [name, value] of Object.entries(planted.values)) expect([name, trace.includes(value)]).toEqual([name, true]);
      expect(parseTrace(trace).header.kept).toEqual(["statements", "values"]);
    });

    test("the search finds each secret in the bytes it was planted in", () => {
      // Byte for byte: the runtimes' "latin1" decoder is windows-1252.
      const wire = String.fromCharCode(...concat(...planted.turns.map(([, bytes]) => bytes)));
      const named = Object.keys(secretsOf(planted, false));
      expect(new Set(leaked(wire, secretsOf(planted, false)).map((found) => found.split(" ")[0]))).toEqual(new Set(named));
    });

    test("one byte at a time gives the same trace", () => {
      // The client's writes are then as many as its bytes.
      const writes = (trace: string) => trace.replace(/,"w":\d+/g, "");
      expect(writes(record({ protocol }, planted.turns, 1))).toBe(writes(record({ protocol }, planted.turns)));
    });

    test("a connection cut after any byte of the conversation shows none", () => {
      let cuts = 0;
      planted.turns.forEach(([from, bytes], turn) => {
        for (let length = 0; length < bytes.length; length++) {
          const trace = record({ protocol, values: false }, [...planted.turns.slice(0, turn), [from, bytes.slice(0, length)]]);
          if (trace.includes('"cut":1')) cuts++;
          const found = leaked(trace, everything(planted));
          if (found.length > 0) expect([turn, length, found]).toEqual([turn, length, []]);
        }
      });
      expect(cuts > 100).toBe(true);
    });

    test("a length that is wrong shows none", () => {
      let lost = 0;
      planted.turns.forEach(([from, bytes], turn) => {
        // The length of the turn's first message: too short by some, too long, and absurd.
        const at = protocol === "mysql" ? 0 : bytes[0] === 0 ? 0 : 1;
        const width = protocol === "mysql" ? 3 : 4;
        const declared = protocol === "mysql" ? bytes[0]! | (bytes[1]! << 8) | (bytes[2]! << 16) : new DataView(bytes.buffer, bytes.byteOffset).getUint32(at);
        for (const wrong of [0, 1, 3, declared - 7, declared - 3, declared - 1, declared + 1, declared + 9, 0x20202020, 0xffffffff]) {
          const broken = bytes.slice();
          for (let i = 0; i < width; i++) broken[at + i] = protocol === "mysql" ? (wrong >>> (8 * i)) & 255 : (wrong >>> (8 * (3 - i))) & 255;
          const trace = record({ protocol }, [...planted.turns.slice(0, turn), [from, broken], ...planted.turns.slice(turn + 1)]);
          if (trace.includes('"lost"')) lost++;
          const found = leaked(trace, everything(planted));
          if (found.length > 0) expect([turn, wrong, found]).toEqual([turn, wrong, []]);
        }
      });
      expect(lost > 50).toBe(true);
    });

    // 3,000 runs of one seed, in parts so that each is far from a test's time limit. A part draws the damage
    // of the runs before it too, so that every run is the same whichever parts run.
    const RUNS = 3000;
    const PART = 500;
    for (let from = 0; from < RUNS; from += PART) {
      test(`random damage shows none, runs ${from} to ${from + PART - 1}`, () => {
        // A fixed seed: a failure repeats.
        let state = 20261224;
        const next = (below: number): number => (state = (Math.imul(state, 1103515245) + 12345) >>> 0) % below;
        for (let run = 0; run < from + PART; run++) {
          const turns = planted.turns.map(([side, bytes]) => [side, bytes.slice()] as Turn);
          for (let hit = 0; hit <= next(3); hit++) {
            const bytes = turns[next(turns.length)]![1];
            // Most damage goes where it confuses a reader most: a header.
            bytes[next(next(2) === 0 ? Math.min(12, bytes.length) : bytes.length)] = next(256);
          }
          if (run < from) continue;
          const found = leaked(record({ protocol }, turns), everything(planted));
          if (found.length > 0) expect([run, found]).toEqual([run, []]);
        }
      });
    }
  });
}

describe("messages nobody knows", () => {
  test("PostgreSQL: the type and the length, and no byte of the body", () => {
    const planted = postgresConversation();
    const lines = parseTrace(record({ protocol: "postgres" }, planted.turns)).lines.filter((line) => line.m === "Unknown");
    expect(lines.map((line) => Object.keys(line))).toEqual([
      ["c", "d", "m", "code", "len"],
      ["c", "d", "m", "code", "len", "w"],
    ]);
  });

  test("PostgreSQL: a type that is no letter gives the stream up", () => {
    const trace = record({ protocol: "postgres" }, [["<", concat([0x01, 0, 0, 0, 8], "abcd")]]);
    expect(trace.split("\n")[1]).toBe('{"c":0,"d":"<","lost":"malformed"}');
  });

  test("MySQL: the command's code and length; its answer's packets, their length alone", () => {
    const planted = mysqlConversation();
    const lines = parseTrace(record({ protocol: "mysql" }, planted.turns)).lines;
    const at = lines.findIndex((line) => line.m === "Command");
    expect([Object.keys(lines[at]!), lines[at]!.code, Object.keys(lines[at + 1]!), lines[at + 1]!.m]).toEqual([["c", "d", "m", "code", "len", "w"], 0x55, ["c", "d", "m", "len"], "Packet"]);
  });
});

describe("a stream that cannot be followed says so and keeps no bytes", () => {
  const behind = "c2VjcmV0c2VjcmV0c2VjcmV0c2Vj";
  const lostLine = (protocol: "postgres" | "mysql", turns: Turn[]): unknown => parseTrace(record({ protocol }, turns)).lines.at(-1);

  test("TLS: asked and agreed, or direct", () => {
    const ssl = concat([0, 0, 0, 8, 0x04, 0xd2, 0x16, 0x2f]);
    expect(lostLine("postgres", [[">", ssl], ["<", concat("S")], [">", concat(behind)], ["<", concat(behind)]])).toEqual({ c: 0, d: "<", lost: "encrypted" });
    expect(lostLine("postgres", [[">", concat([0x16, 0x03, 0x01], behind)]])).toEqual({ c: 0, d: ">", lost: "encrypted" });
  });

  test("TLS refused: the conversation goes on", () => {
    const planted = postgresConversation();
    const ssl = concat([0, 0, 0, 8, 0x04, 0xd2, 0x16, 0x2f]);
    const lines = parseTrace(record({ protocol: "postgres" }, [[">", ssl], ["<", concat("N")], planted.turns[0]!])).lines;
    expect(lines.map((line) => line.m)).toEqual(["SSLRequest", "SSLResponse", "Startup"]);
  });

  test("MySQL TLS and compression", () => {
    const greeting = mysqlConversation().turns[0]!;
    const response = (flags: number, ...rest: number[]): Turn => [">", concat([32 + rest.length, 0, 0, 1, flags & 255, (flags >>> 8) & 255, (flags >>> 16) & 255, (flags >>> 24) & 255], new Array(28).fill(0), rest)];
    expect(lostLine("mysql", [greeting, response(0x200 | 0x800), [">", concat(behind)]])).toEqual({ c: 0, d: ">", lost: "encrypted" });
    const offered = greeting[1].slice();
    // The greeting offers compression too.
    offered[4 + 1 + 6 + 4 + 8 + 1] = offered[4 + 1 + 6 + 4 + 8 + 1]! | 0x20;
    const login: Turn = [">", concat([35, 0, 0, 1, 0x20, 0x02, 0, 0], new Array(28).fill(0), "u", [0, 0])];
    expect(lostLine("mysql", [["<", offered], login, ["<", concat([7, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0])], ["<", concat(behind)]])).toEqual({ c: 0, d: "<", lost: "compressed" });
  });
});

describe("planted defects in a copy of the rules", () => {
  const caught = (protocol: "postgres" | "mysql", rules: Rules, values = false): string[] => {
    const planted = protocol === "postgres" ? postgresConversation() : mysqlConversation();
    return leaked(record({ protocol, rules, values }, planted.turns), secretsOf(planted, values));
  };
  const names = (found: string[]): string[] => [...new Set(found.map((each) => each.split(" ")[0]!))].sort();

  test("a cell marked safe", () => {
    expect(names(caught("postgres", mutated({ "DataRow.values": "keep" })))).toEqual(["cell", "literal"]);
    expect(names(caught("mysql", mutated({ "Row.values": "keep", "BinaryRow.values": "keep" })))).toEqual(["cell"]);
  });

  test("an error text kept", () => {
    expect(names(caught("postgres", mutated({ "ErrorResponse.text": "keep" })))).toEqual(["errorDetail", "errorMessage"]);
    expect(names(caught("mysql", mutated({ "Err.text": "keep" })))).toEqual(["errorMessage"]);
  });

  test("an unknown message dumped", () => {
    expect(names(caught("postgres", mutated({ "Unknown.data": "keep" })))).toEqual(["unknown"]);
    expect(names(caught("mysql", mutated({ "Command.data": "keep" })))).toEqual(["unknown"]);
  });

  test("the opt-in letting a credential through", () => {
    expect(names(caught("postgres", mutated({ "AuthResponse.data": "value" }), true))).toEqual(["nonce", "password", "proof"]);
    expect(names(caught("postgres", mutated({ "BackendKeyData.secret": "value" }), true))).toEqual(["cancelKey"]);
    expect(names(caught("mysql", mutated({ "HandshakeResponse41.auth": "value" }), true))).toEqual(["scramble"]);
    expect(names(caught("mysql", mutated({ "AuthResponse.data": "value" }), true))).toEqual(["password", "scramble"]);
    expect(names(caught("mysql", mutated({ "Greeting.salt": "value", "Greeting.salt2": "value" }), true))).toEqual(["salt", "salt2"]);
  });

  test("a parameter name's value taken for safe", () => {
    expect(names(caught("postgres", { ...RULES, settings: new Set([...RULES.settings, "application_name"]) }))).toEqual(["application"]);
  });
});

describe("the recorder's own errors", () => {
  const planted = postgresConversation();
  const trace = record({ protocol: "postgres" }, planted.turns);
  const message = (run: () => unknown): string => {
    try {
      run();
    } catch (error) {
      return (error as Error).message;
    }
    return "no error";
  };

  test("name a line, a mark or a rule, never a byte of them", () => {
    const secret = planted.credentials.password as string;
    expect(message(() => parseTrace(`${trace}${secret}\n`))).toBe(`line ${trace.split("\n").length} is not a line of a wire trace`);
    expect(message(() => parseTrace(`{"format":"${secret}"}\n`))).toBe("not a trace of format okdriver-wire-trace/1");
    expect(message(() => new Recorder({ protocol: "postgres" }).mark(`${secret}\n`))).toBe("a mark is 1 to 64 letters, digits, spaces and . _ : -");
    expect(message(() => count(trace, { from: secret }))).toBe("the trace has no mark of that name");
    expect(message(() => compare(secret, trace))).toBe("line 1 is not a line of a wire trace");
  });

  test("an error inside it gives the connection up and says only that", () => {
    const rules = { fields: RULES.fields, settings: RULES.settings, parameters: { has: (name: string) => { throw new Error(`${name} ${String(planted.credentials.password)}`); } } as unknown as Set<string> };
    const broken = record({ protocol: "postgres", rules }, planted.turns);
    expect(broken.split("\n")[1]).toBe('{"c":0,"d":">","lost":"recorder"}');
    expect(leaked(broken, everything(planted))).toEqual([]);
  });
});

describe("a value the recorder keeps", () => {
  test("is masked above 4 KiB, and hex where it is no text", () => {
    const row = (value: Uint8Array): Turn => ["<", pg("D", [0, 1, 0, 0, value.length >> 8, value.length & 255], value)];
    const lines = parseTrace(record({ protocol: "postgres", values: true }, [row(concat([0, 255, 1])), row(new Uint8Array(5000).fill(65))])).lines;
    expect(lines.map((line) => line.values)).toEqual([[{ x: "00ff01" }], ["*"]]);
  });
});
