# P2-T09: failure semantics, what was run

Spec area: Driver Contract (`spec/driver-contract/contract.json`). ADR 067.

Base: `origin/main` at `6259f99`. Run date 2026-12-23 (UTC). Bun 1.5.0; PostgreSQL 19.0, MySQL 8.4.13 and MariaDB 11.4.14 in Docker on loopback, trust or empty-password login.

## Tests

```
OKDRIVER_PG=host:port/user/database OKDRIVER_MYSQL=... OKDRIVER_MARIADB=... bun test ./tests
```

The failure suite is `tests/contract/failures.test.ts`. CI has no database server and skips it.

Run against `src` at the base (with the one import that does not exist there stubbed), 20 of its 37 tests fail. The ones that pass there cover what already held: ROLLBACK ordering, a reset failure after COMMIT, a cut result, affected rows, the kill storm and the MySQL cancel inside a transaction. Some of the 20 fail only because the API they call is new.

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
