# FS-05c: rtt-aware with a higher DMAX, and the PgBouncer p99.9 trace

Research only. This folder changes no OKDriver source, test, doc, ADR, `AGENTS.md` or root file. Spec area: none yet. Feature record: none (research).
No ADR number is reserved. ADR 018, 019, 024 and 034 are not touched.

Base: `origin/main` at `526aeea757a3bd2011b869d973fdbe5c9e927c7d` (fetched before branching; unchanged when the PR was opened).
Answers the first two rows of FS-05b's "Not verified here" (`research/fs-05b/README.md`): `rtt-aware` with a depth limit above 128, and the p99.9 of `rtt-aware` behind PgBouncer at loopback half load.

## Findings in short

1. **No DMAX above 128 makes `rtt-aware` within noise of the best in all 15 direct units. Outcome (c), no change, for both variants, by the definitions frozen before any recorded run.** Units outside noise (E1, rule floors measured here): `rtt-aware` (128) 4, `rtt-aware:256` 3, `rtt-aware:512` 3, `fixed:256` 6, `latency-aware` 11, `aimd` 13, `control` 14. Default: none, `D*` = `fixed:256` (within noise of the best in 9 of 15). The same data with FS-05b's five candidates only (E2): `rtt-aware` 3, `fixed:256` 4, `D*` = `fixed:256` (11 of 15), no default; FS-05b had 3 and 5. The count of misses reproduces; the units do not entirely: `rtt-aware` misses `d20|m0-fast` closed loop (throughput) and `loop|m2-sleep50-1` open 0.5 (slow p99) as in FS-05b, `d4|m0-fast` open 0.8 (p99.9) instead of `d20|m0-fast` open 0.8.
2. **The 19.64 ms gap shrinks a lot and does not close.** Fast-only closed loop at 19.64 ms, median statements/s: `fixed:256` 57.0k, `rtt-aware` 43.8k (gap 30.2%, outside noise; FS-05b 50.4%), `rtt-aware:256` 51.7k (gap 10.4%, outside the floor of 9% by 1.4 points; FS-05b's own floor of 10% reads it the same way), `rtt-aware:512` 53.6k (gap 6.4% on throughput, inside noise; but client CPU per statement +17.1% against a floor of 16%, outside). Gaps are the rule's ratio gaps: best / candidate − 1 for throughput, candidate / best − 1 for the lower-is-better metrics. 8 connections x 128 / 19.75 ms is 51.8k statements/s, so 128 binds and 256 (103.7k) does not; with 256 the three runs at 51.7k to 55.3k reach the mean depth `fixed:256` has (232 against 236), and two slower runs (45.5k, 43.2k) have the same mean depth, so depth does not explain them. The cause of the remaining 6 to 10% is not established. The 19.64 ms 0.8-load unit that FS-05b's `rtt-aware` missed is not a miss here (the cell's 0.8 rate is 45.6k statements/s here against 58.7k there). A different unit is: `d4|m0-fast` open 0.8 p99.9, missed by `rtt-aware` (+173%) and `rtt-aware:256` (+241%), not by 512.
3. **DMAX 512 cannot be told from 256 by this rule.** 2048 callers over 8 connections is at most 256 statements per connection, so the closed-loop point never reaches 512 (largest depth seen at 2048 callers: 256, `results/depth-reached.md`); the open loop at 0.8 of T* reached 512 in at least one run of each delayed fast-only cell (4.89 ms and 19.64 ms), and nothing else did. `rtt-aware:512` is outside noise in `d4|m0-fast` closed loop on throughput (gap 27.8%, run ranges overlap: 42.5k to 58.9k against 53.1k to 71.0k), where 256 is not. Choosing 256 over 512 is therefore a choice of the smaller limit with equal evidence, not a result.
4. **Same three misses as before, in kind.** All three `rtt-aware` configs are outside noise in `loop|m2-sleep50-1` open 0.5 on slow-statement p99 (+46.5%, +46.8%, +47.6%; the best there is a shallow policy, `control`), as in FS-05b. `fixed:256` is outside noise in 6 units: CPU per statement in 4 (+18% to +40%), slow p99 in 2, p99.9 in 1 (one unit has two metrics). With the "wins somewhere" test against `fixed:256`, `rtt-aware:256` and `rtt-aware:512` each win on 3 unit-metrics in 3 units (client CPU in two closed-loop units, slow p99 at loopback with sleepers, worst run against best run, by x1.19 to x1.35); `rtt-aware` wins once, `control` twice in one unit.
5. **The sensitivity of this to the floors:** `rtt-aware:256` is outside noise in 7, 5, 3, 3, 2 units at floors x0, x0.25, x0.5, x1, x1.5; there is no default at any of them and `D*` is `fixed:256` at all of them (`results/sensitivity.md`). Under FS-05b's floors (`rules-fs05b.json`) the same data give `rtt-aware` 3, `rtt-aware:256` 2, `rtt-aware:512` 3, `fixed:256` 6, and the same outcome (c) for both variants.
6. **Behind PgBouncer 1.26.1 (pool 2), `rtt-aware` p99.9 of 0.4 to 3.5 s at loopback is reproduced and its cause is seen in the trace, not fully confirmed.** Reproduced for both `rtt-aware` and `rtt-aware:256` in 26 of 40 open-loop runs through the zero-delay proxy (`loopT`) and at 0.8 load without it (`loop`); at 0.5 load without the proxy it is not (p99.9 21 ms and 28 ms medians; FS-05b: 1.96 s). This machine's T* behind PgBouncer is 49.9k statements/s against FS-05b's 75.1k, so 0.5 of T* is 24.9k statements/s here and 0.8 is 39.9k, close to FS-05b's half-load rate of 37.6k. What the trace shows, in all 26 runs with p99.9 above 400 ms: 13,210 to 76,027 callers waiting in the client's own pool queue at some point (the 14 runs below 400 ms: at most 13,111, median 1,172); in the 17 of them through the proxy, the oldest statement the proxy saw waiting was 2 to 149 ms (12 under 8 ms), so the wait is in the client queue and not in the proxy or PgBouncer; and in 22 of the 26, `rtt-aware`'s depth limit sat at 2 to 5 per connection (the other 4: 7, 8, 8, 12), with a service-time estimate of 0.21 to 0.42 ms against 0.03 to 0.045 ms in the deep closed loop. A queue is where the wait shows, not why (queue length is rate times wait), and neither the limit nor the estimate separates the runs by itself: 12 of the 14 runs below 400 ms also had a limit of 2 to 5 and an estimate of 0.20 to 0.33 ms, at the lighter load (0.5 of T* at loopback). The attribution runs (plan `s3x`, post hoc, predictions committed first) lift or impose the depth: 11 of 12 predictions held. With a floor of 16 under `rtt-aware`'s limit, the median p99.9 fell from 906, 972 and 1,728 ms (the same three units, `rtt-aware` run again in the plan) to 12, 188 and 265 ms; `fixed:16` gave 13, 195 and 74 ms; `fixed:3` gave 642 and 3,052 ms in the two `loopT` units and 170 ms at loopback 0.8, which is the one prediction that failed. By the reading I wrote beforehand (all predictions must hold where the contrast repeats) the cause "the depth limit collapses to 2 to 5, the pool queue grows for the run" is **seen in the trace and supported by the interventions, not confirmed**. Not tested: why the service-time estimate is inflated (conjecture: the gap between completions on one connection includes the turns of the other seven connections sharing two server connections).
7. **In the closed loop behind PgBouncer a different thing happens, and it is the depth cost of FS-05b finding 5:** in all 10 closed-loop `loopT` runs one client connection has statements waiting and receives no `ReadyForQuery` for 1.8 to 4.0 s while the others progress (up to 68,000 times more results delivered to the busiest connection than to the starved one); PgBouncer's own longest client wait reads 3.9 s (median over runs, `loop` closed loop, both configs). The p99.9 sees it in some runs and not in others (loopback closed loop, `rtt-aware:256`: 3.6 s, 3.3 s, 2.4 s in three runs, 16 ms and 19 ms in two); how many statements the starved connection holds was not measured.
8. **Frozen pooler checks (FS-05b's), `rtt-aware` and `rtt-aware:256`, 90 runs + 12 count runs + 60 attribution runs: no delivery defect, no did-not-finish run, no client error or unexpected disconnect in the pooler log, at most 2 server connections, 0 mid-run server-connection closes (s3 and s3x windows), PostgreSQL's commit counter inside the bounds the client counted (results delivered 2,999,102 <= commits 3,010,646 <= statements sent 3,016,789 + 10).** Longest client queue wait per run, median / maximum: `rtt-aware` 6 / 3,994 ms, `rtt-aware:256` 20 / 3,981 ms (all load points); closed loop at loopback 3.9 s for both. The frozen rule applied to the two configs puts `rtt-aware:256` inside noise in all 9 units and `rtt-aware` outside in 3; read that with care: the p99.9 floor is 141%, wide enough that p99.9 of seconds is within noise of p99.9 of seconds, and only the two configs were compared.
9. **The machine differs from FS-05b's, by the test frozen before the first measured run, so the tolerance floors were measured again** (finding in `results/machine-check.md`): fast-only closed-loop throughput is 17% to 23% lower than FS-05b's (ratio gap) at loopback and 4.89 ms. Floors now: throughput 9%, p99.9 141%, slow p99 16%, CPU 16% (FS-05b: 10%, 438%, 8%, 16%).
10. **Correctness:** all 1,254 runs finished (machine check 30, null 300, s2 750, correctness pass 12, s3 90, s3x 60, s3q 12): 0 delivery defects, 0 did-not-finish runs, 0 retries. 97 open-loop runs were overloaded (right-censored; they count as finished). The error-injection pass (1% `1/0`) for `rtt-aware` and both variants: 394,322 statements, 4,602 injected errors, each delivered to its own caller.

## Outcomes, named before any recorded run

Frozen in `protocol.json` (version 2) with `rules.json`; hashes and time in `results/freeze.json`, checked by the runner before every plan and by `scripts/verdict.ts` after (`results/run-times.json`).

| outcome | definition | result |
| --- | --- | --- |
| (a) default candidate | a variant is within noise of the best in all 15 valid units | neither |
| (b) closes the gap, misses elsewhere | within noise in both gap units (`d20|m0-fast` closed loop, `d20|m0-fast` open 0.8) and outside noise in another unit | neither |
| (c) no change | outside noise in a gap unit | `rtt-aware:256` (closed-loop throughput, gap 10.4%), `rtt-aware:512` (closed-loop CPU +17.1%) |

`rtt-aware:256` is the variant for plan s3 (fewest units outside noise, tie to the smaller DMAX: 3 and 3). Where each is outside noise (E1; gap in the metric's ratio, floor in brackets):

| unit | `rtt-aware` 128 | `rtt-aware:256` | `rtt-aware:512` | `fixed:256` |
| --- | --- | --- | --- | --- |
| `d20|m0-fast` closed 2048 | thr +30.2% (9%), cpu +18.6% (16%) | thr +10.4% | cpu +17.1% | cpu +22.4% |
| `d20|m2-sleep50-1` closed 2048 | thr +9.6%, cpu +17.1% | - | - | cpu +34.8% |
| `d20|m2-sleep50-1` open 0.8 | - | - | - | cpu +18.1% |
| `d4|m0-fast` closed 2048 | - | - | thr +27.8% | cpu +40.0% |
| `d4|m0-fast` open 0.8 | p99.9 +173.4% (141%) | p99.9 +240.8% | - | - |
| `loop|m2-sleep50-1` open 0.5 | slow p99 +46.5% (16%) | slow p99 +46.8% | slow p99 +47.6% | p99.9 +196.5%, slow p99 +48.0% |
| `loop|m2-sleep50-1` open 0.8 | - | - | - | slow p99 +58.5% |

(`rtt-aware:512` at `d4|m0-fast` open 0.8 is inside noise: p99.9 245 ms against the best 114 ms, +114%, floor 141%.) Medians for every cell and config are in `results/tables.md`; the whole verdict, including the key-question tables (each fixed depth against each `rtt-aware`, E1, E2 and FS-05b's floors) is `results/verdict.md`.

## What ran

| step | what | runs | where |
| --- | --- | --- | --- |
| 0 | regression of the copied rule on FS-05b's own s2 rows (published verdict reproduced: `D*` `fixed:256`, 3 and 5 misses, 11/9/6/4) and the toy test | - | `scripts/regress.ts`, `scripts/toy-test.ts` |
| 0 | freeze 1: `rules.json` byte for byte FS-05b's, `protocol.json` version 1 | - | `results/freeze-1.json`, `results/protocol-1.json` |
| 1 | machine check: loaded round trips, then `rtt-aware` and `fixed:256` closed loop on the five cells, 3 runs | 30 | label `mc`, `results/machine-check.md` (failed) |
| 1 | null comparison (as FS-05b step 1): `rtt-aware` and `fixed:128`, each twice, 5 runs per point | 300 | labels `null-a`, `null-b`, `results/null-floors.json` |
| 1 | freeze 2: `rules.json` version 3 (the four floors), `protocol.json` version 2 | - | `results/freeze.json` |
| 2 | direct cells on PostgreSQL 19.0, sharing on: control, fixed 16, 64, 128, 256, `rtt-aware` (128), `aimd`, `latency-aware`, `rtt-aware:256`, `rtt-aware:512`; closed loop at 2048 callers, open loop at 0.5 and 0.8 of T*, 5 runs per point, interleaved | 750 | label `s2` |
| 2 | error-injection pass: `rtt-aware` and both variants, loopback and 19.64 ms, standalone and pipeline of 8 | 12 | label `correct`, `results/correctness.json` |
| 3 | PgBouncer 1.26.1, transaction mode, pool 2: `rtt-aware` and `rtt-aware:256`; `loop` (no proxy, as FS-05b), `loopT` (zero-delay proxy, depth trace), `d20` (proxy, depth trace); closed loop and open loop at 0.5 and 0.8 of the plan's T* | 90 | label `s3`, `results/pooler.md`, `results/trace-summary.md` |
| 3 | count check against PostgreSQL's commit counter: closed loop, `loopT` and `d20`, 3 runs | 12 | label `s3q` |
| 3 (post hoc) | attribution, `s3x`: `rtt-aware`, `fixed:3`, `fixed:16`, `rtt-aware:128:min16` at the three unit points where `rtt-aware` had p99.9 above 400 ms | 60 | label `s3x`, `results/s3x.md` |

`results/runs.jsonl` has one terse row per run (field names on its first line); raw lines and traces are in the ignored `work/`. The committed results are under 1 MB.

## Method

- **The rule is FS-05b's** (`rules.json` version 3 = FS-05b's with its four floors measured again; `rules-fs05b.json` is FS-05b's own, byte for byte, sha256 `3fe1ee7bd10bfea6dbd385a332ec29bda5ae86d08745efe6d6dcd9e6e241ff21`). `rules.json` version 3 has sha256 `99b0efb4580f89ac2600e791f8e1a6293ad50304634ef0f90ecfe1e913eb1423`. Units, 8 connections, closed loop at 2048 callers, open loop at 0.5 and 0.8 of the cell's T*, 5 runs per point, the four metrics, range of 5 as noise plus the floor, margin 0.10, the default as the simplest candidate within noise everywhere, the single-baseline win test, validity (100,000 fast statements, client-bound, proxy-bound, correctness gate), "did not finish" (watchdog, 2 attempts), and the simplicity order (`rtt-aware` variants take `rtt-aware`'s place) are unchanged.
- **E1** is the rule applied to plan s2 with the candidates `control`, `fixed:D*`, `rtt-aware`, `rtt-aware:256`, `rtt-aware:512`, `latency-aware`, `aimd`; the best of a unit is the best median over those. **E2** is the same data without the variant rows (FS-05b's candidates); it replicates FS-05b's finding 1 on this machine and day. Outcomes are read from E1. All eight FS-05b configs were run again, not taken from FS-05b, so that `D*`, T* and the best of each unit come from one machine and one day.
- **Machine test (frozen):** loaded round trips within 5% of FS-05b's and the median closed-loop throughput of each of 10 rows within the throughput floor (10%) of FS-05b's median. Round trips passed (4.95 against 4.89 ms; 19.75 against 19.64 ms). Throughput failed in 4 of 10 rows: loopback `fixed:256` gap 18.7% and `rtt-aware` 17.3%, 4.89 ms 23.2% and 19.0%, 19.64 ms fast-only `fixed:256` 9.5% (passes) and `rtt-aware` 4.3% (passes), the sleeper cells within 1.6%. FS-05b recorded no CPU model or kernel; this machine is in `results/machine.json`.
- **Cause criterion (frozen):** the cause counts as shown only if (1) the trace shows one pattern in the runs above 400 ms that the runs below do not, and (2) an intervention or contrast moves p99.9 across 400 ms in the direction the pattern predicts. The interventions themselves were not named in the protocol: I chose them after reading the s3 traces and committed the predictions (`results/s3x-predictions.json`) before the first s3x run.
- **Trace:** from the delay proxy, per connection every 20 ms: depth (Syncs seen minus `ReadyForQuery` delivered), age of the oldest waiting Sync, `ReadyForQuery` delivered, largest Sync-to-`ReadyForQuery` time since the last sample (`scripts/real/delayproxy.ts`, argument `trace`); from the client every 20 ms: callers queued, statements in flight per connection, the policy's depth limit and its round-trip and service-time estimates (`probe()` on the policy, read only by the sampler). `results/trace-summary.md` has the medians, `results/trace-summary.json` one row per run, `results/trace-worst.json` the downsampled series of the worst open-0.5 run per cell and config.
- PostgreSQL 19.0 by the digest FS-05 pinned, PgBouncer 1.26.1 built from the tarball with sha256 `00886a29...3f42d9`; load generator on core 0, delay proxy and PgBouncer on core 1, PostgreSQL on cores 2 and 3. The delays are FS-05b's (1.51 ms and 8.73 ms one way; `rtt-probe` was not run).

## Deviations and defects

1. **The floors were measured again** (finding 9). FS-05b's floors are not used for the verdict; they are reported next to it (`s2-F5b`). Two freezes exist, the first kept (`freeze-1.json`, `protocol-1.json`); the version-2 protocol changes only `rules`, `machine` and `floors`. The 330 runs of `mc` and `null` are not data of the rule beyond the floors.
2. **The p99.9 floor is again one unit and is smaller now (141%, from a largest gap of 70% in 20 units).** It was 438% in FS-05b. Both are measured by `rtt-aware` and `fixed:128` alone; a floor for `rtt-aware:512` or `fixed:256` was not measured. The slow-statement floor doubled (8% to 16%), the throughput floor is about the same.
3. **The predictions file overstates the trace.** `results/s3x-predictions.json` says that in every open-loop run above about 400 ms the depth limit sat at 2 to 5. It was 22 of 26 (the other four had 7, 8, 8, 12). The file stays as committed; finding 6 has the counts.
4. **Plan s3x is post hoc, and `rtt-aware:128:min16` is a new policy** (a floor under the depth limit; the option exists only in the copy, `scripts/policy/rtt-aware.ts`, and `rtt-aware` with no option is unchanged). It was run through the delayed and loopback PgBouncer cells only, never direct to PostgreSQL, so its cost elsewhere is unknown.
5. **Plan s3 has a third cell, `loopT`.** FS-05b's `loop` cell has no proxy, so the proxy cannot trace it. `loopT` is the same path through the zero-delay proxy; it reproduces the effect and `loop` shows it only at 0.8 load.
6. **T\* of plan s3 comes from its two configs** (as in FS-05b, which had `fixed:128` and `rtt-aware`), so the open rates differ from FS-05b's: loopback 24.9k and 39.9k, `loopT` 32.0k and 51.1k, 19.64 ms 30.8k and 49.2k statements/s.
7. **Inherited instrument defect: the proxy CPU figure is diluted.** `scripts/real/delayproxy.ts` divides its CPU time since the last reset by its wall time since it started; the stored value is at most 0.005 in s2 and 0.016 in s3, so the "proxy-bound" validity check cannot fire. Unchanged, since the rule is frozen; see Not verified.
8. **Inherited from FS-05b and kept:** `rules.json` `unitOfNoise` said "relative to their mean" in FS-05b; version 3 says what the code does (max/min − 1). PgBouncer's query counter cannot be checked per statement under pipelining, so PostgreSQL's commit counter is the check (FS-05b defect 6).
9. **Infrastructure:** Docker Hub answered 429 once while the PgBouncer image was built; the pull was repeated. No run was affected.

## Not verified here

| what | why | exact command to extend it |
| --- | --- | --- |
| why the service-time estimate rises behind PgBouncer (the conjecture in finding 6) | the traces show the estimate and the limit, not the pooler's scheduling; no cell varies the pool size or the number of client connections | repeat `scripts/real/run-plan.sh s3x` with `POOL_SIZE=8` (`scripts/pooler/pgbouncer-up.sh`) and 8 connections: the conjecture predicts the estimate falls to the closed-loop value |
| a depth floor (or another fix of the collapse) in the direct cells | `rtt-aware:128:min16` ran behind PgBouncer only | add `rtt-aware:128:min16` (or `rtt-aware:256:min16`) to `S2_CONFIGS` in `scripts/real/driver.ts` and run plan `s2` under a new protocol |
| DMAX above 256 | the rule's closed-loop point cannot hold more than 256 per connection; the open loop reached 512 only in overloaded runs | a load point with more callers than 8 x DMAX, or 16 connections, under a new protocol |
| the remaining 6 to 10% at 19.64 ms with DMAX 256 or 512 | two of five runs of `rtt-aware:256` are slow with the same mean depth; not looked into | trace the client (`probe()`) in plan `s2` for the d20 cell |
| whether the proxy limits throughput at 4.89 and 19.64 ms | its CPU figure is diluted (defect 7); comparisons between configs go through the same proxy, absolute ceilings do not | divide the proxy's CPU by the time since `/reset` in `delayproxy.ts` and repeat `mc` |
| `rtt-aware` behind PgBouncer at other pool sizes, session mode, PgDog, Odyssey, Supavisor | outside this brief | `POOL_SIZE` in `scripts/pooler/pgbouncer-up.sh`; other poolers need FS-06's configurations |
| anything about ADR 034 (transaction-state outcomes) or TLS | statement-level correctness only; plaintext | as FS-05b |
| results on other hardware or PostgreSQL versions | one 4 vCPU sandbox (`results/machine.json`); FS-05b's machine was faster on fast-only statements | rerun `run-all.sh` elsewhere |

## Proposed decision

Findings only; decides nothing. No ADR number is reserved.

| for | what the evidence says | evidence |
| --- | --- | --- |
| ADR 018, sharing on: default policy | The frozen rule names no default: no candidate is within noise of the best in every direct unit, with FS-05b's floors or this machine's. `rtt-aware:256` has the fewest misses (3; 2 under FS-05b's floors) against 4 for `rtt-aware` (128) and 6 for `fixed:256`. Making `rtt-aware` the default is a policy choice, not a rule result; if it is made, its misses are: fast-only closed-loop throughput at 19.64 ms (gap 10% at 256), one 4.89 ms p99.9 unit, and slow-statement p99 next to sleepers at loopback (+47%, all three, best by a shallow policy). | `results/verdict.md`, `results/tables.md` |
| ADR 018, DMAX | 256 closes most of the 19.64 ms gap (30% to 10%) and 128 binds there by arithmetic. 512 is not distinguishable from 256 by this rule (the load point cannot reach it); prefer the smaller limit until a load point can. | `results/depth-reached.md`, `results/verdict.md` |
| ADR 018, behind PgBouncer | `rtt-aware` has a failure that `fixed:16` does not: its depth limit can settle at 2 to 5, and above about 25k to 40k statements/s the pool queue then grows for the whole run (p99.9 0.4 to 3.5 s), at both 128 and 256. A floor of 16 under the limit removed it in the median of three units and `fixed:16` in all three. A default that includes `rtt-aware` should carry a floor or be tested with one; this is a candidate for the next study, not a conclusion. | `results/trace-summary.md`, `results/s3x.md` |
| ADR 018, deep pipelines behind a pooler | Depth costs client wait: one connection waits 1.8 to 4.0 s in every closed-loop `loopT` run at depth 128 and 256, with no defect or pooler misbehaviour. A bounded depth limits it (FS-05b: `fixed:16` 218 ms). | `results/pooler.md`, `results/trace-summary.md` |
| ADR 019 (no multiplexing, rejected) | Nothing new: every cell here has sharing on. | - |
| ADR 024 (no auto-batching across a tick) | Nothing here bears on it. | - |
| ADR 034 | Condition unchanged: only statement-level outcomes are checked (error pass: 4,602 injected errors, 0 defects). | `results/correctness.json` |
| the rule for later studies | Keep the floors measured per machine (the machine test was needed). The closed-loop point at 2048 callers cannot test a depth limit above 256. The p99.9 floor (141%) lets seconds-long tails count as noise in s3; judge p99.9 behind a pooler against an absolute line (400 ms was used for the trace) as well. Measure the proxy's CPU against its own run. | `results/machine-check.md`, `results/null-floors.json`, `results/verdict.md` (section behind PgBouncer) |

## Reproduce

Everything below `bun scripts/verdict.ts` in `run-all.sh` runs from the committed `results/runs.jsonl` and `results/trace-summary.json` alone:

```bash
cd research/fs-05c
bun scripts/verdict.ts && bun scripts/tables.ts && bun scripts/sensitivity.ts && bun scripts/summary.ts
bun scripts/toy-test.ts && bun scripts/regress.ts
bun scripts/pooler/s3x.ts
bun scripts/floors.ts
bun scripts/machine-check.ts
bunx tsc -p tsconfig.json --noEmit
```

`scripts/verdict.ts` also needs `results/freeze.json` and `rules.json`, `protocol.json` as frozen. `scripts/depth.ts`, `scripts/pooler/report.ts` and `scripts/pooler/trace.ts` need the ignored `work/` and are not re-runnable from the repository alone. The measured runs need `bun`, Docker, 4 vCPUs and `taskset`; `run-all.sh` lists them in order. No file here estimates a duration.

## Code

Copied from `research/fs-05b` at the base commit, no cross-folder import.

- **Unchanged (byte for byte):** `scripts/core/{pool,rng,stats,workload}.ts`, `scripts/policy/{aimd,control,fixed,latency-aware}.ts`, `scripts/real/{rtt-loaded,rtt-probe,selfcheck}.ts`, `scripts/real/run-plan.sh`, `scripts/real/lib/{client,scram,wire}.ts`, `scripts/pooler/{watch.ts,pgbouncer.Dockerfile}`, `scripts/{floors,results,simplest,summary,tables,toy-test}.ts`, `tsconfig.json`.
- **Changed:** `scripts/policy/{types,rtt-aware,index}.ts` (`rtt-aware:<DMAX>[:min<N>]`, optional `probe()`), `scripts/real/delayproxy.ts` (optional trace), `scripts/real/run-real.ts` (client trace, trace files, proxies started with the trace flag), `scripts/real/driver.ts` (plans `mc`, `s2`, `s3`, `s3x`, `s3q`, `correct`, `null` kept; freeze check; plans `s3x` and `s4` of FS-05b dropped), `scripts/real/{conn.ts,pg-up.sh}`, `scripts/pooler/{pgbouncer-up.sh,qcount.sh}` (names and port variable `FS05C_PG_PORT`), `scripts/pooler/report.ts` (per-config table, log windows of s3 and s3x), `scripts/verdict.ts` (variants as candidates, E1 and E2, outcomes, freeze checks), `scripts/export-runs.ts` (run times), `scripts/sensitivity.ts`, `rules.json`, `run-all.sh`, `.gitignore`.
- **New:** `protocol.json`, `rules-fs05b.json`, `scripts/{freeze,regress,machine-check,depth}.ts`, `scripts/pooler/{trace,s3x}.ts`, and in `results/` the FS-05b extracts it compares with (`fs05b-s2-runs.jsonl`, `fs05b-rtt.json`).
