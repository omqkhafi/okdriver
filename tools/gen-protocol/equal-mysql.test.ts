// The MySQL-family core on the generated reader tells the sink exactly what the hand-written core told it
// before it was deleted (ADR 070): fixtures/golden.json holds the hashes, recorded from that core.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bytes, RowMode } from "../../src/platform/contracts/index.ts";
import { generate, type Plant } from "./generate.ts";
import { MariadbFrontendReader } from "./generated/mariadb-frontend.ts";
import { MysqlFrontendReader } from "./generated/mysql-frontend.ts";
import { fixed, small } from "./harness/chunks.ts";
import { allocator } from "./harness/drive.ts";
import { golden, hashed } from "./harness/golden.ts";
import { core as make, replay, trace, type Make, type Session, type Step } from "./harness/mysql-drive.ts";
import type { MysqlFamilyCore } from "../../src/engines/mysql-family/core.ts";
import { seal } from "../../src/platform/credentials.ts";
import { MYSQL_BACKEND } from "./targets.ts";

const ENGINES = ["mysql", "mariadb"] as const;
const recorded = (name: string): { stream: Buffer; session: Session } => ({
  stream: readFileSync(new URL(`./fixtures/${name}.bin`, import.meta.url)),
  session: JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8")) as Session,
});

/** The core's whole-stream trace, which must be the recorded one; every other chunking is compared with it. */
const checked = (session: Session, stream: Buffer, name: string): string[] => {
  const whole = trace(make, session, [stream]);
  expect(hashed(whole), name).toBe(golden[name]!);
  return whole;
};
const same = (whole: string[], session: Session, chunks: Buffer[], label: string): void => {
  expect(trace(make, session, chunks), label).toEqual(whole);
};
const everySplit = (whole: string[], session: Session, stream: Buffer): void => {
  const joined = whole.join("\n");
  for (let i = 0; i <= stream.length; i++) {
    const chunks = [stream.subarray(0, i), stream.subarray(i)];
    const got = trace(make, session, chunks).join("\n");
    // Compared as strings first: a matcher per split is what makes this slow.
    if (got !== joined) expect(got, `split at ${i}`).toBe(joined);
  }
};

describe("equal to the hand-written core", () => {
  for (const engine of ENGINES) {
    for (const name of ["data", "mixed", "splits", "no-database"]) {
      test(`${engine} ${name}: whole, 16 KB, 1 to 127 bytes, 1 byte`, () => {
        const { stream, session } = recorded(`${engine}-${name}`);
        const whole = checked(session, stream, `${engine} ${name}`);
        // The recording was read to its end: the login and one answer for each statement, more for a reset.
        const answers = whole.filter((e) => /^(loggedIn|result|failure)/.test(e)).length;
        expect(answers).toBeGreaterThanOrEqual(session.steps.length + 1);
        expect(whole.join("\n")).not.toContain("thrown");
        same(whole, session, fixed(stream, 16 * 1024), "16 KB");
        for (const seed of [1, 2, 3]) same(whole, session, small(stream, seed), `small, seed ${seed}`);
        same(whole, session, fixed(stream, 1), "1 byte");
      });
    }
    for (const name of ["splits", "no-database", "mixed"]) {
      test(`${engine} ${name}: every split in two`, () => {
        const { stream, session } = recorded(`${engine}-${name}`);
        everySplit(checked(session, stream, `${engine} ${name}`), session, stream);
      }, 300_000);
    }
  }
});

// What a well-behaved server does not send in a recording.
const packet = (sequence: number, ...body: (Buffer | number[])[]): Buffer => {
  const b = Buffer.concat(body.map((x) => Buffer.from(x)));
  return Buffer.concat([Buffer.from([b.length & 0xff, (b.length >> 8) & 0xff, b.length >> 16, sequence]), b]);
};
const z = (s: string): Buffer => Buffer.from(`${s}\0`);
const lenenc = (s: string | Buffer): Buffer => {
  const b = Buffer.from(s);
  return Buffer.concat([Buffer.from(b.length < 0xfb ? [b.length] : [0xfc, b.length & 0xff, b.length >> 8]), b]);
};
const word = (n: number): number[] => [n & 0xff, (n >> 8) & 0xff];
const TRACKS = 0x800000;
const greeting = (capabilities: number | null): Buffer =>
  packet(0, [10], z("8.4.0"), [7, 0, 0, 0x80], Buffer.alloc(8, 1), [0], word(0xffff), ...(capabilities === null ? [] : [[255], word(2), word(capabilities >>> 16), [21], Buffer.alloc(10), Buffer.alloc(13, 2), z("mysql_native_password")]));
