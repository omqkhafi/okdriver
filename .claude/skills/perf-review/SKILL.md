---
name: perf-review
description: Review a change for performance risk in OKDriver. Use when asked to review a diff or PR for performance, or before opening a PR that touches imports, package.json, hot paths, async code or data access. Reports; never blocks and never rewrites.
---

# perf-review

Measure selectively, optimize deliberately, keep code simple. Readability is a requirement. This skill reports; it never blocks a merge and never rewrites code.

AGENTS.md, the constitution and accepted ADRs beat this skill.

## Steps

1. Read [PERF.md](../../../PERF.md) first. Only files listed there under Hot paths count as hot. If none is listed, skip the hot-path section and say so.
2. Read the diff. Walk the sections below that apply. Skip a section that does not apply and say why in one line.
3. For each finding, open the rule file and use its category: Recommended, Investigate or Avoid. A rule with no local evidence is Investigate: it is a question to measure, not a defect.
4. Report one table:

| File | Rule | Category | How to measure | Fix now / follow-up |
| --- | --- | --- | --- | --- |

   "Fix now" only for a Recommended or Avoid finding that is cheap and clear. Everything else is "follow-up". Do not edit the code under review.
5. Put exact numbers (round trips, bytes, module count, new runtime dependency) in the report when the change moves them, with the PERF.md flag thresholds applied. Shrinking numbers are reported, never flagged.

## Sections

### Imports and module graph
- [No barrel file as an entry](rules/imports-no-barrel-entry.md): Investigate
- [Subpath exports for separable features](rules/imports-subpath-exports.md): Investigate
- [Load optional dependencies lazily](rules/imports-lazy-optional-deps.md): Investigate
- [No top-level I/O or work at import time](rules/imports-no-top-level-io.md): Investigate
- [Static import paths](rules/imports-static-import-paths.md): Recommended
- [No new circular import](rules/imports-no-new-cycle.md): Investigate
- [A new dependency is checked against e18e module-replacements](rules/imports-new-dependency.md): Recommended

### Package shape (only when package.json changes)
- [`sideEffects` in package.json is accurate](rules/package-side-effects-accurate.md): Investigate
- [Run publint](rules/package-publint.md): Investigate
- [Run attw](rules/package-attw.md): Investigate

### Hot paths (only files listed in PERF.md)
Everything here is Investigate unless measured.
- [Fix the algorithm before the constant](rules/hot-algorithm-first.md): Investigate
- [Stable object shapes](rules/hot-stable-object-shapes.md): Investigate
- [Stable value types per variable](rules/hot-stable-value-types.md): Investigate
- [Per-call allocation is measured, not guessed](rules/hot-measured-allocation.md): Investigate

### Async
- [Await independent work together](rules/async-parallel-independent-awaits.md): Investigate
- [No unbounded queue](rules/async-no-unbounded-queue.md): Avoid
- [No unbounded concurrency](rules/async-no-unbounded-concurrency.md): Avoid

### Data access
- [No N+1 statements](rules/data-no-n-plus-1.md): Avoid
- [No unbounded list result](rules/data-no-unbounded-list.md): Avoid
- [Batch or pipeline independent statements](rules/data-batch-independent-statements.md): Investigate
- [One pool per process](rules/data-one-pool-per-process.md): Investigate
- [Round trips are counted exactly](rules/data-count-round-trips.md): Recommended

### Not universal rules
At most Investigate, and only inside a measured hot path. Never report them elsewhere.
- [Avoiding closures](rules/notuniversal-avoid-closures.md)
- [Avoiding array chaining](rules/notuniversal-avoid-array-chaining.md)
- [Buffer pooling](rules/notuniversal-buffer-pooling.md)
- [Banning try/catch in hot paths](rules/notuniversal-no-try-catch.md)
- [Manual loops over array methods](rules/notuniversal-manual-loops.md)

## Adding a rule

A rule enters only with evidence from this repository: an `EV-` record, a study README, a failing check in `tests/`, or an accepted ADR. Without that it can be filed Investigate and nothing stronger. A rule file has: category, evidence, bad code, good code, how to measure, source link. Change the skill only through a reviewed PR (AGENTS.md).
