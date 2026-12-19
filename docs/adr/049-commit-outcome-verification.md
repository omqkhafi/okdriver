# 049. Commit-outcome verification: a staged PostgreSQL status lookup, a fenced marker lookup on MySQL and MariaDB, a client-assigned GTID on MySQL

## Status
Accepted

Decided from FS-17 (`research/fs-17/`, PR #27). A new ADR can change it.

## Context
After a connection is lost around COMMIT, the client does not know whether the transaction committed. ADR 034 reports
outcomes at two levels, statement outcome and transaction state, and that state can be unknown. Constitution principle
6 reads, in this repository, "No unsafe automatic retries". A retry after a lost COMMIT is safe only after a verdict of
"not committed" that is itself correct.

FS-17 asked whether the commit outcome can be verified after a lost connection (roadmap row FS-17; decision rule:
"Offered per engine only where it is provably correct"). It froze its rule in `rules.json` before any measured run,
cut connections with a recording proxy at five named points around COMMIT (`before-commit`, `commit-lost`,
`commit-late`, `ok-dropped`, `ok-delivered`), ran one lookup on a fresh connection per cut, and judged each verdict
against the settled server read through the engine's own command line client, with the proxy trace as a second source.
A mechanism is "offered" for an engine only if, in every cell on every server of that engine where it applies, it had
zero wrong verdicts in at least 400 cuts per cut point per server and a decisive share (verdicts other than unknown)
of at least 95%. "Offered" is evidence, not proof: zero wrong in 400 cuts bounds the true wrong rate below 0.75% at 95%
confidence (rule of three). The study's last section is a "Proposed decision" table. This ADR takes that table as the
decision.

## Decision
"Offered" below means the mechanism passed the frozen rule on the servers the study ran. How an offered lookup appears
in the API is left to the contract tasks.

1. **PostgreSQL: a transaction-status lookup is offered in the staged shape.** The client captures
   `pg_current_xact_id()` (xid8) in the same batch as the write, before COMMIT is sent. After the loss, the lookup runs
   `pg_xact_status` on a fresh connection. `committed` means committed and `aborted` means not committed. `in progress`
   (after a bounded retry) and NULL both map to unknown. A lookup that fails for any reason, and a transaction with no
   captured id, are also unknown. Precondition: the same server instance as the transaction (failover was not tested).
2. **PostgreSQL: the lookup is not offered in the one-round-trip shape.** When BEGIN, the write, the capture and COMMIT
   leave in one write, the id is not in the client's hands when the connection dies at three of the five cut points.
   There the transaction state stays unknown under ADR 034.
3. **MySQL and MariaDB: the fenced marker lookup is offered.** The transaction writes a marker row (a client token) in
   an InnoDB table, in the same transaction. After the loss, a lookup connected as the same account reads the token;
   if it is absent, it runs `KILL CONNECTION <old id>` (the id comes from the server greeting, so it costs no
   statement), waits until the id is gone from the process list, and reads again. Present means committed. Absent after
   the fence means not committed. An id that does not leave the process list within the frozen budget is unknown. It
   needs no GTID mode and no binary log. Another account cannot kill the thread (`1095`), so the same account is a
   precondition.
4. **MySQL and MariaDB: the naive marker lookup is not offered.** "Marker absent means not committed" is wrong while a
   late COMMIT is still on its way.
5. **MySQL and MariaDB: GTIDs in OK packets are not offered.** The GTID arrives only in the OK of COMMIT, the packet
   that is lost; the lookup is never wrong and is unknown at every cut point where the OK did not arrive.
6. **MySQL only: a client-assigned GTID is offered, with its preconditions.** The client sets
   `SET @@SESSION.GTID_NEXT='<uuid>:<n>'` before the transaction. The lookup reads `@@GLOBAL.gtid_owned` first (owned
   means in progress: retry, then unknown), then `GTID_SUBSET` against `@@GLOBAL.gtid_executed` (executed means
   committed; neither means not committed). Preconditions: `gtid_mode=ON`, `enforce_gtid_consistency=ON`, the binary log
   on, a privilege (`REPLICATION_APPLIER`, `SESSION_VARIABLES_ADMIN`, `SYSTEM_VARIABLES_ADMIN` or `SUPER`; without it
   `SET GTID_NEXT` fails with `1227`), and a number that is never reused: a reused GTID drops the whole transaction
   without an error.
7. **MariaDB: a client-assigned GTID was not run, and no claim is made.** Setting `gtid_domain_id` or `gtid_seq_no`
   needs `BINLOG REPLAY` (or `SUPER`), and `@@gtid_binlog_pos` is the last position per domain, not a set of executed
   GTIDs. Nothing is offered there.

## Consequences
- **Relation to ADR 034.** The lookups work at the second level, the transaction state, and return one of three
  values: committed, not committed, unknown. `unknown` is a value of its own and was never wrong. ADR 034 is not edited.
  The client cannot tell `commit-lost` from `commit-late` at the moment of the loss; both look like a closed connection
  after COMMIT was sent, and their truths differ. The statement-level outcome was not tested.
- **Relation to ADR 014.** On PostgreSQL the id costs no extra round trip when it rides in the write's batch: three
  round trips per staged transaction with or without it, against four when the capture is a statement of its own. In
  the one-round-trip shape the id cannot be held before COMMIT leaves the client, so a single-flush autocommit has no
  usable id. The study measured this for the one-round-trip transaction shape (BEGIN, write, capture, COMMIT in one
  write); it did not run a bare autocommit statement. ADR 014 is not edited, and its per-pooler sequence stays open
  (FS-06). On MySQL and MariaDB the marker is one more statement per transaction, and its cost in round trips was not
  measured. The fence needs only the connection id the greeting already carries; the one-round-trip shape was not run
  on those engines.
- **Principle 6.** Constitution principle 6 reads "No unsafe automatic retries". A retry after a lost COMMIT is safe
  only after a "not committed" verdict that is correct. The naive marker said not committed in almost every
  `commit-late` cut where the COMMIT then landed, which is exactly the verdict that would trigger an unsafe retry. The
  offered lookups had zero wrong verdicts, and where nothing was captured before COMMIT they answer unknown or cannot be
  asked. Unknown is never a licence to retry. This ADR adds no retry path. A retry built on a lookup is a new retry path
  and needs its own ADR, tested by fault injection. The roadmap's section 14 retry rules were not visible to the study.
- A transaction that wants a lookup must capture its id, marker or GTID before COMMIT is sent. PostgreSQL consumes a
  transaction id even for a read-only transaction when `pg_current_xact_id()` is called (300 of 300 read-only
  transactions in the cost run), so the capture belongs only on transactions that write.
- A client that keeps a PostgreSQL id longer than the server retains status gets NULL, which maps to unknown. The study
  observed NULL after about 1.3 million further transaction ids and a `VACUUM FREEZE` of every database, and measured
  no timing.
- **Not verified, and no claim is made about them:**
  - Hosted services: Amazon RDS and Aurora, Google Cloud SQL, Azure, Neon, Supabase, PlanetScale and any other managed
    service. Their proxies, failover, parameter restrictions (`gtid_mode`, `REPLICATION_APPLIER`, `KILL` on foreign
    threads) and `pg_xact_status` behaviour were not tested.
  - Other versions: only PostgreSQL 17.12 and 19.0, MySQL 8.4.13 and 9.7.4, MariaDB 10.11.20 and 11.8.10. PostgreSQL 14
    to 16 and 18, MySQL 5.7 and 8.0, MariaDB 10.5 and 11.4 and every version between were not run.
  - Real network faults: cuts are clean closes made by a proxy on loopback. Resets, half-open connections, packet loss,
    partitions, delays longer than 60 ms, TLS and compression were not injected.
  - Server failure: the network was cut, not the server (one PostgreSQL crash probe aside). A server crash between the
    commit record and the answer, failover, standbys, synchronous replication, Group Replication, Galera and a lookup
    that lands on a different server than the transaction were not tested.
  - Poolers and proxies in front of the server (PgBouncer, Pgpool, ProxySQL, RDS Proxy): the lookup, the connection id
    and the `KILL` all assume the same backend session.
  - Retention beyond the probe: autovacuum timing, `vacuum_freeze_min_age` and long outages were not varied.
  - Marker upkeep: growth of the marker table, its cleanup and its cost per transaction were not measured, and MySQL's
    32-bit connection id wrapping around and being reused by another session was not exercised.
  - Statement outcomes (the first level of ADR 034), implicit commits, DDL inside a transaction, non-transactional
    tables, XA and prepared transactions, `COMMIT AND CHAIN` and read-only transactions.
  - Accounts with passwords and the `caching_sha2_password` full authentication path: the study accounts have an empty
    password.
  - Load: runs were sequential on an otherwise idle server; concurrent transactions and contention were not tested.
  - Other runtimes: all clients ran on Bun 1.4.4; Node.js was not used.
  - Proof: the zero-wrong results are empirical, not a proof. The reasoning that makes the fenced marker correct (a
    killed connection cannot commit afterwards, and the process list shows an id only until the session's cleanup,
    including the rollback, is done) is stated from the documentation and the runs, not from the servers' source.

## Evidence
All figures are from `research/fs-17/README.md` (PR #27); run date 2026-12-02, one machine over loopback, servers in
containers pinned by digest. Nothing was re-run for this ADR.
- PostgreSQL `xact-status`, staged shape: 4000 cuts on 2 servers (17.12 and 19.0), 0 wrong, 0 unknown; offered.
  One-round-trip shape: 4000 cuts, 0 wrong, 2400 unknown; ids captured at 0% of cuts at `before-commit`, `commit-lost`
  and `commit-late`, and at 100% at `ok-dropped` and `ok-delivered`; not offered.
- `marker-naive`: MySQL 1598 wrong of 8000 cuts; MariaDB 1592 wrong of 8000. At `commit-late`, 1598 of 1600 (MySQL) and
  1592 of 1600 (MariaDB) said not committed although the late COMMIT landed, and 0 said the reverse. At the other four
  points 0 wrong. Not offered.
- `marker-fenced`: MySQL and MariaDB, 8000 cuts each on 4 unit-profiles, 0 wrong, 0 unknown. At `commit-late` the KILL
  lost the race to the late COMMIT in 37 of 1600 cuts (MySQL) and 30 of 1600 (MariaDB), and the verdict was committed
  in each. Offered.
- `gtid-next` (MySQL): 4000 cuts on 2 unit-profiles, 0 wrong, 0 unknown. Offered.
- `gtid-ok-packet`: 4000 cuts on each of MySQL and MariaDB, 0 wrong, 3200 unknown each; unknown at every point except
  `ok-delivered` (0 unknown of 800 there). Not offered.
- Planted faults (a lookup that always says committed; a lookup that reads another transaction's id or marker): 10
  decisions, 10 rejected with at least one wrong verdict, 0 not caught. A toy test of eleven synthetic result sets ran
  before the real results were read, and every one agreed with the expected answer.
- Supplementary stress outside the rule (`commit-late` only, late delay 0 to 10 ms, 2000 cuts per cell): no wrong
  verdict for `marker-fenced` (16000 cuts), `gtid-next` (4000) or `xact-status` (4000); `marker-naive` was wrong in
  15737 of 16000.
- Truth: in every run the settled row read and the proxy trace agreed whenever the trace had a view; 0 conflicts.
- Independent evidence: the settled server read through each engine's own command line client inside the container
  (a path different from the lookup), the proxy trace as a second source, planted faults, and the PostgreSQL 17 and 19
  and MySQL 8.4 documentation read as raw text. The MariaDB `last_gtid` behaviour comes from the probe, not from a
  documentation page.

## Basis
FS-17 "Proposed decision" table, `research/fs-17/README.md`; ADR 014 and 034; constitution principle 6.

## Note (2026-12-19)
ADR 057 defines the API that this ADR leaves to the contract tasks (`CommitOutcomeUnknownError` with a resolver token, and `pool.resolveOutcome`) and adds HTTP and WebSocket transport rows to the FS-17 follow-up. The decisions above are not rewritten.
