// A scripted PostgreSQL: trust login, the extended query flight the driver sends, transactions with the
// status ReadyForQuery states, the cancel request on its own connection, and the statements of the
// driver's own checks. It reads the protocol with its own framing, not the driver's: one bug must not
// hide in both.
import { join, text, utf8 } from "../bytes.ts";
import { actionOf, rowsInOrder, type Action, type Link, type Peer, type Row, type ServerDefinition, type ServerEnvironment, type SimServer } from "../server.ts";
import type { Event } from "../time.ts";

const int16 = (v: number): number[] => [(v >>> 8) & 255, v & 255];
const int32 = (v: number): number[] => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const read16 = (b: Uint8Array, o: number): number => (b[o]! << 8) | b[o + 1]!;
const read32 = (b: Uint8Array, o: number): number => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) | 0;
const cstring = (s: string): Uint8Array => join([utf8(s), [0]]);
const message = (type: string, ...parts: readonly (Uint8Array | readonly number[])[]): Uint8Array => {
  const body = join(parts);
  return join([[type.charCodeAt(0)], int32(body.length + 4), body]);
};

/** The series this server plays. */
const OLDEST = 14;
const NEWEST = 19;

/**
 * What PostgreSQL states at login, and the first series that states it where that is not the oldest played.
 * Values are short stand-ins except the version. The order is not any one series' own.
 */
const PARAMETERS: readonly (readonly [name: string, value: string, since?: number])[] = [
  ["in_hot_standby", "off"],
  ["integer_datetimes", "on"],
  ["TimeZone", "Etc/UTC"],
  ["IntervalStyle", "postgres"],
  ["search_path", '"$user", public', 18],
  ["is_superuser", "on"],
  ["application_name", ""],
  ["default_transaction_read_only", "off"],
  ["scram_iterations", "4096", 16],
  ["DateStyle", "ISO, MDY"],
  ["standard_conforming_strings", "on"],
  ["session_authorization", "postgres"],
  ["client_encoding", "UTF8"],
  ["server_version", ""],
  ["server_encoding", "UTF8"],
];

const TEXT = 25;
const INT4 = 23;

const description = (columns: readonly (readonly [string, number])[]): Uint8Array =>
  message("T", int16(columns.length), ...columns.flatMap(([name, type]) => [cstring(name), int32(0), int16(0), int32(type), int16(type === INT4 ? 4 : -1), int32(-1), int16(0)]));
const dataRow = (cells: readonly (string | null)[]): Uint8Array =>
  message("D", int16(cells.length), ...cells.flatMap((cell) => (cell === null ? [int32(-1)] : [int32(utf8(cell).length), utf8(cell)])));
const complete = (tag: string): Uint8Array => message("C", cstring(tag));
const failure = (severity: string, code: string, said: string): Uint8Array => message("E", [83], cstring(severity), [86], cstring(severity), [67], cstring(code), [77], cstring(said), [0]);
const warning = (code: string, said: string): Uint8Array => message("N", [83], cstring("WARNING"), [86], cstring("WARNING"), [67], cstring(code), [77], cstring(said), [0]);

type Query = Action | { readonly kind: "discard" } | { readonly kind: "xid" } | { readonly kind: "fate"; readonly id: string } | { readonly kind: "activity"; readonly pid: number };

function queryOf(sql: string, params: readonly string[]): Query | undefined {
  if (sql === "DISCARD ALL") return { kind: "discard" };
  if (sql === "SELECT pg_current_xact_id()::text") return { kind: "xid" };
  if (sql === "SELECT pg_xact_status($1::xid8)") return { kind: "fate", id: params[0]! };
  if (sql === "SELECT state, wait_event FROM pg_stat_activity WHERE pid = $1::int4") return { kind: "activity", pid: Number(params[0]) };
  return actionOf(sql, params);
}

const columnsOf = (query: Query): readonly (readonly [string, number])[] | undefined => {
  switch (query.kind) {
    case "literal":
      return [["v", TEXT]];
    case "rows":
      return [["n", INT4], ["tag", TEXT]];
    case "xid":
      return [["pg_current_xact_id", TEXT]];
    case "fate":
      return [["pg_xact_status", TEXT]];
    case "activity":
      return [["state", TEXT], ["wait_event", TEXT]];
    default:
      return undefined;
  }
};

