# 064. Release and session reset: who owns a connection, what a release sends, and what is refused

## Status

Proposed

Written in P2-T13. It adds a `release` section to each session contract (ADR 063). No driver implements it. Spec area: session contract.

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
4. **Startup values are startup parameters** on PostgreSQL, never `SET` after login. A pooler can drop one without an error, so a `searchPath` or `timezone` the caller set is read back once per connection, unless the endpoint is declared direct, and a difference fails the connect with `session-default-not-applied`. `application_name` is surfaced and not verified: Supavisor replaces it and no result depends on it.
5. **PostgreSQL, direct and session mode.** One flight: `COMMIT` or `ROLLBACK` if a transaction is open, `DISCARD ALL`, then `SELECT set_config($1, $2, false)` for each startup value the caller set. Name and value are parameters, so nothing is interpolated. `DISCARD ALL` cannot run inside a transaction block, so it follows the end of the transaction with its own `Sync`. The driver then forgets its named statements. Directly, the re-apply repeats what `DISCARD ALL` already restores [V EV-0130]; it is kept for session-mode poolers, where how the value reached the backend was not measured.
6. **PostgreSQL behind a transaction or statement pooler.** A release sends only the end of the transaction, with either `reset` option. No session state is allowed: a statement that begins with `SET` (other than `SET LOCAL`, `SET TRANSACTION`, `SET CONSTRAINTS`), `RESET` or `LISTEN` is refused with `session-state-refused` before it is sent. The same refusal holds for `pool.query` on every endpoint, because no release follows it.
7. **MySQL and MariaDB.** Directly: the end of the transaction, `COM_RESET_CONNECTION`, `SET NAMES utf8mb4`, `SET time_zone='+00:00'`, and the read-back of P2-T10, in one flight of the generic pipelining form (ADR 045), plus the tracking list if the driver changed it. Behind ProxySQL in transaction mode: only the end of the transaction, and `SET` (other than `SET TRANSACTION`) and `USE` are refused.
8. **SQLite.** An embedded handle has no server reset. A release rolls back an open transaction and closes statements and iterators. With `reset: "all"` it also detaches attached databases, drops temporary objects, and sets `busy_timeout`, `synchronous` and `foreign_keys` again. It **never touches `journal_mode`**, which belongs to the database file. This decision also changes ADR 046 decisions 6 and 12 in one point: `journal_mode` is set at open only on opt-in (ADR 063 decision 5).
9. **Per-transaction settings** (PostgreSQL). `tx({ settings })` sends `BEGIN` and one `SELECT set_config($1, $2, true)` per setting in one flight. A failure names its statement by `batchIndex` (0 is `BEGIN`), and nothing behind it runs outside the transaction. On the other engines `tx` with settings is refused with `transaction-settings-unsupported`.
10. **A failed reset is not a failed commit** (TX-03). The caller's commit resolves from the reply to `COMMIT`. A connection whose reset fails, or whose reply is lost, is discarded and not pooled.
11. **Format.** `release` holds the ownership rows, the guard, the startup values, one procedure for every endpoint, the refusals, the transaction settings, the errors and samples. The checker derives what each sample sends from the data, and fails an endpoint without a procedure, a reset behind a pooler that shares backends, and a release need that nothing meets. The format stays `okdriver-session-contract/1`: the four documents are drafts with no consumer and are migrated here.

## Consequences

- With `tx.commit()` the reset leaves in the commit's flight. A release outside a transaction is a flight of its own.
- A caller behind Supavisor who sets `timezone` cannot connect. The driver does not run queries under another zone than the one asked for.
- The refusal reads only the leading words. `set_config(..., false)`, a function that sets state, advisory locks and temporary tables pass through it and can leak behind a transaction pooler.
- An undeclared, unannounced transaction pooler gets the direct procedure, and the session-level re-apply of decision 5 then reaches a backend that other clients use. ADR 058 accepts the same kind of residual risk for named statements.
- `handle-released` and `session-default-not-applied` have no condition in the error taxonomy yet.

## Not decided here

- Where a caller's handle keeps its generation number. It cannot be in the connection object that the next holder also gets (P2-T04).
- Releasing with a statement still unanswered (CX-03, P2-T09).
- Whether `COM_RESET_CONNECTION` keeps the default database that a `USE` changed. It was not checked, so a `USE` inside a transaction may reach the next owner.
- SQLite pragmas that a caller's own statement changed, other than the three of decision 8.
- Statement-mode poolers, which were not measured; they follow decision 6.

## Evidence

- `research/p2-t13/README.md`, EV-0130 to EV-0133.
- `bun test tools/gen-session` checks the four documents, their samples and planted faults. This shows the data is consistent, not that a driver or a server behaves as it says.
- **Not measured:** the release flight itself on any engine, `COM_RESET_CONNECTION` through a pooler, and the SQLite steps on any binding. The `DISCARD ALL` transaction-block rule is PostgreSQL's documentation (<https://www.postgresql.org/docs/current/sql-discard.html>).

## Basis

Roadmap row P2-T13 (recorded in ADR 057); `spec/needs/2026-12-sibling-backlog.md` rows PS-02, PS-03, PS-04, TX-03 and CP-10; ADR 045, 046, 051, 058 and 063; FS-06, FS-18, FS-19 and FS-21; constitution principles 1, 5 and 10.
