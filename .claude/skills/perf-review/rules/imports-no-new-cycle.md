# No new circular import

**Category:** Investigate

**Evidence:** None from this repository yet. Filed Investigate: report it as a question to measure, never as a defect.

## Bad

```ts
// a.ts imports b.ts, b.ts imports a.ts
```

## Good

```ts
// move the shared piece to c.ts; a.ts and b.ts both import c.ts
```

## How to measure

Build the entry's metafile graph and look for a back edge; report the cycle and the modules in it.

## Source

<https://bun.sh/docs/bundler>
