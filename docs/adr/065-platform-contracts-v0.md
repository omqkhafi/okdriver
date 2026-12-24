# 065. Platform contracts v0

## Status

Accepted

Accepted at the stage 3 exit gate: the contracts carry the four engines on real servers [V EV-0238, EV-0239, EV-0240] with no engine branch in the platform [V EV-0241].

Written in P2-T04. Spec area: Driver Contract (`spec/driver-contract/contract.json`, contract 0.1.0, draft).

## Context

ADR 044 names the contracts by class and leaves their members to P2. ADR 057 to 064 add obligations to them, and FS-01c, FS-19, FS-22, FS-23 and FS-24 say what the hot path, cancel and liveness have to look like. ADR 064 leaves one point open: where a caller's handle keeps its generation number.

## Decision

### Contracts

1. The contracts live in `src/platform/contracts`. Engines import nothing else of the platform (`engine-platform-deep-import` checks it). The behaviours are in the contract document, one id each.
2. **Bytes come from the transport.** A transport is also the byte allocator of its wire core. Neither platform nor engine code names `Buffer` or `process`; a lint checks `src/platform` and `src/engines`.
3. **One object per query on `pool.query`** is the admission waiter, the pool waiter and the request in flight, and the caller's promise is the only one. A decoder reads `(buf, start, end)`. The core tells a sink what happened and builds no event list. `[row]` holds a single row; column metadata is reused while the server's description is byte for byte the same.
4. **The generation is in the handle** (ADR 064's open point). `connect()` builds one handle per checkout, holding the session and the session's generation at that moment; release and discard add one. A handle whose number differs fails with `handle-released` and sends nothing. `pool.query` and `pool.transaction` hand no handle to the caller for a query, so ADR 064's "no object per acquire" holds for `pool.query`.
5. **Raw cells** are the server's text or bytes. Every field names its type id (PostgreSQL OID, MySQL type byte, SQLite declared type) and its format.
6. **Columnar engines are transposed by their core.** v0 has no columnar surface. The DuckDB skeleton passes the shared tests with no change to the platform; that is a contract test, not support (ADR 060).

### Cancel

7. **The platform owns the fence, the engine owns the wire form.** A server cancel is requested only when the target is the sole statement in flight and the capability is `server-request`. From then until both the target and the cancel request are answered, nothing is written to that connection. If the request fails, or is not answered within `cancelTimeoutMs` (10 000 ms by default), the connection is discarded.
   - PostgreSQL: CancelRequest on its own socket, answered when the server closes it (FS-19).
   - MySQL and MariaDB: `KILL QUERY <greeting's connection id>` on a second connection, answered by its reply (FS-24). No `KILL QUERY ID`.
8. **Otherwise the caller is detached**: an `AbortError` with outcome `unknown`, the result discarded when it arrives, and the connection held until the server answers. Behind a pooler with `server-timeout-only` this is what an abort does, for writes too; the opt-in `SET LOCAL statement_timeout` and `max_execution_time` are not applied yet.
9. **A cancel reports what happened.** With a server cancel, the caller's promise settles only when both have answered, and it may resolve with a result. On MySQL 8.4 an interrupted one-row `SLEEP` returns a row and is reported `completed`; MariaDB 11.4 answers error 1317 [V EV-0137].
10. **Transactions differ.** After a cancel PostgreSQL leaves the transaction failed; MySQL and MariaDB leave it open and the caller rolls back [V EV-0136] [V EV-0137].

### Transactions and release

11. `pool.transaction` writes `COMMIT` or `ROLLBACK` and then the release in one flight (ADR 064). A transaction the server marks failed is rolled back and reported as a failure, never as a commit.
12. A `pool.query` that leaves a transaction open has it rolled back before the session is reused.
13. A pooler whose mode nobody stated is treated as sharing backends: a release ends the transaction and sends no session reset.

### MySQL and MariaDB login

14. **One query reads the pins back** (ADR 063 decision 5): `SELECT @@character_set_client, @@character_set_connection, @@character_set_results, @@time_zone, CONNECTION_ID()`, after the login and in the same flight as the pins of a reset. A pin that is not as set breaks the connection; at login it is a connect error that is not retried. It costs one round trip at login and none on a query.
15. **MySQL behind a proxy nobody declared** is found by two signals: the greeting version `5.5.30`, ProxySQL's default, and a `CONNECTION_ID()` that is not the greeting's connection id. Either makes it a pooler of mode `unknown` with `server-timeout-only`, whatever was declared. Equal ids leave the rule of the declaration. The cancel handle stays the greeting's id.
    - ProxySQL 3.0.12 answers a lone `SELECT CONNECTION_ID()` with its own session id, equal to the greeting's (FS-24). The combined query above reaches the backend, with a default and with a configured version, on MySQL 8.4 and MariaDB 11.4 (checked by hand, output in PR #71; not in CI).
    - MaxScale returns the backend's id (FS-24 finding 7). A declared MaxScale without connection sharing, which FS-24 found safe to cancel by the greeting's id, therefore gets `server-timeout-only` too.
    - **Not seen:** a proxy that passes the backend's id through in both places, and one whose two numbers happen to be equal.

### Liveness

16. No statement timeout by default. TCP keepalive is on, connect and login have a deadline, and a connection idle longer than `pingAfterIdleMs` is pinged before use (FS-22).
17. **Design only:** `probeInFlight()` names the check of a silent in-flight statement. Nothing implements it.
18. **Design only:** `LISTEN` has its own connection outside the pool: `listen(channel, onNotification, { onLost, signal })` resolving to a `ListenConnection` with `close()`. A lost connection is reported once and not reopened behind the caller's back (ADR 064).

### Layout

19. `src/entry/<name>` composes one engine with its transport (ADR 047). The external imports allowed are `node:net` in `transports`, and `bun:sqlite`, `node:sqlite` and `better-sqlite3` in `engines/sqlite` (ADR 046).

### Allocation budget

20. On PostgreSQL, `pool.query` may allocate at most 256 heap bytes per query more than a direct client (`research/p2-t04/rules.json`, frozen before the first run). A cell of the gate is judged on the median of five fresh processes per side, the sides alternating, because one odd process could otherwise decide it (`research/p2-t04/rules-processes.json`, `research/p2-t04/README.md`); the limit is unchanged. Bun 1.5.0 and Node 24.24.0 pass [V EV-0140]. The Node cell with one caller passes by 8 bytes.

## Consequences

- A call with options builds a second class of request object, so that the usual call carries no field for them.
- A closure inside a per-query method costs that method a scope object on every call, even when the closure is not built. Cold paths that close over variables are methods of their own.
- The idle clock is `performance.now() | 0`, not `Date.now()`, which allocates a number on every release.
- **MySQL behind a proxy nobody declared** is detected by decision 15. A proxy that passes the backend's id through in both places still keeps `server-request`.
- The MySQL family skeleton has no parameters and no passwords; the PostgreSQL skeleton logs in with trust only.

## Alternatives rejected

- **A lease object per checkout.** FS-01c measured its cost and removed it.
- **The generation in the connection object.** The next holder gets the same object, so an old caller would read the new number.
- **Reusing request objects from a free list.** It would save one object per query, and a late call into a recycled object would reach another caller's query.
- **A columnar surface now.** No supported engine needs it, and ADR 060 asks only that the contracts do not rule it out.

## Not done

A `ServiceCore` contract (FS-23); MySQL parameters and authentication; PostgreSQL authentication beyond trust; TLS; refusing `SET` and `LISTEN` on a pooled query (ADR 064 decision 6); startup values; savepoints; sharing one connection between callers (ADR 058); the `LISTEN` implementation.

## Evidence

- `research/p2-t04/README.md`, EV-0136 to EV-0140.
- `tests/contract`: real PostgreSQL 19.0, MySQL 8.4.13 and MariaDB 11.4, SQLite and DuckDB under Bun. The CI job `contract` runs them on real servers, where a missing one fails the run.

## Basis

ADR 044, 046, 047, 050, 051, 057 to 064; FS-01c, FS-19, FS-22, FS-23, FS-24; backlog CP-01 to CP-03, OB-01, TX-02, PS-01, RT-02, CX-03; constitution principles 1, 5, 8 and 10.
