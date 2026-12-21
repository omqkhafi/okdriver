# Base and change: same machine, paired interleaved rounds

**Category:** Recommended

**Evidence:** Owner brief; the FS-01b method names the confidence interval of the difference (not yet in this repository).

## Bad

Run base for a while, then change for a while, on different days or machines.

## Good

Same machine, same process conditions. Rounds alternate base, change, base, change. Per round the difference is `change - base`. Report the median of each side, the spread, and a confidence interval of the paired differences (percentile bootstrap, 95%).

## How to measure

An interval that contains 0 means "no difference shown", and the PR says that.

## Source

<https://github.com/evanwashere/mitata>
