# 057. Sibling project needs (OKE, OKModel) enter scope: no wrong result or silent data loss behind any pooler or transport

## Status
Accepted

Decided under ADR 010 (scope-change process) from the consumer report in `spec/needs/2026-12-sibling-backlog.md`. It tightens ADR 016, 017, 049 and 051 and decides nothing that those ADRs settled. A new ADR can change it.

## Context
The sibling projects OKE and OKModel (OKM) use PostgreSQL drivers today. They reported 70 driver-layer problems, checked against commit `8f555cb`: priority P0 14, P1 28, P2 28; coverage New 11, Partial 36, Covered 23. The list is in `spec/needs/2026-12-sibling-backlog.md`, one row per item with its closing task.

The report states three failures that a driver user met in production:

- Behind PgBouncer, two processes ran a wrong DELETE that removed 7 of 8 rows [V EV-0014].
- A PostgreSQL backend grew from 75 MB to 281 MB at 1,600 statement shapes [V EV-0015].
- A cancel request that arrived late failed the next statement on the connection with 57014 [V EV-0016].

These are the reporter's figures. Nothing was re-run for this ADR.

FS-20 (PR #45) is merged. It tested statement naming and a bounded statement cache behind poolers. Its outcome is that naming is safe only on a direct connection: with PgBouncer `max_prepared_statements` above 0 and with PgDog `extended`, which deduplicate server statements by SQL text across clients, one scheme (`<random per-connection id>_<hash of SQL text and parameter OIDs>`) still ran another client's statement in 18113 of 243600 operations on PgBouncer and 18034 on PgDog, in the cell where the clients' parse-time state differed (`research/fs-20/results/verdict.md`). Where tracking is off, a per-process counter gave wrong rows on PgBouncer, PgDog and Supavisor in the same study. FS-05d (PR #46) is merged and changes nothing decided here.

## Decision
1. **The New items and the Partial gaps enter scope.** The 11 New items and the part of each of the 36 Partial items that no decision closes are in 0.x scope under ADR 010. The 23 Covered items stay with the decision or task that covers them, and the backlog table says which. This ADR adds no feature record and no inventory cell; a task that adds a feature adds them (ADR 054).
2. **Principle.** A driver built here never returns a wrong result and never loses data silently, behind any pooler or transport. Where it cannot give a right result, it fails with a typed error, and the error says what is not known (ADR 034). A cost, a missing convenience or a slow path is a P1 or P2 matter. A wrong result is not.
3. **Every P0 item has a closing task before any engine adapter ships.** The 14 P0 items are CP-02, CX-03, PS-02, PS-03, PS-04, PR-01, TX-01, TX-04, CD-02, CD-03, ST-01, PF-03, ME-04 and ME-05. Each has a task in the backlog table. An adapter does not ship while a P0 item has `to assign` or an open task. Removing a P0 item from the table needs an ADR.
4. **Tightenings.** Each target ADR gets a dated note that points here; its decisions are not rewritten.
   - **ADR 051.** Named statements stay an explicit opt-in, and an opted-in named statement must fail loudly (SQLSTATE 26000) and never return another client's rows. For that the driver owns the names: a random per-connection prefix and a hash of the SQL text, never a counter shared by processes. The driver never sends a name to a connection that did not prepare it. Protocol-level prepared statements on PgBouncer 1.21 and later fit as an opt-in. FS-20 shows that a name scheme alone does not meet this on a pooler that deduplicates statements by SQL text across clients. What the opt-in may do there is not decided here: ADR 058 decides naming and sharing. Until it does, ADR 051's rule stands that the user who opts in on such a pooler owns the result, and the default stays unnamed.
   - **ADR 017.** Add a raw-cell row mode beside the plain-object default: each cell is `string | Uint8Array | null` with its type OID and its format code. Codecs are opt-in and run on top of it. The default row stays as ADR 017 states it.
   - **ADR 016.** `timestamp`, `timestamptz`, `interval`, `timetz` and `bytea` may join the binary OID list, so that decoding does not depend on session settings such as `DateStyle`, `IntervalStyle` and `bytea_output` (FS-21). FS-09 and FS-21 decide the list; this ADR adds the question and no OID.
   - **ADR 049.** Define the API that ADR 049 left to the contract tasks. A lost connection around COMMIT raises `CommitOutcomeUnknownError`. It carries a resolver token: what the offered lookup needs (the captured transaction id, the marker or the client-assigned GTID) and nothing else. `pool.resolveOutcome(token)` runs the lookup and returns committed, not committed or unknown. The error never resolves itself and never retries (principle 6). The FS-17 follow-up gets rows for the HTTP and WebSocket transports, where no lookup has been tested.
   - **ADR 053** is unchanged: it fixes a format. The acceptance of P2-T04 names the behaviour ids the contract must carry (see the task list).
   - **The pending sharing ADR** (ADR 058) keeps its PgBouncer named-statement condition and adds per-statement error attribution, a `batchIndex`, for pipelined control statements, so that a failure in a pipelined `BEGIN`, `SET` or `COMMIT` names the statement that failed.
5. **Tasks recorded.** The roadmap lives outside this repository, so the tasks are recorded here and the roadmap owner carries them into the plan table.
   - **FS-19** (new): cancel fence study. It measures whether a fence keeps a late cancel from reaching a later query, per transport and pooler (CX-01, CX-03).
   - **FS-20**: done. Names are safe on a direct connection only, and the poolers that track statements share one statement per SQL text. Naming and sharing decisions go to ADR 058.
   - **FS-21** (new): session-independent decoding. It decides which types decode the same under any `DateStyle`, `IntervalStyle` and `bytea_output`, in binary or by a fixed session setting (CD-02, CD-03).
   - **P2-T04**: its acceptance requires these behaviour ids: cancel scope with a fence, single-socket ownership, raw cells with OID, release reset to the startup values, `txStatus`, pooler mode, and every waiter settles.
   - **P2-T06, P2-T07, P2-T09**: amended to carry the tightenings in decision 4.
   - **P2-T13** (new): the release and reset contract. Release resets to the startup values, joined with COMMIT where a transaction is open. The ownership rule: `pool.*` owns the connection and `conn.*` does not (a handle used after release fails). MySQL and MariaDB use `COM_RESET_CONNECTION`. Per-transaction settings use `set_config(..., true)`.
   - **P3-T07** (new): a known-bug corpus, seeded from the sibling projects' reports.
   - **P5-T09**: the acceptance becomes "no cancel reaches a later query".
   - **P6-T10** (new): a PGlite pgwire transport.
   - **P6-T11** (new): a URL and TLS semantics spec.
   - **P8-T05 and P12-T07**: amended for endpoint health (health, lag and identity probes, and per-endpoint counters).
   - **P9-T11** (new): lifecycle developer experience (`close`, failed connects, timers, timeout units, pool construction).
   - **P11-T02**: the listener gets `onGap`, a heartbeat, a direct (non-pooled) endpoint, and `NOTIFY` sent to a writable endpoint.
   - **P16-T06**: the OKModel adapter deletes OKM's workarounds. The adapter uses zero `Symbol.for` side channels (OB-01).

## Consequences
- The backlog table is the one list of what the siblings need. A row moves only with its closing task.
- A P0 item without a task blocks the first engine adapter. That makes the tasks above a gate, not a wish list.
- ADR 051's default does not change. What changes is what a user who opts in may be promised: a loud failure, never another client's rows, and where FS-20 shows that cannot be promised on a pooler, ADR 058 says so.
- The raw-cell mode (ADR 017) and the wider binary list (ADR 016) change the output types of a driver that has none yet. No engine cell is stable, so no deprecation path applies (`spec/README.md`, rule 6).
- **Not verified, and no claim is made about them:**
  - The three figures above are the reporter's, `stated` in the Evidence Registry.
  - The closing task of each backlog row is proposed from the task list in this ADR. Rows whose closing task is `to assign` have none yet, and none of them is P0.
  - The roadmap plan table is outside this repository and was not read; task ids and their contents come from the task that brought this ADR.
  - Nothing here is measured. FS-19 and FS-21 are studies not yet run.

## Evidence
- The consumer report: `spec/needs/2026-12-sibling-backlog.md`, checked against commit `8f555cb`. The three figures are the records EV-0014, EV-0015 and EV-0016, all `stated`.
- FS-20 verdict: `research/fs-20/results/verdict.md` (PR #45).

## Basis
The consumer report above; ADR 010, 014, 016, 017, 034, 049, 051 and 053; FS-17, FS-20 and FS-21; constitution principles 1, 5 and 6.

## Note (2026-12-22)
Two studies are added to the task list of decision 5. The decisions above are not rewritten.

- **FS-22** (new): dead-peer liveness. It decides how each engine detects half-open and dead connections (keepalive, read deadlines, protocol ping), and proves that no failure path leaves an `error` event unhandled (WR-04). Before P2-T04.
- **FS-23** (new): SQLite-family service class. It covers D1 (Workers binding and HTTP API), libSQL and Turso Cloud over Hrana, Turso Database local, and Durable Objects SQLite; ServiceCore is fixed from the results. It is a contract test, not support. Before P2-T04 (ADR 060, ADR 046).

WR ids are rows of `spec/needs/2026-12-weekly-research.md`. Neither study is run.

## Note (2026-12-22, weekly research)
The five items of `spec/needs/2026-12-weekly-research.md` (WR-01 to WR-05) enter scope the same way as the sibling backlog, each with its closing task as listed there. The decisions above are not rewritten.
