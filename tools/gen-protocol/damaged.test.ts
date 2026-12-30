// No field crosses its end (ADR 081). Every length and count in the answers of the golden traces is made
// wrong, with a second statement's answer behind it in the same bytes. What the core may then say: what it
// says of the undamaged bytes, all of it or a first part, and then nothing or a protocol violation. A cell
// with a byte from outside its message, or another statement's row, is neither.
import { describe, expect, test } from "bun:test";
import * as familyCore from "../../src/engines/mysql-family/core.ts";
import { codecs } from "../../src/engines/postgres/codecs.ts";
import * as postgresCore from "../../src/engines/postgres/core.ts";
import { mariadb } from "../../src/engines/mariadb/index.ts";
import { mysql } from "../../src/engines/mysql/index.ts";
import { postgres } from "../../src/engines/postgres/index.ts";
import { DriverError, type Bytes, type Pool, type Transport, type TransportEvents, type WireCore, type WireSink } from "../../src/platform/contracts/index.ts";
import { seal } from "../../src/platform/credentials.ts";
import { createWirePool } from "../../src/platform/index.ts";
import { small } from "./harness/chunks.ts";
import { answers, behind, BEHIND, idle, bytesOf, damages, type Answer, type Damage, type Message } from "./harness/damage.ts";
import { allocator, show } from "./harness/drive.ts";
import { plantedCore } from "./harness/planted.ts";

const ENGINES = { postgres, mysql, mariadb };
type Name = keyof typeof ENGINES;
const NAMES = Object.keys(ENGINES) as Name[];
type Make = (sink: WireSink) => WireCore;

const makerOf = (name: Name, on: { PostgresCore?: typeof postgresCore.PostgresCore; MysqlFamilyCore?: typeof familyCore.MysqlFamilyCore } = { ...postgresCore, ...familyCore }): Make =>
  name === "postgres"
    ? (sink) => new on.PostgresCore!(sink, allocator, seal({ user: "u" }), codecs)
    : (sink) => new on.MysqlFamilyCore!(sink, allocator, seal({ user: "u", database: "d" }), { collation: name === "mysql" ? 255 : 45 });

/** What the core tells of a stream that holds the login, one answer and the one behind it. */
interface Told {
  readonly events: readonly string[];
  readonly thrown: string | undefined;
}
function tell(make: Make, command: Answer["command"], chunks: readonly Buffer[]): Told {
  const events: string[] = [];
  const core = make({
    reply: () => {},
    loggedIn: (facts, tx) => {
      events.push(`loggedIn ${show({ ...facts, params: { ...facts.params } })} ${tx}`);
      core.messageLimit = 64 * 1024 * 1024;
      if (command === "reset") core.release("all", false);
      else core.query("select", [], "array");
      core.query("select", [], "array");
    },
    result: (result, tx) => events.push(`result ${show(result)} ${tx}`),
    // The text of a server's error reaches no caller (ADR 061), and it has no length but its packet's.
    failure: (error, tx, fatal) => events.push(`failure ${show({ ...(error as object), ...((error as { kind: string }).kind === "server" ? { message: "" } : {}) })} ${tx} ${fatal}`),
  });
  // One buffer, reused, with the chunk somewhere inside, as a transport does it. What is behind the chunk
  // is not zero: a read past the end does not look like an empty value.
  const shared = Buffer.alloc(16 + Math.max(...chunks.map((c) => c.length)));
  try {
    for (const chunk of chunks) {
      shared.fill(0x41);
      shared.set(chunk, 3);
      core.receive(shared as Bytes, 3, 3 + chunk.length);
    }
  } catch (e) {
    return { events, thrown: e instanceof Error ? e.message : show(e) };
  }
  return { events, thrown: undefined };
}

interface Case {
  readonly name: string;
  readonly command: Answer["command"];
  readonly stream: Buffer;
  /** Where the login ends in it. 0: the login is what is damaged. */
  readonly login: number;
  readonly right: Told;
}

const made = new Map<Name, Case[]>();
function cases(engine: Name): Case[] {
  if (!made.has(engine)) made.set(engine, damaged(engine));
  return made.get(engine)!;
}

/** Each stream is the login, one answer and the answer behind it. The login's own lengths are cases too. */
function damaged(engine: Name): Case[] {
  const sequences = engine !== "postgres";
  const { login, answers: recorded } = answers(engine);
  const after = behind(engine);
  const out: Case[] = [];
  const add = (from: string, command: Answer["command"], before: readonly Message[], damaged: readonly Message[], next: readonly Message[]): void => {
    const [head, tail] = [bytesOf(before, sequences), bytesOf(next, sequences)];
    const of = (damage?: Damage): Buffer => Buffer.concat([head, bytesOf(damaged, sequences, damage), tail]);
    const right = tell(makerOf(engine), command, [of()]);
    expect(right.thrown, from).toBeUndefined();
    // Read to the end. Behind a COPY FROM STDIN nothing is served on that connection.
    if (!right.events.some((e) => e.endsWith("true"))) expect(right.events.at(-1), from).toContain(BEHIND);
    for (const damage of damages(damaged, sequences)) {
      const mark = damage.mark === "frame" ? "length of the message" : damage.mark.name;
      out.push({ name: `${from}: ${damaged[damage.message]!.name} ${damage.message}, ${mark}, ${damage.change}`, command, stream: of(damage), login: head.length, right });
    }
  };
  add(`${engine} login`, "query", [], login, [...after, ...after]);
  for (const answer of recorded) add(answer.from, answer.command, login, answer.messages, after);
  return out;
}

const ways = (stream: Buffer): Buffer[][] => [[stream], small(stream, 1, 17), small(stream, 2, 64)];

