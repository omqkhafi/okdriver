// Code the engines share. Below the contract.
import type { ServiceError, ServiceErrorClass, Value } from "../../contracts/service-core.ts";
import { failure, isServiceError } from "../platform/failure.ts";

/** Classes by the SQLite code token where the target gives one. */
export function classOfCode(code: string | null): ServiceErrorClass {
  if (code === null) return "internal";
  if (code.startsWith("SQLITE_CONSTRAINT")) return "constraint";
  if (code === "SQLITE_ERROR" || code === "SQL_PARSE_ERROR") return "syntax";
  if (code.startsWith("SQLITE_BUSY") || code.startsWith("SQLITE_LOCKED") || code === "SQLITE_FULL") return "resource";
  if (code === "SQLITE_AUTH") return "capability";
  return "internal";
}

/** D1 and Durable Objects put the code token in the message. The last primary token is taken. */
export function fromMessage(e: unknown, batchIndex: number | null = null): ServiceError {
  if (isServiceError(e)) return e;
  const message = e instanceof Error ? e.message : String(e);
  const code = [...message.matchAll(/(?<!extended: )\bSQLITE_[A-Z]+(?:_[A-Z]+)*/g)].at(-1)?.[0] ?? null;
  return failure(classOfCode(code), code === null ? "unknown" : "rejected", message, code, batchIndex);
}

export function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw failure("cancelled", "not-sent", "aborted before send");
}

export const closedError = (): ServiceError => failure("connection", "not-sent", "the core is closed");

/** For a promise the target cannot stop: the caller is released, the outcome stays unknown. */
export function releaseOnAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(failure("cancelled", "unknown", "aborted while in flight"));
    if (signal.aborted) onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

/** A number from a target that has no exact integer mode: refuse what may already be rounded. */
export function checkedNumber(v: number): number {
  if (Number.isInteger(v) && !Number.isSafeInteger(v)) {
    throw failure("data", "rejected", "integer outside the safe range: the target cannot return it exactly");
  }
  return v;
}

export function safeParam(v: Value): Exclude<Value, bigint> {
  if (typeof v !== "bigint") return v;
  if (v > BigInt(Number.MAX_SAFE_INTEGER) || v < -BigInt(Number.MAX_SAFE_INTEGER)) {
    throw failure("capability", "not-sent", "the target takes no bigint parameter and the value is outside the safe range");
  }
  return Number(v);
}
