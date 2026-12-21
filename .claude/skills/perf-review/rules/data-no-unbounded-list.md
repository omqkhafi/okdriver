# No unbounded list result

**Category:** Avoid

**Evidence:** Owner brief of the PERF.md change (no local measurement yet). Re-check when the first measurement exists.

## Bad

```ts
const rows = await db.query("select * from events"); // all rows into memory
```

## Good

```ts
for await (const row of db.cursor("select * from events")) { ... } // bounded memory
```
or an explicit `limit` with a named maximum.

## How to measure

Peak memory at 1x and 100x the table size, reported as bytes.

## Source

<https://www.postgresql.org/docs/current/protocol-flow.html>
