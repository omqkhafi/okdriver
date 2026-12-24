# Conformance report

Contract 0.1.0. Generated from the JSON report of the same name; do not edit.

A verdict compares a driver with OKDriver's Driver Contract. `differs` means the driver does something else than the contract says, not that it has a bug. `policy` marks a behaviour that is OKDriver's own choice. `error` means the check could not finish and is never a pass.

## Subjects

| Subject | Driver | Version | Engine | Server | Runtime | Second client |
| --- | --- | --- | --- | --- | --- | --- |
| S1 | okdriver | 0.0.0+a8aae25 | postgres | postgres 19.0 (Debian 19.0-2.pgdg13+1) | bun 1.5.0 | Bun.sql (built in) |
| S2 | okdriver | 0.0.0+a8aae25 | mysql | mysql 8.4.13 | bun 1.5.0 | Bun.sql (built in) |
| S3 | okdriver | 0.0.0+a8aae25 | mariadb | mariadb 11.4.14-MariaDB-ubu2404 | bun 1.5.0 | Bun.sql (built in) |
| S4 | okdriver | 0.0.0+a8aae25 | sqlite | SQLite 3.54.1 | bun 1.5.0 | bun:sqlite |
| S5 | pg | 8.23.1 | postgres | postgres 19.0 (Debian 19.0-2.pgdg13+1) | bun 1.5.0 | Bun.sql (built in) |
| S6 | postgres.js | 4.3.0 | postgres | postgres 19.0 (Debian 19.0-2.pgdg13+1) | bun 1.5.0 | Bun.sql (built in) |
| S7 | Bun.sql | 1.5.0 | postgres | postgres 19.0 (Debian 19.0-2.pgdg13+1) | bun 1.5.0 | pg |
| S8 | drizzle-orm/postgres | 1.0.0-rc.6 | postgres | postgres 19.0 (Debian 19.0-2.pgdg13+1) | bun 1.5.0 | Bun.sql (built in) |
| S9 | mysql2 | 3.27.0 | mysql | mysql 8.4.13 | bun 1.5.0 | Bun.sql (built in) |
| S10 | mariadb (Connector/Node.js) | 3.5.6 | mariadb | mariadb 11.4.14-MariaDB-ubu2404 | bun 1.5.0 | Bun.sql (built in) |
| S11 | better-sqlite3 | 13.2.0 | sqlite | SQLite 3.54.1 | node 24.24.0 | node:sqlite |

## Verdicts

`·`: the behaviour does not apply to the engine, or the check cannot see it there.

