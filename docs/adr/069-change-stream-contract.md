# 069. Change-stream contract: whole transactions, typed resume positions, at-least-once

## Status
Proposed

Left Proposed at the stage 3 exit gate: nothing runs this contract. There is no reader, and no `change-stream.*` behaviour has a test, so the gate judges none of it. Its own Evidence section says that the resumption behind decisions 9 and 10 was recorded once per server and not compared with an oracle, and that spill (decision 3), a cut during a snapshot and source failover were not tested. It is accepted with the reader, or by the maintainer as a design decision alone.

## Context
ADR 037 decides typed per-engine positions and a shared minimum of guarantees. ADR 007 puts replication and CDC before 1.0. FS-11 ran one event shape over pgoutput, the MySQL binlog and the MariaDB binlog: 9 of 14 candidate fields are common, and resume from the typed position lost nothing and delivered nothing in part [V EV-0170, EV-0171]. This ADR fixes the contract that a reader is built against. Its data is under `spec/change-stream/`.

## Decision
1. **One event shape, typed extensions.** Ten event kinds with the same field names on every engine. Each engine's extension object and value set are typed in the schema; nothing in an extension is a common field.
2. **Two position types per engine.** An event position identifies an event. A resume position comes only from a commit, a heartbeat, a snapshot-end or a start position: `PgPosition { lsn }` the commit end LSN, `MySqlPosition { gtidSet, file, offset }` the executed GTID set, `MariaDbPosition { gtids }` the GTID state per domain. There is no generic resume token.
   - `file` and `offset` stay as optional fields, for information. A MySQL reader needs `gtid_mode=ON` and does not resume by file and offset. A file name and an offset belong to one server's log, so they cannot be checked on a new primary, and FS-11's planted fault that resumed from a kept file name and offset lost transactions on MySQL and MariaDB once the log had rotated [V EV-0171]. That fault does not show that a correctly tracked pair loses data on one server; resuming with GTID off has not been tested, and so is not supported.
3. **Whole transactions, bounded memory.** The consumer receives a committed transaction from begin to commit or none of it. Past its memory limit a reader spills or streams; it never buffers without bound. Past the spill limit it fails with `transaction-too-large`. PostgreSQL streaming of in-progress transactions is an opt-in extension whose events are not defined in this version.
4. **At-least-once.** Exactly-once delivery is never claimed. The consumer acknowledges after its effects are durable; for an exactly-once effect it stores the position with them.
5. **No silent skip.** A position the source cannot serve, also on a new primary, is `position-not-available`: non-retryable, and it needs a new snapshot. The reader never picks another. On PostgreSQL it compares the slot's `confirmed_flush_lsn` with the stored position first, because the server starts at the later of the two [V EV-0173], and fails with `slot-past-stored-position`. A source that removes unread changes under a running reader is `reader-behind-retention`. The messages hold no values (ADR 068). The position advances only on the consumer's acknowledgement.
6. **Retention is the operator's.** The driver does not create, advance or drop slots, publications or binlog files on its own. It states the risk: a slot holds WAL without limit by default, and binlog files expire whether or not they were read [V EV-0174, EV-0175, EV-0176, EV-0177].
7. **Preconditions are checked, not assumed.** `wal_level=logical`; MySQL row format, full row image and GTID mode; MariaDB row format and full row image. A reader refuses before it streams. Column names are not a precondition: MariaDB 10.11 has none.
8. **SQLite is outside this contract.**
9. **Heartbeats are events with a position.** A `heartbeat` carries a resume position and is never inside a transaction. The consumer acknowledges and stores it like any other; only then does anything advance, so the start check of decision 5 still holds. PostgreSQL: the keepalive's walEnd, so acknowledging it releases WAL on an idle publication. MySQL and MariaDB: the server's heartbeat names only a file and a position [V EV-0188], so the reader adds the GTID position it has reached; the source holds nothing to release. The interval is configurable.
10. **A snapshot is three event kinds bound to one point.** `snapshot-start`, `snapshot-row`, `snapshot-end`. Only the end can be resumed from, and the stream starts there. A cut snapshot is taken again. PostgreSQL uses the snapshot exported at slot creation [V EV-0187]; MySQL and MariaDB read the GTID position under a global read lock with a consistent-snapshot transaction open [V EV-0189].
11. **The roadmap's table is the shared minimum.** `spec/change-stream/section-5-table.md` is its copy, and each row is a concern in `concerns.json`. That adds: a consistent snapshot bound to a stream position; the key on every update and delete; `addressable: false` on a row event that nothing identifies; `schemaVersion` on every row event; DDL visibility declared as a capability where the source has none; and lag and retention risk reported.

## Consequences
- A consumer's store holds a position tagged by engine; moving a stream between engines or sources is a new start, not a resume.
- Every consumer must tolerate redelivery.
- The behaviours are in the Driver Contract as `change-stream.*`. Their tests come with the reader.
- A reader is protocol state machine code and needs human review.
- The `changeStreams` capability (ADR 066) stays as it is. When it may be claimed is in `spec/change-stream/README.md`.
- The error taxonomy has four conditions for this contract: `position-not-available`, `slot-past-stored-position`, `transaction-too-large` and `reader-behind-retention`.
- A consumer that does not acknowledge heartbeats leaves an idle PostgreSQL publication holding WAL.
- A snapshot on MySQL or MariaDB needs a global read lock for a moment, and so the privilege for it.
- The rule for claiming DDL visibility is a note in `spec/change-stream/README.md`; the capability model is not changed here. The form of the lag report, the spill limit, the default heartbeat interval and snapshots in chunks are not decided.

## Alternatives rejected

- **The reader confirms keepalive positions itself.** It moves the slot past the consumer's stored position and fails the next start.
- **Nothing advances on an idle source.** The slot then holds WAL without limit.

## Evidence
The FS-11 comparison with `test_decoding`, `mysqlbinlog` and `mariadb-binlog` [V EV-0170, EV-0171]; recordings that validate against the schema [V EV-0172]; server documentation [V EV-0173, EV-0174, EV-0175, EV-0176, EV-0177]. Recorded once per server, not compared with an oracle: resuming from an acknowledged heartbeat and from a snapshot end with one concurrent commit [V EV-0185]; protocol documentation and source [V EV-0186, EV-0187, EV-0188, EV-0189]. Not tested: a cut during a snapshot, several tables or concurrent writers during one, spill, tables without a primary key, concurrent writers during streaming, several MariaDB domains or MySQL server UUIDs, source failover, purge under a slow reader, hosted services and poolers.

## Basis
ADR 007, 037, 045, 065, 066 and 067; FS-11; backlog LN-04; P2-T11.
