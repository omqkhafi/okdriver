# 069. Change-stream contract: whole transactions, typed resume positions, at-least-once

## Status
Proposed

## Context
ADR 037 decides typed per-engine positions and a shared minimum of guarantees. ADR 007 puts replication and CDC before 1.0. FS-11 ran one event shape over pgoutput, the MySQL binlog and the MariaDB binlog: 9 of 14 candidate fields are common, and resume from the typed position lost nothing and delivered nothing in part [V EV-0170, EV-0171]. This ADR fixes the contract that a reader is built against. Its data is under `spec/change-stream/`.

## Decision
1. **One event shape, typed extensions.** Seven event kinds with the same field names on every engine. Each engine's extension object and value set are typed in the schema; nothing in an extension is a common field.
2. **Two position types per engine.** An event position identifies an event. A resume position comes only from a commit or a start position: `PgPosition { lsn }` the commit end LSN, `MySqlPosition { gtidSet, file, offset }` the executed GTID set, `MariaDbPosition { gtids }` the GTID state per domain. There is no generic resume token.
   - `file` and `offset` stay as optional fields, for information. A MySQL reader needs `gtid_mode=ON` and does not resume by file and offset. A file name and an offset belong to one server's log, so they cannot be checked on a new primary, and FS-11's planted fault that resumed from a kept file name and offset lost transactions on MySQL and MariaDB once the log had rotated [V EV-0171]. That fault does not show that a correctly tracked pair loses data on one server; resuming with GTID off has not been tested, and so is not supported.
3. **Whole transactions, bounded memory.** The consumer receives a committed transaction from begin to commit or none of it. Past its memory limit a reader spills or streams; it never buffers without bound. Past the spill limit it fails with `transaction-too-large`. PostgreSQL streaming of in-progress transactions is an opt-in extension whose events are not defined in this version.
4. **At-least-once.** Exactly-once delivery is never claimed. The consumer acknowledges after its effects are durable; for an exactly-once effect it stores the position with them.
5. **No silent skip.** A position the source cannot serve, also on a new primary, is `position-not-available`: non-retryable, and it needs a new snapshot. The reader never picks another. On PostgreSQL it compares the slot's `confirmed_flush_lsn` with the stored position first, because the server starts at the later of the two [V EV-0173], and fails with `slot-past-stored-position`. A source that removes unread changes under a running reader is `reader-behind-retention`. The messages hold no values (ADR 068). The position advances only on the consumer's acknowledgement, never on a heartbeat.
6. **Retention is the operator's.** The driver does not create, advance or drop slots, publications or binlog files on its own. It states the risk: a slot holds WAL without limit by default, and binlog files expire whether or not they were read [V EV-0174, EV-0175, EV-0176, EV-0177].
7. **Preconditions are checked, not assumed.** `wal_level=logical`; MySQL row format, full row image and GTID mode; MariaDB row format and full row image. A reader refuses before it streams. Column names are not a precondition: MariaDB 10.11 has none.
8. **SQLite is outside this contract.**
9. **The roadmap's table is the shared minimum.** `spec/change-stream/section-5-table.md` is its copy, and each row is a concern in `concerns.json`. That adds: a consistent snapshot bound to a stream position; the key on every update and delete; `addressable: false` on a row event that nothing identifies; `schemaVersion` on every row event; DDL visibility declared as a capability where the source has none; and lag and retention risk reported.

## Consequences
- A consumer's store holds a position tagged by engine; moving a stream between engines or sources is a new start, not a resume.
- Every consumer must tolerate redelivery.
- The behaviours are in the Driver Contract as `change-stream.*`. Their tests come with the reader.
- A reader is protocol state machine code and needs human review.
- The `changeStreams` capability (ADR 066) stays as it is. When it may be claimed is in `spec/change-stream/README.md`.
- The error taxonomy has four conditions for this contract: `position-not-available`, `slot-past-stored-position`, `transaction-too-large` and `reader-behind-retention`.
- An idle publication on a busy PostgreSQL server holds WAL, because a heartbeat advances nothing. Changing that needs a way to move the slot without failing the start check.
- Snapshot events, a capability entry for DDL visibility, the form of the lag report and the spill limit are not decided.

## Evidence
The FS-11 comparison with `test_decoding`, `mysqlbinlog` and `mariadb-binlog` [V EV-0170, EV-0171]; recordings that validate against the schema [V EV-0172]; server documentation [V EV-0173, EV-0174, EV-0175, EV-0176, EV-0177]. Not tested: snapshot handoff, spill, tables without a primary key, concurrent writers, several MariaDB domains or MySQL server UUIDs, source failover, purge under a slow reader, hosted services and poolers.

## Basis
ADR 007, 037, 045, 065, 066 and 067; FS-11; backlog LN-04; P2-T11.