| Behaviour | Policy | S1 | S2 | S3 | S4 | S5 | S6 | S7 | S8 | S9 | S10 | S11 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| result-modes.default-row-plain-object |  | pass | pass | pass | pass | pass | pass | pass | differs | pass | pass | pass |
| result-modes.raw-cells |  | pass | pass | pass | pass | pass | differs | differs | differs | differs | differs | not-offered |
| result-modes.cut-result-fails |  | pass | pass | pass | · | pass | pass | pass | pass | pass | pass | · |
| parameters.bound-not-interpolated |  | pass | · | · | · | pass | pass | pass | pass | · | · | · |
| errors.typed-and-no-server-text | yes | pass | pass | pass | pass | differs | differs | differs | differs | differs | differs | differs |
| connection.message-size-bound | yes | pass | pass | pass | · | not-offered | not-offered | not-offered | not-offered | not-offered | not-offered | · |
| connection.single-socket |  | pass | pass | pass | · | pass | pass | pass | pass | pass | pass | · |
| handle.release-generation |  | pass | pass | pass | pass | differs | differs | differs | differs | differs | differs | not-offered |
| handle.broken-never-reconnects |  | pass | pass | pass | · | pass | pass | pass | pass | pass | pass | · |
| transaction.commit-and-rollback |  | pass | pass | pass | pass | not-offered | pass | pass | pass | not-offered | not-offered | pass |
| transaction.end-is-last |  | pass | pass | pass | pass | not-offered | pass | pass | differs | not-offered | not-offered | not-offered |
| transaction.status-from-server |  | pass | pass | pass | pass | pass | not-offered | not-offered | pass | not-offered | not-offered | not-offered |
| transaction.ended-by-server |  | pass | pass | pass | pass | not-offered | differs | differs | differs | not-offered | not-offered | differs |
| transaction.rollback-never-overtakes |  | pass | pass | pass | · | differs | pass | pass | pass | differs | pass | · |
| transaction.commit-outcome-unknown | yes | pass | pass | pass | · | not-offered | differs | differs | differs | not-offered | not-offered | · |
| transaction.resolve-outcome | yes | pass | · | · | · | not-offered | not-offered | not-offered | not-offered | · | · | · |
| release.reset-rolls-back |  | pass | pass | pass | pass | differs | pass | pass | pass | differs | pass | not-offered |
| release.pool-never-returns-open-transaction |  | pass | pass | pass | pass | differs | differs | differs | pass | differs | differs | not-offered |
| release.never-fails-the-committed |  | pass | pass | pass | · | pass | pass | pass | pass | pass | pass | · |
| waiters.every-waiter-settles |  | pass | pass | pass | pass | differs | pass | pass | differs | pass | pass | not-offered |
| waiters.default-acquire-deadline | yes | pass | pass | pass | pass | differs | differs | differs | pass | differs | differs | not-offered |
| pool.stats |  | pass | pass | pass | pass | differs | not-offered | not-offered | differs | not-offered | differs | not-offered |
| cancel.shared-signal-one-listener |  | pass | pass | pass | pass | not-offered | not-offered | not-offered | pass | not-offered | not-offered | not-offered |
| cancel.sole-statement-only | yes | pass | pass | pass | · | not-offered | not-offered | not-offered | not-offered | not-offered | not-offered | · |
| cancel.detach-typed-abort-error | yes | pass | pass | pass | · | not-offered | not-offered | not-offered | not-offered | not-offered | not-offered | · |
| cancel.reports-real-outcome | yes | pass | pass | pass | · | not-offered | not-offered | not-offered | not-offered | not-offered | not-offered | · |
| liveness.no-default-statement-timeout | yes | pass | · | · | · | pass | pass | pass | pass | · | · | · |
| liveness.connect-deadline |  | pass | pass | pass | · | pass | pass | pass | differs | pass | pass | · |
| liveness.ping-after-idle |  | pass | pass | pass | · | not-offered | not-offered | not-offered | not-offered | not-offered | not-offered | · |
| liveness.in-flight-suspect-check |  | pass | pass | pass | · | not-offered | not-offered | not-offered | not-offered | not-offered | not-offered | · |
| liveness.kill-storm |  | pass | pass | pass | · | pass | pass | pass | pass | pass | pass | · |
| query.copy-refused | yes | pass | · | · | · | differs | differs | differs | differs | · | · | · |
| transaction.implicit-commit | yes | · | pass | pass | · | · | · | · | · | not-offered | not-offered | · |

## What was seen

### S1: okdriver 0.0.0+a8aae25, postgres

Every check passed in full.

### S2: okdriver 0.0.0+a8aae25, mysql

Every check passed in full.

### S3: okdriver 0.0.0+a8aae25, mariadb

Every check passed in full.

### S4: okdriver 0.0.0+a8aae25, sqlite

Every check passed in full.

### S5: pg 8.23.1, postgres

Options the adapter sets:

- `connectionTimeoutMillis`: set only where a check asks for a connect or queue timeout; it is pg's one option for both
- `rowMode: 'array'`: set only where a check asks for rows by position
- `types.getTypeParser`: returns the server's text, set only where a check asks for raw cells
- `on('error')`: a listener on the pool and on each client; without one an idle error ends the process

