# 074. Statements that leave state: what `pool.query` refuses, and what a SQLite release restores

## Status

Proposed

It extends ADR 064 decision 6, ADR 067 decision 6 and ADR 071 decision 17, and changes one point of
ADR 064 decision 8. Spec area: Driver Contract and the session contracts.

## Context

A statement on `pool.query` holds no connection, so no release follows it. A temporary table made
there stayed on the connection for the next caller and hid a real table of the same name, without an
error. The same holds for prepared statements, held cursors, table locks and user variables.

## Decision

1. **The rule is the outcome, not a word list.** A statement is refused on `pool.query` when its
   words show that state stays on the connection after it. Each engine states it through
   `refusedOnPooled`; the platform has no engine branch. The driver does not parse SQL.
2. **PostgreSQL:** as before, and `LOAD`, `PREPARE` (not `PREPARE TRANSACTION`), `DECLARE` of a cursor
   `WITH HOLD`, the `CREATE` of a temporary object and `SELECT ... INTO` a temporary table, also behind
   `EXPLAIN ANALYZE`.
3. **MySQL and MariaDB:** as before, and `PREPARE`, the `CREATE` of a temporary object, `LOCK TABLES`,
   `LOCK INSTANCE`, `FLUSH TABLES` `WITH READ LOCK` or `FOR EXPORT`, `BACKUP STAGE` and `BACKUP LOCK`,
   `HANDLER ... OPEN`, `GET DIAGNOSTICS` and `SELECT ... INTO @variable`. The text of an executable
   comment counts, except for `USE`: the schema tracker of ADR 064 decision 7 sees it on a
   connection without a database.
4. **What ends with its transaction is let through.** The same rule guards held connections and
   transactions behind shared backends, so `CREATE TEMP TABLE ... ON COMMIT DROP` and a cursor without
   `WITH HOLD` keep working there.
5. **SQLite family:** a PRAGMA write behind `EXPLAIN` is refused on Turso, D1 and Durable Objects too,
   which apply it.
6. **Embedded SQLite, a release with `reset: "all"`** puts `journal_mode` back when the holder left
   `memory`, `off`, `persist` or `truncate`: these live on one handle. It returns to what the database
   file last had. `wal` and `delete` are the file's own and stay. This replaces "never touches
   `journal_mode`" in ADR 064 decision 8.
7. **The check allocates nothing for an ordinary statement.** The statement is copied only when its
   words make `SELECT ... INTO` or a temporary object possible.

## Consequences

- Not seen, and stated in the contract: a function, a `DO` block, a procedure or `EXECUTE IMMEDIATE`
  that sets state (`set_config`, advisory locks, `GET_LOCK`), and `:=` inside an expression.
- `/*! USE ... */` on a pool that names a database is not seen by either and stays on the connection.
  It did so before this decision.
- `DISCARD ALL` does not unload a library that `LOAD` loaded, so a release after `LOAD` on a held
  connection leaves it loaded.
- A statement that was accepted before is now refused with `session-statement-on-pooled-query`. It
  belongs on a held connection or in a transaction.
