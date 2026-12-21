# Per-call allocation is measured, not guessed

**Category:** Investigate

**Evidence:** None from this repository yet. Filed Investigate: report it as a question to measure, never as a defect.

## Bad

A comment says "avoid allocating here" and the code gets harder to read, with no number.

## Good

The PR shows allocated bytes per call before and after, and the simpler code stays if the difference is within noise.

## How to measure

`heapSize()` from `bun:jsc` around N calls after `Bun.gc(true)`; see the perf-bench rule on heapSize caveats. Report bytes per call.

## Source

<https://bun.sh/docs/project/benchmarking>
