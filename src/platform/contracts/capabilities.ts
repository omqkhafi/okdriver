// The capability model (ADR 066). Every capability has a name, a type, its allowed values and its
// sources. A set is only ever narrowed (ADR 051): a later source can weaken a value and never raise it.
import type { EndpointProfile } from "./connection.ts";

/** `server-request`: the driver asks the server to stop a statement. */
export type CancelCapability = "server-request" | "server-timeout-only" | "local-only" | "none";
export type TlsMode = "require" | "verify-ca" | "verify-full";

/** Frozen when the connection is ready. A capability is claimed only when a check passes (ADR 044). */
export interface CapabilitySet {
  readonly cancel: CancelCapability;
  /** `reported`: a canceled statement's real outcome comes back. `unknown`: the caller is detached. */
  readonly cancelOutcome: "reported" | "unknown";
  readonly interactiveTransactions: boolean;
  /** Statements may be written before earlier ones are answered. */
  readonly pipelining: boolean;
  /**
   * The same inside `transaction()`. False where `pipelining` is true: `transaction()` writes a statement
   * only when the one before it is answered (ADR 067 decision 14). An error reply that carries no
   * transaction status needs it, so that nothing is on its way when the server ends the transaction.
   */
  readonly pipeliningInTransaction: boolean;
  readonly rawCells: boolean;
  /** `checked-number`: a JavaScript number, with a data error beyond 2^53-1 and never a rounded value. */
  readonly int64: "bigint" | "checked-number";
  readonly binaryFormats: boolean;
  /** Protocol-level named statements. An opt-in, on a direct endpoint only (ADR 058). */
  readonly namedStatements: "direct-opt-in" | "none";
  /** More than one statement in one query text. */
  readonly multiStatement: boolean;
  /** A savepoint API of the driver. SQL text written by the caller is not one. */
  readonly savepoints: boolean;
  /** A lost COMMIT of `transaction()` can be looked up (ADR 049, ADR 067). */
  readonly verifiableCommit: boolean;
  /** Whether a transaction that the server ended inside `transaction()` is seen: every way, or not. */
  readonly implicitCommitDetection: "full" | "partial" | "none";
  readonly listen: boolean;
  readonly changeStreams: boolean;
  /** The TLS modes offered. Empty: plaintext only. */
  readonly tlsModes: readonly TlsMode[];
  /** `separate`: rows and effects need two calls, `query` and `run` (FS-23). */
  readonly queryResult: "combined" | "separate";
  /** What an atomic batch returns. `counts-only`: effects and no rows (FS-23). */
  readonly batchResult: "rows" | "counts-only" | "none";
}

export type CapabilityName = keyof CapabilitySet;

/**
 * Where a value can come from. `declared`: the feature records, the ceiling of an entry. `login`: the
 * caller's endpoint declaration and what the server said at login. `runtime`: what the host runtime,
 * transport or binding in use can do. Only `declared` can grant; the others only take away.
 */
export type CapabilitySource = "declared" | "login" | "runtime";

interface Ordered<T> {
  /** Strongest first. The last one is what nothing has claimed. */
  readonly values: readonly T[];
  readonly sources: readonly CapabilitySource[];
}
interface SetOf<T> {
  /** The members a set may hold. Narrowing intersects; the empty set is what nothing has claimed. */
  readonly members: readonly T[];
  readonly sources: readonly CapabilitySource[];
}
export type CapabilityModel = {
  readonly [K in CapabilityName]: CapabilitySet[K] extends readonly (infer M)[] ? SetOf<M> : Ordered<CapabilitySet[K]>;
};

const YES_NO = [true, false] as const;
const DECLARED = ["declared"] as const;
const LOGIN = ["declared", "login"] as const;
const RUNTIME = ["declared", "runtime"] as const;

