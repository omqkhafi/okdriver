# Performance standards

Measure selectively, optimize deliberately, keep code simple. Readability is a requirement, not a price for small gains.

## Block and report

- **Contracts block a merge:** correctness, the ADR 056 type budget, package validity, size caps.
- **PS-STD-01. Timing never blocks.** Timing results are report-only. Timing and the tracked numbers below go to the GitHub job summary of the `perf-report` job in `ci.yml`. The job never fails on a number, has `contents: read` only, and writes no PR comment. A session puts the important performance numbers in the PR body.

## Skills

Both live in `.claude/skills/` and are subordinate to AGENTS.md.

- `perf-review`: reads this file first, reports a table (file, rule, category, how to measure, fix now or follow-up) for a diff, never blocks and never rewrites.
- `perf-bench`: how to measure one question, with a paired method and exact numbers beside timing.

## Hot paths

None approved yet: `src/` holds stubs. Starting candidates, not approved: protocol operations, codecs, connection management, round trips.

A file enters the list below only with a profile, a workload or a documented design reason, cited in the row. `perf-review` treats only listed files as hot.

| File | Why it is hot | Evidence |
| --- | --- | --- |
| none yet | | |

## Tracked numbers (report-only)

Exact: round trips per operation, bytes per operation, package (tarball) size, bundle module count and size per public export, new runtime dependencies. `perf-report` prints tarball size and runtime dependencies today; the rest arrive with the code that has them.

## Flag thresholds

A flag is a line in the report, never a failed check.

- Bytes or tarball growth over 256 B and over 2%.
- Module count up 3 or more and over 5%.
- Any new runtime dependency.
- Round trips per operation: any increase.
- Hot-path timing beyond 3 times the suite's measured noise; 5% until the noise is measured.

Shrinking numbers are reported, never flagged.

## Path to suite

| Path | Suite | Command |
| --- | --- | --- |
| to fill with the first code | | |

## Noise per suite

| Suite | Measured noise | Run |
| --- | --- | --- |
| to fill with the first suite | | |
