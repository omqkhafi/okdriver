# 067. Failure semantics on the platform contracts

## Status

Accepted

Accepted at the stage 3 exit gate: its failure tests run in CI on real PostgreSQL, MySQL and MariaDB [V EV-0238, EV-0239]. The limits under "Not done" stand.

Written in P2-T09; decisions 20 to 22 added later. It adds to ADR 065 and closes two items of its "Not done": refusing session statements on a pooled query, and the in-flight check that was design only. It takes up what ADR 064 left to this task (a release with a statement unanswered) and the API that ADR 057 gave to ADR 049. Spec area: Driver Contract.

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

### A transaction the server ended

11. **The status is the server's, after an error too.** MySQL and MariaDB put `SERVER_STATUS_IN_TRANS` on OK packets and on the packet that ends a result set. **An ERR packet has no status flags.** So the core sends `COM_PING` behind every server error and reports the error when the OK, with its flags, has answered. The earlier rule that read 1213 as "rolled back" is removed. With commands already written behind the failed one the ping cannot be asked in order: the status is `unknown` until the next of them answers. PostgreSQL states it in `ReadyForQuery`.
12. **The handle is finished.** When the status after a reply inside `transaction()` is `idle` and the driver did not end the transaction, every later `tx.query` fails with the condition `transaction-ended` before anything is sent, neither `COMMIT` nor `ROLLBACK` is written (decision 17 has the one exception), and `transaction()` rejects. A callback that caught the error, or threw one of its own, does not change that; its own error is the `cause`.
13. **What became of it** is `transactionState`. The engine states it (`transactionEnd`); whether the transaction ended is never decided from SQL text.

    | Reply that ended it | `transactionState` |
    | --- | --- |
    | 1213, or 1205 with `innodb_rollback_on_timeout`, on a statement that cannot commit (`SELECT`, `INSERT`, `UPDATE`, `DELETE`, `REPLACE`, `WITH`, `DO`, `LOAD DATA`) | `rolled-back`, the server's error class kept |
    | A statement that commits implicitly (DDL, `BEGIN`, `START TRANSACTION`), succeeded or failed | `implicitly-committed`: what came before it is committed |
    | `ROLLBACK` or `COMMIT` written by hand | `rolled-back` or `committed` |
    | A failure that ends a PostgreSQL or SQLite transaction | `rolled-back` |
    | Anything else, such as `CALL`, also with 1213 or 1205 | `unknown` |

    The first words of the statement name the row, because neither the flags nor the tracker tell a commit from a rollback [V EV-0155]. A function or a trigger cannot commit; a procedure can, so a deadlock behind `CALL` is not read as a rollback [V EV-0158]. The DDL row comes first: a metadata lock timeout behind the implicit commit is also 1205, and `rolled-back` would invite a second run of committed writes. The retry class stays only with `rolled-back`.
14. **MySQL and MariaDB do not pipeline inside `transaction()`** (capability `pipelining` without `pipeliningInTransaction`, ADR 066): a statement is written when the one before it is answered. Without that, a statement asked next to the victim is already on the wire and runs as autocommit. An abort while it waits fails it with `abort-before-send`.
15. **A held connection with a hand-written `BEGIN`** has no transaction handle. `txStatus` is right (`idle` after the server ended it) and nothing is refused; later statements run as autocommit.

### A new transaction in place of this one (MySQL, MariaDB)

16. **The tracker is turned on.** Where the greeting advertises `CLIENT_SESSION_TRACK`, the core takes the capability and sends `SET SESSION session_track_transaction_info='STATE'` behind the pins, after the login and after every reset (one more statement in the flight of ADR 064). MySQL 8.4 and MariaDB 11.4 both have it. It costs a round trip at connect and none on the query path.
17. **A flag that went away means a new transaction.** The flags of one transaction are only added to, so an open state with a flag cleared is another transaction [V EV-0157]. `transaction()` treats it as an end by the server (decisions 12 and 13): `BEGIN` and `START TRANSACTION` read `implicitly-committed`, `COMMIT AND CHAIN` `committed`, `ROLLBACK AND CHAIN` `rolled-back`, a `CALL` `unknown`. `COMMIT` is not written. `ROLLBACK` is, once, to end the transaction opened in its place.
    - **The task asked the tracker to say commit or rollback. It cannot** [V EV-0155]; the first words still do.
    - **The task asked `CALL` with DDL and then a deadlock to read `implicitly-committed`. It reads `unknown`.** It is byte for byte a plain deadlock on the wire, where `implicitly-committed` would be false. `rolled-back` is no longer said.
18. **The server sends the state only when it changed** [V EV-0156]. A new transaction with the same flags as the old one is not seen.
19. **Where the greeting lacks the capability or the server refuses the variable**, as a server or a proxy may, decisions 11 to 15 are all there is: a `BEGIN` goes unseen. **`capabilities.implicitCommitDetection` is `partial`** for MySQL and MariaDB (ADR 066), with the tracker or without: it does not read `full`, because of decision 18. It does not say which of the two a connection has.

### PostgreSQL: the command tag (decisions 20 to 22)

