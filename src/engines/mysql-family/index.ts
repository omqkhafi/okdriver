import { codecErrorFields, endpointRestrictions, isSqlState, narrow, NO_CAPABILITIES, type CancelRequest, type CapabilitySet, type CodecFailure, type EndpointProfile, type ErrorClass, type ErrorFields, type LoginFacts, type Phase, type TransactionState, type TxStatus, type WireEngine, type WireSink } from "../../platform/contracts/index.ts";
import { inFlight, refusedOnPooled, transactionEnd } from "./failures.ts";
import { MysqlFamilyCore, type PinMismatch, type Profile, type ServerError, type Unsupported } from "./core.ts";

const BY_ERRNO: Record<number, ErrorClass> = {
  1045: "auth", 1048: "constraint", 1062: "constraint", 1451: "constraint", 1452: "constraint", 1054: "syntax",
  1064: "syntax", 1146: "syntax", 1205: "timeout", 1213: "deadlock", 1317: "cancelled", 1969: "timeout", 3024: "timeout",
};

function mapError(engine: string, raw: unknown, context: { readonly phase: Phase; readonly tx: TxStatus }): ErrorFields {
  const transactionState: TransactionState = context.tx === "idle" ? "none" : context.tx === "in-transaction" ? "open" : "unknown";
  const at = { phase: context.phase, transactionState };
  const { kind } = raw as { readonly kind?: string };
  if (kind === "unsupported-auth") return { ...at, class: "auth", phase: "auth", statementOutcome: "not-sent", retry: "never", redacted: false, message: "this skeleton logs in with an empty password only" };
  if (kind === "unsupported-parameters") return { ...at, class: "capability", statementOutcome: "not-sent", retry: "never", redacted: false, message: "parameters need the binary protocol, which this skeleton does not have" };
  if (kind === "pin-mismatch") {
    const message = `${engine}: ${(raw as unknown as PinMismatch).variable} is not as the driver set it`;
    return { ...at, class: "connection", phase: "connect", statementOutcome: "not-sent", retry: "never", redacted: false, message };
  }
  // A library's message can quote the value it failed on: none is copied, and no `cause` is kept.
  if (raw instanceof Error) {
    const direction = context.phase === "bind" ? "encode" : "decode";
    return codecErrorFields(engine, { kind: "codec", direction, reason: "the driver's codec failed" }, context.phase, transactionState);
  }
  if (kind === "codec") return codecErrorFields(engine, raw as CodecFailure, context.phase, transactionState);
  const { errno, sqlState } = raw as ServerError;
  // A handshake error carries no SQLSTATE. One that is there and has not its form drops the class with it.
  const formed = isSqlState(sqlState);
  const cls = sqlState === "" || formed ? (BY_ERRNO[errno] ?? "internal") : "internal";
  return {
    ...at,
    class: cls,
    statementOutcome: context.phase === "auth" ? "not-sent" : "rejected-effects-possible",
    retry: cls === "deadlock" ? "safe-in-new-transaction" : "never",
    redacted: true,
    vendor: formed ? { code: errno, sqlState } : { code: errno },
    message: `${engine} ${errno} ${cls}`,
  };
}

/**
 * The fence of FS-24 (F1): a second connection with the same account runs KILL QUERY with the greeting's
 * id and waits for the server's answer. Whatever that answer is, no kill is still on its way.
 */
async function kill(request: CancelRequest, profile: Profile): Promise<void> {
  const { endpoint, openTransport, credentials, signal } = request;
  const transport = openTransport();
  let done!: () => void;
  let lost!: (e: unknown) => void;
  const answered = new Promise<void>((resolve, reject) => ((done = resolve), (lost = reject)));
  // A cancel given up while its connection opens leaves below, before anything awaits this.
  answered.catch(() => {});
  let sent = false;
  const sink: WireSink = {
    reply: (bytes) => transport.write(bytes),
    loggedIn: () => {
      sent = true;
      transport.write(core.query(`KILL QUERY ${Number(request.key)}`, [], "array"));
    },
    result: () => done(),
    failure: (raw) => (sent ? done() : lost(raw)),
  };
  const core = new MysqlFamilyCore(sink, transport, credentials, profile);
  signal.addEventListener("abort", () => (transport.close(), lost(new Error("aborted"))), { once: true });
  try {
    const data = (b: Parameters<typeof core.receive>[0], s: number, e: number): void => {
      // A broken or oversized message must not be thrown into the socket's handler.
      try {
        core.receive(b, s, e);
      } catch (error) {
        transport.close();
        lost(error);
      }
    };
    await transport.open(endpoint, { data, end: (e) => lost(e ?? new Error("closed")) }, signal);
    await answered;
    transport.write(core.terminate());
  } finally {
    transport.close();
  }
}

/** What the family does on a direct server. A connection only narrows it (ADR 066). */
const IMPLEMENTED: CapabilitySet = Object.freeze({ ...NO_CAPABILITIES, cancel: "server-request", cancelOutcome: "reported", interactiveTransactions: true, pipelining: true, rawCells: true, int64: "bigint", implicitCommitDetection: "partial", queryResult: "combined" });

export interface FamilyEngine {
  readonly id: "mysql" | "mariadb";
  readonly profile: Profile;
}

export function familyEngine({ id, profile }: FamilyEngine): WireEngine {
  return {
    id,
    class: "wire",
    contractVersion: "0.1.0",
    refusedOnPooled,
    inFlight,
    transactionEnd,
    transactions: { begin: "START TRANSACTION", commit: "COMMIT", rollback: "ROLLBACK" },
    newCore: (sink, bytes, credentials) => new MysqlFamilyCore(sink, bytes, credentials, profile),
    capabilities(_facts: LoginFacts, endpoint: EndpointProfile): CapabilitySet {
      // FS-24: direct, and MaxScale without connection sharing. A login or a declaration only restricts.
      const fenced = endpoint.pooler === undefined || (endpoint.pooler === "maxscale" && (endpoint.mode === "session" || endpoint.mode === "direct"));
      return narrow(IMPLEMENTED, { ...endpointRestrictions(endpoint), cancel: fenced ? "server-request" : "server-timeout-only" });
    },
    // What the core saw, at this login or an earlier one of the pool. ProxySQL names itself, and greets
    // with 5.5.30 unless configured otherwise. A connection id that is not the greeting's id means
    // something sits between us and the server, whatever it calls itself.
    pooler: ({ version, params }) => {
      if (version === "5.5.30" || params.proxy === "proxysql") return { pooler: "proxysql", mode: "unknown" };
      return params.proxy === undefined && params.connectionId === params.greetingConnectionId ? null : { pooler: "proxy", mode: "unknown" };
    },
    cancel: (request) => kill(request, profile),
    isCancelError: (raw) => (raw as ServerError).errno === 1317,
    mapError: (raw, context) => mapError(id, raw, context),
  };
}

export { MysqlFamilyCore, type Profile, type ServerError };