interface Transaction {
  readonly rows: Row[];
  xid: string | undefined;
  failed: boolean;
}

class Backend implements Peer {
  readonly pid: number;
  readonly secret: number;
  private input: Uint8Array = new Uint8Array(0);
  private readonly messages: { readonly type: string; readonly body: Uint8Array }[] = [];
  private started = false;
  /** Inside a transaction block. */
  private block: Transaction | undefined;
  /** What an extended flight did outside a block: it takes effect at its Sync. */
  private implicit: Transaction | undefined;
  private statement: { readonly sql: string; query: Query | undefined } | undefined;
  private params: string[] = [];
  /** After an error everything up to Sync is read and dropped. */
  private skipping = false;
  /** Messages of a flight are read and its Sync is not. */
  private inFlight = false;
  private out: Uint8Array[] = [];
  private sleeping: Event | undefined;
  private reading: Event | undefined;
  private lost = false;
  private cancelled = false;

  private readonly server: PostgresServer;
  private readonly env: ServerEnvironment;
  private readonly link: Link;

  constructor(server: PostgresServer, env: ServerEnvironment, link: Link) {
    this.server = server;
    this.env = env;
    this.link = link;
    this.pid = env.store.nextPid();
    this.secret = (this.pid * 7919 + 13) | 0;
  }

  private send(...parts: readonly Uint8Array[]): void {
    for (const part of parts) {
      this.env.trace.add(this.link.id, "<", `msg ${String.fromCharCode(part[0]!)}`);
      this.out.push(part);
    }
  }

  private flush(): void {
    if (this.out.length === 0) return;
    const bytes = join(this.out);
    this.out = [];
    if (!this.lost) this.link.send(bytes);
  }

  data(bytes: Uint8Array): void {
    this.input = join([this.input, bytes]);
    for (;;) {
      if (!this.started) {
        if (this.input.length < 8 || this.input.length < read32(this.input, 0)) break;
        const size = read32(this.input, 0);
        const code = read32(this.input, 4);
        const body = this.input.slice(8, size);
        this.input = this.input.slice(size);
        if (code === 80877102) return this.server.cancel(this.link, read32(body, 0), read32(body, 4));
        this.started = true;
        this.login();
        continue;
      }
      if (this.input.length < 5 || this.input.length < 1 + read32(this.input, 1)) break;
      const size = 1 + read32(this.input, 1);
      this.messages.push({ type: String.fromCharCode(this.input[0]!), body: this.input.slice(5, size) });
      this.input = this.input.slice(size);
    }
    this.wake();
  }

  private login(): void {
    this.env.trace.add(this.link.id, ">", "msg startup");
    const { series } = this.server;
    const stated = PARAMETERS.filter(([, , since]) => series >= (since ?? OLDEST)).map(([name, value]) => message("S", cstring(name), cstring(name === "server_version" ? `${series}.0` : value)));
    this.send(message("R", int32(0)), ...stated, message("K", int32(this.pid), int32(this.secret)), message("Z", utf8("I")));
    this.flush();
  }

  /** The server takes a moment before it reads what arrived. */
  private wake(): void {
    if (this.reading !== undefined || this.sleeping !== undefined || this.messages.length === 0) return;
    this.reading = this.env.time.after(this.env.next(3), `backend ${this.link.id}`, () => {
      this.reading = undefined;
      this.run();
    });
  }

  private run(): void {
    while (this.sleeping === undefined) {
      const next = this.messages.shift();
      if (next === undefined) break;
      this.env.trace.add(this.link.id, ">", `msg ${next.type}`);
      this.take(next.type, next.body);
    }
    if (this.lost && this.sleeping === undefined) this.end();
  }

