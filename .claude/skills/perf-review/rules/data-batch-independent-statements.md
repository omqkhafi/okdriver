# Batch or pipeline independent statements

**Category:** Investigate

**Evidence:** ADR 018 and ADR 058 set the pipelining policy; the rule applies it to a call site and is Investigate until a count for that call site exists.

## Bad

```ts
await db.query("insert into a ...");
await db.query("insert into b ..."); // waits for the first reply for no reason
```

## Good

```ts
await Promise.all([db.query("insert into a ..."), db.query("insert into b ...")]); // pipelined on one connection
```

## How to measure

Round trips per operation, exact, before and after.

## Source

<https://www.postgresql.org/docs/current/protocol-flow.html#PROTOCOL-FLOW-PIPELINING>
