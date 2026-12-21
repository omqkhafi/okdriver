# Static import paths

**Category:** Recommended

**Evidence:** `tests/architecture/check.ts` reports a computed `import()` because its edge cannot be checked (`tests/architecture/graph.test.ts`, "a computed import() is reported, not skipped"). A computed path also defeats bundling.

## Bad

```ts
const mod = await import(`./engines/${name}/index.ts`);
```

## Good

```ts
const mod = await import("./engines/postgres/index.ts"); // literal specifier, one per entry
```

Platform code has no engine-name branches (AGENTS.md); composition lives in per-engine entries (ADR 047), and each entry imports its engine statically.

## How to measure

`bun test tests/architecture` passes; the bundle graph of the entry lists every module it needs.

## Source

<https://bun.sh/docs/bundler>