  private take(type: string, body: Uint8Array): void {
    if (type === "X") {
      this.lost = true;
      return void this.link.close();
    }
    if (type === "S") return this.sync();
    if (this.skipping) return;
    this.inFlight = true;
    if (type === "P") return this.parse(body);
    if (type === "B") return this.bind(body);
    if (type === "D") {
      const columns = columnsOf(this.statement!.query!);
      return this.send(columns === undefined ? message("n") : description(columns));
    }
    if (type === "E") return this.execute();
  }

  private parse(body: Uint8Array): void {
    const from = body.indexOf(0) + 1;
    const sql = text(body, from, body.indexOf(0, from));
    this.statement = { sql, query: undefined };
    const query = queryOf(sql, []);
    if (this.block?.failed === true && query?.kind !== "commit" && query?.kind !== "rollback") return this.error("25P02", "current transaction is aborted");
    // A parameter is not known before Bind: an insert with parameters is read again there.
    if (query === undefined && !/\$1/.test(sql)) return this.error("42601", "the scripted server does not know this statement");
    if (query?.kind === "unknown-table") return this.error("42P01", "relation does not exist");
    this.send(message("1"));
  }

  private bind(body: Uint8Array): void {
    let o = body.indexOf(0) + 1;
    o = body.indexOf(0, o) + 1;
    o += 2 + 2 * read16(body, o);
    const count = read16(body, o);
    o += 2;
    this.params = [];
    for (let i = 0; i < count; i++) {
      const length = read32(body, o);
      o += 4;
      this.params.push(length < 0 ? "" : text(body, o, o + length));
      if (length > 0) o += length;
    }
    this.statement!.query = queryOf(this.statement!.sql, this.params);
    this.send(message("2"));
  }

  private execute(): void {
    const query = this.statement!.query!;
    if (query.kind === "insert" && query.sleepMs > 0) {
      this.cancelled = false;
      this.sleeping = this.env.time.after(query.sleepMs, `backend ${this.link.id}`, () => {
        this.sleeping = undefined;
        this.perform(query);
        this.run();
      });
      return;
    }
    this.perform(query);
  }

  /** The transaction that this statement writes into. */
  private writes(): Transaction {
    return this.block ?? (this.implicit ??= { rows: [], xid: undefined, failed: false });
  }

  private perform(query: Query): void {
    const { store } = this.env;
    switch (query.kind) {
      case "literal":
        return this.send(dataRow([query.value]), complete("SELECT 1"));
      case "rows": {
        const rows = rowsInOrder([...store.rows, ...(this.block?.rows ?? []), ...(this.implicit?.rows ?? [])]);
        return this.send(...rows.map((r) => dataRow([String(r.n), r.tag])), complete(`SELECT ${rows.length}`));
      }
      case "insert":
        for (let i = 0; i < query.times; i++) this.writes().rows.push({ n: query.n, tag: query.tag });
        return this.send(complete(`INSERT 0 ${query.times}`));
      case "begin":
        if (this.block !== undefined) this.send(warning("25001", "there is already a transaction in progress"));
        else this.block = this.implicit ?? { rows: [], xid: undefined, failed: false };
        this.implicit = undefined;
        return this.send(complete("BEGIN"));
      case "commit":
      case "rollback": {
        const block = this.block;
        const commits = query.kind === "commit" && block?.failed !== true;
        if (block === undefined) this.send(warning("25P01", "there is no transaction in progress"));
        else this.finish(block, commits);
        this.block = undefined;
        return this.send(complete(commits ? "COMMIT" : "ROLLBACK"));
      }
      case "discard":
        return this.send(complete("DISCARD ALL"));
      case "xid": {
        const tx = this.writes();
        tx.xid ??= store.nextXid();
        return this.send(dataRow([tx.xid]), complete("SELECT 1"));
      }
      case "fate":
        return this.send(dataRow([store.fates.get(query.id) ?? null]), complete("SELECT 1"));
      case "activity": {
        const rows = this.server.activity(query.pid);
        return this.send(...rows.map((r) => dataRow(r)), complete(`SELECT ${rows.length}`));
      }
      case "unknown-table":
        return this.error("42P01", "relation does not exist");
    }
  }

