# Banning try/catch in hot paths (not universal)

**Category:** Investigate

**Evidence:** None from this repository yet. Filed Investigate: report it as a question to measure, never as a defect. Applies only inside a listed hot path with a measured difference.

## Bad

Removing error handling from a hot path because "try/catch is slow".

## Good

Keep correct error handling. Inside a measured hot path, move the `try` out of the innermost loop only if the paired result shows a gain.

## How to measure

Paired mitata comparison with the error path not taken, and a test for the error path.

## Source

<https://github.com/evanwashere/mitata>
