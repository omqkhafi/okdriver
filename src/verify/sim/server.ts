// What a scripted server is to the framework, and the small honest state the two of them share: the rows
// of one table, committed or not, and the fate of each transaction that asked for an id. A third server is
// one more file under servers/.
//
// A server understands the statements of the workload and of the driver itself, and no other SQL. What it
// says of them is compared with the real servers (tests/contract/sim-servers.test.ts).
import type { Param, WireEngine } from "../../platform/contracts/index.ts";
import type { Link, Listener, Peer } from "./network.ts";
import type { Random } from "./plan.ts";
import type { Time } from "./time.ts";
import type { Trace } from "./trace.ts";

export interface Row {
  readonly n: number;
  readonly tag: string;
}

export class Store {
  readonly rows: Row[] = [];
  readonly fates = new Map<string, "in progress" | "committed" | "aborted">();
  private xid = 1000;
  private pid = 100;

  nextPid(): number {
    return ++this.pid;
  }
  nextXid(): string {
    const id = String(++this.xid);
    this.fates.set(id, "in progress");
    return id;
  }
}

export interface ServerEnvironment {
  readonly time: Time;
  readonly next: Random;
  readonly trace: Trace;
  readonly store: Store;
  /** The series of the real server to play, where series differ: PostgreSQL's major version. Default: the newest. */
  readonly series?: number;
}

export interface SimServer extends Listener {
  /** Connections whose client the server still takes as there and that are inside a transaction or busy. */
  unfinished(): readonly number[];
}

export interface Statement {
  readonly sql: string;
  readonly params?: readonly Param[];
}

/** The workload's statements as one server takes them. The table is `okd_sim (n int, tag text)`. */
export interface Dialect {
  /** One row, one column `v`, the tag itself. */
  literal(tag: string): Statement;
  insert(n: number, tag: string): Statement;
  /** An insert that runs for `ms` and can be cancelled. It adds `slowRows` rows. */
  slow(n: number, tag: string, ms: number): Statement;
  readonly slowRows: number;
  /** Every row, as `n` and `tag`. */
  readonly rows: Statement;
  /** Refused by the server, with an error of class `syntax`. */
  readonly broken: Statement;
  readonly begin: Statement;
}

export interface ServerDefinition {
  readonly name: string;
  readonly dialect: Dialect;
  create(environment: ServerEnvironment): SimServer;
  /** True for the message that closes a connection. */
  terminate(chunk: Uint8Array): boolean;
}

/** An engine and the server that speaks its protocol. The framework names neither. */
export interface SimTarget {
  readonly engine: WireEngine;
  readonly server: ServerDefinition;
}

export type Action =
  | { readonly kind: "literal"; readonly value: string }
  | { readonly kind: "insert"; readonly n: number; readonly tag: string; readonly times: number; readonly sleepMs: number }
  | { readonly kind: "rows" }
  | { readonly kind: "begin" | "commit" | "rollback" }
  | { readonly kind: "unknown-table" };

const INSERT = /^insert into okd_sim \(n, tag\) values \(\s*(\$1|\d+)\s*,\s*(\$2|'[^']*')\s*\)$/;
const SLEEPING_PG = /^insert into okd_sim \(n, tag\) select (\d+), '([^']*)' from pg_sleep\(([\d.]+)\)$/;
const SLEEPING_MYSQL = /^insert into okd_sim \(n, tag\) select sleep\(([\d.]+)\) \+ (\d+), '([^']*)' from \(select 1 union all select 2\) q$/;

/** The statements both protocols share. Undefined: not one of them. */
export function actionOf(sql: string, params: readonly string[]): Action | undefined {
  if (sql === "BEGIN" || sql === "START TRANSACTION") return { kind: "begin" };
  if (sql === "COMMIT") return { kind: "commit" };
  if (sql === "ROLLBACK") return { kind: "rollback" };
  if (sql === "select n, tag from okd_sim order by n, tag") return { kind: "rows" };
  if (sql === "select n from okd_sim_missing") return { kind: "unknown-table" };
  const literal = /^select '([^']*)' as v$/.exec(sql);
  if (literal !== null) return { kind: "literal", value: literal[1]! };
  const insert = INSERT.exec(sql);
  if (insert !== null) {
    const value = (written: string): string => (written.startsWith("$") ? params[Number(written.slice(1)) - 1]! : written.replace(/^'|'$/g, ""));
    return { kind: "insert", n: Number(value(insert[1]!)), tag: value(insert[2]!), times: 1, sleepMs: 0 };
  }
  const pg = SLEEPING_PG.exec(sql);
  if (pg !== null) return { kind: "insert", n: Number(pg[1]), tag: pg[2]!, times: 1, sleepMs: Number(pg[3]) * 1000 };
  const mysql = SLEEPING_MYSQL.exec(sql);
  if (mysql !== null) return { kind: "insert", n: Number(mysql[2]), tag: mysql[3]!, times: 2, sleepMs: Number(mysql[1]) * 2000 };
  return undefined;
}

export const rowsInOrder = (rows: readonly Row[]): Row[] => [...rows].sort((a, b) => a.n - b.n || (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));

export type { Link, Peer };
