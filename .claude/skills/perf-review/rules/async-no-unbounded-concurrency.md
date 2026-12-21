# No unbounded concurrency

**Category:** Avoid

**Evidence:** ADR 058 decision 4, EV-0018 and EV-0019 (a bounded depth shortens waits).

## Bad

```ts
await Promise.all(ids.map((id) => run(id))); // ids has no upper bound
```

## Good

```ts
for (let i = 0; i < ids.length; i += LIMIT) await Promise.all(ids.slice(i, i + LIMIT).map(run));
```

## How to measure

Peak in-flight count and memory at the largest input the API accepts.

## Source

<https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop>
