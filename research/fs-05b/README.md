# FS-05b: pipeline scheduler, second run with an amended rule

Research only. This folder changes no OKDriver source, test, doc, ADR, `AGENTS.md` or root file. Spec area: none yet. Feature record: none (research).
No ADR number is reserved. ADR 018, 019, 024 and 034 are not touched; the section "Observations on locked decisions" only reads them against the data.

Base: `origin/main` at `9e721a6ffc00b81349301eee7d72ec97d33f30db` (fetched before branching).
Steps run: 1, 2, 3 and 4 of the brief's order, all complete, plus two extra cells inside step 3 and an error-injection pass inside step 2 (listed below).
`rules.json` was frozen in commit `80ed875` before any measured run of steps 2 to 4; its sha256 (`3fe1ee7bd10bfea6dbd385a332ec29bda5ae86d08745efe6d6dcd9e6e241ff21`) is in `results/rules.sha256` and in the head of `results/verdict.md`.

## Findings in short

1. **The amended rule still names no default policy with sharing on, direct to PostgreSQL 19.0.** 15 valid units (5 cells x closed loop at 2048 callers, open loop at 0.5 and 0.8 of the cell's saturation throughput). `fixed:256` is the fixed depth `D*` (within noise of the best in 10 of 15 units). Units where each candidate is outside noise: `rtt-aware` 3, `fixed:256` 5, `control` 13, `latency-aware` 13, `aimd` 13. FS-05's defect (a) mattered: with the floor, `rtt-aware` is outside noise in 3 units, where it was outside noise in 11 of FS-05's 35 sharing-on units, and none of these 3 fails on client CPU alone.
2. **Key question, answered: no deep fixed depth is within noise of `rtt-aware` in all 15 units.** `fixed:256` is within noise in 11, `fixed:128` in 9, `fixed:64` in 6, `fixed:16` in 4. `fixed:256` misses by +17% to +20% client CPU per statement in 3 closed-loop units, and by +52.6% on slow-statement p99 in the loopback 1%-sleepers cell at 0.8 load. `rtt-aware` misses the other way in 2 units, both at 19.6 ms: throughput −50.4% in the fast-only closed loop (73.4k against 48.8k statements/s), and p99.9 plus CPU at 0.8 load. The cause is visible in the policy, not the rule: `rtt-aware`'s depth cap is `ceil(rtt/service)+1` limited to 128 (`DMAX`), and 8 connections x 128 / 19.6 ms ends at about 52k statements/s. The same rule sees `fixed:128` at 48.4k there. Whether a `rtt-aware` with a higher `DMAX` would close the gap was not run.
3. **"Wins somewhere" can now be won, and is, once.** Against the single baseline `fixed:256` (no default exists, so the baseline is `fixed:D*`), `rtt-aware` (x1.25), `aimd` (x1.35), `control` (x1.39) and `latency-aware` (x1.11) beat `fixed:256` on slow-statement p99 in the loopback 1%-sleepers cell, worst run against best run, by more than the required 1 + max(0.10, 0.08). Nothing wins on any other metric or cell. A shallow depth is better where a slow statement shares a deep pipeline with fast ones at loopback; that is the one place the evidence favours a policy over a deep fixed depth, in one cell and one metric.
4. **Tolerance floors, measured by a null comparison (same policy twice, 5 runs each; 8 to 30 null units per metric):** throughput 10%, slow-statement p99 8%, client CPU per statement 16%, p99.9 438%. The p99.9 floor is set by a single unit (`d4`, `rtt-aware`, 0.8 load: medians 39.1 and 124.8 ms) and is so wide that p99.9 gates almost only through "no worse than the reference's worst run". The sensitivity run (`results/sensitivity.md`) multiplies all floors by 0, 0.25, 0.5, 1, 1.5: there is no default at any of them and `D*` is `fixed:256` at all of them; `fixed:256` is within noise of `rtt-aware` in 4, 6, 6, 11, 14 of 15 units.
5. **Behind PgBouncer 1.26.1 (6 units, `fixed:128` and `rtt-aware`): neither policy makes the pooler misbehave by the frozen checks** (no client or server error, no server connection beyond the pool of 2, no mid-run server-connection close, correct results in every run, PostgreSQL's commit counter inside the bounds the client counted). Deep pipelines do cost latency there: the longest wait of a client in the pooler's queue grows with depth at loopback (`control` 1 ms, `fixed:16` 218 ms, `fixed:128` 3.3 s median per closed-loop run). At loopback and half load, `rtt-aware` had p99.9 of 0.4 to 3.0 s in all 5 runs, and 1.3 to 3.2x the client CPU per statement in 4 of them, against 45 to 362 ms for `fixed:128`; at 0.8 load the two are alike (medians 435 and 550 ms). The cause is not established here.
6. **Correctness:** all 1,094 runs of the study finished (null 300, step 2 600, step 3 102, step 4 60, and the 32 error-injection runs of step 2 with 1% `1/0` statements: 1,020,223 statements, 11,930 injected errors, each delivered to its own caller): 0 delivery defects, 0 did-not-finish runs. 107 open-loop runs were overloaded (right-censored; they count as finished). One step-4 run was repeated after an infrastructure outage (defect 9).
7. **Delayed sharing off (step 4), 6 units** (4.89 ms and 19.64 ms, fast-only standalone; closed loop and open loop at 0.5 and 0.8 of T*; T* = 1,656 and 413 statements/s; every open-loop run carried at least 102,251 fast statements and none was overloaded): `control` and `latency-aware` are within noise of each other in all 6 units, so the verdict names `control` the default there. Read that with care: only these two were measured. With standalone statements and sharing off each connection is exclusive, the depth cap never binds and the other four policies are `control` by construction (FS-05 did the same; `scripts/verdict.ts` marks their rows `alias`, 6 units), so this verdict cannot tell the policies apart. What the cells do show is the price of sharing off: closed-loop throughput of 1.6k and 410 statements/s, against 73.9k and 48.8k with `rtt-aware` and sharing on on the same paths (about 45 and 119 times).

## What ran

| step | what | runs | where |
| --- | --- | --- | --- |
| 1 | null comparison: `rtt-aware` and `fixed:128`, each twice (arms a and b), 5 runs per point, on the five cells of step 2 | 300 | `results/null-floors.json`, `results/runs.jsonl` (labels `null-a`, `null-b`) |
| 1 | `rules.json` written by hand from the floors, frozen (commit `80ed875`), toy test on hand-made numbers | 30 checks | `rules.json`, `results/rules.sha256`, `results/toy-test.txt` |
| 2 | direct cells on PostgreSQL 19.0: fast-only standalone at loopback, 4.89 ms and 19.64 ms; 1% sleeping 50 ms at loopback and 19.64 ms; sharing on; control, fixed 16, 64, 128, 256, `rtt-aware`, `aimd`, `latency-aware` | 600 | `results/runs.jsonl` (label `s2`) |
| 2 | correctness pass with 1% injected `1/0` errors: fast-only standalone and pipeline-of-8 at loopback and 19.64 ms, 8 configs each, open loop | 32 | `results/correctness.json` (label `correct`) |
| 3 | PgBouncer 1.26.1, transaction mode, server pool 2, behind the same proxy: loopback and 19.64 ms fast-only; `fixed:128` and `rtt-aware` | 60 | label `s3`, `results/pooler.md` |
| 3 (extra) | attribution cell at loopback: `control` and `fixed:16` behind PgBouncer, to see where the wait comes from (outside the rule) | 30 | label `s3x`, `results/pooler.md` |
| 3 (extra) | count check: closed loop through PgBouncer with PostgreSQL's commit counter as the independent count | 12 | label `s3q`, `results/pooler.md` |
| 4 | delayed sharing-off cells (4.89 ms, 19.64 ms), `control` and `latency-aware`, 100,000 fast statements per open-loop run | 60 | label `s4`, `results/verdict.md` (section sharing off) |

Fast-statement counts: each open-loop run of steps 2 and 3 sends 103,000 fast statements (as in FS-05). Every run that was not overloaded completed at least 102,027; an overloaded run completed fewer by definition (right-censored, kept in the rule). `results/runs.jsonl` carries the count per run (`fd`).

## Rule parts amended, and why

Everything not listed is kept from FS-05's `rules.json` (commit `19a0d5fad8bd6e92ba1f33e0a0793684fcc3babf`): units, 8 connections, closed loop at 2048 callers, open loop at fractions of the cell's own T*, 5 runs per point, the four metrics, range-of-5 as noise, margin 0.10, "default = simplest candidate within noise everywhere", the fixed depth judged at one `D*`, validity (100,000 fast statements, client-bound, proxy-bound, correctness gate) and the simplicity order (`control` < `fixed` < `latency-aware` < `rtt-aware` < `aimd`).

| part | FS-05 | FS-05b | why |
| --- | --- | --- | --- |
| tolerance | none: within noise = inside the reference's 5-run range | a floor per metric from a null comparison: median up to (1 + f) times worse than the reference's median is within noise; also within noise when no worse than the reference's worst run | the brief's defect (a); 5 runs of two identical policies differ by a few percent |
| client CPU per statement | gated like the others, no floor | reported in every row; gates only above its floor (16%) | same defect; 10 of `rtt-aware`'s 11 failing FS-05 units failed only on CPU, by +3% to +15%, which this floor reads as noise |
| "wins somewhere" | a policy's worst run against the best run of a policy within noise | against ONE stated baseline for the whole evaluation: the default when there is one, otherwise `fixed:D*`; worst run of X beats best run of the baseline by at least 1 + max(0.10, floor) | the brief's defect (b); a policy with a default in the same unit cannot be beaten by construction, which the toy test shows |
| run that did not finish | not defined | the harness throws, a connection is lost without the run asking for it, or a watchdog fires (planned length + 90 s; closed loop 60 s); 2 attempts with the same seed; a config with any such run in a unit fails the unit on every metric and is named in the verdict; an overloaded open-loop run is not one | rows with missing runs were being aggregated silently |
| fixed grid, load points | 4, 16, 64 (and more) with 0.5, 0.8, 0.95 | 16, 64, 128, 256 with 0.5 and 0.8 | the brief |
| run order | per config | runs of a cell interleaved across configs | so drift reaches every config alike |
| key question | not asked | for each fixed D: in how many units is it within noise of `rtt-aware`, with `rtt-aware` as the reference | the brief |

The floor formula is `max(0.02, 2 x the largest ratio gap max/min - 1 of two arm medians seen in any null unit, rounded up to a whole percent)` per metric. It is in `scripts/floors.ts`, and `bun scripts/floors.ts` re-derives `results/null-floors.json` from `results/runs.jsonl`.

## Defects the instruments had

1. **FS-05's rule, the two the brief named.** Client CPU per statement was gated with no floor; "wins somewhere" could not be won. Both amended above; the old data was not re-judged.
2. **FS-05b's own floor, before freeze.** The first draft of the floor was the gap relative to the mean of the two medians, read as 1/(1 - f) for "higher is better" metrics. The p99.9 gap of one null unit was above 100%, which that reading cannot express, so the formula became the ratio form (max/min - 1) before `rules.json` was frozen. The frozen `rules.json` still carries the draft's words in `nullComparison.unitOfNoise` ("relative to their mean"). The floors in `toleranceFloor` and the code use the ratio form. The file was not edited afterwards because its hash is the freeze; this line is the correction.
3. **The p99.9 floor is a single unit.** 438% comes from one pair of medians (39.1 and 124.8 ms). The next-largest p99.9 gap in the null runs is 93% (a floor of 187%). With a floor this wide p99.9 almost stops gating; the sensitivity table shows the verdict does not change between 0.5x and 1.5x of all floors, but the p99.9 floor is not measured well by 10 null units and is the weakest number of the rule.
4. **Sandbox collision.** FS-05's delay proxies listened on 555xx and 556xx, which fall inside this sandbox's ephemeral port range (a run died on `EADDRINUSE` at 55502). The proxies moved to 225xx and 226xx; Postgres stays on 55432.
5. **Round trips not reproduced exactly.** With the same one-way delays (1.51 ms and 8.73 ms) the loaded round trips (8 connections at depth 1) are 4.89 ms and 19.64 ms here, against FS-05's 4.75 ms and 19.5 ms. The cells are labelled `d4` and `d20`; every number in this README uses the measured values.
6. **PgBouncer's counters are not per statement under pipelining.** The frozen step-3 check "queries seen by the pooler equal statements sent" cannot hold: PgBouncer counts per statement it parsed, refreshes `SHOW STATS` once per `stats_period`, and counted 22 to 4,783 per run for runs that sent 193,000 to 325,000 statements. It was replaced by PostgreSQL's own `xact_commit` counter, an independent count (`results/pooler.md`, last table). This deviation was made after the freeze and is stated in the README only.
7. **Instrument bugs found while building the toy test and the exporter,** all before the run they would have affected: toy-test data and logic errors (one toy case let the best row of a set hide a CPU difference; a toy case could not produce a win when a default exists, so the test was rewritten around a no-default set, which is also the real situation), and the first exporter dropped earlier plans' labels on re-run (fixed before commit).
8. **`results/pooler.json`** keeps its earlier committed `s3q` sections if its input file is missing; the `s3q` sampler file was lost by a cleanup. Re-running `scripts/pooler/report.ts` from a clean checkout therefore reproduces the s3 and s3x tables and the count table only if `work/pooler-watch-s3q.jsonl` is regenerated by `scripts/pooler/qcount.sh`.
9. **Infrastructure outages during step 4.** The sandbox worker restarted twice while step 4 ran; each time the Docker daemon and the PostgreSQL container were gone. The plan is resumable and was restarted after bringing both back (the PostgreSQL container was recreated, the table reloaded; same image digest and settings). On the second restart I launched the plan once before Docker was up, and the driver recorded 21 attempts that failed at once with `connection closed` (a run is a failure after two such attempts, which is a did-not-finish run by the letter of the rule). Those 21 records come from the server being down, not from a configuration, so I set them aside (uncommitted, `work/raw/s4-outage.jsonl`) and let the plan run those specs again; one run (`latency-aware`, 19.64 ms, open 0.8, run 1) therefore finished on its second attempt although the committed row says one attempt. A reader who wants the letter of the rule would count 10 did-not-finish specs (20 failed attempts) in the d20 cell; the cell would then fail on every metric for the two configs. The interrupted runs also broke the run-by-run interleaving of the d20 cell: its closed-loop runs precede the open-loop runs in time, and the open-loop runs finished across the restarts.

## Observations on locked decisions

Readings of the data against the settled ADRs. None of this is a decision and none changes an ADR.

- **ADR 018 (simple pipeline scheduler by default; smarter optional).** The data supports "pipeline by default" strongly: `control` (depth 1) is outside noise in 13 of 15 units, by large factors where the path has latency (408 against 48.8k statements/s at 19.64 ms, 1.7k against 73.9k at 4.89 ms). It does not name which pipelined policy is the default. `fixed:256` is the nearest on the wire-time cells and is outside noise on 5 units; `rtt-aware` is outside noise on 3 and is better than `fixed:256` where a slow statement shares the pipeline. The "simple" part holds only if simple means a fixed depth: `latency-aware` and `aimd` in the form tested here are outside noise in 13 units each and add nothing over a fixed depth.
- ADR 018 and the sharing-off cells: with sharing off every policy reduces to `control` for standalone statements (see finding 7), so ADR 018's question is only open where statements can share a connection.
- **ADR 019 (no connection multiplexing, rejected).** With sharing on, statements of different callers sit in one connection's pipeline; if that is what ADR 019 means by multiplexing (the ADR text does not say), every pipeline gain measured here with sharing on depends on it. With sharing off, standalone statements get no pipeline at all (the step-4 cells: 410 and 1.6k statements/s against 48.8k and 73.9k). The study does not test why Npgsql removed it (the ADR's basis); it measures only what is lost when it is not there.
- **ADR 024 (no auto-batching across a tick by default, rejected as default).** The scheduler here sends each statement as it arrives and never waits for a tick; the pipeline forms only from arrivals during a round trip. Nothing in the cells tests batching across a tick, so nothing here bears on that ADR.
- **ADR 034 (two-level outcomes).** The correctness pass checks statement-level outcomes only: an injected `1/0` returns SQLSTATE `22012` to its own caller, and the statement after it is unaffected (it has its own `Sync`). No transaction-state level was exercised, so no observation on that level.

## Not verified here

| what | why | exact command to extend it |
| --- | --- | --- |
| `rtt-aware` with a depth limit above 128 | `DMAX = 128` binds at 19.64 ms (finding 2); no variant was run | change `DMAX` in `scripts/policy/rtt-aware.ts` in a copy and add it as a config in `scripts/real/driver.ts`; run plan `s2` for it |
| why `rtt-aware` is slow at p99.9 behind PgBouncer at loopback half load | cause not established; seen in `s3` at 0.5 load only (all 5 runs) | repeat `scripts/real/run-plan.sh s3` with a trace of the depth per connection from `scripts/real/delayproxy.ts` and compare with `fixed:128` |
| PgBouncer in session mode, other server-pool sizes, PgDog, Odyssey, Supavisor | the brief asked for a reduced PgBouncer cell only | `scripts/pooler/pgbouncer-up.sh` takes `POOL_SIZE`; other poolers need FS-06's configurations (`research/fs-06/scripts/poolers.ts`) |
| the 4.75 ms and 19.5 ms paths of FS-05 | here the same settings read 4.89 ms and 19.64 ms | none needed for the conclusions; the delay settings are in `results/rtt.json` |
| slow shares of 10%, CPU-bound slow statements, pipelines of 8, 95% load | outside this brief | `scripts/real/driver.ts` plans take cells in the `c(...)` form; add the mix from `scripts/core/workload.ts` |
| any field report about a latency-aware regression | not looked for | read the issue trackers named in ADR 018's basis |
| the p99.9 floor | one null unit sets it (defect 3) | more null units: `scripts/real/run-plan.sh null`, then `bun scripts/floors.ts` |
| transaction-state outcomes under pipelining (ADR 034) | only statement-level checks exist here | needs a transaction-state check in the correctness pass |
| results on other hardware, other PostgreSQL versions, TLS | 4 vCPUs in a sandbox, loopback and delayed proxy only, plaintext | rerun `run-all.sh` elsewhere |

## Proposed decision

Findings only; decides nothing. No ADR number is reserved.

| for | what the evidence says | evidence |
| --- | --- | --- |
| ADR 018 default | The amended rule names no default: no candidate is within noise of the best in every direct unit. The nearest are `rtt-aware` (3 units outside noise) and `fixed:256` (5). A change that would make one the default is a policy change, not a rule change: raising `rtt-aware`'s `DMAX` to 256 (untested) or choosing `fixed:256` with the cost of a worse slow-statement p99 next to sleepers. | `results/verdict.md`, `results/tables.md` |
| optional policies | `rtt-aware` is the candidate that "wins somewhere" and is also outside noise in the fewest units; `control`, `aimd` and `latency-aware` also win once each (slow p99 at loopback); `aimd` and `latency-aware` are outside noise in 13 units | `results/verdict.md` |
| behind PgBouncer | No misbehaviour found at pool size 2 with `fixed:128` and `rtt-aware`; the cost of depth is client-queue wait, which a bounded depth limits (`fixed:16` 218 ms against `fixed:128` 3.3 s at loopback) | `results/pooler.md` |
| sharing off, standalone statements | The policies are the same policy; `control` is enough | `results/verdict.md` (section sharing off) |
| the rule for later studies | keep the floors; replace the p99.9 floor with one from more null units; keep the single-baseline win test | `results/null-floors.json`, `results/toy-test.txt` |

## Reproduce

Everything below `bun scripts/verdict.ts` in `run-all.sh` runs from the committed `results/runs.jsonl` alone:

```bash
cd research/fs-05b
bun scripts/verdict.ts && bun scripts/tables.ts && bun scripts/sensitivity.ts && bun scripts/summary.ts
bun scripts/toy-test.ts
bun scripts/floors.ts
bunx tsc -p tsconfig.json --noEmit
```

The measured runs need `bun`, Docker, 4 vCPUs and `taskset`; `run-all.sh` lists them in order. Raw per-run files (with traces) go to the ignored `work/`; `results/runs.jsonl` holds one terse row per run (field names on its first line). The folder stays under the 2 MB committed cap.

## Method, deviations, decisions beyond the brief

- **Harness copied from `research/fs-05` at commit `19a0d5fad8bd6e92ba1f33e0a0793684fcc3babf`**, no cross-folder import. Unchanged copies (byte for byte): `scripts/core/{pool,rng,stats,workload}.ts`, `scripts/policy/{aimd,control,fixed,index,latency-aware,rtt-aware,types}.ts`, `scripts/real/delayproxy.ts`, `scripts/real/rtt-loaded.ts`, `scripts/real/selfcheck.ts`, `scripts/real/lib/{client,scram,wire}.ts` (the three `lib` files come from FS-06, `research/fs-06/scripts/lib/`, via FS-05), `scripts/simplest.ts`. Changed copies: `scripts/real/conn.ts` (the port is read from `FS05B_PG_PORT`), `scripts/real/pg-up.sh` (container name `fs05b-pg`, port variable), `scripts/real/rtt-probe.ts` (proxy ports 225xx, longer sleeps), `scripts/real/run-real.ts` (proxy ports, `runCell` and `loadDone` removed), `scripts/results.ts` (terse run rows), `scripts/verdict.ts` (the amended rule). New: `scripts/real/driver.ts`, `scripts/real/run-plan.sh`, `scripts/floors.ts`, `scripts/toy-test.ts`, `scripts/export-runs.ts`, `scripts/tables.ts`, `scripts/sensitivity.ts`, `scripts/summary.ts`, `scripts/pooler/*`, `run-all.sh`.
- **PostgreSQL 19.0** by the digest FS-05 pinned, in a container on `--network host`, cores 2 and 3; load generator on core 0, delay proxy and PgBouncer on core 1.
- **PgBouncer 1.26.1** built from FS-06's `pgbouncer.Dockerfile` (`scripts/pooler/pgbouncer.Dockerfile`), transaction mode, server pool 2, the same proxy in front; the harness connects to the proxy as it did for direct cells. A sampler read `SHOW POOLS` every 250 ms. PgBouncer's log and PostgreSQL's commit counter are the checks that do not come from the harness.
- **Decisions beyond the brief:** the attribution cell `s3x` (`control` and `fixed:16` at loopback behind PgBouncer) and the count cell `s3q`; the error-injection correctness pass `correct` (the brief asked for the correctness gate on every run, which holds; the extra pass adds injected errors); `results/sensitivity.md` (floors x0 to x1.5); `results/tables.md` (medians per cell); the PostgreSQL commit counter in place of PgBouncer's query counter (defect 6); the proxy ports; the run-plan restart wrapper after a watchdog exit. None changes the rule.
- No time estimates appear in this folder.
