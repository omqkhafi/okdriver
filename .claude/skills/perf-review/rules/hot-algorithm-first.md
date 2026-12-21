# Fix the algorithm before the constant

**Category:** Investigate

**Evidence:** None from this repository yet. Filed Investigate: report it as a question to measure, never as a defect.

## Bad

```ts
for (const col of cols) {
  const meta = metas.find((m) => m.name === col); // O(n*m) per row
}
```

## Good

```ts
const byName = new Map(metas.map((m) => [m.name, m])); // once per result set
for (const col of cols) { const meta = byName.get(col); }
```

## How to measure

Two inputs of different size; the cost should scale with the size the new code claims. Then one paired comparison (perf-bench).

## Source

<https://bun.sh/docs/project/benchmarking>
