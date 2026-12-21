# Deep tools only on demand

**Category:** Investigate

**Evidence:** None from this repository yet. Filed Investigate: report it as a question to measure, never as a defect.

## Bad

Taking a CPU profile and a heap snapshot for every change.

## Good

When a paired result is unexplained: `bun --cpu-prof-md script.ts` for time, heap snapshots or `heapStats()` for memory. Attach the finding, not the dump.

## How to measure

The profile names the function; a follow-up paired run confirms the fix.

## Source

<https://bun.sh/docs/project/benchmarking>
