// libSQL server (sqld) over Hrana 3: one core, and the two carriers give it streams.
import { BatchFailure, type Effects, type ServiceCore, type ServiceRows, type ServiceStatement, type ServiceTransaction } from "../../platform/contracts/index.ts";
import { byCode, column, type Classified } from "./shared.ts";

export type HranaValue =
  | { type: "null" }
  | { type: "integer"; value: string }
  | { type: "float"; value: number }
  | { type: "text"; value: string }
  | { type: "blob"; base64: string };
export interface HranaStmt {
  sql: string;
  args: HranaValue[];
  want_rows: boolean;
}
export interface HranaResult {
  cols: { name: string; decltype: string | null }[];
  rows: HranaValue[][];
  affected_row_count: number;
  last_insert_rowid: string | null;
}
export interface HranaStep {
  stmt: HranaStmt;
  condition?: unknown;
}
export interface HranaBatchResult {
  step_results: (HranaResult | null)[];
  step_errors: ({ code?: string } | null)[];
}
export type HranaRequest = { type: "execute"; stmt: HranaStmt } | { type: "batch"; batch: { steps: HranaStep[] } } | { type: "get_autocommit" };

/** One Hrana stream. `last` lets a carrier close it in the same exchange. */
export interface HranaStream {
  send(request: HranaRequest, last: boolean, signal: AbortSignal): Promise<unknown>;
  close(signal: AbortSignal): Promise<void>;
}
export interface HranaCarrier {
  stream(signal: AbortSignal): Promise<HranaStream>;
  close(): Promise<void>;
}

/** What a carrier or the server reports. It holds the server's code token and no text of anyone's. */
export class HranaFailure {
  constructor(readonly classified: Classified) {}
}
export const serverFailure = (code: unknown): HranaFailure => new HranaFailure(byCode(typeof code === "string" ? code : undefined));
export const carrierFailure = (cls: Classified["class"], outcome: Classified["outcome"]): HranaFailure => new HranaFailure({ class: cls, outcome });
export const classify = (raw: unknown): Classified => (raw instanceof HranaFailure ? raw.classified : { class: "internal", outcome: "unknown" });

function encode(v: ServiceStatement["params"][number]): HranaValue {
  if (v === null) return { type: "null" };
  if (typeof v === "bigint") return { type: "integer", value: v.toString() };
  if (typeof v === "string") return { type: "text", value: v };
  if (typeof v === "number") return Number.isSafeInteger(v) ? { type: "integer", value: String(v) } : { type: "float", value: v };
  let binary = "";
  for (const byte of v as Uint8Array) binary += String.fromCharCode(byte);
  return { type: "blob", base64: btoa(binary) };
}

/** Integers come as decimal strings and stay exact. */
function decode(v: HranaValue): unknown {
  switch (v.type) {
    case "null":
      return null;
    case "integer":
      return BigInt(v.value);
    case "blob":
      return Uint8Array.from(atob(v.base64), (c) => c.charCodeAt(0));
    default:
      return v.value;
  }
}

const stmt = ({ sql, params }: ServiceStatement, rows: boolean): HranaStmt => ({ sql, args: params.map(encode), want_rows: rows });
const bare = (sql: string): HranaStmt => ({ sql, args: [], want_rows: false });
const rowsOf = (r: HranaResult): ServiceRows => ({ fields: r.cols.map((c) => column(c.name, c.decltype)), rows: r.rows.map((row) => row.map(decode)) });
const effectsOf = (r: HranaResult): Effects => ({ affectedRows: r.affected_row_count, lastInsertId: r.last_insert_rowid === null ? null : BigInt(r.last_insert_rowid) });

async function execute(stream: HranaStream, statement: HranaStmt, last: boolean, signal: AbortSignal): Promise<HranaResult> {
  return ((await stream.send({ type: "execute", stmt: statement }, last, signal)) as { result: HranaResult }).result;
}

async function transaction(stream: HranaStream, signal: AbortSignal): Promise<ServiceTransaction> {
  try {
    await execute(stream, bare("BEGIN IMMEDIATE"), false, signal);
  } catch (e) {
    await stream.close(signal).catch(() => {});
    throw e;
  }
  let open = true;
  const finish = async (): Promise<void> => {
    open = false;
    await stream.close(signal).catch(() => {});
  };
  const end = async (sql: string, sig: AbortSignal): Promise<void> => {
    await execute(stream, bare(sql), false, sig);
    await finish();
  };
  return {
    get open() {
      return open;
    },
    async query(statement, sig) {
      try {
        return rowsOf(await execute(stream, stmt(statement, true), false, sig));
      } catch (e) {
        // `ON CONFLICT ROLLBACK` and a server limit end the transaction under the same error codes as a
        // failure that leaves it open. The stream is asked, one more round trip on an error only.
        const autocommit = await stream.send({ type: "get_autocommit" }, false, sig).then(
          (r) => (r as { is_autocommit: boolean }).is_autocommit,
          () => true,
        );
        if (autocommit) await finish();
        throw e;
      }
    },
    commit: (sig) => end("COMMIT", sig),
    rollback: (sig) => end("ROLLBACK", sig),
  };
}

export function hranaCore(carrier: HranaCarrier): ServiceCore {
  const oneShot = async (statement: HranaStmt, signal: AbortSignal): Promise<HranaResult> => execute(await carrier.stream(signal), statement, true, signal);
  return {
    async open(signal) {
      const r = await oneShot({ sql: "SELECT sqlite_version()", args: [], want_rows: true }, signal);
      return { version: String(decode(r.rows[0]![0]!)), params: {} };
    },
    query: async (s, signal) => rowsOf(await oneShot(stmt(s, true), signal)),
    run: async (s, signal) => effectsOf(await oneShot(stmt(s, false), signal)),
    async batch(statements, signal) {
      // The protocol's own transaction form: each step runs only if the one before it succeeded.
      const n = statements.length;
      const steps: HranaStep[] = [{ stmt: bare("BEGIN IMMEDIATE") }];
      for (const s of statements) steps.push({ stmt: stmt(s, false), condition: { type: "ok", step: steps.length - 1 } });
      steps.push({ stmt: bare("COMMIT"), condition: { type: "ok", step: n } });
      steps.push({ stmt: bare("ROLLBACK"), condition: { type: "not", cond: { type: "ok", step: n + 1 } } });
      const stream = await carrier.stream(signal);
      const r = ((await stream.send({ type: "batch", batch: { steps } }, true, signal)) as { result: HranaBatchResult }).result;
      const failed = r.step_errors.findIndex((e) => e !== null);
      if (failed !== -1) throw new BatchFailure(failed >= 1 && failed <= n ? failed - 1 : undefined, serverFailure(r.step_errors[failed]!.code));
      return r.step_results.slice(1, n + 1).map((x) => effectsOf(x!));
    },
    openTransaction: async (signal) => transaction(await carrier.stream(signal), signal),
    close: () => carrier.close(),
  };
}
