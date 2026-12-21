# No N+1 statements

**Category:** Avoid

**Evidence:** Owner brief of the PERF.md change (no local measurement yet). Re-check when the first measurement exists. Round trips per operation are a tracked number in PERF.md.

## Bad

```ts
const users = await db.query("select id from users");
for (const u of users) await db.query("select * from orders where user_id = $1", [u.id]);
```

## Good

```ts
const orders = await db.query("select * from orders where user_id = any($1)", [ids]);
```

## How to measure

Count round trips for N = 1 and N = 100 from a trace. The count must not grow with N.

## Source

<https://www.postgresql.org/docs/current/protocol-flow.html>
