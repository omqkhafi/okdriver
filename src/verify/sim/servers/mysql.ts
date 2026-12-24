// A scripted server of the MySQL family, MySQL or MariaDB: the login with an empty password, COM_QUERY
// with text result sets and CLIENT_DEPRECATE_EOF, the status flags and the transaction tracker of the OK
// packet, ping, reset, KILL QUERY on a second connection and the statements of the driver's own checks.
// It frames the protocol itself, not with the driver's reader.
import { join, text, utf8 } from "../bytes.ts";
import { actionOf, rowsInOrder, type Action, type Link, type Peer, type Row, type ServerDefinition, type ServerEnvironment, type SimServer } from "../server.ts";
import type { Event } from "../time.ts";

const IN_TRANS = 1, AUTOCOMMIT = 2, STATE_CHANGED = 0x4000;
const VAR_STRING = 253, LONG = 3;
const CLIENT_SESSION_TRACK = 0x800000;

const int16 = (v: number): number[] => [v & 255, (v >>> 8) & 255];
const lenenc = (v: number): number[] => (v < 251 ? [v] : [0xfc, v & 255, (v >>> 8) & 255]);
const lenencString = (s: string): Uint8Array => join([lenenc(utf8(s).length), utf8(s)]);
const packet = (sequence: number, payload: Uint8Array): Uint8Array => join([[payload.length & 255, (payload.length >>> 8) & 255, (payload.length >>> 16) & 255, sequence], payload]);

export interface Flavor {
  readonly name: "mysql" | "mariadb";
  readonly version: string;
  /** The server asks the client to switch its authentication plugin before the OK. */
  readonly switches: boolean;
}

interface Transaction {
  readonly rows: Row[];
  /** The eight flags of the transaction tracker. */
  readonly flags: string[];
}

const OFF = "________";

class Session implements Peer {
  readonly thread: number;
  private input: Uint8Array = new Uint8Array(0);
  private readonly commands: Uint8Array[] = [];
  private step: "login" | "switch" | "commands" = "login";
  private capabilities = 0;
  private tx: Transaction | undefined;
  private tracking = false;
  private stated = OFF;
  private sleeping: Event | undefined;
  private reading: Event | undefined;
  private lost = false;

  private readonly server: FamilyServer;
  private readonly env: ServerEnvironment;
  private readonly link: Link;
  private readonly flavor: Flavor;

  constructor(server: FamilyServer, env: ServerEnvironment, link: Link, flavor: Flavor) {
    this.server = server;
    this.env = env;
    this.link = link;
    this.flavor = flavor;
    this.thread = env.store.nextPid();
  }

  private send(sequence: number, name: string, ...parts: readonly (Uint8Array | readonly number[])[]): void {
    this.env.trace.add(this.link.id, "<", `msg ${name}`);
    this.out.push(packet(sequence, join(parts)));
  }

  private out: Uint8Array[] = [];
  private flush(): void {
    if (this.out.length === 0) return;
    const bytes = join(this.out);
    this.out = [];
    if (!this.lost) this.link.send(bytes);
  }

