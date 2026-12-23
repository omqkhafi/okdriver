# P2-T09: failure semantics, what was run

Spec area: Driver Contract (`spec/driver-contract/contract.json`). ADR 067.

Base: `origin/main` at `6259f99`. Run date 2026-12-23 (UTC). Bun 1.5.0; PostgreSQL 19.0, MySQL 8.4.13 and MariaDB 11.4.14 in Docker on loopback, trust or empty-password login.

## Tests

```
OKDRIVER_PG=host:port/user/database OKDRIVER_MYSQL=... OKDRIVER_MARIADB=... bun test ./tests
```

The failure suite is `tests/contract/failures.test.ts`. CI has no database server and skips it.

Run against `src` at the base (with the one import that does not exist there stubbed), 20 of its 37 tests fail. The ones that pass there cover what already held: ROLLBACK ordering, a reset failure after COMMIT, a cut result, affected rows, the kill storm and the MySQL cancel inside a transaction. Some of the 20 fail only because the API they call is new.

## A transaction the server ended (ADR 067 decisions 11 to 15)

The suite is `tests/contract/transaction-ended.test.ts`. Against the `src` before this change its 5 tests fail.

Run by hand, not in the suite: with `innodb_rollback_on_timeout=ON`, a row lock wait timeout inside `transaction()` rejects with `rolled-back`; with it off, the statement fails and `transaction()` resolves. A metadata lock timeout on `ALTER TABLE` rejects with `implicitly-committed` in both, and the earlier insert is there. SQLite `INSERT OR ROLLBACK` and a hand-written `ROLLBACK` or `COMMIT` on PostgreSQL refuse the next statement and reject.

The allocation gate was run again: added bytes 228, -114, 252 and -646 in the order of the table below.

## TCP_USER_TIMEOUT

`Object.getOwnPropertyNames(require("node:net").Socket.prototype)` on Bun 1.5.0, Node 22.24.0 and Node 24.24.0 lists `setKeepAlive`, `setNoDelay` and `setTimeout`, and no method for the user timeout.

## Allocation gate

`bun research/p2-t04/scripts/run.ts /path/to/node24` (Node 24.24.0), rules and margin unchanged (256 B). Raw windows: `alloc.json`, the second of two runs.

| runtime | callers / connections | direct B | whole path B | added B |
| --- | --- | --- | --- | --- |
| Bun 1.5.0 | 1 / 1 | 769 | 997 | 228 |
| Bun 1.5.0 | 64 / 8 | 1112 | 998 | -114 |
| Node 24.24.0 | 1 / 1 | 866 | 1118 | 252 |
| Node 24.24.0 | 64 / 8 | 1738 | 1119 | -619 |

The first run of this change failed the Node 1 / 1 cell (276 B added). Reverting `coordinator.ts` alone brought it to the base figure; keeping `admit` and `release` small and moving the queue's work into methods of their own gave 252 B. That the cause is V8's inlining is an inference, not measured. The margin left is 4 B (8 B at the base).

## The session tracker (ADR 067 decisions 16 to 19)

Base: `origin/main` at `7f52c26`. Run date 2026-12-23 (UTC). Bun 1.5.0; MySQL 8.4.13 (`--mysql-native-password=ON`, port 33060) and MariaDB 11.4.14 (port 33070) in Docker on loopback, empty root password, database `okd`.

`tracker/states.ts`, then `tracker/calls.ts`, with `bun` from their folder. They read the wire themselves.

| Asked | MySQL 8.4.13 and MariaDB 11.4.14 sent |
| --- | --- |
| `START TRANSACTION`, then an insert | `T_______`, then `T___W___` |
| `BEGIN` or `START TRANSACTION` after the insert | `T_______`, flag `SERVER_STATUS_IN_TRANS` still set |
| `START TRANSACTION` with nothing done | nothing |
| `COMMIT AND CHAIN`, `ROLLBACK AND CHAIN` | `T_______` |
| `COMMIT`, `ROLLBACK`, DDL | `________` |
| `ROLLBACK TO SAVEPOINT`, a failed statement | nothing |
| `CALL` that starts a transaction and writes, after a write | nothing |
| `CALL` that runs DDL, rolls back or does neither, then deadlocks | ERR 1213, then `________` |

The last row is why a `CALL` that meets a deadlock reads `unknown`: nothing on the wire says whether it committed first (EV-0155, EV-0158). MariaDB sends the `________` of a deadlock with the next statement rather than with the ping behind the error.

### Allocation gate

`tracker/alloc.json` is the second of two runs with the change, `tracker/alloc-base.json` one run at the base in the same session. Added bytes, change (base): Bun 1/1 228 (228), Bun 64/8 -114 (-114), Node 1/1 253 (253), Node 64/8 -636 (-614). The margin left on Node 1/1 is 3 B. The gate measures PostgreSQL only; the MySQL path has no allocation gate, and the tracker is parsed from the packet without a string or an object.
