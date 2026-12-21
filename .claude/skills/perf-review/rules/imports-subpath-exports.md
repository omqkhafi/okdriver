# Subpath exports for separable features

**Category:** Investigate

**Evidence:** None from this repository yet. Filed Investigate: report it as a question to measure, never as a defect.

## Bad

```json
{ "exports": "." }
```
One entry holds every engine, so a SQLite user loads PostgreSQL code.

## Good

```json
{ "exports": { "./postgres": "./dist/postgres.js", "./sqlite": "./dist/sqlite.js" } }
```

## How to measure

Module count and bytes per public export (PERF.md tracked numbers), one entry at a time.

## Source

<https://nodejs.org/api/packages.html#subpath-exports>