| Behaviour | Verdict | Expected | Seen or reason |
| --- | --- | --- | --- |
| errors.typed-and-no-server-text | differs | a class, phase, statement outcome, transaction state and retry advice, no server text and no cause | no class, phase, statementOutcome, transactionState, retry; the message holds server text: column "okd_secret_value" does not exist |
| connection.message-size-bound | not-offered |  | max-message-bytes: no bound on a server message |
| handle.release-generation | differs | a statement after release fails | it succeeded with {"rows":[],"fields":[]} |
| transaction.commit-and-rollback | not-offered |  | transaction: no callback transaction; a caller writes BEGIN and COMMIT |
| transaction.end-is-last | not-offered |  | transaction: no callback transaction; a caller writes BEGIN and COMMIT |
| transaction.ended-by-server | not-offered |  | transaction: no callback transaction; a caller writes BEGIN and COMMIT |
| transaction.rollback-never-overtakes | differs | rows after a release asked during the write: [] | [1] |
| transaction.commit-outcome-unknown | not-offered |  | transaction: no callback transaction; a caller writes BEGIN and COMMIT |
| transaction.resolve-outcome | not-offered |  | transaction: no callback transaction; a caller writes BEGIN and COMMIT |
| release.reset-rolls-back | differs | committed rows after the next holder wrote 6: [6] | [] |
| release.pool-never-returns-open-transaction | differs | committed rows: [7] | [] |
| waiters.every-waiter-settles | differs | a call queued when close() is called settles | still pending |
| waiters.default-acquire-deadline | differs | a queued call with no deadline set is refused after 30 s | still queued after 36 s |
| pool.stats | differs | with one connection held and one call queued, {"size":1,"idle":0,"busy":1,"connecting":0,"waiting":1} | {"size":1,"idle":0,"busy":"undefined","connecting":"undefined","waiting":1} |
| cancel.shared-signal-one-listener | not-offered |  | signal: no AbortSignal option on a query |
| cancel.sole-statement-only | not-offered |  | cancel: no cancel() on a connection |
| cancel.detach-typed-abort-error | not-offered |  | cancel: no cancel() on a connection |
| cancel.reports-real-outcome | not-offered |  | cancel: no cancel() on a connection |
| liveness.ping-after-idle | not-offered |  | ping-after-idle: no ping option |
| liveness.in-flight-suspect-check | not-offered |  | suspect-check: no check of a silent statement |
| query.copy-refused | differs | `copy t to stdout` through query() fails | it succeeded with {"rows":[],"fields":[]} |

### S6: postgres.js 4.3.0, postgres

Options the adapter sets:

- `onnotice`: drops server notices, which would otherwise be printed
- `connect_timeout`: set only where a check asks for a connect timeout

| Behaviour | Verdict | Expected | Seen or reason |
| --- | --- | --- | --- |
| result-modes.raw-cells | differs | a type id and a format on every field | [{"name":"a","typeId":23},{"name":"b","typeId":25},{"name":"c","typeId":25}] |
| errors.typed-and-no-server-text | differs | a class, phase, statement outcome, transaction state and retry advice, no server text and no cause | no class, phase, statementOutcome, transactionState, retry; the message holds server text: column "okd_secret_value" does not exist |
| connection.message-size-bound | not-offered |  | max-message-bytes: no bound on a server message |
| handle.release-generation | differs | a second release fails | it succeeded |
| transaction.status-from-server | not-offered |  | tx-status: no transaction status on a connection |
| transaction.ended-by-server | differs | transaction() rejects and nothing sent after the end is in the database | transaction() resolved, rows 1, 2 |
| transaction.commit-outcome-unknown | differs | the statement outcome to be "unknown" | "undefined" |
| transaction.resolve-outcome | not-offered |  | resolve-outcome: no lookup of a lost COMMIT |
| release.reset-rolls-back | pass |  | not checked, not offered: reset-modes |
| release.pool-never-returns-open-transaction | differs | committed rows: [7] | [] |
| waiters.every-waiter-settles | pass |  | not checked, not offered: signal, queue-timeout |
| waiters.default-acquire-deadline | differs | a queued call with no deadline set is refused after 30 s | still queued after 36 s |
| pool.stats | not-offered |  | stats: no pool counters |
| cancel.shared-signal-one-listener | not-offered |  | signal: no AbortSignal option on a query |
| cancel.sole-statement-only | not-offered |  | cancel: cancel() is on a query object, not a connection, and answers nothing |
| cancel.detach-typed-abort-error | not-offered |  | cancel: cancel() is on a query object, not a connection, and answers nothing |
| cancel.reports-real-outcome | not-offered |  | cancel: cancel() is on a query object, not a connection, and answers nothing |
| liveness.ping-after-idle | not-offered |  | ping-after-idle: no ping option |
| liveness.in-flight-suspect-check | not-offered |  | suspect-check: no check of a silent statement |
| query.copy-refused | differs | the failure's class to be "capability" | "undefined" |

### S7: Bun.sql 1.5.0, postgres

Options the adapter sets:

- `connectionTimeout`: set only where a check asks for a connect timeout

