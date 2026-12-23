# 071. ServiceCore v0 for the SQLite-family services

## Status

Accepted

Accepted at the stage 3 exit gate: the service suites run in CI against a libSQL server, Turso, and D1 and Durable Objects on workerd [V EV-0240]. The limits under "Not done" stand.

Written in P2-T04b. It adds to ADR 065 and closes the first item of its "Not done", and the service part of ADR 066's. It takes up FS-23's proposals 1 to 9. Spec area: Driver Contract (`service.*`).

## Context

FS-23 found that one interface fits D1, Durable Objects, libSQL over Hrana HTTP and WebSocket and Turso Database, with one shim. It also found that D1 cannot give exact rows and effects in one call, that D1 and Durable Objects round integers beyond 2^53-1, that Durable Objects binds an object as the text `[object Object]`, and that one abort has opposite effects on the two Hrana carriers.

## Decision

### The contract

1. `src/platform/contracts/service.ts` holds `ServiceCore`: `open`, `query`, `run`, `batch`, `openTransaction?`, `close`. A transaction is an object with `query`, `commit`, `rollback` and `open`. No transport, handshake or SQL transaction text is a member. The core owns its transport and its authentication.
2. **`query` gives rows, `run` gives effects.** `batch` is required, atomic and gives effects only. A pool of a service is a `ServicePool`: `Pool` plus `run` and `batch`. `query` reports `affectedRows: null`.
3. **The platform surface is the same otherwise.** A service session implements the platform's `Session`, so admission, pooling, handles and `transaction()` are those of ADR 064 and 065. The platform has no engine-name branch: it reads `int64` and the presence of `openTransaction`.
4. `transaction()` of a service is asked through three marker statements that the session turns into calls on the transaction object; no core sees them.

### Refused before send

5. A parameter that is not a primitive, bytes or null, and a number that is not finite, is a data error. A boolean is sent as 0 or 1.
6. Where `int64` is `checked-number` (D1, Durable Objects), an integer beyond 2^53-1 is a data error as a parameter and as a cell, so a large integral `REAL` is refused too. A rowid that may be rounded is `null`.
7. A transaction statement written by hand (`BEGIN`, `COMMIT`, `END`, `ROLLBACK`, `SAVEPOINT`, `RELEASE`, read from the first words) is refused: a call is its own stream or its own request, so a `BEGIN` would leave the next statement in autocommit. It is a best-effort guard.

### State that outlives a call

ADR 064 refuses on `pool.query` what would be left on a connection the caller cannot name, and its decision 8 has an embedded release detach and drop. A service core has no reset call, so the connection is closed instead.

17. On a target that keeps such state, a PRAGMA write (`name = v` or `name(v)`, except the pragmas whose argument says what to read), `ATTACH`, `DETACH` and `CREATE` of a temporary object are refused on `query`, `run` and `batch` of the pool with `session-statement-on-pooled-query`, before anything is sent.
18. **Turso:** a held connection and `transaction()` run them. A session that was asked to run one is closed at release and never pooled, with either `reset` option, also if the statement then failed. The binding runs the first statement of a string only.
19. **D1 and Durable Objects:** a PRAGMA write stays on the service's own connection, which every caller has, and closing a session does not remove it. So a held connection refuses these statements too (`unsupported-capability`), and every statement of a string is read, because both targets run all of them. `ATTACH` and temporary objects are refused by the services themselves. `PRAGMA defer_foreign_keys` is let through: it ends with its transaction.
20. **libSQL server:** nothing is refused. Each call outside a transaction has its own stream and each transaction its own, the server's SQLite state ends with the stream, and sqld 0.24.33 refuses `ATTACH`, temporary tables and most PRAGMA writes. A PRAGMA write on a held connection therefore has no effect on its next statement.

The check reads first words and is a best-effort guard, as ADR 064 decision 6 is. A statement behind `EXPLAIN`, a pragma added by a later SQLite, or state set by a function is not seen. On D1 and Durable Objects the text is split at every `;`, so such a statement inside a string literal is refused too.

### Allocation budget

21. On Turso, `pool.query` of one object row may allocate at most **704 B** per query on Bun and **1024 B** on Node more than a direct call of the same core. Each is the next multiple of 64 above the first measurement after the path was tightened: 669 B and 993 B. It is a cell of the allocation gate (`research/p2-t04/scripts/run.ts`), with its rules frozen in `research/p2-t04b/rules.json`, and fails the gate as the wire cells do.

