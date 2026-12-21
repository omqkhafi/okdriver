# Buffer pooling (not universal)

**Category:** Investigate

**Evidence:** None from this repository yet. Filed Investigate: report it as a question to measure, never as a defect. Applies only inside a listed hot path with a measured difference.

## Bad

A pool of `Uint8Array` added "to reduce garbage" with lifetime bugs and no number.

## Good

Allocate per call. Add a pool only where a profile shows allocation as the cost, and test reuse for aliasing.

## How to measure

Allocated bytes per call and a paired timing, before and after.

## Source

<https://bun.sh/docs/project/benchmarking>
