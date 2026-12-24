// Every contract id that has no check, with the reason. tests/contract/verify-coverage.test.ts fails on
// an id that is neither here nor in the checks, so a new behaviour cannot be forgotten.

const FORKED = "forked: the behaviour differs by engine, and each engine's own suite checks it";
const CHANGE_STREAM = "OKDriver has no change-stream reader yet, so no subject could pass and no check could be shown to work";
const SERVICE = "applies only to service targets of the SQLite family (ADR 071), and no subject of this runner is one";
const CAPABILITIES = "states a property of OKDriver's capability object (ADR 066), which an adapter could not translate from another driver";

const ids = (reason: string, names: readonly string[]) => names.map((id) => ({ id, reason }));

export const LEFT_OUT: readonly { readonly id: string; readonly reason: string }[] = [
  ...ids(FORKED, [
    "transaction.failed-never-commits",
    "transaction.cancel-state",
    "cancel.handle-greeting-id",
    "cancel.capability-per-endpoint",
    "result-modes.affected-rows-from-server",
    "session.refused-on-pooled-query",
    "change-stream.typed-positions",
    "change-stream.acknowledge-is-the-consumers",
    "change-stream.heartbeat",
    "change-stream.position-unavailable",
  ]),
  ...ids(CHANGE_STREAM, [
    "change-stream.whole-transactions",
    "change-stream.at-least-once",
    "change-stream.snapshot-handoff",
    "change-stream.connection-loss",
    "change-stream.bounded-slow-reader",
    "change-stream.relation-marker",
    "change-stream.incomplete-values",
  ]),
  ...ids(SERVICE, [
    "service.query-gives-rows-run-gives-effects",
    "service.batch-is-atomic-and-returns-effects-only",
    "service.unsafe-integer-parameter-refused-before-send",
    "service.integer-never-rounded",
    "service.parameter-types-refused-before-send",
    "service.abort-in-flight-is-unknown",
    "service.session-statement-refused-on-pooled",
    "service.session-state-connection-not-reused",
    "service.shared-session-state-refused",
    "service.transaction-statements-by-hand-refused",
    "service.no-interactive-transaction",
    "service.transaction-ended-by-the-service-is-seen",
    "service.committed-rows-are-in-the-database",
    "service.error-class-from-message",
  ]),
  ...ids(CAPABILITIES, ["capabilities.frozen-per-connection", "capabilities.declared-per-entry", "capabilities.connection-only-narrows", "capabilities.proxy-by-connection-id"]),
  { id: "connection.pins-verified", reason: "a read-back that differs can only be made by rewriting the server's reply inside the driver's own protocol bytes" },
  { id: "connection.unasked-error-breaks", reason: "from outside, the condition cannot be told from a lost connection without a scripted server" },
  { id: "transaction.signal", reason: "an option of OKDriver's transaction() that the drivers of the runner do not take, so an adapter could not translate it" },
  { id: "cancel.fence", reason: "needs the cancel request held up on its own connection and the writes of the other one read; neither is visible as a behaviour of a call" },
  { id: "cancel.bounded-wait-discards-the-connection", reason: "needs the cancel request alone to be lost, which the relay cannot pick out of a driver's connections for every protocol" },
  { id: "release.behind-cancel-fence", reason: "needs a release while the fence is up, and the fence cannot be held up from outside (see cancel.fence)" },
  { id: "liveness.keepalive-on", reason: "a socket option that no call shows; the contract has no test for it either" },
  { id: "liveness.terminal-error-listener", reason: "a missing listener ends the process that runs the checks, so it has no verdict of its own; liveness.kill-storm fails on an unhandled error" },
  { id: "listen.dedicated-connection", reason: "design only: OKDriver has no listen() yet, so no subject could pass and no check could be shown to work" },
  { id: "session.state-refused-behind-shared-backends", reason: "needs a pooler that shares backends in front of the server, and the run has none" },
  { id: "hot-path.allocation-budget", reason: "a performance budget, checked by the allocation gate (research/p2-t04)" },
];