  greet(): void {
    const scramble = utf8("abcdefghijklmnopqrst");
    const capabilities = 0x0000f7ff | 0x00080000 | 0x01000000 | CLIENT_SESSION_TRACK;
    this.send(
      0,
      "greeting",
      [10],
      utf8(this.flavor.version),
      [0, this.thread & 255, (this.thread >>> 8) & 255, (this.thread >>> 16) & 255, (this.thread >>> 24) & 255],
      scramble.subarray(0, 8),
      [0],
      int16(capabilities & 0xffff),
      [255],
      int16(AUTOCOMMIT),
      int16(capabilities >>> 16),
      [21, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      scramble.subarray(8),
      [0],
      utf8("mysql_native_password"),
      [0],
    );
    this.flush();
  }

  data(bytes: Uint8Array): void {
    this.input = join([this.input, bytes]);
    while (this.input.length >= 4) {
      const size = 4 + (this.input[0]! | (this.input[1]! << 8) | (this.input[2]! << 16));
      if (this.input.length < size) break;
      const whole = this.input.slice(0, size);
      this.input = this.input.slice(size);
      this.commands.push(whole);
    }
    this.wake();
  }

  private wake(): void {
    if (this.reading !== undefined || this.sleeping !== undefined || this.commands.length === 0) return;
    this.reading = this.env.time.after(this.env.next(3), `backend ${this.link.id}`, () => {
      this.reading = undefined;
      this.run();
    });
  }

  private run(): void {
    while (this.sleeping === undefined) {
      const next = this.commands.shift();
      if (next === undefined) break;
      this.take(next[3]!, next.subarray(4));
      this.flush();
    }
    if (this.lost && this.sleeping === undefined) this.end();
  }

  private take(sequence: number, body: Uint8Array): void {
    if (this.step === "login") {
      this.env.trace.add(this.link.id, ">", "msg login");
      this.capabilities = (body[0]! | (body[1]! << 8) | (body[2]! << 16) | (body[3]! << 24)) >>> 0;
      if (!this.flavor.switches) return this.accepted(sequence + 1);
      this.step = "switch";
      return this.send(sequence + 1, "auth-switch", [0xfe], utf8("caching_sha2_password"), [0], utf8("abcdefghijklmnopqrst"), [0]);
    }
    if (this.step === "switch") {
      this.env.trace.add(this.link.id, ">", "msg auth");
      return this.accepted(sequence + 1);
    }
    const code = body[0]!;
    this.env.trace.add(this.link.id, ">", `msg command ${code}`);
    if (code === 0x01) {
      this.lost = true;
      return this.link.close();
    }
    if (code === 0x0e || code === 0x02) return this.ok(1, 0);
    if (code === 0x1f) {
      this.tx = undefined;
      this.tracking = false;
      this.stated = OFF;
      return this.ok(1, 0);
    }
    if (code === 0x03) return this.query(text(body, 1));
    this.fail(1, 1047, "08S01", "unknown command");
  }

  private accepted(sequence: number): void {
    this.step = "commands";
    this.ok(sequence, 0);
  }

  private get status(): number {
    return AUTOCOMMIT | (this.tx === undefined ? 0 : IN_TRANS);
  }

  /** The state changes of an OK packet, where the tracker has something new to say. */
  private tracked(): { readonly flag: number; readonly info: readonly Uint8Array[] } {
    const state = this.tx === undefined ? OFF : this.tx.flags.join("");
    if (!this.tracking || state === this.stated || (this.capabilities & CLIENT_SESSION_TRACK) === 0) return { flag: 0, info: [] };
    this.stated = state;
    const entry = join([[5], lenenc(9), lenencString(state)]);
    return { flag: STATE_CHANGED, info: [new Uint8Array([0]), join([lenenc(entry.length), entry])] };
  }

  private ok(sequence: number, affected: number, header = 0x00): void {
    const { flag, info } = this.tracked();
    this.send(sequence, header === 0 ? "ok" : "end", [header], lenenc(affected), [0], int16(this.status | flag), [0, 0], ...info);
  }

  private fail(sequence: number, errno: number, state: string, said: string): void {
    this.send(sequence, `err ${errno}`, [0xff], int16(errno), utf8(`#${state}`), utf8(said));
  }

  private result(columns: readonly (readonly [string, number])[], rows: readonly (readonly string[])[]): void {
    let sequence = 1;
    this.send(sequence++, "columns", lenenc(columns.length));
    for (const [name, type] of columns) {
      this.send(
        sequence++,
        "column",
        lenencString("def"),
        lenencString("okd"),
        lenencString("okd_sim"),
        lenencString("okd_sim"),
        lenencString(name),
        lenencString(name),
        [0x0c, ...int16(type === LONG ? 63 : 45), 0, 1, 0, 0, type, 0, 0, 0, 0, 0],
      );
    }
    for (const row of rows) this.send(sequence++, "row", ...row.map(lenencString));
    if (this.tx !== undefined) this.tx.flags[6] = "S";
    this.ok(sequence, 0, 0xfe);
  }

  private query(sql: string): void {
    if (/^SET (NAMES |time_zone|session_track_schema)/.test(sql) || sql === "DO 1") return this.ok(1, 0);
    if (sql === "SET SESSION session_track_transaction_info='STATE'") {
      this.tracking = true;
      return this.ok(1, 0);
    }
    if (sql === "select @@version_comment limit 1") return this.result([["@@version_comment", VAR_STRING]], [["scripted"]]);
    const pins: Readonly<Record<string, string>> = { character_set_client: "utf8mb4", character_set_connection: "utf8mb4", character_set_results: "utf8mb4", time_zone: "+00:00", pseudo_thread_id: String(this.thread) };
    if (sql.startsWith("SHOW VARIABLES WHERE Variable_name IN")) return this.result([["Variable_name", VAR_STRING], ["Value", VAR_STRING]], Object.entries(pins));
    if (sql.startsWith("SELECT @@character_set_client")) {
      const names = Object.keys(pins).slice(0, 4);
      return this.result(names.map((n) => [`@@${n}`, VAR_STRING]), [names.map((n) => pins[n]!)]);
    }
    const kill = /^KILL QUERY (\d+)$/.exec(sql);
    if (kill !== null) return this.server.kill(Number(kill[1])) ? this.ok(1, 0) : this.fail(1, 1094, "HY000", "Unknown thread id");
    const seen = /^SELECT command FROM information_schema\.processlist WHERE id = (\d+)$/.exec(sql);
    if (seen !== null) return this.result([["command", VAR_STRING]], this.server.activity(Number(seen[1])).map((c) => [c]));
    const action = actionOf(sql, []);
    if (action === undefined) return this.fail(1, 1064, "42000", "the scripted server does not know this statement");
    if (action.kind === "insert" && action.sleepMs > 0) {
      this.sleeping = this.env.time.after(action.sleepMs, `backend ${this.link.id}`, () => {
        this.sleeping = undefined;
        this.perform(action);
        this.flush();
        this.run();
      });
      return;
    }
    this.perform(action);
  }

  private perform(action: Action): void {
    const { store } = this.env;
    switch (action.kind) {
      case "literal":
        return this.result([["v", VAR_STRING]], [[action.value]]);
      case "rows":
        if (this.tx !== undefined) this.tx.flags[2] = "R";
        return this.result([["n", LONG], ["tag", VAR_STRING]], rowsInOrder([...store.rows, ...(this.tx?.rows ?? [])]).map((r) => [String(r.n), r.tag]));
      case "insert": {
        const into = this.tx === undefined ? store.rows : this.tx.rows;
        for (let i = 0; i < action.times; i++) into.push({ n: action.n, tag: action.tag });
        if (this.tx !== undefined) this.tx.flags[4] = "W";
        return this.ok(1, action.times);
      }
      case "begin":
        this.commit();
        this.tx = { rows: [], flags: ["T", "_", "_", "_", "_", "_", "_", "_"] };
        return this.ok(1, 0);
      case "commit":
        this.commit();
        return this.ok(1, 0);
      case "rollback":
        this.tx = undefined;
        return this.ok(1, 0);
      case "unknown-table":
        return this.fail(1, 1146, "42S02", "Table does not exist");
    }
  }

  private commit(): void {
    if (this.tx !== undefined) this.env.store.rows.push(...this.tx.rows);
    this.tx = undefined;
  }

  interrupt(): void {
    if (this.sleeping === undefined) return;
    this.env.time.cancel(this.sleeping);
    this.sleeping = undefined;
    this.fail(1, 1317, "70100", "Query execution was interrupted");
    this.flush();
    this.wake();
  }

  get command(): string {
    return this.sleeping === undefined ? "Sleep" : "Query";
  }

  get unfinished(): boolean {
    return this.tx !== undefined || this.sleeping !== undefined;
  }

  gone(): void {
    this.lost = true;
    if (this.sleeping === undefined && this.commands.length === 0) this.end();
    else this.wake();
  }

  private end(): void {
    this.tx = undefined;
    this.server.sessions.delete(this);
  }
}

class FamilyServer implements SimServer {
  readonly sessions = new Set<Session>();
  private readonly links = new Map<Session, number>();