| Behaviour | Verdict | Expected | Seen or reason |
| --- | --- | --- | --- |
| result-modes.raw-cells | differs | a type id and a format on every field | [] |
| errors.typed-and-no-server-text | differs | a class, phase, statement outcome, transaction state and retry advice, no server text and no cause | no class, phase, statementOutcome, transactionState, retry; the message holds server text: column "okd_secret_value" does not exist |
| connection.message-size-bound | not-offered |  | max-message-bytes: no bound on a server message |
| handle.release-generation | differs | a second release fails | it succeeded |
| transaction.status-from-server | not-offered |  | tx-status: no transaction status on a connection |
| transaction.ended-by-server | differs | transaction() rejects and nothing sent after the end is in the database | transaction() resolved, rows 1, 2 |
| transaction.commit-outcome-unknown | differs | the statement outcome to be "unknown" | "undefined" |
| transaction.resolve-outcome | not-offered |  | resolve-outcome: no lookup of a lost COMMIT |
| release.reset-rolls-back | pass |  | not checked, not offered: reset-modes |
| release.pool-never-returns-open-transaction | differs | committed rows: [7] | [] |
| waiters.every-waiter-settles | pass |  | not checked, not offered: signal, queue-timeout |
| waiters.default-acquire-deadline | differs | a queued call with no deadline set is refused after 30 s | still queued after 36 s |
| pool.stats | not-offered |  | stats: no pool counters |
| cancel.shared-signal-one-listener | not-offered |  | signal: no AbortSignal option on a query |
| cancel.sole-statement-only | not-offered |  | cancel: cancel() is on a query object, not a connection, and answers nothing |
| cancel.detach-typed-abort-error | not-offered |  | cancel: cancel() is on a query object, not a connection, and answers nothing |
| cancel.reports-real-outcome | not-offered |  | cancel: cancel() is on a query object, not a connection, and answers nothing |
| liveness.ping-after-idle | not-offered |  | ping-after-idle: no ping option |
| liveness.in-flight-suspect-check | not-offered |  | suspect-check: no check of a silent statement |
| query.copy-refused | differs | the failure's class to be "capability" | "undefined" |

### S8: drizzle-orm/postgres 1.0.0-rc.6, postgres

Options the adapter sets:

- `mode`: 'array' or 'buffer', set only where a check asks for rows by position or raw cells
- `acquireTimeoutMillis, connectTimeout`: set only where a check asks for a queue or connect timeout

| Behaviour | Verdict | Expected | Seen or reason |
| --- | --- | --- | --- |
| result-modes.default-row-plain-object | differs | a plain object row | [1,"x",null] |
| result-modes.raw-cells | differs | a type id and a format on every field | [{"name":"a"},{"name":"b"},{"name":"c"}] |
| errors.typed-and-no-server-text | differs | a class, phase, statement outcome, transaction state and retry advice, no server text and no cause | no class, phase, statementOutcome, transactionState, retry; the message holds server text: column "okd_secret_value" does not exist |
| connection.message-size-bound | not-offered |  | max-message-bytes: no bound on a server message |
| handle.release-generation | differs | a second release fails | it succeeded |
| transaction.end-is-last | differs | a statement sent after the callback ended fails | it succeeded with {"rows":[],"fields":[]} |
| transaction.ended-by-server | differs | transaction() rejects and nothing sent after the end is in the database | transaction() resolved, rows 1, 2 |
| transaction.commit-outcome-unknown | differs | the statement outcome to be "unknown" | "undefined" |
| transaction.resolve-outcome | not-offered |  | resolve-outcome: no lookup of a lost COMMIT |
| release.reset-rolls-back | pass |  | not checked, not offered: reset-modes |
| waiters.every-waiter-settles | differs | a queued call that was aborted fails within 8000 ms | still pending |
| pool.stats | differs | with one connection held and one call queued, {"size":1,"idle":0,"busy":1,"connecting":0,"waiting":1} | {"size":1,"idle":0,"busy":"undefined","connecting":"undefined","waiting":1} |
| cancel.sole-statement-only | not-offered |  | cancel: a query is canceled by its AbortSignal; no cancel() on a connection |
| cancel.detach-typed-abort-error | not-offered |  | cancel: a query is canceled by its AbortSignal; no cancel() on a connection |
| cancel.reports-real-outcome | not-offered |  | cancel: a query is canceled by its AbortSignal; no cancel() on a connection |
| liveness.connect-deadline | differs | a call to a peer that never answers, with a connect timeout of 1000 ms fails within 6000 ms | still pending |
| liveness.ping-after-idle | not-offered |  | ping-after-idle: no ping option |
| liveness.in-flight-suspect-check | not-offered |  | suspect-check: no check of a silent statement |
| query.copy-refused | differs | the failure's class to be "capability" | "undefined" |

