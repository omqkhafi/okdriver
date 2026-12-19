# Sibling backlog, December 2026

Source: driver-layer problems reported by the sibling projects OKE and OKModel (OKM), checked against commit `8f555cb`. ADR 057 admits the New items and the Partial gaps into scope.

70 items: priority P0 14, P1 28, P2 28; coverage New 11, Partial 36, Covered 23.

How to read the table:

- **Priority** and **coverage** are the reporter's (see `README.md`).
- **Problem** is the reporter's text as received. `[…]` marks a line the report cut off.
- **Closing task** is the ADR or task that closes the item, or the part of it that is not closed yet. The task ids come from the roadmap plan table, which lives outside this repository; the mapping is proposed by ADR 057 and the roadmap owner confirms it. `to assign` means no task is named yet. `ADR n` names an accepted ADR that already settles the item, or that ADR 057 tightens. `(done)` marks a finished study.

| id | priority | coverage | problem | closing task |
| --- | --- | --- | --- | --- |
| CP-01 | P1 | Partial | A waiter in the pool queue can hang forever | P2-T04 |
| CP-02 | P0 | Partial | A reserved handle can silently become a new backend after a reconnect, […] | P2-T04, P2-T13 |
| CP-03 | P1 | Partial | Kill storms break drivers | P2-T04, P8-T05 |
| CP-04 | P1 | Covered | close() resolves while statements run (Neon) or never returns (Bun) | P9-T11 |
| CP-05 | P1 | Partial | Failed connects leak sockets or throw empty AggregateError without hos […] | P9-T11 |
| CP-06 | P2 | New | Idle sockets and timers keep scripts alive | P9-T11 |
| CP-07 | P2 | New | Timeout units and option shapes differ per driver | P9-T11 |
| CP-08 | P2 | New | Pool construction is async when the URL needs parsing, so OKM hands ou […] | P9-T11 |
| CP-09 | P1 | Partial | The URL and TLS mean different things per driver | P6-T11 |
| CP-10 | P2 | Partial | No typed way to set search_path and other startup values; the options […] | P2-T13 |
| CX-01 | P1 | Partial | A CancelRequest that lands after its statement finished kills the next […] | FS-19, P2-T04, P5-T09 |
| CX-02 | P1 | Partial | Some transports cannot cancel at all (Bun.sql, PGlite, Neon WS/HTTP), […] | P2-T04, P6-T10 |
| CX-03 | P0 | Partial | A ROLLBACK sent while a statement is still in flight lets that stateme […] | FS-19, P2-T04 |
| CX-04 | P2 | New | One AbortSignal shared by hundreds of calls adds one listener each | P2-T04 |
| PS-01 | P1 | Partial | No driver says whether the endpoint is a transaction pooler; OKM guess […] | P2-T04, ADR 051 |
| PS-02 | P0 | Covered | Session state (SET, LISTEN, advisory locks, temp tables) leaks to the […] | P2-T13 |
| PS-03 | P0 | Partial | Reset on release goes back to the server's defaults, not the client's […] | P2-T13 |
| PS-04 | P0 | Partial | Per-transaction settings must never leak across pooled connections | P2-T13 |
| PS-05 | P1 | Partial | LISTEN, cursors across statements and side-channel cancel are lost thr […] | P11-T02, FS-19 |
| PR-01 | P0 | Partial | Named statements from a per-process counter collided across processes […] | ADR 051, FS-20 (done), ADR 058 |
| PR-02 | P1 | Partial | No bound on prepared statements | FS-20 (done), P7-T04 |
| PR-03 | P1 | Covered | Poolers refuse named statements with 42P05/26000 | ADR 051, FS-20 (done) |
| PR-04 | P1 | Covered | Bun.sql named statements switch result cells to binary and double-enco […] | ADR 016, FS-21 |
| PR-05 | P2 | Partial | No describe on most clients; OKM wrote its own wire client to get it | ADR 051 (describe-first form) |
| PR-06 | P2 | Covered | Hidden describe round trip on unnamed statements | ADR 014, ADR 051 |
| TX-01 | P0 | Partial | A socket that dies after COMMIT was sent gives a generic error; OKM sp […] | ADR 049, FS-17 follow-up |
| TX-02 | P1 | Partial | Transaction depth is tracked by parsing SQL text | P2-T04 |
| TX-03 | P1 | New | A reset or release failure after a committed write can reject the call […] | P2-T13 |
| TX-04 | P0 | Covered | Bun replays reads silently after a lost connection | ADR 049, P2-T04 |
| TX-05 | P1 | Partial | Retryable classes must be typed | ADR 034, ADR 049 |
| ER-01 | P1 | Covered | SQLSTATE lives on different fields per driver; routine is needed | ADR 053, P3-T07 |
| ER-02 | P1 | Partial | Classification (lost, retryable, outcome unknown) is the caller's job […] | ADR 034, ADR 049 |
| ER-03 | P1 | New | Replica-only failures (25006, 0A000 unlogged, 42P01 not replayed, 4000 […] | P3-T07, P8-T05 |
| ER-04 | P1 | Partial | Parameter values and row data leak into errors and causes | P3-T07 |
| ER-05 | P2 | Covered | Notices are not surfaced on some clients | to assign |
| CD-01 | P1 | New | Drivers parse values and callers need raw text; most of OKM's 7,100 ad […] | ADR 017 |
| CD-02 | P0 | Partial | Lossy or failing values | ADR 017, ADR 016, FS-21 |
| CD-03 | P0 | New | Text output of dates, intervals and bytea depends on session settings […] | FS-21, ADR 016, P2-T13 |
| CD-04 | P2 | Covered | Parameters are all text today | ADR 015 |
| ST-01 | P0 | Partial | A cursor ends with done | P3-T07, P2-T04 |
| ST-02 | P2 | Covered | No COPY | to assign |
| ST-03 | P2 | New | The 65,535 parameter limit is discovered by failure | to assign |
| LN-01 | P1 | Partial | Listen sockets are hidden in drivers, reconnect silently and stay quie […] | P11-T02 |
| LN-02 | P2 | New | Channel names break on case folding and colons | P11-T02 |
| LN-03 | P1 | New | pg_notify goes through the read pool and can land on a replica | P11-T02 |
| LN-04 | P2 | Covered | Logical replication client (pgoutput, slots, LSN ack, backpressure, re […] | ADR 007, ADR 037 |
| TP-01 | P2 | Covered | Multi-endpoint pools with role targeting | P8-T05 |
| TP-02 | P2 | Partial | Health, lag and identity probes are hand-written | P8-T05, P12-T07 |
| TP-03 | P2 | Partial | Read-your-writes needs the commit LSN and a wait on the replica | P12-T07 |
| TP-04 | P2 | Partial | Counters are lost on multi-endpoint clients; named statements must wor […] | P8-T05, ADR 058 |
| RT-01 | P1 | Covered | Bun.sql bugs (no cancel, binary on named, idle in seconds, wedge, no t […] | ADR 050, FS-21 |
| RT-02 | P1 | Partial | Edge runtimes need fetch, WebSocket and Workers sockets from one API w […] | P6-T10, P6-T11 |
| RT-03 | P2 | Partial | Neon HTTP | to assign |
| RT-04 | P2 | Partial | PGlite quirks | P6-T10 |
| RT-05 | P2 | Partial | Cold-start size matters on edge; OKM keeps error text off the cold gra […] | to assign |
| PF-01 | P2 | Covered | A scoped call takes 4 round trips; pipelining is needed in transaction […] | ADR 014, ADR 018 |
| PF-02 | P2 | Covered | Batches run statement by statement | ADR 018 |
| PF-03 | P0 | Partial | Affected-row counts differ or are wrong (postgres.js 3 reported 0 for […] | P3-T07 |
| PF-04 | P2 | Covered | A published benchmark OKE can gate on | FS-05d (done) |
| ME-01 | P2 | Partial | One contract for PostgreSQL, PGlite, MySQL, MariaDB, SQLite, with feat […] | ADR 003, ADR 053 |
| ME-02 | P1 | Covered | MySQL errno and SQLite codes need the shared kinds with native codes k […] | ADR 034, ADR 053 |
| ME-03 | P1 | Covered | MySQL prepared ids are per connection and capped; ProxySQL and MaxScal […] | ADR 045 |
| ME-04 | P0 | Covered | MySQL DECIMAL, BIGINT UNSIGNED, zone-less DATETIME, TINYINT(1), zero d […] | ADR 045, P3-T07 |
| ME-05 | P0 | Covered | MySQL implicit commits on DDL, COM_RESET_CONNECTION; SQLite single wri […] | P2-T13, ADR 045 |
| ME-06 | P1 | Covered | No LISTEN on MySQL/SQLite, replica lag by GTID, outcome lookup per eng […] | ADR 045, ADR 049 |
| ME-07 | P2 | Covered | SQLite bindings are sync or async differently | ADR 046 |
| ME-08 | P2 | Covered | MySQL streaming and bulk | ADR 045 |
| OB-01 | P1 | Partial | Features ride on hidden Symbol.for side channels because the contract […] | P16-T06 |
| OB-02 | P2 | Partial | Capability flags are coarse | ADR 053, ADR 054 |
| OB-03 | P2 | Partial | Pool stats and health check | P8-T05, P9-T11 |