  private readonly env: ServerEnvironment;
  private readonly flavor: Flavor;

  constructor(env: ServerEnvironment, flavor: Flavor) {
    this.env = env;
    this.flavor = flavor;
  }

  accept(link: Link): Peer {
    const session = new Session(this, this.env, link, this.flavor);
    this.sessions.add(session);
    this.links.set(session, link.id);
    session.greet();
    return session;
  }

  private of(thread: number): Session[] {
    return [...this.sessions].filter((s) => s.thread === thread);
  }

  kill(thread: number): boolean {
    const found = this.of(thread);
    for (const s of found) s.interrupt();
    return found.length > 0;
  }

  activity(thread: number): string[] {
    return this.of(thread).map((s) => s.command);
  }

  unfinished(): readonly number[] {
    return [...this.sessions].filter((s) => s.unfinished).map((s) => this.links.get(s)!);
  }
}

export function familyServer(flavor: Flavor): ServerDefinition {
  return {
    name: flavor.name,
    dialect: {
      literal: (tag) => ({ sql: `select '${tag}' as v` }),
      insert: (n, tag) => ({ sql: `insert into okd_sim (n, tag) values (${n}, '${tag}')` }),
      slow: (n, tag, ms) => ({ sql: `insert into okd_sim (n, tag) select sleep(${ms / 2000}) + ${n}, '${tag}' from (select 1 union all select 2) q` }),
      slowRows: 2,
      rows: { sql: "select n, tag from okd_sim order by n, tag" },
      broken: { sql: "select n from okd_sim_missing" },
      begin: { sql: "START TRANSACTION" },
    },
    create: (env) => new FamilyServer(env, flavor),
    // COM_QUIT: a packet of one byte.
    terminate: (chunk) => chunk.length === 5 && chunk[4] === 0x01,
  };
}

export const mysqlServer: ServerDefinition = familyServer({ name: "mysql", version: "8.4.0-scripted", switches: true });
export const mariadbServer: ServerDefinition = familyServer({ name: "mariadb", version: "11.4.0-MariaDB-scripted", switches: false });