### S9: mysql2 3.27.0, mysql

Options the adapter sets:

- `rowsAsArray`: set only where a check asks for rows by position or raw cells
- `typeCast`: returns the server's bytes, set only where a check asks for raw cells
- `connectTimeout`: set only where a check asks for a connect timeout
- `on('error')`: a listener on each connection; without one a lost connection can end the process

| Behaviour | Verdict | Expected | Seen or reason |
| --- | --- | --- | --- |
| result-modes.raw-cells | differs | a type id and a format on every field | [{"name":"a","typeId":8},{"name":"b","typeId":253},{"name":"c","typeId":6}] |
| errors.typed-and-no-server-text | differs | a class, phase, statement outcome, transaction state and retry advice, no server text and no cause | no class, phase, statementOutcome, transactionState, retry; the message holds server text: Unknown column 'okd_secret_value' in 'field list' |
| connection.message-size-bound | not-offered |  | max-message-bytes: no bound on a server message |
| handle.release-generation | differs | a second release fails | it succeeded |
| transaction.commit-and-rollback | not-offered |  | transaction: no callback transaction; a caller calls beginTransaction and commit |
| transaction.end-is-last | not-offered |  | transaction: no callback transaction; a caller calls beginTransaction and commit |
| transaction.status-from-server | not-offered |  | tx-status: no transaction status on a connection |
| transaction.ended-by-server | not-offered |  | transaction: no callback transaction; a caller calls beginTransaction and commit |
| transaction.implicit-commit | not-offered |  | transaction: no callback transaction; a caller calls beginTransaction and commit |
| transaction.rollback-never-overtakes | differs | rows after a release asked during the write: [] | [1] |
| transaction.commit-outcome-unknown | not-offered |  | transaction: no callback transaction; a caller calls beginTransaction and commit |
| release.reset-rolls-back | differs | committed rows after the next holder wrote 6: [6] | [] |
| release.pool-never-returns-open-transaction | differs | committed rows: [7] | [] |
| waiters.every-waiter-settles | pass |  | not checked, not offered: signal, queue-timeout |
| waiters.default-acquire-deadline | differs | a queued call with no deadline set is refused after 30 s | still queued after 36 s |
| pool.stats | not-offered |  | stats: no public pool counters |
| cancel.shared-signal-one-listener | not-offered |  | signal: no AbortSignal option on a query |
| cancel.sole-statement-only | not-offered |  | cancel: no cancel() on a connection |
| cancel.detach-typed-abort-error | not-offered |  | cancel: no cancel() on a connection |
| cancel.reports-real-outcome | not-offered |  | cancel: no cancel() on a connection |
| liveness.ping-after-idle | not-offered |  | ping-after-idle: no ping option |
| liveness.in-flight-suspect-check | not-offered |  | suspect-check: no check of a silent statement |

### S10: mariadb (Connector/Node.js) 3.5.6, mariadb

Options the adapter sets:

- `rowsAsArray`: set only where a check asks for rows by position or raw cells
- `typeCast`: returns the server's bytes, set only where a check asks for raw cells
- `connectTimeout, initializationTimeout, acquireTimeout`: set only where a check asks for a connect or queue timeout
- `logger.error`: drops the pool's printed warnings

