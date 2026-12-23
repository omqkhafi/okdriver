# FS-01b: the FS-01 overhead ladder again, with paired runs

Research only. This folder holds a copy of the PostgreSQL part of FS-01, a paired harness, the frozen rule and the raw results. It changes no
OKDriver source, workflow or root tooling, and nothing under `research/fs-01/`. The only files outside it are `spec/evidence/EV-0090.json` and
`EV-0091.json`, the dated note under ADR 044 decision 2 and the `PS-STD-01` label in `PERF.md`. Spec area: none yet. Feature record: none (research).

Base: `origin/main` at `d39b747ad449599b5fcb40997cf6beef9a0b6a80`. Run date 2026-12-23 (UTC).

## Result

**Outcome (c)** of the rules hashed before the recorded runs (`rules.json`, `results/rules.sha256`): the method is **not conclusive on the whole
ladder**. **No candidate clears the overhead leg.**

The exact causes of (c):

1. **Node A/A failed in one cell.** Direct against direct, 64 callers, CPU: 0.981 [0.925, 1.038]. It contains 1.00, but its width is 0.113 and the
   gate is 0.10. By the rule every rung is therefore inconclusive on Node.
2. **The 64-caller scenario is too wide on both runtimes.** Every contract cell there has a CI width of 0.118 to 0.252. The gate is absolute
   (0.10 in ratio units) and these ratios are about 1.45 to 2.10, so the same relative noise gives a wider interval than near 1.00.

One Node cell with one caller is also too wide (rung 3, CPU: width 0.109).

What is conclusive:

- **Bun passes the null check** in all four cells (ratios 0.994 to 1.010, widths 0.032 to 0.041).
- **Bun, one caller: every rung is measurably over direct.** Full path: wall 1.146 [1.109, 1.177], CPU 1.345 [1.301, 1.380]. So each candidate rung
  is "measurable" on Bun and over both runtimes together.
- **No contract cell could have passed.** The lowest lower bound among all 32 contract cells is 1.076, above 1.05. This sentence was read after the
  run; it is not part of the frozen rule and changes no verdict.

## Ratios

M = measurable, w = inconclusive because the CI is wider than 0.10, ok / FAIL = the null check. The Node verdicts per cell are shown as the cell
rule gives them; the failed Node null check makes every Node rung inconclusive. Scenarios: 1 caller on 1 connection; 64 callers over 8 connections.

### Wall time: rung / direct, median of paired ratios [95% CI]

| comparison | Bun, 1 caller | Node, 1 caller | Bun, 64 over 8 | Node, 64 over 8 |
|---|---|---|---|---|
| A/A (null check) | 1.010 [0.988, 1.029] ok | 1.000 [0.983, 1.017] ok | 1.001 [0.985, 1.017] ok | 0.975 [0.939, 1.024] ok |
| 2 WireCore | 1.096 [1.076, 1.136] M | 1.152 [1.138, 1.182] M | 1.452 [1.347, 1.584] w | 1.688 [1.634, 1.783] w |
| 3 + Transport | 1.122 [1.104, 1.148] M | 1.128 [1.110, 1.173] M | 1.451 [1.345, 1.597] w | 1.637 [1.581, 1.699] w |
| 4 + coordinator, pool | 1.127 [1.107, 1.140] M | 1.199 [1.164, 1.217] M | 1.660 [1.548, 1.731] w | 1.848 [1.725, 1.938] w |
| 5 full path | 1.146 [1.109, 1.177] M | 1.224 [1.204, 1.255] M | 1.835 [1.755, 1.923] w | 1.930 [1.847, 2.029] w |

### CPU time: rung / direct, median of paired ratios [95% CI]

| comparison | Bun, 1 caller | Node, 1 caller | Bun, 64 over 8 | Node, 64 over 8 |
|---|---|---|---|---|
| A/A (null check) | 1.007 [0.991, 1.029] ok | 1.006 [0.969, 1.057] ok | 0.994 [0.978, 1.016] ok | 0.981 [0.925, 1.038] FAIL |
| 2 WireCore | 1.248 [1.230, 1.276] M | 1.376 [1.341, 1.433] M | 1.625 [1.509, 1.708] w | 1.740 [1.685, 1.856] w |
| 3 + Transport | 1.280 [1.244, 1.304] M | 1.355 [1.294, 1.403] w | 1.582 [1.498, 1.708] w | 1.722 [1.646, 1.788] w |
| 4 + coordinator, pool | 1.297 [1.256, 1.326] M | 1.470 [1.408, 1.501] M | 1.827 [1.764, 1.929] w | 2.014 [1.919, 2.109] w |
| 5 full path | 1.345 [1.301, 1.380] M | 1.504 [1.478, 1.561] M | 2.017 [1.938, 2.112] w | 2.102 [2.009, 2.214] w |

Absolute medians (microseconds per query, direct to full path): wall 63.3 to 71.9 (Bun) and 64.1 to 79.2 (Node) with one caller, 15.5 to 28.2 and
18.0 to 34.5 with 64; CPU 27.0 to 35.7 and 32.7 to 50.0 with one caller, 14.1 to 28.6 and 18.5 to 38.7 with 64. Each is the direct and rung median
of the A-against-full-path comparison. All cells: `results/tables.md`; raw pairs: `results/raw-bun.jsonl`, `results/raw-node.jsonl`.