export const CAPABILITY_MODEL: CapabilityModel = {
  cancel: { values: ["server-request", "server-timeout-only", "local-only", "none"], sources: LOGIN },
  cancelOutcome: { values: ["reported", "unknown"], sources: LOGIN },
  interactiveTransactions: { values: YES_NO, sources: RUNTIME },
  pipelining: { values: YES_NO, sources: LOGIN },
  pipeliningInTransaction: { values: YES_NO, sources: LOGIN },
  rawCells: { values: YES_NO, sources: DECLARED },
  int64: { values: ["bigint", "checked-number"], sources: RUNTIME },
  binaryFormats: { values: YES_NO, sources: LOGIN },
  namedStatements: { values: ["direct-opt-in", "none"], sources: LOGIN },
  multiStatement: { values: YES_NO, sources: DECLARED },
  savepoints: { values: YES_NO, sources: DECLARED },
  verifiableCommit: { values: YES_NO, sources: LOGIN },
  implicitCommitDetection: { values: ["full", "partial", "none"], sources: DECLARED },
  listen: { values: YES_NO, sources: LOGIN },
  changeStreams: { values: YES_NO, sources: LOGIN },
  tlsModes: { members: ["require", "verify-ca", "verify-full"], sources: RUNTIME },
  queryResult: { values: ["combined", "separate"], sources: DECLARED },
  batchResult: { values: ["rows", "counts-only", "none"], sources: DECLARED },
};

const NAMES = Object.keys(CAPABILITY_MODEL) as CapabilityName[];

function weakest(name: CapabilityName): unknown {
  const rule = CAPABILITY_MODEL[name];
  return "members" in rule ? Object.freeze([]) : rule.values[rule.values.length - 1];
}

/** Every capability at its weakest value. A set is written as this plus what it claims. */
export const NO_CAPABILITIES: CapabilitySet = Object.freeze(Object.fromEntries(NAMES.map((n) => [n, weakest(n)])) as unknown as CapabilitySet);

function weaker(name: CapabilityName, a: unknown, b: unknown): unknown {
  const rule = CAPABILITY_MODEL[name];
  if ("members" in rule) return Object.freeze((a as readonly unknown[]).filter((m) => (b as readonly unknown[]).includes(m)));
  const values = rule.values as readonly unknown[];
  // A value the model does not list ranks last.
  const rank = (v: unknown): number => (values.includes(v) ? values.indexOf(v) : values.length);
  const low = rank(a) >= rank(b) ? a : b;
  return values.includes(low) ? low : weakest(name);
}

/**
 * `base` with `restriction` applied. No value of the result is stronger than the value in `base`,
 * whatever the restriction says. A cancel the server is not asked for reports no outcome.
 */
export function narrow(base: CapabilitySet, restriction: Partial<CapabilitySet>): CapabilitySet {
  const out = { ...base } as unknown as Record<CapabilityName, unknown>;
  for (const name of NAMES) if (restriction[name] !== undefined) out[name] = weaker(name, out[name], restriction[name]);
  if (out.cancel !== "server-request") out.cancelOutcome = "unknown";
  return Object.freeze(out) as unknown as CapabilitySet;
}

/** True when `set` claims nothing that `ceiling` does not. */
export function isWithin(set: CapabilitySet, ceiling: CapabilitySet): boolean {
  return NAMES.every((name) => {
    const value = set[name];
    if ("members" in CAPABILITY_MODEL[name]) return (value as readonly unknown[]).every((m) => (ceiling[name] as readonly unknown[]).includes(m));
    return weaker(name, value, ceiling[name]) === value;
  });
}

/**
 * What any pooler takes away: named statements behind every pooler (ADR 058), and LISTEN behind one
 * that does not keep a session.
 */
export function endpointRestrictions(endpoint: EndpointProfile): Partial<CapabilitySet> {
  const { pooler, mode } = endpoint;
  const shared = mode === "transaction" || mode === "statement";
  if (pooler === undefined && !shared) return {};
  return mode === "session" || mode === "direct" ? { namedStatements: "none" } : { namedStatements: "none", listen: false };
}
