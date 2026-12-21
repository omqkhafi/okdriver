# Stop and note when a run passes 15 minutes

**Category:** Recommended

**Evidence:** Owner brief.

## Bad

Letting a sweep run on and reporting whatever it ends with.

## Good

Wrap the run in `timeout 900 bun bench/x.ts`. If it stops, say so in the PR and what was left unmeasured.

## How to measure

Exit status 124 from `timeout` is reported as "stopped at the cap".

## Source

<https://www.gnu.org/software/coreutils/manual/html_node/timeout-invocation.html>
