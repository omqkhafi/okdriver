# Avoiding closures (not universal)

**Category:** Investigate

**Evidence:** None from this repository yet. Filed Investigate: report it as a question to measure, never as a defect. Applies only inside a listed hot path with a measured difference.

## Bad

Rewriting readable callbacks into hand-threaded state everywhere.

## Good

Keep the closure. Inside a measured hot path, try a plain function and keep it only if the paired result beats the noise.

## How to measure

Paired mitata comparison on the hot path with a realistic workload.

## Source

<https://github.com/evanwashere/mitata>
