# 064. Release and session reset: who owns a connection, what a release sends, and what is refused

## Status

Accepted

Accepted once decision 7 was built: without a connect-time database, a MySQL or MariaDB connection whose schema changed is closed at release, on MySQL 8.4.13 and MariaDB 11.4.14 [V EV-0242]. The limits under "Not done" stand.

Written in P2-T13 and revised in its follow-up, while still Proposed. It adds a `release` section to each session contract (ADR 063). No driver implements it. Spec area: session contract.

## Context

ADR 057 asks for a release that goes back to the client's startup values and not the server's (PS-03), joins COMMIT, never leaks state behind a transaction pooler (PS-02), sets per-transaction values with `set_config(..., true)` (PS-04), and tells `pool.*` from `conn.*`. TX-03 asks that a reset failure after a committed write not reject the result, and CP-10 for typed startup values. FS-01c removed lease objects, so a double release needs another guard.

The one thing no study had measured is what a pooler does with `search_path` as a startup parameter. `research/p2-t13/` measured it, with `TimeZone` and `application_name`, on PostgreSQL 19.0:

- directly, `DISCARD ALL` restores a startup value and removes a `SET` value [V EV-0130];
- PgBouncer 1.26.1 keeps all three across clients and server connections [V EV-0131], and drops `search_path` without an error when told to ignore it [V EV-0132];
- Supavisor 2.10.1 applies `search_path`, drops `TimeZone`, replaces `application_name`, and a `SET` there reaches other clients [V EV-0133].

## Decision

1. **Ownership.** `pool.query` holds no connection, so it releases and resets nothing. `pool.tx` belongs to the pool: `tx.commit()` or a rollback releases the connection and resets it in the same flight. A handle taken from the pool belongs to the caller: `conn.query` and `conn.tx` never release or reset, and `conn.release({ reset })` does. `reset` is `"all"` (default) or `"none"`. **`"none"` still rolls back an open transaction.**
2. **Double release.** The connection carries a generation number that a release increments; a holder keeps the number it was given. No object is allocated per acquire. A second release, or any use after release, is the typed error `handle-released` and sends nothing.
3. **Reset target.** The values sent at connect (ADR 063 `sessionDefaults` and the pins), never the server's defaults.
4. **Startup values are startup parameters** on PostgreSQL, never `SET` after login. A pooler can drop one without an error, so a `searchPath` or `timezone` the caller set is read back once per connection, unless the endpoint is declared direct, and a difference fails the connect with `session-default-not-applied`. `application_name` is surfaced and not verified: Supavisor replaces it and no result depends on it. **Supavisor drops `TimeZone`** [V EV-0133], so a `timezone` the caller set is refused at connect, when the login names Supavisor, with `timezone-not-supported-by-pooler`, whose message names Supavisor and points to `tx({ settings: { TimeZone } })`. The refusal covers all three modes, though only transaction mode was measured. **The driver sets no timezone by default**: `timestamptz` is decoded from binary results and does not depend on `TimeZone`.
5. **PostgreSQL, direct and session mode.** One flight: `COMMIT` or `ROLLBACK` if a transaction is open, then `DISCARD ALL`. `DISCARD ALL` cannot run inside a transaction block, so it follows the end of the transaction with its own `Sync`. The driver then forgets its named statements. Nothing is applied again: a startup value survives `DISCARD ALL` [V EV-0130], so a re-apply would be redundant directly and, behind an undeclared transaction pooler, would put session state on a shared backend. Directly this is measured; through a session-mode pooler it is not.
6. **Session state in a statement** (PostgreSQL). Only the first words of a statement are read, and `SET LOCAL`, `SET TRANSACTION` and `SET CONSTRAINTS` are left alone.
   - `pool.query`, every endpoint: `SET` and `RESET` are refused with `session-statement-on-pooled-query`, which points to `tx({ settings })` or a held connection. A session value set there means nothing: the next statement can run on another connection, and no release follows to remove it.
   - `pool.query`, every endpoint: `LISTEN` is refused with `listen-on-pooled-statement`, which points to a dedicated listen connection. Notifications are lost when the connection goes back to the pool.
   - Behind a transaction or statement pooler, on `pool.tx` and a held connection: `SET`, `RESET` and `LISTEN` are refused with `session-state-refused`, and a release sends only the end of the transaction, with either `reset` option. **The guard is best effort, not a safety guarantee**: `set_config(..., false)` and functions that set state get through it.
