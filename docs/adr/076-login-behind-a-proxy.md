# 076. The login behind a proxy: backends stay shared, and a proxy is not taken for the server

## Status

Proposed

It changes ADR 065 decisions 14 and 15 and ADR 067 decisions 11 and 16, and adds to decisions 17 and
19 of ADR 067. Spec area: Driver Contract and the session contracts.

## Context

The matrix of ADR 073 found two defects behind ProxySQL 3.0.12.

- ProxySQL stops sharing a backend for a session that sends certain statements. The read-back of the
  pins held `@@`, and the tracker is a `SET SESSION`. So every connection kept a backend of its own,
  and with fewer backends than clients the logins timed out.
- The signal for a proxy at a configured `server_version` was a `CONNECTION_ID()` that differs from
  the greeting's id. The two are independent counters. When they were equal, a server cancel was
  allowed, and a late `KILL QUERY` can stop another client's statement (FS-24 finding 5).

## Decision

### Login

1. **The login's read-back is `SHOW VARIABLES`** for `character_set_client`, `character_set_connection`,
   `character_set_results`, `time_zone` and `pseudo_thread_id`. ProxySQL sends it to the backend and
   goes on sharing. `pseudo_thread_id` is what `CONNECTION_ID()` returns. A pin that is not as set
   still breaks the connection (ADR 063 decision 5). The schema tracker is read back the same way. The
   login does not know yet who answers, so this holds for every login.
2. **`select @@version_comment limit 1` goes in the same flight**, ahead of the read-back. ProxySQL
   answers these bytes itself with `(ProxySQL)`, before its query rules, with any configured
   `server_version`, and it does not end the sharing. The comparison there is by case. A server
   answers with its build's comment and logs no error.
3. **A connection is proxied** when the comment is `(ProxySQL)`, the greeting version is `5.5.30`, or
   the two ids differ. The first two name ProxySQL. The third finds MaxScale, ProxySQL with
   `fast_forward`, and others.
4. **A pool remembers.** Once one login has seen a proxy, no later login with the same credentials
   object is taken for direct.
5. **The tracker is sent only to a connection that is not proxied**, behind the identification, in the
   last flight of the login. A reset sends it where the login did. On a database-less connection the
   schema tracker is set up in the same flight, and not at all behind ProxySQL, which names no schema
   change. Such a connection there does not return to the pool after a release.

### The reset

6. **A reset of a connection that is not proxied reads back with `SELECT @@`**: the three character
   sets and `time_zone` in one row, and on a database-less connection `@@session_track_schema`. No
   backend is shared there, and the reset runs behind every `transaction()`: with `SHOW VARIABLES` a
   `transaction()` of one `select 1` on a direct server took several times as long. A reset of a
   proxied connection keeps `SHOW VARIABLES`. A wrong pin breaks the connection in both forms.

### A transaction without the tracker

7. **Behind a savepoint.** Where the tracker is off and a transaction is open, a statement that could
   end it is written as `SAVEPOINT okd_same_transaction`, the statement, `RELEASE SAVEPOINT
   okd_same_transaction`, in one flight. The server refuses the `RELEASE` when the transaction is not
   the same one. It is then treated as ADR 067 decision 17 treats a cleared flag. It costs no round
   trip.
   - Not asked about: `SELECT`, `INSERT`, `UPDATE`, `DELETE`, `REPLACE`, `WITH`, `DO`, `LOAD DATA`,
     `SHOW`, `SAVEPOINT`, `RELEASE` and `ROLLBACK TO`. They cannot end a transaction, also not through
     a function or a trigger, or they act on savepoints themselves.
   - A bare `COMMIT` or `ROLLBACK`, with its `WORK`, `CHAIN` and `RELEASE` words, the driver's own
     among them. One that succeeds and leaves a transaction open has started another one, by `AND
     CHAIN` or by `completion_type`.
   - `select @@version_comment limit 1` is asked about: ProxySQL's answer to it says that no
     transaction is open.
8. **Behind a proxy, the status after an error is asked with `DO 1`**, not `COM_PING`. ProxySQL
   answers a ping itself, with the flags from before the error, so a deadlock read as a transaction
   still open and the next statement ran as autocommit.
9. **Behind a proxy that is not ProxySQL, a `DO 1` whose answer nothing waits for** follows a marked statement that failed
   and left no transaction. MaxScale 24.02.9 with connection sharing otherwise keeps the backend for
   that session until one more command arrives.

## Consequences

- The login, direct, with a database: the handshake response, `SET NAMES`, `SET time_zone`, the
  identification with the read-back, the tracker. Five round trips, as before. Without a database:
  five, was seven.
- Behind ProxySQL: four, was five (seven without a database). Behind another proxy: four, without a
  database five.
- A reset has as many steps as before, and on a direct server its read-back is the `SELECT @@` it
  was before this decision.
- With `max_connections=2` a pool of 20 has all its queries answered on 2 backends.
- Behind any proxy the tracker is not sent, also behind MaxScale without connection sharing. The flags
  alone see `COMMIT`, `ROLLBACK`, DDL and a `CALL` that commits. The savepoint adds `BEGIN`, `START
  TRANSACTION`, `COMMIT AND CHAIN`, `ROLLBACK AND CHAIN` and a `CALL` that opens another
  transaction, and also sees it where the new flags equal the old ones (ADR 067 decision 18).
- `DO 1` empties the diagnostics area, so `SHOW WARNINGS` behind a proxy does not show the error
  before it.

## Not done

- **A proxy that passes `select @@version_comment limit 1` on, and whose ids are equal**, is taken for
  the server. MaxScale does this; its ids count from 1, so they can be equal. The greeting's
  capability bits differ from the server's, and they are not an identity: a server can be built or
  configured to differ. No answer was found that MaxScale gives in its own name. Server cancel is not
  taken from direct servers to cover this.
- ProxySQL with `fast_forward` answers from the backend, so only the ids find it. A connection keeps
  its own backend there, so an equal id is that backend's thread, unless the hostgroup has several
  servers.
- A connection that logged in before the first login of its pool that saw a proxy keeps what it had.
- **A variable a procedure sets** is not seen by ProxySQL. A `time_zone` changed that way stays on the
  backend for the next client with the same settings. A held `known:` test shows it. It could not
  happen while every connection kept its backend.
- A procedure that leaves a savepoint of its own can have it removed by the driver's `RELEASE`, which
  removes the savepoints set after its own. One that rolls back to an earlier savepoint reads as
  `unknown`.
- A global or `init_connect` `sql_select_limit` below 5 truncates the read-back, and the login fails
  with a pin mismatch.

## Evidence

- `tests/matrix/proxysql.test.ts`: real ProxySQL 3.0.12 in five configurations, in front of MySQL
  8.4.13: identification, the pins with a second client on the backend, each end of a transaction,
  the pool of 20.
- `tests/contract/mysql.test.ts`: the texts of the login and of a reset, and a wrong pin in the reset of
  a direct connection. The time of a `transaction()` in both forms is measured in PR #94.
- `tests/contract/transaction-ended.test.ts`: the savepoint on real MySQL 8.4.13 and MariaDB 11.4.14
  with the tracker taken away.
- The matrix targets `maxscale`, `maxscale-sharing` and the MySQL and MariaDB servers run the new
  login.

## Basis

ADR 063, 064, 065, 067, 073; FS-24.