type End = "right" | "violation" | "waits" | "WRONG";
function endOf(make: Make, c: Case, chunks: readonly Buffer[]): End {
  const { events, thrown } = tell(make, c.command, chunks);
  if (events.some((e, i) => e !== c.right.events[i])) return "WRONG";
  if (thrown !== undefined) return "violation";
  return events.length === c.right.events.length ? "right" : "waits";
}

const waiting: { engine: Name; c: Case }[] = [];
const ends = new Map<Name, Record<End, number>>();

describe("every length of the golden traces, damaged", () => {
  for (const engine of NAMES) {
    test(engine, () => {
      const all = cases(engine);
      const count: Record<End, number> = { right: 0, violation: 0, waits: 0, WRONG: 0 };
      const wrong: string[] = [];
      for (const c of all) {
        const [whole, ...split] = ways(c.stream).map((chunks) => endOf(makerOf(engine), c, chunks));
        count[whole!]++;
        if (whole === "WRONG" || split.some((end) => end !== whole)) wrong.push(`${c.name}: ${[whole, ...split].join(", ")}`);
        if (whole === "waits") waiting.push({ engine, c });
      }
      ends.set(engine, count);
      console.log(`${engine}: ${all.length} damaged lengths, each whole and in two splits: ${count.violation} refused, ${count.right} changed nothing, ${count.waits} left the core waiting for bytes`);
      expect(wrong).toEqual([]);
      expect(count.violation).toBeGreaterThan(count.waits);
    }, 60_000);
  }
});

/**
 * A server in memory: the login, then to the first command `answer` whole, and nothing more. Its second
 * connection is the one that asks what became of the statement (ADR 075), and is told that nothing runs.
 */
function scripted(engine: Name, c: Case): { open: () => Transport; opened: number } {
  const sequences = engine !== "postgres";
  const login = bytesOf(answers(engine).login, sequences);
  const self = {
    opened: 0,
    open: (): Transport => {
      const first = self.opened++ === 0;
      let events: TransportEvents | undefined;
      let told = false;
      const send = (b: Buffer): void => void setImmediate(() => events?.data(b as Bytes, 0, b.length));
      return {
        alloc: allocator.alloc,
        byteLength: allocator.byteLength,
        open: async (_endpoint, e) => {
          events = e;
          send(first ? c.stream.subarray(0, c.login === 0 ? c.stream.length : c.login) : login);
        },
        write: (chunk) => {
          const text = Buffer.from(chunk).toString("latin1");
          if (told || !text.includes(first ? "the first" : engine === "postgres" ? "pg_stat_activity" : "processlist")) return;
          told = true;
          send(first ? c.stream.subarray(c.login) : bytesOf(idle(engine), sequences));
        },
        close: () => void (events = undefined),
      };
    },
  };
  return self;
}

test("a length that leaves the core waiting does not leave the caller waiting: the statement fails and the connection goes", async () => {
  expect(waiting.length).toBeGreaterThan(0);
  const outcomes = new Map<string, number>();
  await Promise.all(
    waiting.map(async ({ engine, c }) => {
      const server = scripted(engine, c);
      const pool: Pool = createWirePool(ENGINES[engine], server.open, { endpoint: { host: "", port: 0 }, credentials: { user: "u", database: "d" }, max: 1, suspectAfterMs: 20, connectTimeoutMs: 300, pingAfterIdleMs: false });
      const ended = async (promise: Promise<unknown>): Promise<string> => {
        const error = await Promise.race([promise.then(() => "answered", (e: unknown) => e), new Promise((resolve) => setTimeout(resolve, 5000, "waits"))]);
        return error instanceof DriverError ? error.condition ?? error.class : String(error);
      };
      const connecting = pool.connect();
      let end = await ended(connecting);
      // A damage in the login's last message can come behind all that the login needs.
      if (end === "answered") {
        const conn = await connecting;
        end = await ended(conn.query("the first"));
        // Its own answer can be whole, and the wait then belongs to the statement behind it.
        if (conn.state === "ready") end = await ended(conn.query("the second"));
        // The bytes behind a right answer belonged to no statement, and the connection went with them.
        else if (end === "answered") end = "right, and the connection discarded";
        expect(conn.state, c.name).toBe("broken");
        conn.release();
      } else expect(c.login, c.name).toBe(0);
      outcomes.set(end, (outcomes.get(end) ?? 0) + 1);
      expect(["dead-peer-in-flight", "connect-failed", "connect-timeout", "protocol-violation", "right, and the connection discarded"], c.name).toContain(end);
      await pool.close();
    }),
  );
  console.log(`of ${waiting.length} that wait: ${[...outcomes].map(([end, n]) => `${n} end as ${end}`).join(", ")}`);
}, 60_000);

describe("a planted generator is caught", () => {
  // The fault itself is looked for, not any difference.
  const seen = async (engine: Name, plant: "no-bound" | "caught-bound", fault: (event: string) => boolean): Promise<boolean> => {
    const make = makerOf(engine, await plantedCore(engine === "postgres" ? "postgres" : "mysql-family", plant));
    return cases(engine).some((c) => tell(make, c.command, [c.stream]).events.some((e, i) => e !== c.right.events[i] && fault(e)));
  };
  for (const engine of NAMES) {
    test(`${engine}: the bound left out, a result with other cells reaches the caller`, async () => {
      expect(await seen(engine, "no-bound", (e) => e.startsWith("result"))).toBe(true);
    });
  }
  // Only PostgreSQL's row has a `try` around its values: the MySQL family decodes behind the reader.
  test("postgres: the bound's error caught by the row's try, a codec failure that keeps the connection", async () => {
    expect(await seen("postgres", "caught-bound", (e) => e.startsWith("failure") && e.includes('kind:"codec"') && e.endsWith("false"))).toBe(true);
  });
});