| Behaviour | Verdict | Expected | Seen or reason |
| --- | --- | --- | --- |
| result-modes.raw-cells | differs | a type id and a format on every field | [{"name":"a","typeId":3},{"name":"b","typeId":253},{"name":"c","typeId":6}] |
| errors.typed-and-no-server-text | differs | a class, phase, statement outcome, transaction state and retry advice, no server text and no cause | no class, phase, statementOutcome, transactionState, retry; the message holds server text: (conn:312, no: 1054, SQLState: 42S22) Unknown column 'okd_secret_value' in 'SELECT' sql: select okd_secret_value - parameters:[] |
| connection.message-size-bound | not-offered |  | max-message-bytes: no bound on a server message |
| handle.release-generation | differs | a second release fails | it succeeded |
| transaction.commit-and-rollback | not-offered |  | transaction: no callback transaction; a caller calls beginTransaction and commit |
| transaction.end-is-last | not-offered |  | transaction: no callback transaction; a caller calls beginTransaction and commit |
| transaction.status-from-server | not-offered |  | tx-status: no public transaction status |
| transaction.ended-by-server | not-offered |  | transaction: no callback transaction; a caller calls beginTransaction and commit |
| transaction.implicit-commit | not-offered |  | transaction: no callback transaction; a caller calls beginTransaction and commit |
| transaction.commit-outcome-unknown | not-offered |  | transaction: no callback transaction; a caller calls beginTransaction and commit |
| release.reset-rolls-back | pass |  | not checked, not offered: reset-modes |
| release.pool-never-returns-open-transaction | differs | committed rows: [7] | [] |
| waiters.every-waiter-settles | pass |  | not checked, not offered: signal |
| waiters.default-acquire-deadline | differs | a queued call with no deadline set is refused after 30 s | rejected after 10 s |
| pool.stats | differs | with one connection held and one call queued, {"size":1,"idle":0,"busy":1,"connecting":0,"waiting":1} | {"size":1,"idle":0,"busy":1,"connecting":"undefined","waiting":1} |
| cancel.shared-signal-one-listener | not-offered |  | signal: no AbortSignal option on a query |
| cancel.sole-statement-only | not-offered |  | cancel: no cancel() on a connection |
| cancel.detach-typed-abort-error | not-offered |  | cancel: no cancel() on a connection |
| cancel.reports-real-outcome | not-offered |  | cancel: no cancel() on a connection |
| liveness.ping-after-idle | not-offered |  | ping-after-idle: the pool validates by its own minDelayValidation, not a ping deadline |
| liveness.in-flight-suspect-check | not-offered |  | suspect-check: no check of a silent statement |

### S11: better-sqlite3 13.2.0, sqlite

Options the adapter sets:

- `raw(true)`: set only where a check asks for rows by position

| Behaviour | Verdict | Expected | Seen or reason |
| --- | --- | --- | --- |
| result-modes.raw-cells | not-offered |  | raw-rows: no mode that returns the engine's text |
| errors.typed-and-no-server-text | differs | a class, phase, statement outcome, transaction state and retry advice, no server text and no cause | no class, phase, statementOutcome, transactionState, retry; the message holds server text: no such column: okd_secret_value |
| handle.release-generation | not-offered |  | held-connection: one Database is one connection; nothing is checked out |
| transaction.end-is-last | not-offered |  | transaction-handle: the callback of transaction() has no handle; its statements run on the database |
| transaction.status-from-server | not-offered |  | held-connection: one Database is one connection; nothing is checked out |
| transaction.ended-by-server | differs | transaction() rejects and nothing sent after the end is in the database | transaction() rejected, rows 1, 2 |
| release.reset-rolls-back | not-offered |  | held-connection: one Database is one connection; nothing is checked out |
| release.pool-never-returns-open-transaction | not-offered |  | pool: one Database is one connection |
| waiters.every-waiter-settles | not-offered |  | pool: one Database is one connection |
| waiters.default-acquire-deadline | not-offered |  | pool: one Database is one connection |
| pool.stats | not-offered |  | pool: one Database is one connection |
| cancel.shared-signal-one-listener | not-offered |  | signal: the driver is synchronous |

## Contract ids not in the runner

