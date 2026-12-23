// libSQL server over Hrana 3. One core; the two carriers (hrana-http.ts, hrana-ws.ts) supply streams.
import type { Effects, Rows, ServiceCore, ServiceError, ServiceFacts, ServiceTransaction, Statement, Value } from "../../contracts/service-core.ts";
import { failure, isServiceError } from "../platform/failure.ts";
import { classOfCode, closedError, throwIfAborted } from "./shared.ts";

export type HranaValue =
  | { type: "null" }
  | { type: "integer"; value: string }
  | { type: "float"; value: number }
  | { type: "text"; value: string }
  | { type: "blob"; base64: string };
export interface HranaStmt { sql: string; args: HranaValue[]; want_rows: boolean }
export interface HranaResult {
  cols: { name: string; decltype: string | null }[];
  rows: HranaValue[][];
  affected_row_count: number;
  last_insert_rowid: string | null;
}
export interface HranaBatch { steps: { stmt: HranaStmt; condition?: unknown }[] }
export interface HranaBatchResult {
  step_results: (HranaResult | null)[];
  step_errors: ({ message: string; code?: string } | null)[];
}
/** One Hrana stream. `last` lets a carrier close the stream in the same exchange. */
export interface HranaStream {
  execute(stmt: HranaStmt, last: boolean, signal: AbortSignal): Promise<HranaResult>;
  batch(batch: HranaBatch, last: boolean, signal: AbortSignal): Promise<HranaBatchResult>;
  close(signal: AbortSignal): Promise<void>;
}
export interface HranaCarrier {
  /** A new stream. `pinned`: it will carry more than one exchange. */
  stream(pinned: boolean, signal: AbortSignal): Promise<HranaStream>;
  close(): Promise<void>;
}

export const hranaError = (e: { message: string; code?: string }, batchIndex: number | null = null): ServiceError => {
  const code = e.code ?? null;
  // STREAM_EXPIRED and TRANSACTION_TIMEOUT: the server ended the transaction by its own time limit.
  const cls = code === "TRANSACTION_TIMEOUT" || code === "STREAM_EXPIRED" ? "timeout" : classOfCode(code);
  return failure(cls, "rejected", e.message, code, batchIndex);
};

export function encode(v: Value): HranaValue {
  if (v === null) return { type: "null" };
  if (typeof v === "bigint") return { type: "integer", value: v.toString() };
  if (typeof v === "number") return Number.isSafeInteger(v) ? { type: "integer", value: String(v) } : { type: "float", value: v };
  if (typeof v === "string") return { type: "text", value: v };
  return { type: "blob", base64: Buffer.from(v).toString("base64") };
}
export function decode(v: HranaValue): Value {
  switch (v.type) {
    case "null": return null;
    case "integer": return BigInt(v.value);
    case "float":
    case "text": return v.value;
    case "blob": return new Uint8Array(Buffer.from(v.base64, "base64"));
  }
}
const stmt = (s: Statement, rows: boolean): HranaStmt => ({ sql: s.sql, args: s.params.map(encode), want_rows: rows });
const rowsOf = (r: HranaResult): Rows => ({
  columns: r.cols.map((c) => ({ name: c.name, reportedType: c.decltype })),
  rows: r.rows.map((row) => row.map(decode)),
});
const effectsOf = (r: HranaResult): Effects => ({
  affectedRows: r.affected_row_count,
  lastInsertId: r.last_insert_rowid === null ? null : BigInt(r.last_insert_rowid),
});

export function hranaCore(carrier: HranaCarrier): ServiceCore {
  let closed = false;
  const live = (signal: AbortSignal) => {
    if (closed) throw closedError();
    throwIfAborted(signal);
  };
  const oneShot = async <T>(signal: AbortSignal, f: (s: HranaStream) => Promise<T>): Promise<T> => {
    live(signal);
    return f(await carrier.stream(false, signal));
  };
  const query = (st: HranaStream, s: Statement, last: boolean, signal: AbortSignal) => st.execute(stmt(s, true), last, signal).then(rowsOf);
  const run = (st: HranaStream, s: Statement, last: boolean, signal: AbortSignal) => st.execute(stmt(s, false), last, signal).then(effectsOf);

  return {
    async open(signal): Promise<ServiceFacts> {
      const r = await oneShot(signal, (s) => query(s, { sql: "SELECT sqlite_version()", params: [] }, true, signal));
      return {
        version: String(r.rows[0]![0]),
        capabilities: { interactiveTransactions: true, atomicBatch: true, cancel: "none", abortReleasesCaller: true, int64: "exact" },
      };
    },
    query: (s, signal) => oneShot(signal, (st) => query(st, s, true, signal)),
    run: (s, signal) => oneShot(signal, (st) => run(st, s, true, signal)),
    batch: (list, signal) =>
      oneShot(signal, async (st) => {
        const bare = (sql: string): HranaStmt => ({ sql, args: [], want_rows: false });
        // The protocol's own transaction form: each step runs only if the one before it succeeded.
        const steps: HranaBatch["steps"] = [{ stmt: bare("BEGIN IMMEDIATE") }];
        for (const s of list) steps.push({ stmt: stmt(s, false), condition: { type: "ok", step: steps.length - 1 } });
        steps.push({ stmt: bare("COMMIT"), condition: { type: "ok", step: list.length } });
        steps.push({ stmt: bare("ROLLBACK"), condition: { type: "not", cond: { type: "ok", step: list.length + 1 } } });
        const r = await st.batch({ steps }, true, signal);
        const failed = r.step_errors.findIndex((e) => e !== null);
        if (failed !== -1) throw hranaError(r.step_errors[failed]!, failed >= 1 && failed <= list.length ? failed - 1 : null);
        return r.step_results.slice(1, list.length + 1).map((x) => effectsOf(x!));
      }),
    async openTransaction(signal): Promise<ServiceTransaction> {
      live(signal);
      const st = await carrier.stream(true, signal);
      try {
        await st.execute({ sql: "BEGIN IMMEDIATE", args: [], want_rows: false }, false, signal);
      } catch (e) {
        await st.close(signal);
        throw e;
      }
      let done = false;
      const check = (sig: AbortSignal) => {
        if (done) throw failure("connection", "not-sent", "the transaction has ended");
        live(sig);
      };
      const inside = async <T>(sig: AbortSignal, f: () => Promise<T>): Promise<T> => {
        check(sig);
        try {
          return await f();
        } catch (e) {
          // A lost stream or a server time limit ends the transaction; a rejected statement does not.
          if (isServiceError(e) && e.class !== "syntax" && e.class !== "constraint") done = true;
          throw e;
        }
      };
      const end = (sql: string) => async (sig: AbortSignal) => {
        await inside(sig, () => st.execute({ sql, args: [], want_rows: false }, true, sig));
        done = true;
        await st.close(sig);
      };
      return {
        query: (s, sig) => inside(sig, () => query(st, s, false, sig)),
        run: (s, sig) => inside(sig, () => run(st, s, false, sig)),
        commit: end("COMMIT"),
        rollback: end("ROLLBACK"),
      };
    },
    async close() {
      if (closed) return;
      closed = true;
      await carrier.close();
    },
  };
}