7. **MySQL and MariaDB.** Directly: the end of the transaction, `COM_RESET_CONNECTION`, `COM_INIT_DB` with the database given at connect, `SET NAMES utf8mb4`, `SET time_zone='+00:00'`, and the read-back of P2-T10, in one flight of the generic pipelining form (ADR 045), plus the tracking list if the driver changed it. `COM_INIT_DB` is there because `COM_RESET_CONNECTION` keeps the database that `USE` or `COM_INIT_DB` chose [V EV-0134]. **A connection opened without a database** has none to return to. The driver sets `session_track_schema=1` on it, at connect and again after each reset, so that the server reports a schema change [V EV-0135]. At release, if the schema changed, the driver ends the transaction and closes the connection instead of pooling it, with either `reset` option; `pool.tx` is a release like any other, and a committed transaction still resolves as committed. The driver reads the variable back after it sets it. Where it cannot watch the schema (the server or a proxy does not advertise `CLIENT_SESSION_TRACK`, refuses the variable or reads back another value), it cannot know, so it closes a connection that a caller held, at every release; a `pool.query` statement holds none and keeps its connection. Behind ProxySQL in transaction mode: only the end of the transaction. `SET` (other than `SET TRANSACTION`) and `USE` are refused there, and on `pool.query` directly.
8. **SQLite.** An embedded handle has no server reset. A release rolls back an open transaction and closes statements and iterators. With `reset: "all"` it also detaches attached databases, drops temporary objects, and sets `busy_timeout`, `synchronous` and `foreign_keys` again. It **never touches `journal_mode`**, which belongs to the database file. This decision also changes ADR 046 decisions 6 and 12 in one point: `journal_mode` is set at open only on opt-in (ADR 063 decision 5).
9. **Per-transaction settings** (PostgreSQL). `tx({ settings })` sends `BEGIN` and one `SELECT set_config($1, $2, true)` per setting in one flight. A failure names its statement by `batchIndex` (0 is `BEGIN`), and nothing behind it runs outside the transaction. On the other engines `tx` with settings is refused with `transaction-settings-unsupported`.
10. **A failed reset is not a failed commit** (TX-03). The caller's commit resolves from the reply to `COMMIT`. A connection whose reset fails, or whose reply is lost, is discarded and not pooled.
11. **Format.** `release` holds the ownership rows, the guard, the startup values, one procedure for every endpoint, the refusals, the transaction settings, the errors and samples. The checker derives what each sample sends from the data, and fails an endpoint without a procedure, a reset behind a pooler that shares backends, and a release need that nothing meets. The format stays `okdriver-session-contract/1`: the four documents are drafts with no consumer and are migrated here.

## Consequences

- With `tx.commit()` the reset leaves in the commit's flight. A release outside a transaction is a flight of its own.
- On PostgreSQL a caller who wants a session value takes a connection, or sets it per transaction.
- A MySQL or MariaDB caller without a connect-time database who changes the schema loses that connection at release.
- Where the schema cannot be watched, such a caller gets a new connection for every held one, `pool.tx` included.
- Without a connect-time database, `SET session_track_schema=0` on a held connection, by the caller or a routine, turns the watch off unseen: a later `USE` is not reported. The next reset sets it again, and `reset: "none"` does not.
- A caller behind Supavisor who sets `timezone` cannot connect, and sets it per transaction instead. The driver does not run queries under another zone than the one asked for.
- What the first words do not show passes: `set_config(..., false)`, a function that sets state, advisory locks and temporary tables. Directly, a release with `reset: "all"` discards them; after `pool.query` nothing does, and behind a transaction pooler nothing can.
- An undeclared, unannounced transaction pooler gets the direct procedure, and `DISCARD ALL` then reaches a backend that other clients use. ADR 058 accepts the same kind of residual risk for named statements.
- The taxonomy (ADR 061) has a condition each for `handle-released`, `session-default-not-applied`, `timezone-not-supported-by-pooler`, `listen-on-pooled-statement` and `session-statement-on-pooled-query`.

## Not decided here

- Where a caller's handle keeps its generation number. It cannot be in the connection object that the next holder also gets (P2-T04).
- Releasing with a statement still unanswered (CX-03, P2-T09).
- SQLite pragmas that a caller's own statement changed, other than the three of decision 8.
- Statement-mode poolers, which were not measured; they follow decision 6.

## Not done

- **Decision 4:** the typed startup values as PostgreSQL startup parameters, their read-back, `session-default-not-applied` for them and the Supavisor `timezone` refusal. The MySQL and MariaDB pins of ADR 063 are built.
- **Decision 6:** the refusal of `SET`, `RESET` and `LISTEN` on `pool.tx` and a held connection behind a transaction or statement pooler. The same part of decision 7 for `SET` and `USE` behind ProxySQL is not built either. A release there already sends only the end of the transaction.
- **Decision 9:** `tx({ settings })`, and its refusal on the other engines.
- **The dedicated `LISTEN` connection is a P2-T04 item.** `listen-on-pooled-statement` points to it, and its API is not designed.

## Evidence

- `research/p2-t13/README.md`, EV-0130 to EV-0135.
- `tests/contract/mysql.test.ts`, against MySQL 8.4.13 and MariaDB 11.4.14: the schema of the next holder with and without a connect-time database [V EV-0242]. The missing-capability case is checked on the core with packets by the protocol's definition, not against a server.
- `bun test tools/gen-session` checks the four documents, their samples and planted faults. This shows the data is consistent, not that a driver or a server behaves as it says.
- **Not measured:** the round trips of the release flight, `COM_RESET_CONNECTION` or `COM_INIT_DB` through a pooler, and the SQLite steps on any binding. The `DISCARD ALL` transaction-block rule is PostgreSQL's documentation (<https://www.postgresql.org/docs/current/sql-discard.html>).

## Basis

Roadmap row P2-T13 (recorded in ADR 057); `spec/needs/2026-12-sibling-backlog.md` rows PS-02, PS-03, PS-04, TX-03 and CP-10; ADR 045, 046, 051, 058 and 063; FS-06, FS-18, FS-19 and FS-21; constitution principles 1, 5 and 10.
