# 058. Cross-caller sharing on by default, the depth policy per endpoint kind, and named statements as a direct-connection opt-in

## Status
Accepted

Decided under ADR 010 from FS-05b, FS-05c, FS-05d and FS-20, and from the owner's decisions of 2026-12-19. It settles the question ADR 018 left open ("FS-05 decides the remaining question") and the naming and sharing question ADR 057 passed here. A new ADR can change it.

## Context
ADR 018 sets a simple pipeline scheduler by default with smarter policies optional, and leaves one question open for FS-05. ADR 019 rejects connection multiplexing and ADR 024 rejects auto-batching across a tick as a default. ADR 051 makes the unnamed one-flush form the default behind any pooler and makes named statements an opt-in. ADR 057 passed to this ADR what an opted-in name may do on a pooler that deduplicates server statements by SQL text.

The studies measured sharing on (statements from different callers share one connection's pipeline) against sharing off, and a set of depth policies, directly and behind PgBouncer 1.26.1 in transaction mode. FS-05d froze its rule and protocol before any recorded run and tested one candidate, `rtt-aware:256` with a depth floor of 16. FS-20 tested naming schemes on 10 targets. All four studies ran on one machine each, in plaintext, and their numbers are the studies' own (`research/fs-05b/`, `research/fs-05c/`, `research/fs-05d/`, `research/fs-20/`). Nothing was re-run for this ADR.

## Decision
1. **Sharing is on by default.** Statements from different callers share a connection's pipeline (FS-05, FS-05b, FS-05c, FS-05d: every sharing-on cell of these studies; sharing off was measured in FS-05b and gives the same policy as `control` for standalone statements, `research/fs-05b/README.md`, "sharing off"). A caller that holds a transaction or a reserved handle keeps its statements in order on that handle's connection.
2. **Direct connections use `rtt-aware`, DMAX 256, floor 16.** The limit is `clamp(ceil(rtt / svc) + 1, 16, 256)`, where `rtt` is the measured round trip and `svc` the measured service time per statement; it is 16 until estimates exist. This is FS-05d outcome (b): no new direct miss against `rtt-aware:256`, and the 400 ms pooler line passes in all 6 open-loop units where `rtt-aware:256` without the floor fails it in 3 [V EV-0017]. The floor is there because without it the limit can settle at 2 to 7 behind a pooler and the pool queue grows for the whole run (`research/fs-05c/README.md`, finding on the pooler; `research/fs-05d/README.md`, finding 4). DMAX 256 is untested above 256.
3. **The accepted costs of that policy** (FS-05d findings 1 and 2, this machine's floors) [V EV-0017]:
   - closed-loop throughput at 4.89 ms is about 12% below `fixed:256` (70.5k against 79.5k statements/s; the run ranges overlap);
   - at loopback next to sleeper statements, p99.9 is worse (+208% against `control`, +67% against `rtt-aware:256` at half load), and slow-statement p99 is worse (+49% at half load, +19.8% at 0.8 load).
   
   Outcome (b) rests on this machine's re-measured noise floors (p99.9 77%, slow p99 22%). Under FS-05c's floors (p99.9 141%, slow p99 16%) the same data read outcome (c), with two more misses in the loopback-with-sleepers cell. The floors the outcome rests on were named before it was read (the rule for later studies, decision 9).
4. **Behind a pooler the depth is fixed at 16.** The pooler is known when the user declares it, or when it announces itself in the login (ADR 051; PgBouncer sends `pgbouncer.version`). The reason is that the floor does nothing for closed-loop starvation behind PgBouncer: one connection waits 2.0 to 4.0 s holding 256 statements, with the floor and without it [V EV-0018]. A bounded depth is what shortens it: the longest client wait in the pooler's queue at loopback was 218 ms at `fixed:16` against 3.3 s at `fixed:128` [V EV-0019]. This rule restricts what the driver does and never unlocks anything, so it fits ADR 051's rule that login evidence may only restrict. An endpoint that is neither declared nor announced gets the direct policy. That choice affects performance only: none of the correctness rules below depend on whether the endpoint is a pooler.
5. **Named statements are off by default everywhere.** The unnamed one-flush form stays the default (ADR 051, unchanged). The opt-in exists on direct connections only:
   - names are driver-owned: a random per-connection prefix and a hash of the SQL text (ADR 057);
   - the cache holds at most 256 statements and has a byte budget (the byte count is a guard, because text bytes do not predict backend memory, `research/fs-20/README.md`, finding 9);
   - an evicted statement is closed with a `Close` sent in the next flight, which costs no extra round trip (`research/fs-20/README.md`, finding 11);
   - the opt-in is refused with a typed error when a pooler is declared or announced.
   
   The reasons are in FS-20. The name scheme fixed the wrong DELETE: 0 wrong rows in 243,600 operations of the reads-and-DELETE workload, where a per-process counter gave wrong rows on three targets [V EV-0021]. But PgBouncer with `max_prepared_statements` above 0 and PgDog `extended` keep one server statement per SQL text, so no name scheme avoids a wrong row when two clients differ in parse-time state, and a client `Close` does not reach the server on those poolers or leaks behind pass-through poolers [V EV-0022].
   
   **Residual risk, accepted and documented.** A tracking pooler that does not announce itself, in front of a user who opted in, can still run another client's statement. The driver cannot see it. The documentation of the opt-in says so, as ADR 051 already requires for the same case.
6. **Pipelining inside a transaction is allowed.** `BEGIN`, `set_config(..., true)` and the statement go out in one flight (the sibling projects' OKE request 2, task P2-T13, ADR 057; backlog row PF-01).
7. **Errors in a shared pipeline carry `batchIndex` and reach only their own caller.** In FS-05d's error pass 1,534 injected errors were each delivered to their own caller, with 0 misdelivered [V EV-0020]. ADR 034 stays the condition: only statement-level outcomes are verified here. Transaction-state outcomes stay with P2-T09.
8. **Check for P8-T02.** A wire test shows that the depth cap of 16 holds behind a pooler (declared and announced): the number of statements sent and not yet answered on one connection never exceeds 16.
9. **Rule for later studies** (FS-05d). A study freezes which noise floors an outcome rests on before it reads the outcome. It judges p99.9 behind a pooler on an absolute line (400 ms was used) and reports the worst run beside the median.

## How this differs from ADR 019 and ADR 024
ADR 019 rejects multiplexing in the Npgsql sense, where logical connections are mapped onto fewer physical ones and a caller's commands may interleave with others' on any of them [V EV-0004]; this ADR keeps one owner per transaction and per reserved handle and shares only the pipeline of a connection between callers' standalone statements, so ADR 019 stays Rejected. ADR 024 rejects collecting statements across a tick and sending them as one batch by default because that changes error and ordering semantics; this ADR does not wait or collect, a statement is written when it arrives and the depth limit decides only when it is written, each statement keeps its own outcome, and an error reaches only its own caller (decision 7), so ADR 024 stays Rejected.

## Consequences
- ADR 018's open question is answered: the default is the policy of decisions 2 to 4. Its decision text is not rewritten, and it carries a dated note.
- A direct connection pays the costs listed in decision 3. A connection behind a pooler gives up depth for bounded waits.
- A user on a direct connection can opt into named statements and gets bounded memory and a typed refusal on poolers. A user behind a pooler cannot.
- The scheduler, the pool and the pooler-detection path change, so a PR for them needs human review (AGENTS.md).

## Not decided here
- Floor values other than 16 (FS-05d tested one floor; 4, 8 and 32 were not run).
- The pooler cap at other pool sizes (the studies used a pool of 2) and in session mode.
- Starvation on direct deep pipelines (DMAX 256 with a slow consumer).

The follow-up is the acceptance of P8-T02, which adds these as test cases. It is not a new study.

## Evidence
- FS-05d: `research/fs-05d/README.md` (findings 1 to 9, "Proposed decision"), with `results/verdict.md`, `results/tables.md`, `results/trace-summary.md`, `results/pooler.md`, `results/correctness.json`.
- FS-05b and FS-05c: `research/fs-05b/README.md`, `research/fs-05c/README.md`.
- FS-20: `research/fs-20/README.md` (findings 1 to 11, "Proposed decision").
- Records: EV-0017 to EV-0022 are `stated`; each links the README that states its result.

## Basis
FS-05b, FS-05c, FS-05d and FS-20 "Proposed decision" tables; ADR 018, 019, 024, 034, 044, 051 and 057; `spec/needs/2026-12-sibling-backlog.md` rows PR-01, PR-02, PR-03, PF-01 and ER-02; constitution principles 1, 2, 6 and 10.
