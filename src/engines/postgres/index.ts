import { endpointRestrictions, narrow, NO_CAPABILITIES, type CancelRequest, type CapabilitySet, type EndpointProfile, type LoginFacts, type PoolerMode, type WireEngine } from "../../platform/contracts/index.ts";
import { codecs } from "./codecs.ts";
import { cancelRequest, PostgresCore, type CancelKey, type ServerError } from "./core.ts";
import { mapError } from "./errors.ts";
import { commitProbe, inFlight, refusedOnPooled, transactionEnd } from "./failures.ts";

/** Where FS-19 verified the fence: a direct server and PgBouncer. */
const FENCE_VERIFIED = new Set(["pgbouncer"]);

const MODES: readonly string[] = ["session", "transaction", "statement"];

/** What this engine does on a direct server. A connection only narrows it (ADR 066). */
const IMPLEMENTED: CapabilitySet = Object.freeze({ ...NO_CAPABILITIES, cancel: "server-request", cancelOutcome: "reported", interactiveTransactions: true, pipelining: true, pipeliningInTransaction: true, rawCells: true, int64: "bigint", verifiableCommit: true, implicitCommitDetection: "partial", queryResult: "combined" });

export const postgres: WireEngine = {
  id: "postgres",
  class: "wire",
  contractVersion: "0.1.0",
  refusedOnPooled,
  commitProbe,
  inFlight,
  transactionEnd,
  transactions: { begin: "BEGIN", commit: "COMMIT", rollback: "ROLLBACK" },
  newCore: (sink, bytes, credentials) => new PostgresCore(sink, bytes, credentials, codecs),
  capabilities(_facts: LoginFacts, endpoint: EndpointProfile): CapabilitySet {
    const fenced = endpoint.pooler === undefined || FENCE_VERIFIED.has(endpoint.pooler);
    return narrow(IMPLEMENTED, { ...endpointRestrictions(endpoint), cancel: fenced ? "server-request" : "server-timeout-only" });
  },
  pooler(facts: LoginFacts) {
    if (facts.params["pgbouncer.version"] !== undefined) {
      const mode = facts.params["pgbouncer.pool_mode"] ?? "";
      return { pooler: "pgbouncer", mode: (MODES.includes(mode) ? mode : "unknown") as PoolerMode };
    }
    if (facts.params.application_name === "Supavisor") return { pooler: "supavisor", mode: "unknown" };
    return null;
  },
  /**
   * The fence of FS-19 (F1): write CancelRequest on a connection of its own and wait until the other
   * side closes it. What is sent after that is read after the signal is pending.
   */
  async cancel({ key, endpoint, openTransport, signal }: CancelRequest): Promise<void> {
    const transport = openTransport();
    let closed!: (error: unknown) => void;
    const end = new Promise<unknown>((resolve) => (closed = resolve));
    signal.addEventListener("abort", () => (transport.close(), closed(new Error("aborted"))), { once: true });
    await transport.open(endpoint, { data: () => {}, end: closed }, signal);
    transport.write(cancelRequest(transport, key as CancelKey));
    const error = await end;
    transport.close();
    // A reset is not the server saying that it has taken the request.
    if (error !== undefined) throw error;
  },
  isCancelError: (raw) => (raw as ServerError).code === "57014",
  mapError,
};

export { codecs, PostgresCore, cancelRequest };
