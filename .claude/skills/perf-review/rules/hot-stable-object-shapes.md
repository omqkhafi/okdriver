# Stable object shapes

**Category:** Investigate

**Evidence:** None from this repository yet. Filed Investigate: report it as a question to measure, never as a defect.

## Bad

```ts
const r: Row = {}; r.id = 1; if (x) r.name = n; // shape depends on a branch
```

## Good

```ts
const r: Row = { id: 1, name: x ? n : null }; // one shape, always
```

## How to measure

Only on a listed hot path: a mitata pair with realistic inputs, base against change, plus `bun --cpu-prof-md` if the difference is unexplained.

## Source

<https://v8.dev/docs/hidden-classes>
