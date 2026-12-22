# Sibling backlog, December 2026

Source: driver-layer problems reported by the sibling projects OKE and OKModel (OKM), checked against commit `8f555cb`. ADR 057 admits the New items and the Partial gaps into scope.

70 items: priority P0 14, P1 28, P2 28; coverage New 11, Partial 36, Covered 23.

How to read the table:

- **Priority** and **coverage** are the reporter's (see `README.md`).
- **Problem** is the reporter's text as received.
- **Closing task** is the ADR or task that closes the item, or the part of it that is not closed yet. The task ids come from the roadmap plan table, which lives outside this repository; the mapping is proposed by ADR 057 and the roadmap owner confirmed the mapping on Dec 19. `to assign` means no task is named yet. `ADR n` names an accepted ADR that already settles the item, or that ADR 057 tightens. `(done)` marks a finished study.

Notes on tasks (2026-12-22):

- **P2-T04:** its exit gate adds a fifth-engine skeleton that passes the same contracts with zero platform changes ([ADR 060](../../docs/adr/060-platform-open-to-more-engines.md)).
- **P2-T07:** its type contract cites the encoder safety rules ([ADR 059](../../docs/adr/059-encoder-safety.md)).

| id | priority | coverage | problem | closing task |
| --- | --- | --- | --- | --- |
| CP-01 | P1 | Partial | A waiter in the pool queue can hang forever | P2-T04 |
| CP-02 | P0 | Partial | A reserved handle can silently become a new backend after a reconnect, without the open transaction or the tenant setting | P2-T04, P2-T09, P6-T07 |
| CP-03 | P1 | Partial | Kill storms break drivers | P2-T04, P8-T05 |
| CP-04 | P1 | Covered | close() resolves while statements run (Neon) or never returns (Bun) | P9-T11 |
| CP-05 | P1 | Partial | Failed connects leak sockets or throw empty `AggregateError` without host or port | P9-T11 |
| CP-06 | P2 | New | Idle sockets and timers keep scripts alive | P9-T11 |
| CP-07 | P2 | New | Timeout units and option shapes differ per driver | P9-T11 |
| CP-08 | P2 | New | Pool construction is async when the URL needs parsing, so OKM hands out a proxy pool; Neon needs warm-up and must not throw for a dead replica | P9-T11 |
| CP-09 | P1 | Partial | The URL and TLS mean different things per driver | P6-T11 |
| CP-10 | P2 | Partial | No typed way to set `search_path` and other startup values; the `options` text needs escaping | P2-T13 |
| CX-01 | P1 | Partial | A CancelRequest that lands after its statement finished kills the next statement with `57014`, so OKM closes every connection that was sent a cancel | FS-19, P2-T04, P5-T09 |
| CX-02 | P1 | Partial | Some transports cannot cancel at all (Bun.sql, PGlite, Neon WS/HTTP), and session timeouts cannot be set behind a pooler | P2-T04, P6-T10 |
| CX-03 | P0 | Partial | A ROLLBACK sent while a statement is still in flight lets that statement reach the server as autocommit after the ROLLBACK, so a write the caller abandoned commits | P2-T09, P8-T06 |
| CX-04 | P2 | New | One AbortSignal shared by hundreds of calls adds one listener each | P2-T04 |
| PS-01 | P1 | Partial | No driver says whether the endpoint is a transaction pooler; OKM guesses from URLs and an eight-client pid probe | P2-T04, ADR 051 |
| PS-02 | P0 | Covered | Session state (`SET`, `LISTEN`, advisory locks, temp tables) leaks to the next client behind a transaction pooler; an RLS setting leaked in OKM #823 | P2-T13, P10-T01 |
| PS-03 | P0 | Partial | Reset on release goes back to the server's defaults, not the client's startup values (drops `search_path`, so later queries hit the wrong schema), and costs extra round trips | P2-T13, P7-T04 |
| PS-04 | P0 | Partial | Per-transaction settings must never leak across pooled connections | P2-T13 |
| PS-05 | P1 | Partial | LISTEN, cursors across statements and side-channel cancel are lost through poolers and Neon WS | P11-T02, FS-19 |
| PR-01 | P0 | Partial | Named statements from a per-process counter collided across processes behind PgBouncer with tracking off; a read ran another process's DELETE and 7 of 8 rows were lost | ADR 051, FS-20 (done), ADR 058 |
| PR-02 | P1 | Partial | No bound on prepared statements | FS-20 (done), P7-T04 |
| PR-03 | P1 | Covered | Poolers refuse named statements with 42P05/26000 | ADR 051, FS-20 (done) |
| PR-04 | P1 | Covered | Bun.sql named statements switch result cells to binary and double-encode JSON parameters | ADR 016, FS-21 |
| PR-05 | P2 | Partial | No describe on most clients; OKM wrote its own wire client to get it | ADR 051 (describe-first form) |
| PR-06 | P2 | Covered | Hidden describe round trip on unnamed statements | ADR 014, ADR 051 |
| TX-01 | P0 | Partial | A socket that dies after COMMIT was sent gives a generic error; OKM spends an extra round trip on the xid and a probe connection | ADR 049, ADR 034, FS-17 follow-up |
| TX-02 | P1 | Partial | Transaction depth is tracked by parsing SQL text | P2-T04 |
| TX-03 | P1 | New | A reset or release failure after a committed write can reject the caller's successful result | P2-T13 |
| TX-04 | P0 | Covered | Bun replays reads silently after a lost connection | ADR 049, P9-T03 |
| TX-05 | P1 | Partial | Retryable classes must be typed | ADR 034, ADR 049 |
| ER-01 | P1 | Covered | SQLSTATE lives on different fields per driver; routine is needed | ADR 053, P3-T07 |
| ER-02 | P1 | Partial | Classification (lost, retryable, outcome unknown) is the caller's job today; batch errors lack the failing index | ADR 034, ADR 049 |
| ER-03 | P1 | New | Replica-only failures (25006, 0A000 unlogged, 42P01 not replayed, 40001 and 40P01 recovery conflicts) need message and `routine` matching | P3-T07, P8-T05 |
| ER-04 | P1 | Partial | Parameter values and row data leak into errors and causes | P3-T07 |
| ER-05 | P2 | Covered | Notices are not surfaced on some clients | P5-T08 |
| CD-01 | P1 | New | Drivers parse values and callers need raw text; most of OKM's 7,100 adapter lines undo driver parsing | ADR 017 |
| CD-02 | P0 | Partial | Lossy or failing values | P2-T07, P7-T01, P7-T02, P7-T03 |
| CD-03 | P0 | New | Text output of dates, intervals and bytea depends on session settings (`DateStyle`, `IntervalStyle`, `TimeZone`, `bytea_output`), so decode can be wrong or fail | FS-21, P2-T07, ADR 016 |
| CD-04 | P2 | Covered | Parameters are all text today | ADR 015 |
| ST-01 | P0 | Partial | A cursor ends with done | P2-T09, P5-T08, P8-T08, P9-T04 |
| ST-02 | P2 | Covered | No COPY | P11-T01, P13-T09 |
| ST-03 | P2 | New | The 65,535 parameter limit is discovered by failure | P9-T11 |
| LN-01 | P1 | Partial | Listen sockets are hidden in drivers, reconnect silently and stay quiet when the link dies | P11-T02 |
| LN-02 | P2 | New | Channel names break on case folding and colons | P11-T02 |
| LN-03 | P1 | New | pg_notify goes through the read pool and can land on a replica | P11-T02 |
| LN-04 | P2 | Covered | Logical replication client (pgoutput, slots, LSN ack, backpressure, resume), MySQL binlog later | ADR 007, ADR 037 |
| TP-01 | P2 | Covered | Multi-endpoint pools with role targeting | P8-T05 |
| TP-02 | P2 | Partial | Health, lag and identity probes are hand-written | P8-T05, P12-T07 |
| TP-03 | P2 | Partial | Read-your-writes needs the commit LSN and a wait on the replica | P12-T07 |
| TP-04 | P2 | Partial | Counters are lost on multi-endpoint clients; named statements must work per endpoint | P8-T05, ADR 058 |
| RT-01 | P1 | Covered | Bun.sql bugs (no cancel, binary on named, idle in seconds, wedge, no types) | ADR 050, FS-21 |
| RT-02 | P1 | Partial | Edge runtimes need fetch, WebSocket and Workers sockets from one API with no Node built-ins in the core path | P6-T10, P6-T11 |
| RT-03 | P2 | Partial | Neon HTTP | P6-T05, P10-T05 |
| RT-04 | P2 | Partial | PGlite quirks | P6-T10 |
| RT-05 | P2 | Partial | Cold-start size matters on edge; OKM keeps error text off the cold graph by hand | bundle-size budget gate (roadmap "verified tree-shaking"; task id to assign) |
| PF-01 | P2 | Covered | A scoped call takes 4 round trips; pipelining is needed in transactions | ADR 014, ADR 018 |
| PF-02 | P2 | Covered | Batches run statement by statement | ADR 018 |
| PF-03 | P0 | Partial | Affected-row counts differ or are wrong (postgres.js 3 reported 0 for UPDATE/DELETE; PGlite cumulative), which breaks optimistic locking | P2-T09, P5-T06 |
| PF-04 | P2 | Covered | A published benchmark OKE can gate on | FS-05d (done) |
| ME-01 | P2 | Partial | One contract for PostgreSQL, PGlite, MySQL, MariaDB, SQLite, with feature records readable at boot | ADR 003, ADR 053 |
| ME-02 | P1 | Covered | MySQL errno and SQLite codes need the shared kinds with native codes kept | ADR 034, ADR 053 |
| ME-03 | P1 | Covered | MySQL prepared ids are per connection and capped; ProxySQL and MaxScale act as poolers | ADR 045 |
| ME-04 | P0 | Covered | MySQL `DECIMAL`, `BIGINT UNSIGNED`, zone-less `DATETIME`, `TINYINT(1)`, zero dates; SQLite dynamic types | P13-T05, P14-T05, P15-T01, ADR 046 |
| ME-05 | P0 | Covered | MySQL implicit commits on DDL, `COM_RESET_CONNECTION`; SQLite single writer, `BEGIN IMMEDIATE`, busy timeout | ADR 034, P15-T04, P15-T05 |
| ME-06 | P1 | Covered | No LISTEN on MySQL/SQLite, replica lag by GTID, outcome lookup per engine | ADR 045, ADR 049 |
| ME-07 | P2 | Covered | SQLite bindings are sync or async differently | ADR 046 |
| ME-08 | P2 | Covered | MySQL streaming and bulk | ADR 045 |
| OB-01 | P1 | Partial | Features ride on hidden `Symbol.for` side channels because the contract has no slot (release reset, discard, statement stats, push-listen kind, driver name, pin) | P16-T06 |
| OB-02 | P2 | Partial | Capability flags are coarse | ADR 053, ADR 054 |
| OB-03 | P2 | Partial | Pool stats and health check | P8-T05, P9-T11 |