## Proposed decision (for P2-T04, by a new ADR)

| candidate | rung | Bun | Node | clears the overhead leg | note |
|---|---|---|---|---|---|
| WireCore | 2 | measurable | inconclusive | **no** | wall 1.096, CPU 1.248 (Bun, 1 caller) |
| ExecutionCoordinator | 4 | measurable | inconclusive | **no** | wall 1.127, CPU 1.297; cumulative, see below |
| ConnectionPool | 4 | measurable | inconclusive | **no** | same rung as the coordinator |
| Engine descriptor + capability model | 5 | measurable | inconclusive | **no** | wall 1.146, CPU 1.345; cumulative |
| Error taxonomy + ErrorMapper | 5 | measurable | inconclusive | **no** | same rung |
| CodecRegistry | 5 | measurable | inconclusive | **no** | same rung |
| Session | 5 | measurable | inconclusive | **no** | same rung |

Transport (rung 3) is not a candidate (ADR 044 decision 1): wall 1.122, CPU 1.280.

**Read this before using the table.** The rungs are cumulative and each is compared with direct, as in FS-01. A "no" for the coordinator or the codec
registry says that the path **containing** it is measurably slower than direct, not that this contract is the cause. Most of the one-caller cost is
already present at rung 2 (WireCore). Differences between rung medians (Bun, one caller, wall: 1.096, 1.122, 1.127, 1.146) come from separate
comparisons, are not paired and have no interval. The coordinator and the codec registry were not measured on their own.

## Method

- **Ladder.** Copied from FS-01: (1) direct client, (2) `PgCore` on a raw socket, (3) plus Transport, (4) plus coordinator and pool, (5) `Client.query`.
  The copy drops the other engines, the embedded and service sessions, and the matching branches of `compose.ts`. Statement `SELECT $1::int8`.
  All five send byte-identical startup and statement bytes on both runtimes (`results/bytes.txt`). Each timed segment ends with a result check.
- **Pairs.** One process holds one comparison. A pair is a direct segment and a rung segment back to back, the first side alternating (ABBA). Each
  segment opens fresh connections, warms them up, forces a GC, then times. Segments: 3,000 queries (1 caller) and 10,000 (64 over 8).
- **Size.** 8 processes of 16 pairs for every comparison and runtime (128 pairs a cell), comparisons shuffled per round.
- **Estimate.** Median of the paired ratios; percentile bootstrap, processes then pairs, 10,000 resamples.
- **Rule.** Width above 0.10: inconclusive. Else upper bound at most 1.05: no measurable overhead; lower bound above 1.05: measurable. A rung is
  measurable if any of its cells is, and passes only if all pass.
- **Machine.** Bun 1.5.0 and Node 24.24.0, PostgreSQL 19.0 (`results/server.txt`), 4 vCPU Xeon 2.30 GHz VM, loopback on the host network, server on
  CPUs 2-3 (`fsync=off`), client on CPUs 0-1 (`results/env-*.json`).

### Differences from FS-01

- PostgreSQL 19.0, not 17. Statement logging is off (FS-01's `log_statement=all` adds server time to both sides, which lowers the wall ratio) and
  there is no Docker port proxy. FS-01's numbers are therefore not directly comparable.
- Node runs the TypeScript with `--experimental-transform-types`; FS-01 could not run on Node 22.

### Disclosures

- Before the rule was hashed, only direct-against-direct was timed, to choose segment length and pair count. The byte proof ran every rung without
  timing it. The rule, harness and hash were committed (`d4c8b19`) before the recorded runs.
- While the Bun run was going, its partial output was committed and pushed once, which put a short extra load on the machine.
- The brief's three outcomes do not name "no rung passes with a conclusive method". `rules.json` puts it under (b). It did not arise.

## Reproduction

From the repository root, with Docker (`sudo dockerd` if needed) and a Node 24 binary:

```bash
research/fs-01b/scripts/pg.sh up
bunx tsc -p research/fs-01b/tsconfig.json
bun test research/fs-01b
bun research/fs-01b/scripts/bytes-proof.ts
bun research/fs-01b/scripts/run.ts bun
bun research/fs-01b/scripts/run.ts node /path/to/node24
bun research/fs-01b/scripts/summarize.ts
research/fs-01b/scripts/pg.sh down
```

Each `run.ts` call overwrites the raw file of its runtime.

## Not verified

- One machine, one VM, loopback, one server version, one statement returning one row. No network latency: with a real round trip the wall ratio would
  be smaller and the CPU ratio is the part that stays. This was not measured.
- The cost of any single contract on its own (see "Proposed decision").
- Why the 64-caller ratios are so much higher than the one-caller ratios, and where the time goes. No profile was taken.
- The order effect: within a cell, the median ratio of pairs that ran direct first and of pairs that ran the rung first differ by up to 0.23 on
  contract rungs and 0.08 on A/A. ABBA balances it in the median; its cause was not studied.
- Repeatability: each runtime was run once. TLS, authentication, poolers, pipelining and ADR 058's shared scheduler are not on this path.

## Not done

- A rung-against-previous-rung pairing, which would give each contract its own paired cost.
- A width gate relative to the ratio, or more pairs in the 64-caller scenario, so that (c) can become (a) or (b). Either needs a new frozen rule
  and a new run; this one was not changed after the results.
- A profile of rung 2, where most of the one-caller cost appears.