const ok = (status = 2, state?: string, affected: number[] = [0]): Buffer => {
  if (state === undefined) return packet(1, [0], affected, [0], word(status), word(0));
  const entry = Buffer.concat([Buffer.from([5]), lenenc(lenenc(state))]);
  return packet(1, [0], affected, [0], word(status | 0x4000), word(0), lenenc(""), lenenc(entry));
};
const err = (errno: number, state: string | null, message: string): Buffer => packet(1, [0xff], word(errno), Buffer.from(state === null ? message : `#${state}${message}`));
const column = (name: string, type: number, charset = 45): Buffer =>
  packet(2, lenenc("def"), lenenc(""), lenenc(""), lenenc(""), lenenc(name), lenenc(name), [12], word(charset), [0, 0, 0, 0], [type], word(0), [0], word(0));
const row = (...cells: (string | Buffer | null)[]): Buffer => packet(3, ...cells.map((c) => (c === null ? [0xfb] : lenenc(c))));
const end = (status = 2): Buffer => packet(4, [0xfe], [0], [0], word(status), word(0));
const resultSet = (columns: Buffer[], rows: Buffer[], status = 2): Buffer[] => [packet(1, [columns.length]), ...columns, ...rows, end(status)];
const verify = (time = "+00:00"): Buffer[] =>
  resultSet([column("a", 253), column("b", 253)], [row("character_set_client", "utf8mb4"), row("character_set_connection", "utf8mb4"), row("character_set_results", "utf8mb4"), row("pseudo_thread_id", "2147483655"), row("time_zone", time)]);
/** The server's answer to the login's `select @@version_comment limit 1`. */
const identify = (): Buffer[] => resultSet([column("@@version_comment", 253)], [row("MySQL Community Server - GPL")]);
const login = (): Buffer[] => [greeting(TRACKS), packet(2, [0xfe], z("mysql_native_password"), Buffer.alloc(20)), packet(4, [1, 3]), ok(), ok(), ok(), ...identify(), ...verify(), ok()];
const q = (mode: RowMode): Step => ({ sql: "select", mode });
const of = (steps: Step[]): Session => ({ database: "d", collation: 45, steps });
const synthetic: { [name: string]: { session: Session; stream: Buffer; seen: string[] } } = {
  statements: {
    session: of([q("object"), q("array"), q("array"), q("array"), q("array"), q("array"), q("array"), q("array")]),
    stream: Buffer.concat([
      ...login(),
      ...resultSet([column("__proto__", 3), column("näme", 253), column("b", 252, 63)], [row("1", "é✓", Buffer.from([0, 255])), row(null, "x".repeat(300), null)]),
      // The same columns again, then one that differs behind an unchanged one.
      ...resultSet([column("__proto__", 3), column("näme", 253), column("b", 252, 63)], [row("2", "", "")]),
      ...resultSet([column("__proto__", 3), column("other", 8)], [row("3", "not a number")]),
      ok(3, "T_______", [0xfc, 1, 1]),
      ok(3, "T___R___", [0xfe, 1, 0, 0, 0, 0, 0, 0, 0]),
      ok(3, "T_______"),
      // A refusal inside a transaction: the server is asked what is left of it.
      err(1062, "23000", "dup"),
      ok(2, "________"),
      err(1064, "42000", "syntax"),
      err(9, "HY000", "the ping is refused too"),
    ]),
    seen: ["restarts 1", "the value is not in the form its type needs", "errno:1062", "errno:1064", "sqlState:\"23000\""],
  },
  refusedEarly: { session: of([]), stream: err(1040, null, "Too many connections"), seen: ["errno:1040", "sqlState:\"\"", "true"] },
  refusedAtAuth: { session: of([]), stream: Buffer.concat([greeting(0), err(1045, "28000", "denied")]), seen: ["errno:1045"] },
  otherAuth: { session: of([]), stream: Buffer.concat([greeting(0), packet(2, [1, 4])]), seen: ["unsupported-auth"] },
  unknownAuth: { session: of([]), stream: Buffer.concat([greeting(0), packet(2, [2])]), seen: ["unsupported-auth"] },
  // A greeting that ends before the high half of the capabilities: no tracking.
  shortGreeting: { session: of([]), stream: Buffer.concat([greeting(null), ok(), ok(), ok(), ...identify(), ...verify("+03:00")]), seen: ["pin-mismatch"] },
  pinRefused: { session: of([]), stream: Buffer.concat([greeting(0), ok(), err(1193, "HY000", "unknown variable")]), seen: ["errno:1193", "true"] },
  trackRefused: { session: of([]), stream: Buffer.concat([greeting(TRACKS), ok(), ok(), ok(), ...identify(), ...verify(), err(1193, "HY000", "unknown")]), seen: ["loggedIn"] },
};

describe("synthetic streams", () => {
  for (const [name, { session, stream, seen }] of Object.entries(synthetic)) {
    test(`${name}: every split in two, one byte at a time, small chunks`, () => {
      const whole = checked(session, stream, `mysql-family synthetic ${name}`);
      for (const s of seen) expect(whole.join("\n")).toContain(s);
      expect(whole.join("\n")).not.toContain("thrown");
      everySplit(whole, session, stream);
      same(whole, session, fixed(stream, 1), "1 byte");
      for (let seed = 1; seed <= 20; seed++) same(whole, session, small(stream, seed, 17), `seed ${seed}`);
    }, 60_000);
  }

  test("an unknown handshake version and a split packet are refused", () => {
    for (const bad of [packet(0, [9], z("3.23")), Buffer.from([0xff, 0xff, 0xff, 0])]) {
      expect(trace(make, of([]), [bad]).join()).toContain("thrown");
    }
  });
});

