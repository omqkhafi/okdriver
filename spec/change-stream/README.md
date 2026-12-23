# Change stream

The contract for reading changes from PostgreSQL (pgoutput), MySQL (binlog with GTID) and MariaDB (binlog with its own GTID). It is a draft: no driver code implements it. Decision: [ADR 069](../../docs/adr/069-change-stream-contract.md). The behaviours that a test can fail are the `change-stream.*` entries of `spec/driver-contract/contract.json`.

| Path | What it is |
| --- | --- |
| `change-stream.schema.json` | The events, the typed positions of each engine and the form of a recording. |
| `section-5-table.md` | The roadmap's change-stream table, verbatim. |
| `concerns.json`, `concerns.schema.json` | Every concern, with the shared rule and the rule of each engine, and what each rule rests on. A concern's `roadmap` field names the table row it answers to; one without it is an addition. |
| `samples/*.sample.json` | What the FS-11 readers delivered: clean, cut in each transaction state, and with a late acknowledgement. |

`bun test tools/change-stream` checks all of it (`tools/change-stream/check.ts`).

## Basis of a rule

| `basis` | Meaning |
| --- | --- |
| `recorded` | Seen in an FS-11 run or in the samples. |
| `documented` | The server's documentation says it. Not run here. |
| `decided` | A rule of this contract. Not tested. |
| `assumed` | Believed. Not tested. |

## Samples

Recorded with the readers of `research/fs-11` through its cutting proxy [V EV-0172], by a script that applies a few transactions (inserts, an update beside a large value, a rollback, a key change, a delete, an added column) to a throwaway server:

```
bun research/fs-11/scripts/record-samples.ts
```

It needs Docker, pins the four server images by digest and rewrites `samples/`. LSNs, GTIDs, offsets, ids and times differ on each run. The deliveries are written unchanged except for three things, because the readers are older than this form: the MariaDB field `gtid` is written as `gtids`, the script adds `schemaVersion` from the relation or table-map metadata the reader received, and only the first heartbeat of a connection is kept. The samples show the form. They are not the evidence for correctness: that is the FS-11 comparison with independent oracles [V EV-0170, EV-0171].

A recording is a list of cases. A case is a list of connections, each with its start position, how it ended, the transaction state at a cut (`before-commit`, `mid-txn`, `after-commit`, `between`) and the events the consumer received.

## Events

| Kind | Core fields |
| --- | --- |
| `begin` | `pos`, `txn.id` |
| `commit` | `pos`, `txn.id`, `time` (epoch seconds), `resume` |
| `insert`, `update`, `delete` | `pos`, `table`, `before`, `after`, `columns`, `schemaVersion`, `addressable` (only when `false`) |
| `relation` | `pos`, `table`, `columns`, `schemaVersion` |
| `heartbeat` | `pos` |

The kinds and field names are the same for every engine. The verified core is narrower than the field names: column names, the columns of a relation event and full old images are not the same everywhere (`concerns.json`, `event-shape` and `row-values`).

## Positions

| Engine | Event position | Resume position |
| --- | --- | --- |
| PostgreSQL | LSN | `lsn`, the end LSN of the commit record |
| MySQL | binlog file and offset | `gtidSet`, the executed GTID set (`file`, `offset` optional) |
| MariaDB | binlog file and offset | `gtids`, one `domain-server-sequence` per domain (`file`, `offset` optional) |

## Errors

| Condition (`spec/errors/taxonomy.json`) | When |
| --- | --- |
| `position-not-available` | The WAL or binlog is purged, the slot is gone, or the position is not valid on a new primary. A new snapshot is needed. |
| `slot-past-stored-position` | PostgreSQL: `confirmed_flush_lsn` is past the stored position at start. A new snapshot is needed. |
| `transaction-too-large` | A transaction passes the reader's spill limit. |
| `reader-behind-retention` | The source removed changes the running reader had not read. A new snapshot is needed. |

None is retried, and no message holds a value (ADR 068).

## Capability entry

The capability model (ADR 066) already has the entry: `changeStreams`, a yes or no with the sources `declared` and `login`. This contract changes neither it nor its value. What it asks of a later claim of `true`:

- the server settings in `concerns.json` (`start`) hold, checked at login;
- a pooler or proxy in front of the source takes it away until it has been tested;
- SQLite claims nothing from this contract.

DDL visibility is also to be declared as a capability (`ddl-visibility` in `concerns.json`). The capability model has no entry for it yet.
