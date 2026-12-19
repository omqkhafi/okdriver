# FS-05d: `rtt-aware:256` with a depth floor of 16, direct and behind PgBouncer

Research only. This folder changes no OKDriver source, test, doc, ADR, `AGENTS.md` or root file. Spec area: none yet. Feature record: none (research).
No ADR number is reserved. ADR 018, 019, 024 and 034 are not touched.

Base: `origin/main` at `259dda9` (`259dda9`, "research: FS-20 safe statement naming and a bounded statement cache behind poolers (#45)"), fetched before branching.
Answers the question FS-05c left open (`research/fs-05c/README.md`, "Not verified here", row 2, and findings 6 and 7): the floor was run behind PgBouncer only, post hoc; what does it cost direct, and does it pass an absolute pooler line.

## Findings in short

1. **Outcome (b): acceptable default, not (a).** By the rule and protocol frozen before any recorded run (`protocol.json` version 2), `rtt-aware:256:floor16` has **no new direct miss against `rtt-aware:256`** and **passes the 400 ms pooler line in all 6 open-loop units** behind PgBouncer; `rtt-aware:256` fails the line in 3 of 6. It is not within noise of the best in all 15 direct units (outcome (a)): it is outside noise in 2, the same two units and metrics as `rtt-aware:256`. Misses (this machine's floors, thr 8%, p99.9 77%, slow p99 22%, cpu 10%):
   - `d4|m0-fast` closed loop, throughput: floor config 70.5k statements/s against `fixed:256`'s 79.5k (gap 12.7%; `rtt-aware:256` 71.5k, 11.1%). Run ranges overlap (66.0k to 81.0k against 72.5k to 91.6k).
   - `loop|m2-sleep50-1` open 0.5, p99.9 and slow p99: p99.9 86.9 ms against the best (`control`) 28.2 ms, +207.7% (`rtt-aware:256`: 51.9 ms, +83.8%); slow p99 +49.0% (`rtt-aware:256` +48.1%), best is again `control`.
2. **What the floor costs direct, in one place: loopback with sleepers.** Next to `rtt-aware:256` in the same run, the floor config is worse in `loop|m2-sleep50-1` at both load points: p99.9 86.9 against 51.9 ms at 0.5 (+67%), 126.2 against 88.1 ms at 0.8 (+43%), slow p99 at 0.8 136.8 against 114.2 ms (+19.8% against the best; the frozen floor is 22%, FS-05c's was 16%). Everywhere else the two medians are within 10% of each other on every metric of every cell (`results/tables.md`; `d4`, both `d20` cells, loopback fast-only). The cause is not tested here (conjecture: with sleepers `rtt-aware:256`'s limit sits at 2 to 3, the floor keeps 16 fast statements queued per connection behind them; the direct runs have no depth trace).
3. **Under FS-05c's floors (`rules-fs05c.json`, p99.9 141%, slow p99 16%) the same data give outcome (c).** Two new direct misses of the floor config, both in `loop|m2-sleep50-1`: p99.9 at 0.5 (+207.7%, the reference's +83.8% is inside 141%) and slow p99 at 0.8 (+19.8%). The primary verdict uses this machine's floors because the machine check failed (finding 8); the choice of floors decides b or c, and finding 2's numbers do not depend on it.
4. **Behind PgBouncer 1.26.1 (pool 2) the floor removes the collapse in the median of every open-loop unit.** Median p99.9 of 5 runs, floor config against `rtt-aware:256` (ms): `loop` 0.5: 10.7 / 538.1; `loop` 0.8: 221.5 / 129.1; `loopT` 0.5: 8.0 / 587.8; `loopT` 0.8: 37.5 / 412.4; `d20` 0.5 and 0.8: 30.5 and 32.1 / 33.1 and 34.0. `rtt-aware:256` reproduces FS-05c finding 6 (limit median 2 to 7 per connection, service-time estimate 0.12 to 0.23 ms, callers queued up to 56,648). Runs above 400 ms: floor config 2 of 30 (619.7 ms at `loop` 0.8; 928.5 ms at `loopT` 0.8), `rtt-aware:256` 13 of 30. `rtt-aware:256` has a 129.1 ms median at `loop` 0.8 (one run 1,247 ms) and passes the line there; its three failing units are `loop` 0.5, `loopT` 0.5, `loopT` 0.8.
5. **The floor config's two slow runs are a different thing from the collapse.** `loopT` 0.8 run 1 (928.5 ms): the limit climbed to 256, one connection had 256 statements waiting and no `ReadyForQuery` for 1,264 ms (the depth cost of FS-05c finding 7, here in an open-loop run near saturation). `loop` 0.8 run 0 (619.7 ms): limit between 16 and 256, 780 callers queued at most. One run each; not investigated further. The frozen line is on the unit median, which both pass; a line on the worst run would fail two units.
6. **Closed loop behind PgBouncer: the floor changes nothing about starvation, as expected.** Through the zero-delay proxy (`loopT`, 5 runs each) the starved connection (statements waiting, no `ReadyForQuery`) lasts 2,024 to 4,009 ms (median 3,989) with the floor and 2,228 to 3,991 ms (median 3,990) without, and holds 256 statements in every one of the 10 runs (its whole depth limit; median and maximum). Longest client queue wait of the pooler (`SHOW POOLS maxwait`), median / maximum over the 5 runs: `loop` 3,897 / 4,003 ms with the floor, 3,853 / 3,945 ms without; `loopT` 3,854 / 4,004 and 3,842 / 3,952 ms. At 19.64 ms (`d20`) there is no starvation: pooler wait 8 / 8 ms and 8 / 9 ms, longest proxy stretch 40 ms (holding 112) and 22 ms (holding 256). The closed-loop p99.9 is 2.0 to 2.2 s for the floor config (`loop`, `loopT`) and 1.4 to 1.8 s without; closed loop is not a pooler-line unit and the frozen line does not see it.
7. **FS-05b's frozen pooler checks are clean for both configs:** 90 runs and 12 count runs, 0 delivery defects, 0 did-not-finish runs, 0 errors or unexpected disconnects in the pooler log (3,568 log lines, all `LOG`), at most 2 server connections, 0 mid-run server-connection closes, PostgreSQL's commit counter inside the bounds the client counted (results delivered 3,847,765 <= commits 3,861,816 <= statements sent 3,871,634 + 10).
8. **The machine check failed, so the floors were measured again, as FS-05c did.** Loaded round trip d4 4.67 ms against FS-05c's 4.95 (5.7%, limit 5%); fast-only closed-loop throughput 10% to 46% above FS-05c's in 6 of 10 rows (this container is faster; the kernel build differs: `6.18.44-fc-v3140` against `-v2836`). New floors (plan `null`, 300 runs): throughput 8%, p99.9 77%, slow p99 22%, cpu 10% (FS-05c: 9%, 141%, 16%, 16%).
9. **Correctness:** all 736 runs finished (machine check 30, null 300, s2 300, correctness pass 4, s3 90, s3q 12): 0 delivery defects, 0 did-not-finish runs, 0 retries; 30 open-loop runs overloaded (all `control`, right-censored, counted as finished). Error-injection pass for the floor config (1% `1/0`; loopback and 19.64 ms, standalone and pipeline of 8): 131,428 statements, 1,534 injected errors, each delivered to its own caller.

