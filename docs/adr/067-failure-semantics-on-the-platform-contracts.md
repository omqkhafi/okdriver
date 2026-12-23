# 067. Failure semantics on the platform contracts

## Status

Proposed

Written in P2-T09. It adds to ADR 065 and closes two items of its "Not done": refusing session statements on a pooled query, and the in-flight check that was design only. It takes up what ADR 064 left to this task (a release with a statement unanswered) and the API that ADR 057 gave to ADR 049. Spec area: Driver Contract.

## Context

The backlog rows CX-03, CP-01 to CP-03, TX-01, TX-03, ST-01 and PF-03 are failure behaviour of the platform. FS-22 found that no transport mechanism notices a peer that goes silent while a statement is in flight and keepalive is still answered, and that a read deadline cannot tell slow from dead. FS-17 and ADR 049 offer a lost-COMMIT lookup only where it was never wrong.

## Decision

### Order and release

1. **ROLLBACK never overtakes.** Statements are written in the order asked. What a cancel fence holds is written when the fence drops, before the target's caller is answered. A release asked while a fence is up waits for it: a release command encoded earlier than a held statement was read as that statement's answer, and its rows took the wrong shape.
2. **A release with statements unanswered waits behind them with no deadline of its own**, then ends the transaction and resets. A deadline there would be a statement timeout. A dead peer is found by decision 8.
3. **`release()` does not throw for a failure.** A reset that fails, or cannot be built, discards the connection. A second release stays the typed error of ADR 064.
4. A held handle never gets another backend. A connection that is dead before it was ever handed out counts as a failed connect and refuses one waiter.

### Waiting

5. **`queueTimeoutMs` is 30,000 by default** and `false` turns it off. The queue has one timer, not one per waiter. The number is judgement.
6. **`SET`, `RESET` and `LISTEN` on `pool.query` are refused** before admission (ADR 064 decision 6), and `SET` and `USE` on MySQL and MariaDB (decision 7). The engine states the rule (`refusedOnPooled`); the platform has no engine branch. It reads the first words after white space and comments, and is a best-effort guard.

### A lost COMMIT

7. A COMMIT that `transaction()` wrote and got no answer to rejects with **`CommitOutcomeUnknownError`** (`commit-outcome-unknown`): class connection, phase commit, outcome unknown, never retried. A server's rejection of the COMMIT stays itself, and a COMMIT never written is `not-sent`.
   - **The lookup is opt-in**: `transaction(work, { verifiableCommit: true })`. `SELECT pg_current_xact_id()::text` is written behind `BEGIN` in the same flight, so it costs no round trip (ADR 049). The error's `token` is `{ engine, id }`, plain data.
   - **`pool.resolveOutcome(token)`** runs `pg_xact_status` on a pooled connection and answers `committed`, `not-committed` or `unknown`. `in progress` is asked again after 50, 100, 200, 400 and 800 ms, then `unknown`. NULL, any failure and another engine's token are `unknown`. It never rejects and nothing is retried (principle 6) [V EV-0151].
   - **Rejected: the capture by default.** It consumes a transaction id in every read-only transaction, and `pg_current_xact_id()` cannot assign one on a standby.
   - **Rejected: capture just before COMMIT** with `pg_current_xact_id_if_assigned()`: a round trip on every verifiable transaction.
   - Preconditions of ADR 049: the lookup must reach the same server instance. A failover, or an endpoint that routes the lookup elsewhere, is not covered.
   - MySQL and MariaDB have the typed error and no lookup: `verifiableCommit` is refused with `unsupported-capability`. ADR 049's marker needs a table the driver does not own yet.

### A silent statement

8. **The suspect check** (FS-22). When a connection has a statement in flight and nothing has arrived for `suspectAfterMs` (30,000 by default, `false` off), a second connection asks the server about the first: PostgreSQL `pg_stat_activity.state` by the backend's process id, MySQL and MariaDB `information_schema.processlist.command` by the greeting's id. The connection is discarded, with outcome unknown, **only when the server answers "not running" twice and nothing arrived in between** [V EV-0152].
   - Anything else leaves it alone: running, a failed or refused side connection, a pooler declared or announced.
   - On PostgreSQL a missing row is `unknown`, because behind an undeclared pooler the process id is not a backend's. On MySQL and MariaDB a missing row is "gone": a proxy is detected at login by `CONNECTION_ID()` (ADR 065 decision 15).
   - It is not a statement timeout. A healthy statement of any length is never ended by it.
   - `probeInFlight()` asks the same question once.
9. **`TCP_USER_TIMEOUT` is not set**: no supported runtime exposes it [V EV-0150].
10. There is still no default statement timeout.

## Consequences

- A call that sat in the queue without limit now fails after 30 seconds.
- A statement silent for 30 seconds costs a second connection per check, against the server's connection limit.
- **Unbounded still:** a path that drops every packet with a second statement already written, and a frozen server. The side connection cannot answer, so nothing is concluded; the OS gives up in its own time, or the caller aborts.
- On PostgreSQL an upload slower than the check interval could read as idle. It was not tested.
- `Pool` and `Connection` gain members, and `probeInFlight` is no longer optional.
- A kill storm settles every call [V EV-0153]. The pooled query path stays inside its allocation budget, with 4 B to spare in the tightest cell [V EV-0154].

## Not done

- **A server-ended transaction is not noticed.** When MySQL or MariaDB roll a `transaction()` back as deadlock victim and the callback catches the error, later statements run as autocommit and `transaction()` resolves. Seen by hand on MySQL 8.4.13. The fix has to say what a DDL implicit commit inside `transaction()` does, and belongs to a decision of its own.
- A stream surface: there is none, so ST-01 is shown on a buffered result. P5-T08 inherits the behaviour.
- A lookup for a lost COMMIT written by hand on a held connection, or on MySQL and MariaDB.
- `SET` and `LISTEN` refused on `tx` and held connections behind a transaction pooler (ADR 064 decision 6, third point).

## Evidence

- `research/p2-t09/README.md`, EV-0150 to EV-0154.
- `tests/contract/failures.test.ts`: real PostgreSQL 19.0, MySQL 8.4.13 and MariaDB 11.4.14 under Bun. CI skips it. Poolers, TLS, Node as the test runtime and real network faults were not run; faults are injected on the client's transport or done by the server.

## Basis

ADR 034, 049, 057, 061, 064, 065; FS-19, FS-22, FS-24; backlog CX-03, CP-01 to CP-03, TX-01, TX-03, ST-01, PF-03; constitution principles 1, 6, 8 and 10.