20. **A `COMMIT` or `ROLLBACK` command tag ends the transaction**, also when `ReadyForQuery` still says one is open, as behind `COMMIT AND CHAIN` and `ROLLBACK AND CHAIN` [V EV-0200]. Inside `transaction()` the driver writes neither, so the end is the server's: decisions 12 and 13 apply, and the tag says `committed` or `rolled-back`. No PostgreSQL state is read from the SQL text any more. The transaction opened in its place is rolled back, also when a statement written behind already failed in it.
21. **`ROLLBACK TO SAVEPOINT` has the tag `ROLLBACK` too.** A `ROLLBACK` with a transaction still open is counted only where no `SAVEPOINT` tag was seen in the transaction. So `ROLLBACK AND CHAIN`, or a `COMMIT AND CHAIN` of a failed transaction, behind a savepoint is not seen, and **`implicitCommitDetection` stays `partial`** (ADR 066).
    - **Rejected: every `ROLLBACK` tag ends it.** It refuses every transaction that uses a savepoint.
    - **Rejected: a marker in every transaction** (`SET LOCAL`, or the transaction's start time, read back). It adds a statement to every transaction for one case.

### PostgreSQL: COPY until it has an API

22. **COPY is refused and every waiter settles** [V EV-0201]. On `CopyInResponse` the core writes `CopyFail` and the `Sync` the server then waits for (the one already sent is ignored in copy mode), and the statement rejects with `copy-in-refused`. `COPY TO STDOUT` is read, dropped and rejected with `copy-out-refused`: it ran, so its outcome is `applied`. A statement written behind a `COPY FROM STDIN` is consumed by the server as part of the copy stream and never answered, so the connection is discarded and they reject with outcome `unknown`. Rejected: reading `COPY` in the SQL text to keep statements from being written behind it.

## Consequences

- A `COPY` through `query()` on PostgreSQL now rejects. `COPY TO STDOUT` used to resolve with no rows.

- A MySQL or MariaDB connection, the cancel and probe side connections too, sends one more statement at login.
- A `BEGIN` inside `transaction()` that used to resolve now rejects.
- A deadlock or lock wait timeout on a statement outside the list of decision 13, such as `CALL` or one behind `/*!`, is no longer retriable.

- On MySQL and MariaDB, statements of one `transaction()` asked together take one round trip each.
- On MySQL and MariaDB, every server error costs one more round trip. The success path is unchanged.
- A connection that the server closes behind its ERR can now report the lost connection instead of that error.

- A call that sat in the queue without limit now fails after 30 seconds.
- A statement silent for 30 seconds costs a second connection per check, against the server's connection limit.
- **Unbounded still:** a path that drops every packet with a second statement already written, and a frozen server. The side connection cannot answer, so nothing is concluded; the OS gives up in its own time, or the caller aborts.
- On PostgreSQL an upload slower than the check interval could read as idle. It was not tested.
- `Pool` and `Connection` gain members, and `probeInFlight` is no longer optional.
- A kill storm settles every call [V EV-0153]. The pooled query path stays inside its allocation budget, with 4 B to spare in the tightest cell [V EV-0154].

## Not done

- **A new transaction whose flags equal the old one's** is not seen (decision 18): a `CALL` that commits, starts a transaction and writes what the caller had written. Where nothing was done before a `BEGIN`, nothing was lost.
- Without the tracker (decision 19), `BEGIN` inside `transaction()` is not seen.
- PostgreSQL's `ROLLBACK AND CHAIN` behind a savepoint inside `transaction()` is not seen (decision 21).
- A COPY API. A COPY that fills or drains a table is the work of the task that builds it.
- A statement behind a `/*!` comment is not read and gets `unknown`.
- A proxy that advertises the tracker, accepts the variable and drops the entries behaves as without the tracker, and nothing says so. No proxy was run.
- On PostgreSQL, a statement written next to a hand-written `COMMIT` or `ROLLBACK` inside `transaction()` runs outside it. `transaction()` still rejects.
- On a held connection, the error of a rolled-back statement reads `transactionState: "none"`; `txStatus` is what says that the transaction is over.
- A stream surface: there is none, so ST-01 is shown on a buffered result. P5-T08 inherits the behaviour.
- A lookup for a lost COMMIT written by hand on a held connection, or on MySQL and MariaDB.
- `SET` and `LISTEN` refused on `tx` and held connections behind a transaction pooler (ADR 064 decision 6, third point).

## Evidence

- `research/p2-t09/README.md`, EV-0150 to EV-0159. The allocation gate with the tracker is EV-0159.
- `tests/contract/postgres-reply.test.ts`: decisions 20 to 22 on real PostgreSQL 19.0; EV-0200, EV-0201.
- `tests/contract/transaction-ended.test.ts`: decisions 11 to 15 on real MySQL 8.4.13 and MariaDB 11.4.14, and the status flag on packets given to the real core.
- `tests/contract/failures.test.ts`: real PostgreSQL 19.0, MySQL 8.4.13 and MariaDB 11.4.14 under Bun. The CI job `contract` runs it. Poolers, TLS, Node as the test runtime and real network faults were not run; faults are injected on the client's transport or done by the server.

## Basis

ADR 034, 049, 057, 061, 064, 065; FS-19, FS-22, FS-24; backlog CX-03, CP-01 to CP-03, TX-01, TX-03, ST-01, PF-03; constitution principles 1, 6, 8 and 10.
