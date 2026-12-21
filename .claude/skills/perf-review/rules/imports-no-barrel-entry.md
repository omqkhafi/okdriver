# No barrel file as an entry

**Category:** Investigate

**Evidence:** None from this repository yet. Filed Investigate: report it as a question to measure, never as a defect.

## Bad

```ts
// src/index.ts re-exports everything; every import pulls the whole graph
export * from "./platform/index.ts";
export * from "./engines/postgres/index.ts";
export * from "./engines/sqlite/index.ts";
```

## Good

```ts
// one small entry per public export (ADR 042, ADR 047); consumers import `okdriver/postgres`
export { connect } from "./connect.ts";
```

## How to measure

Bundle the entry with `Bun.build({ metafile: true })` (see `tests/architecture/bundle.ts`) and compare module count and bytes per public export before and after.

## Source

<https://nodejs.org/api/packages.html#subpath-exports>
