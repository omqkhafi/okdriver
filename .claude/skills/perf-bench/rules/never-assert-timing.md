# Never assert a timing in a test

**Category:** Avoid

**Evidence:** AGENTS.md: timing never blocks a merge; a timing assertion is flaky by construction.

## Bad

```ts
expect(elapsed).toBeLessThan(5); // ms
```

## Good

```ts
expect(roundTrips).toBe(1); // exact, deterministic
```

## How to measure

Tests assert exact counts and bytes only; timings go to the report.

## Source

<https://bun.sh/docs/test/writing>