  private finish(tx: Transaction, commits: boolean): void {
    if (commits) this.env.store.rows.push(...tx.rows);
    if (tx.xid !== undefined) this.env.store.fates.set(tx.xid, commits ? "committed" : "aborted");
  }

  private error(code: string, said: string): void {
    this.send(failure("ERROR", code, said));
    this.skipping = true;
    if (this.implicit !== undefined) this.finish(this.implicit, false);
    this.implicit = undefined;
    if (this.block !== undefined) this.block.failed = true;
  }

  private sync(): void {
    if (this.implicit !== undefined) this.finish(this.implicit, true);
    this.implicit = undefined;
    this.skipping = false;
    this.inFlight = false;
    this.statement = undefined;
    this.send(message("Z", utf8(this.block === undefined ? "I" : this.block.failed ? "E" : "T")));
    this.flush();
  }

  /** The signal of a cancel request. A backend that reads from its client ignores it. */
  interrupt(): void {
    if (this.sleeping === undefined) return;
    this.env.time.cancel(this.sleeping);
    this.sleeping = undefined;
    this.error("57014", "canceling statement due to user request");
    this.wake();
  }

  get activity(): readonly [string, string | null] {
    if (this.sleeping !== undefined) return ["active", "PgSleep"];
    if (this.inFlight) return ["active", "ClientRead"];
    return [this.block === undefined ? "idle" : this.block.failed ? "idle in transaction (aborted)" : "idle in transaction", "ClientRead"];
  }

  get unfinished(): boolean {
    return this.block !== undefined || this.sleeping !== undefined;
  }

  /** What was received is still run; only then is the open transaction rolled back. */
  gone(): void {
    this.lost = true;
    if (this.sleeping === undefined && this.messages.length === 0) this.end();
    else this.wake();
  }

  private end(): void {
    if (this.block !== undefined) this.finish(this.block, false);
    if (this.implicit !== undefined) this.finish(this.implicit, false);
    this.block = this.implicit = undefined;
    this.server.backends.delete(this);
  }
}

class PostgresServer implements SimServer {
  readonly backends = new Set<Backend>();
  private readonly links = new Map<Backend, number>();

  private readonly env: ServerEnvironment;
  readonly series: number;

  constructor(env: ServerEnvironment) {
    this.env = env;
    this.series = env.series ?? NEWEST;
    if (!Number.isInteger(this.series) || this.series < OLDEST || this.series > NEWEST) throw new Error(`the scripted PostgreSQL plays ${OLDEST} to ${NEWEST}, not ${this.series}`);
  }

  accept(link: Link): Peer {
    const backend = new Backend(this, this.env, link);
    this.backends.add(backend);
    this.links.set(backend, link.id);
    return backend;
  }

  /** The postmaster signals the backend and closes the connection the request came on. */
  cancel(link: Link, pid: number, secret: number): void {
    this.env.trace.add(link.id, ">", "msg cancel");
    for (const b of this.backends) {
      if (b.pid === pid && b.secret === secret) b.interrupt();
      if (this.links.get(b) === link.id) this.backends.delete(b);
    }
    link.close();
  }

  activity(pid: number): (readonly (string | null)[])[] {
    return [...this.backends].filter((b) => b.pid === pid).map((b) => b.activity);
  }

  unfinished(): readonly number[] {
    return [...this.backends].filter((b) => b.unfinished).map((b) => this.links.get(b)!);
  }
}

export const postgresServer: ServerDefinition = {
  name: "postgres",
  dialect: {
    literal: (tag) => ({ sql: `select '${tag}' as v` }),
    insert: (n, tag) => ({ sql: "insert into okd_sim (n, tag) values ($1, $2)", params: [n, tag] }),
    slow: (n, tag, ms) => ({ sql: `insert into okd_sim (n, tag) select ${n}, '${tag}' from pg_sleep(${ms / 1000})` }),
    slowRows: 1,
    rows: { sql: "select n, tag from okd_sim order by n, tag" },
    broken: { sql: "select n from okd_sim_missing" },
    begin: { sql: "BEGIN" },
  },
  create: (env) => new PostgresServer(env),
  terminate: (chunk) => chunk[0] === 0x58,
};