Before the path was tightened it added 1208 B on Bun 1.5.0 and 2032 B on Node 24.24.0. A profile showed the core's own bytes unchanged and the rest in the session: two nested async functions for a query, a queue push and shift with the session idle, and `Object.fromEntries` with a closure and a pair array per column. What is left is the promise and request of `pool.query`, one async frame, the statement, the core's and the caller's result objects, and the row.

A libSQL token is sealed as a password is (ADR 068). `http` and `ws` URLs are refused without `tls: "disable"`, a URL that holds a credential or a query is refused, and a redirect is not followed.

### Cancel

8. A caller's abort releases the caller with outcome `unknown`, unless the service confirms the cancel. No service of v0 confirms one. The request is not aborted on the transport: the session stays busy until it is answered (ADR 065 decision 8). `cancel` is `local-only` for D1 and libSQL and `none` for Durable Objects and Turso, whose calls block.

### Errors

9. A core rejects with what its engine's `mapError` reads. The message holds the engine id, a code token and the class, never the service's text. A code that is not an upper-case token is dropped.
10. A failed batch is a `BatchError` with `batchIndex`, absent for D1.
11. **One shim:** Turso's binding gives no code. `engines/sqlite-service/turso-errors.ts` reads the English messages, and a test on the real binding fails when they change.

### Transactions

12. A service may end a transaction under the same code as a failure that leaves it open (`INSERT OR ROLLBACK`). After a failed statement inside one, the Hrana core asks `get_autocommit` (one more round trip, on errors only) and the Turso core reads `inTransaction`. `implicitCommitDetection` is `partial`.

### Layout and capabilities

13. The five skeletons are one project, `src/engines/sqlite-service`, referencing `platform` only, with four entries: `entry/d1`, `entry/durable-objects`, `entry/libsql` (the URL's scheme picks the carrier) and `entry/turso` (the caller gives the binding's connect function). This adds one folder and four entries to the table of ADR 042 and ADR 047.
14. The services have no feature records of their own: they are targets of the SQLite family. A `sqlite` record claims their values in `service_capabilities`, and the ADR 066 generator writes each entry's frozen `capabilities`. A connection's set only narrows it.
15. **Integers on an exact target are `bigint`**, every one. The declared-type rule of ADR 046 decision 4 is not applied: Turso reports `INTEGER` for a `BIGINT` column and D1 and Durable Objects report no type.
16. The D1 HTTP API is out of pre-1.0 scope (note in ADR 046).

## Consequences

- A caller of D1 who needs rows and a count of one statement writes `RETURNING`, or two calls that are not one atomic unit.
- The same statement gives `number` on D1 and `bigint` on libSQL.
- The CI jobs that run `bun test` now run D1, Durable Objects (miniflare) and Turso, and need `node`. libSQL needs a server: the `contract` job runs it against one, and `checks` skips it.
- Two development dependencies are added: `miniflare` and `@tursodatabase/database`. The driver has no runtime dependency.

## Alternatives rejected

- **One `query` that fills `affectedRows` by a second call on D1.** The two calls are not one unit, so the count could be another statement's.
- **Abort the HTTP request on a caller's abort.** It changes whether the statement applies, by carrier, and the caller cannot be told which.
- **A `batchIndex` field on every error.** Only a batch has one.

## Not done

- Authentication and TLS against a real server: a token is sent, and only a scripted peer has refused one.
- `run` inside `transaction()` and on a held connection; rows from a batch; named parameters.
- A time limit per call, so Turso's `server-timeout-only` is not claimed; the Durable Objects callback transaction.
- Allocation of `run`, `batch`, `transaction()` and of the targets other than Turso is not measured.
- No deadline on a statement: a paused server is waited for until the caller aborts or the pool closes, and `ping` and the suspect check do not exist for a service.
- Node as the runtime of the conformance suites; Turso Cloud; production D1 and Durable Objects.

## Evidence

- `tests/contract/service.ts` and the shared conformance suite, against all five carriers; `tests/security/planted-secret.test.ts`. EV-0210 to EV-0221.
- `research/fs-23/`, EV-0060 to EV-0063.

## Basis

ADR 032, 046, 057, 060, 061, 064 to 068; FS-23; constitution principles 1, 5, 7, 8 and 10.