describe("planted faults are seen", () => {
  const src = new URL("../../src/", import.meta.url).pathname;
  const contracts = `${src}platform/contracts/index.ts`;
  for (const plant of ["drop-field", "short-skip"] satisfies Plant[]) {
    test(plant, async () => {
      const dir = mkdtempSync(join(tmpdir(), "okd-proto-"));
      try {
        const file = join(dir, `${plant}.ts`);
        const core = join(dir, "core.ts");
        writeFileSync(file, generate(readFileSync(new URL("../../spec/protocol/mysql-family.json", import.meta.url), "utf8"), { ...MYSQL_BACKEND, contracts }, plant));
        writeFileSync(core, readFileSync(`${src}engines/mysql-family/core.ts`, "utf8").replaceAll("../../platform/", `${src}platform/`).replace("./reader.ts", file));
        const { MysqlFamilyCore: Planted } = (await import(core)) as { MysqlFamilyCore: typeof MysqlFamilyCore };
        const planted: Make = (sink, session, bytes = allocator) => new Planted(sink, bytes, seal({ user: "okd", ...(session.database === null ? {} : { database: session.database }) }), { collation: session.collation });
        const { stream, session } = recorded("mysql-mixed");
        expect(hashed(trace(planted, session, [stream]))).not.toBe(golden["mysql mixed"]!);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});

/** The client's packets: the reader generated from the tables takes apart what the core writes. */
describe("frontend tables against what the core sends", () => {
  for (const engine of ENGINES) {
    test(engine, () => {
      const seen: unknown[] = [];
      const text = (b: Bytes, s: number, e: number): string => b.toString("utf8", s, e);
      const Base = (engine === "mysql" ? MysqlFrontendReader : MariadbFrontendReader) as typeof MariadbFrontendReader;
      class Recorder extends Base {
        private handshake = false;
        protected packet(b: Bytes, s: number, e: number, sequence: number): void {
          if (sequence !== 0) {
            this.handshake = true;
            return this.readHandshakeResponse41(b, s, e);
          }
          const read = { 1: this.readComQuit, 2: this.readComInitDb, 3: this.readComQuery, 14: this.readComPing, 31: this.readComResetConnection }[b[s]!];
          read!.call(this, b, s, e);
        }
        protected onHandshakeResponse41(b: Bytes, ...v: number[]): void {
          // MariaDB's handshake has one more integer than MySQL's.
          const [capabilities, maxPacket, charset, ...rest] = v;
          const extended = engine === "mariadb" ? rest.shift() : undefined;
          const [us, ue, length, as, ae, ds, de, ps, pe] = rest as number[];
          seen.push(["Handshake", (capabilities! & 0x200) !== 0, maxPacket, charset, extended, text(b, us!, ue!), length, ae! - as!, text(b, ds!, de!), text(b, ps!, pe!)]);
        }
        protected onComQuit(): void {
          seen.push(["ComQuit"]);
        }
        protected onComInitDb(b: Bytes, _: number, s: number, e: number): void {
          seen.push(["ComInitDb", text(b, s, e)]);
        }
        protected onComQuery(b: Bytes, _: number, s: number, e: number): void {
          seen.push(["ComQuery", text(b, s, e)]);
        }
        protected onComPing(): void {
          seen.push(["ComPing"]);
        }
        protected onComResetConnection(): void {
          seen.push(["ComResetConnection"]);
        }
      }
      const { stream, session } = recorded(`${engine}-splits`);
      const sent: Buffer[] = [];
      const driven = replay(session, () => {}, (b) => void sent.push(Buffer.from(b)));
      const core = make(driven.sink, session);
      driven.attach(core);
      core.receive(stream, 0, stream.length);
      sent.push(Buffer.from((core as unknown as { ping(): Buffer }).ping()), Buffer.from((core as unknown as { terminate(): Buffer }).terminate()));
      const bytes = Buffer.concat(sent);
      const reader = new Recorder(allocator);
      for (const chunk of fixed(bytes, 1)) reader.receive(chunk, 0, chunk.length);
      // One write can hold several commands, so the packets are counted by their headers.
      let packets = 0;
      for (let o = 0; o < bytes.length; o += 4 + bytes.readUIntLE(o, 3)) packets++;
      expect(seen.length).toBe(packets);
      expect(seen[0]).toEqual(["Handshake", true, 0x1000000, session.collation, engine === "mariadb" ? 0 : undefined, "okd", 0, 0, "okd", "mysql_native_password"]);
      for (const want of [["ComQuery", "select 1 as `__proto__`, 2 as `näme`"], ["ComResetConnection"], ["ComInitDb", "okd"], ["ComPing"], ["ComQuit"]]) expect(seen).toContainEqual(want);
    });
  }
});
