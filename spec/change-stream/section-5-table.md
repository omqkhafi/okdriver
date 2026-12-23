# Change-stream contract: the roadmap's table

Source: roadmap section 5, "Change-stream contract". The repository holds no other copy of the roadmap. The table is copied verbatim; `concerns.json` names the row each concern answers to in its `roadmap` field.

| Concern | Shared minimum guarantee | Engine-typed extension |
| --- | --- | --- |
| Delivery | At least once. Duplicates are possible after a resume; consumers must be idempotent | None |
| Transaction boundaries | Events are grouped by source transaction with begin and commit markers; a transaction is delivered only after it commits | PostgreSQL streaming of in-progress transactions as an opt-in |
| Ordering | Commit order within one stream; no order across independent streams | Per-engine ordering notes |
| Resume position | A typed position per engine, persisted by the consumer | PgPosition { lsn }, MySqlPosition { gtidSet, file, offset }, MariaDbPosition { gtids } |
| Checkpoint durability | The position advances only after the consumer acknowledges an event | PostgreSQL slot flush position; client-stored position on MySQL and MariaDB |
| Snapshot and backfill | A consistent snapshot bound to an exact stream position; the stream starts at that position with no gap and no overlap beyond at-least-once | Exported snapshot with slot creation on PostgreSQL; consistent read with recorded GTID on MySQL and MariaDB |
| Updates and deletes | The key is always present; a before-image only when the server supplies one | PostgreSQL replica identity; MySQL and MariaDB row-image settings |
| Tables without primary keys | Limited support: identified by the full row where the server sends it; otherwise events are flagged as not addressable | Per engine |
| Schema evolution | Every row event references the schema version in force; a schema change is itself an event | PostgreSQL relation messages; MySQL and MariaDB table-map metadata |
| DDL visibility | Exposed where the source provides it and declared as a capability otherwise | Query events in binlog; not part of pgoutput by default |
| Large transactions | Bounded memory through spill or streaming; never unbounded buffering | Per engine |
| Replication failover | Resume on a new primary only when the position is valid there; otherwise an explicit error that requires a new snapshot | Failover slots; GTID auto-positioning |
| Source retention | Lag and retention risk are reported (WAL held by a slot, binlog purge) | Per engine |
