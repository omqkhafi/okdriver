---
name: perf-bench
description: Measure the performance of an OKDriver change. Use when a PR makes a performance claim, or asks "is this faster", "how much does this allocate", "how many round trips". One question per session.
---

# perf-bench

Measure selectively, optimize deliberately, keep code simple. A timing never blocks a merge; a PR with a performance claim carries a reproducible run (constitution principle 2). AGENTS.md, the constitution and accepted ADRs beat this skill.

## Steps

1. Read [PERF.md](../../../PERF.md): hot paths, tracked exact numbers, flag thresholds, noise per suite.
2. Write the one question. Measure only what answers it.
3. Take the exact numbers first (bytes, module count, round trips). They need no repeat.
4. Absolute numbers on a representative workload, then a platform baseline: raw `Bun.SQL` or a raw socket call for drivers, `TextDecoder` for codecs.
5. For a change, run base and change on the same machine in paired, interleaved rounds. Report medians, spread and the confidence interval of the difference (the FS-01b method).
6. Put the important numbers, the command that reproduces them, and what was skipped and why in the PR body.

Every command uses `bun` or `bunx`. Add `mitata` as a devDependency only in a PR with a file that imports it. If a run passes 15 minutes, stop and note it in the PR.

## Rules
- [One question per session](rules/one-question.md): Recommended
- [Stop and note when a run passes 15 minutes](rules/time-cap.md): Recommended
- [Absolute numbers on a representative workload first](rules/absolute-first.md): Recommended
- [Then a platform baseline](rules/platform-baseline.md): Recommended
- [mitata with do_not_optimize, warmup and JSON output](rules/mitata-setup.md): Recommended
- [Base and change: same machine, paired interleaved rounds](rules/paired-interleaved-rounds.md): Recommended
- [Exact numbers beside timing](rules/exact-numbers-beside-timing.md): Recommended
- [`bun:jsc` heapSize caveats](rules/heapsize-caveats.md): Investigate
- [Deep tools only on demand](rules/deep-tools-on-demand.md): Investigate
- [Never assert a timing in a test](rules/never-assert-timing.md): Avoid
- [Say what was skipped and why](rules/say-what-was-skipped.md): Recommended

## Adding a rule

Same entry rule as perf-review: evidence from this repository, otherwise Investigate only. Change the skill only through a reviewed PR.