## Outcomes, named before any recorded run

Frozen in `protocol.json` (version 2) with `rules.json` (version 4: FS-05c's rule, the four floors measured again); hashes and times in `results/freeze.json` (first freeze `results/freeze-1.json`, before the machine check), checked by the runner before every plan and by `scripts/verdict.ts` after (`results/run-times.json`).

| outcome | definition | result |
| --- | --- | --- |
| (a) default candidate confirmed | within noise of the best in all 15 direct units, no pooler-line miss, FS-05b pooler checks clean | no: 2 direct units outside noise |
| (b) acceptable default | no new direct miss against `rtt-aware:256` (a new miss: a unit and metric outside noise for the candidate and inside for `rtt-aware:256`), no pooler-line miss, pooler checks clean | **yes** (this machine's floors) |
| (c) | a new direct miss, or a pooler-line miss, or a failed pooler check | under FS-05c's floors only (finding 3) |

The pooler line, also frozen first: in an open-loop unit behind PgBouncer (cell `loop`, `loopT`, `d20`; load 0.5 or 0.8 of the plan's T*) a median p99.9 over its 5 runs above 400 ms is a miss, whatever the rule's p99.9 floor. The whole verdict, including the rule applied to the two configs behind PgBouncer and the sensitivity to the floors, is `results/verdict.md`, `results/sensitivity.md`.

## What ran

| step | what | runs | where |
| --- | --- | --- | --- |
| 0 | the copied rule on FS-05c's own s2 rows (`rules-fs05c.json`; FS-05c's published verdict reproduced: `D*` `fixed:256` in 9 of 15, 14/6/11/4/3/3/13 units outside noise) and the toy tests, including `outcome()` | - | `scripts/regress.ts`, `scripts/toy-test.ts` |
| 0 | freeze 1: `rules.json` byte for byte FS-05c's (`cmp`), `protocol.json` version 1 | - | `results/freeze-1.json`, `results/protocol-1.json` |
| 1 | machine check: loaded round trips, then `rtt-aware:256` and `fixed:256` closed loop on the five cells, 3 runs (failed) | 30 | label `mc`, `results/machine-check.md` |
| 1 | null comparison (as FS-05c): `rtt-aware` and `fixed:128`, each twice, 5 runs per point | 300 | labels `null-a`, `null-b`, `results/null-floors.json` |
| 1 | freeze 2: `rules.json` version 4, `protocol.json` version 2 | - | `results/freeze.json` |
| 2 | direct cells on PostgreSQL 19.0, sharing on: `rtt-aware:256:floor16`, `rtt-aware:256`, `fixed:256`, `control`; closed loop at 2048 callers, open loop at 0.5 and 0.8 of T*, 5 runs per point, interleaved | 300 | label `s2` |
| 2 | error-injection pass, floor config, loopback and 19.64 ms, standalone and pipeline of 8 | 4 | label `correct`, `results/correctness.json` |
| 3 | PgBouncer 1.26.1, transaction mode, pool 2: both pooler configs; `loop` (no proxy), `loopT` (zero-delay proxy, depth trace), `d20` (19.64 ms proxy, depth trace); closed loop and open loop at 0.5 and 0.8 of the plan's T* | 90 | label `s3`, `results/pooler.md`, `results/trace-summary.md` |
| 3 | count check against PostgreSQL's commit counter: closed loop, `loopT` and `d20`, 3 runs (FS-05b's frozen pooler check) | 12 | label `s3q` |

`results/runs.jsonl` has one terse row per run (field names on its first line); raw lines and traces are in the ignored `work/`. The committed results are under 1 MB. Every plan ran one cell per step under a 15-minute cap; no step reached it. Plan `s2` started at 23:47 UTC on 2026-12-18 and ended after midnight UTC, on the same container without interruption; the two references ran in it, interleaved with the candidate.

## Method

- **The rule is FS-05c's** (`rules.json` version 4 = FS-05c's version 3 with its four floors measured again; `rules-fs05c.json` is FS-05c's own, byte for byte, sha256 `99b0efb4580f89ac2600e791f8e1a6293ad50304634ef0f90ecfe1e913eb1423`; `rules.json` sha256 `d6a457eb7915341f7f3e2b562c33eefbcf758dbe6e1d9716b846c3b909b019ef`). Units, 8 connections, closed loop at 2048 callers, open loop at 0.5 and 0.8 of the cell's T*, 5 runs per point, the four metrics, range of 5 as noise plus the floor, validity, "did not finish", the simplicity order and the pooler checks are unchanged. The best of a unit is the best median over the usable configs of the run (`control`, `fixed:256`, `rtt-aware:256`, `rtt-aware:256:floor16`).
- **The floor:** `rtt-aware:256:floor16` is `rtt-aware` with DMAX 256 and limit = clamp(ceil(rtt / svc) + 1, 16, 256); the floor also applies before the estimates exist (the limit then is 16, `rtt-aware`'s INIT being 2). The option is the `MINCAP` of FS-05c's post hoc `rtt-aware:128:min16`, renamed (`scripts/policy/{index,rtt-aware}.ts`); `rtt-aware` with no option is unchanged.
- **New in the verdict:** `scripts/verdict.ts` adds `poolerLine()` and `outcome()` (the definitions of `protocol.json`, tested by hand-made rows in `scripts/regress.ts`), and the direct evaluation under FS-05c's floors next to the primary one. `evaluate()` and `within()` are FS-05c's.
- **Starved connection:** from the proxy's 20 ms trace (`scripts/pooler/trace.ts`): per connection, the longest stretch with statements waiting (Syncs seen minus `ReadyForQuery` delivered above 0) and no `ReadyForQuery` delivered; the statements it holds are that depth over the stretch (median and maximum). The cell `loop` has no proxy; only the pooler's own longest wait is available there.
- PostgreSQL 19.0 by the digest FS-05 pinned, PgBouncer 1.26.1 built from the tarball with sha256 `00886a29...3f42d9` (checked here before the build); load generator on core 0, delay proxy and PgBouncer on core 1, PostgreSQL on cores 2 and 3. Delays are FS-05b's (1.51 ms and 8.73 ms one way; `rtt-probe` not run). This machine: `results/machine.json`.

## Deviations and defects

1. **The floors were measured again** (finding 8), after the first freeze and before any plan s2 or s3 run. FS-05c's floors are not used for the verdict; the verdict under them is reported next to it (finding 3, `results/verdict.md` last section, `s2-F5c`). The p99.9 floor is smaller now (77% against 141%), which is what turns the reference's loopback-with-sleepers p99.9 (+83.8%) into a miss. Measured by `rtt-aware` and `fixed:128` as in FS-05c, not by the floor config.
2. **`control` was added to plan s2** (`protocol.json` configs.s2Why): the best of a unit is taken over the run's configs, and `control` is the best of `loop|m2-sleep50-1` open 0.5 and 0.8, where a floor's cost shows. `latency-aware`, `aimd`, `fixed:16/64/128`, `rtt-aware` (128) and `rtt-aware:512` were not run, so a best that one of them held in FS-05c is not in the reference here; `D*` is `fixed:256` by construction and T* of a cell comes from these four configs, so the open rates differ from FS-05c's (e.g. `d20|m0-fast` 37.1k and 59.3k statements/s).
3. **Plan `s3q` and `correct` ran, as FS-05b's pooler checks and FS-05c's error pass require**, although the brief names the error pass only. `s3q` is 12 short count-check runs.
4. **The 5% round-trip test failed on d4 (5.7%)** and the throughput test failed on 6 of 10 rows; both are in `results/machine-check.md`. The delays of the proxies were not changed (still FS-05b's one-way delays); the loaded round trips of this machine are in `results/rtt.json`.
5. **The toy and regression tests were adapted.** `scripts/regress.ts` now runs the copied rule on FS-05c's rows (FS-05b's data and `rules-fs05b.json` are not in this folder); its old check "a copy of `fixed:256` is outcome b" was FS-05b-data-specific and reads outcome c on FS-05c's rows (stated in the check); `outcome()` has its own toy checks.
6. **Inherited instrument defect, unchanged:** the proxy CPU figure is diluted (`scripts/real/delayproxy.ts` divides by wall time since start), so the "proxy-bound" validity check cannot fire (FS-05c deviation 7).
7. **Infrastructure:** `dockerd` was started by hand; Docker Hub and the PostgreSQL image pull worked first time. No run was affected.

## Not verified here

| what | why | exact command to extend it |
| --- | --- | --- |
| a floor other than 16 (4, 8, 32), or a floor that rises with the pool queue, in the loopback-with-sleepers cell | one floor was run, as briefed; the cost in finding 2 might shrink with a smaller one | add `rtt-aware:256:floor8` to `S2_CONFIGS` (`scripts/real/driver.ts`) and run `scripts/real/run-plan.sh s2 'loop\|m2-sleep50-1'` under a new protocol |
| why the floor costs p99.9 next to sleepers | no depth trace in the direct plan | trace the client (`probe()`) in plan s2 for that cell |
| the floor's two slow runs behind PgBouncer (finding 5) | one run each, no repeat (run counts as briefed) | `scripts/real/run-plan.sh s3 'loopT\|m0-fast'` with more runs per point under a new protocol |
| the floor at other pool sizes, other poolers, session mode | outside the brief | `POOL_SIZE` in `scripts/pooler/pgbouncer-up.sh` |
| closed-loop starvation behind a pooler (finding 6) | the floor does not address it; only a smaller depth limit was ever shown to (FS-05b: `fixed:16`) | a depth limit below 256 under the same load, new protocol |
| the p99.9 floor's width | measured with `rtt-aware` and `fixed:128`, not with the floor config; 5 runs per point | `bun scripts/floors.ts` with the floor config in plan `null` |
| anything about ADR 034 (transaction-state outcomes) or TLS | statement-level correctness only; plaintext | as FS-05b |
| other hardware, other PostgreSQL versions | one 4 vCPU container (`results/machine.json`), faster than FS-05c's on fast-only statements | rerun `run-all.sh` elsewhere |

## Proposed decision

Findings only; decides nothing. No ADR number is reserved.

| for | what the evidence says | evidence |
| --- | --- | --- |
| ADR 018, sharing on: default policy and DMAX | `rtt-aware:256:floor16` is outcome (b): no direct miss beyond `rtt-aware:256`'s two, and no pooler-line miss. If it is made the default, its misses are: closed-loop throughput at 4.89 ms (about 12% below `fixed:256`, run ranges overlapping) and, at loopback next to sleepers, p99.9 (+208% against `control`, +67% against `rtt-aware:256` at 0.5) and slow p99 (+49% at 0.5, +19.8% at 0.8). Under FS-05c's floors the loopback-with-sleepers cost is a miss in two more places (outcome c); say which floors the ADR relies on. DMAX 256 stays untested above (FS-05c). | `results/verdict.md`, `results/tables.md`, `results/sensitivity.md` |
| ADR 018, floor | A floor of 16 keeps the p99.9 under 400 ms in the median of every pooler unit where `rtt-aware:256` fails it in three; 2 of 30 floor runs still exceeded it. A default without the floor carries the collapse behind PgBouncer. Its direct cost is concentrated in loopback with sleeper statements. | `results/verdict.md` (pooler line), `results/trace-summary.md` |
| ADR 018, deep pipelines behind a pooler | Unchanged by the floor: one connection waits 2.0 to 4.0 s holding 256 statements in every closed-loop `loopT` run, and the pooler's longest client wait is 3.8 to 4.0 s at loopback. The default needs a bound on depth behind a pooler (or the ADR accepts this), not a floor. | `results/pooler.md`, `results/trace-summary.md` |
| ADR 019 (no multiplexing, rejected) | Nothing new: every cell here has sharing on. | - |
| ADR 024 (no auto-batching across a tick) | Nothing here bears on it. | - |
| ADR 034 | Condition unchanged: only statement-level outcomes are checked (error pass: 1,534 injected errors, 0 defects). | `results/correctness.json` |
| the rule for later studies | The machine test was needed again (the floors moved: p99.9 141% to 77%, slow p99 16% to 22%); keep it. Judge p99.9 behind a pooler on the absolute line and report the worst run next to the median: the median passes where 2 runs of 30 do not. Decide which floors an outcome rests on before reading it: b and c differ only by them. | `results/machine-check.md`, `results/null-floors.json`, `results/verdict.md` |

## Reproduce

Everything below `bun scripts/verdict.ts` in `run-all.sh` runs from the committed `results/runs.jsonl` alone:

```bash
cd research/fs-05d
bun scripts/verdict.ts && bun scripts/tables.ts && bun scripts/sensitivity.ts && bun scripts/summary.ts
bun scripts/toy-test.ts && bun scripts/regress.ts
bun scripts/floors.ts
bun scripts/machine-check.ts
bunx tsc -p tsconfig.json --noEmit
```

`scripts/verdict.ts` also needs `results/freeze.json` and `rules.json`, `protocol.json` as frozen. `scripts/pooler/report.ts` and `scripts/pooler/trace.ts` need the ignored `work/` and are not re-runnable from the repository alone (their outputs are committed). The measured runs need `bun`, Docker, 4 vCPUs and `taskset`; `run-all.sh` lists them in order. No file here estimates a duration.

## Code

Copied from `research/fs-05c` at the base commit, no cross-folder import.

- **Unchanged (byte for byte):** `scripts/core/{pool,rng,stats,workload}.ts`, `scripts/policy/{aimd,control,fixed,latency-aware,types}.ts`, `scripts/real/{conn,delayproxy,rtt-loaded,rtt-probe,run-real,selfcheck}.ts`, `scripts/real/run-plan.sh`, `scripts/real/pg-up.sh`, `scripts/real/lib/{client,scram,wire}.ts`, `scripts/pooler/{pgbouncer-up.sh,pgbouncer.Dockerfile,qcount.sh,watch.ts}`, `scripts/{floors,freeze,results,sensitivity,simplest,summary,toy-test}.ts`, `tsconfig.json`, `.gitignore`.
- **Changed:** `scripts/policy/{index,rtt-aware}.ts` (`rtt-aware:<DMAX>[:floor<N>]`), `scripts/real/driver.ts` (configs of plans `mc`, `s2`, `s3`, `s3q`, `correct`; plan `s3x` removed), `scripts/verdict.ts` (pooler line, outcomes, FS-05c-floors comparison, no variant selection), `scripts/regress.ts`, `scripts/machine-check.ts` (references are FS-05c's), `scripts/pooler/{report,trace}.ts` (plan `s3x` removed; starved connection in `trace.ts`), `scripts/{export-runs,tables}.ts` (plan lists), `rules.json`, `protocol.json`, `run-all.sh`.
- **New:** `rules-fs05c.json`, and in `results/` the FS-05c extracts it compares with (`fs05c-s2-runs.jsonl`, `fs05c-rtt.json`).
- **Dropped:** `scripts/depth.ts`, `scripts/pooler/s3x.ts`, `rules-fs05b.json`.