| Behaviour | Reason |
| --- | --- |
| transaction.failed-never-commits | forked: the behaviour differs by engine, and each engine's own suite checks it |
| transaction.cancel-state | forked: the behaviour differs by engine, and each engine's own suite checks it |
| cancel.handle-greeting-id | forked: the behaviour differs by engine, and each engine's own suite checks it |
| cancel.capability-per-endpoint | forked: the behaviour differs by engine, and each engine's own suite checks it |
| result-modes.affected-rows-from-server | forked: the behaviour differs by engine, and each engine's own suite checks it |
| session.refused-on-pooled-query | forked: the behaviour differs by engine, and each engine's own suite checks it |
| change-stream.typed-positions | forked: the behaviour differs by engine, and each engine's own suite checks it |
| change-stream.acknowledge-is-the-consumers | forked: the behaviour differs by engine, and each engine's own suite checks it |
| change-stream.heartbeat | forked: the behaviour differs by engine, and each engine's own suite checks it |
| change-stream.position-unavailable | forked: the behaviour differs by engine, and each engine's own suite checks it |
| change-stream.whole-transactions | OKDriver has no change-stream reader yet, so no subject could pass and no check could be shown to work |
| change-stream.at-least-once | OKDriver has no change-stream reader yet, so no subject could pass and no check could be shown to work |
| change-stream.snapshot-handoff | OKDriver has no change-stream reader yet, so no subject could pass and no check could be shown to work |
| change-stream.connection-loss | OKDriver has no change-stream reader yet, so no subject could pass and no check could be shown to work |
| change-stream.bounded-slow-reader | OKDriver has no change-stream reader yet, so no subject could pass and no check could be shown to work |
| change-stream.relation-marker | OKDriver has no change-stream reader yet, so no subject could pass and no check could be shown to work |
| change-stream.incomplete-values | OKDriver has no change-stream reader yet, so no subject could pass and no check could be shown to work |
| service.query-gives-rows-run-gives-effects | applies only to service targets of the SQLite family (ADR 071), and no subject of this runner is one |
| service.batch-is-atomic-and-returns-effects-only | applies only to service targets of the SQLite family (ADR 071), and no subject of this runner is one |
| service.unsafe-integer-parameter-refused-before-send | applies only to service targets of the SQLite family (ADR 071), and no subject of this runner is one |
| service.integer-never-rounded | applies only to service targets of the SQLite family (ADR 071), and no subject of this runner is one |
| service.parameter-types-refused-before-send | applies only to service targets of the SQLite family (ADR 071), and no subject of this runner is one |
| service.abort-in-flight-is-unknown | applies only to service targets of the SQLite family (ADR 071), and no subject of this runner is one |
| service.session-statement-refused-on-pooled | applies only to service targets of the SQLite family (ADR 071), and no subject of this runner is one |
| service.session-state-connection-not-reused | applies only to service targets of the SQLite family (ADR 071), and no subject of this runner is one |
| service.shared-session-state-refused | applies only to service targets of the SQLite family (ADR 071), and no subject of this runner is one |
| service.transaction-statements-by-hand-refused | applies only to service targets of the SQLite family (ADR 071), and no subject of this runner is one |
| service.no-interactive-transaction | applies only to service targets of the SQLite family (ADR 071), and no subject of this runner is one |
| service.transaction-ended-by-the-service-is-seen | applies only to service targets of the SQLite family (ADR 071), and no subject of this runner is one |
| service.committed-rows-are-in-the-database | applies only to service targets of the SQLite family (ADR 071), and no subject of this runner is one |
| service.error-class-from-message | applies only to service targets of the SQLite family (ADR 071), and no subject of this runner is one |
| capabilities.frozen-per-connection | states a property of OKDriver's capability object (ADR 066), which an adapter could not translate from another driver |
| capabilities.declared-per-entry | states a property of OKDriver's capability object (ADR 066), which an adapter could not translate from another driver |
| capabilities.connection-only-narrows | states a property of OKDriver's capability object (ADR 066), which an adapter could not translate from another driver |
| capabilities.proxy-by-connection-id | states a property of OKDriver's capability object (ADR 066), which an adapter could not translate from another driver |
| connection.pins-verified | a read-back that differs can only be made by rewriting the server's reply inside the driver's own protocol bytes |
| connection.unasked-error-breaks | from outside, the condition cannot be told from a lost connection without a scripted server |
| cancel.fence | needs the cancel request held up on its own connection and the writes of the other one read; neither is visible as a behaviour of a call |
| cancel.bounded-wait-discards-the-connection | needs the cancel request alone to be lost, which the relay cannot pick out of a driver's connections for every protocol |
| release.behind-cancel-fence | needs a release while the fence is up, and the fence cannot be held up from outside (see cancel.fence) |
| liveness.keepalive-on | a socket option that no call shows; the contract has no test for it either |
| liveness.terminal-error-listener | a missing listener ends the process that runs the checks, so it has no verdict of its own; liveness.kill-storm fails on an unhandled error |
| listen.dedicated-connection | design only: OKDriver has no listen() yet, so no subject could pass and no check could be shown to work |
| session.state-refused-behind-shared-backends | needs a pooler that shares backends in front of the server, and the run has none |
| hot-path.allocation-budget | a performance budget, checked by the allocation gate (research/p2-t04) |
