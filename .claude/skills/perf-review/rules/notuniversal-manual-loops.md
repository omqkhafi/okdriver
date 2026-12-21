# Manual loops over array methods (not universal)

**Category:** Investigate

**Evidence:** None from this repository yet. Filed Investigate: report it as a question to measure, never as a defect. Applies only inside a listed hot path with a measured difference.

## Bad

A `for (let i...)` loop everywhere for "speed".

## Good

`for...of` and array methods by default. A manual loop only inside a measured hot path, with the number in the PR.

## How to measure

Paired mitata comparison with a realistic input size.

## Source

<https://github.com/evanwashere/mitata>
