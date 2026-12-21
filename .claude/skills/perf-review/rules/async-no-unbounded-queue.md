# No unbounded queue

**Category:** Avoid

**Evidence:** ADR 058 decision 4 and EV-0018, EV-0019: behind PgBouncer the longest client wait was 218 ms at `fixed:16` against 3.3 s at `fixed:128`, and a queue that grows for the whole run was seen without a depth floor (EV-0017).

## Bad

```ts
const queue: Job[] = [];
export const submit = (j: Job) => void queue.push(j); // no limit, no signal to the caller
```

## Good

```ts
export const submit = (j: Job) => queue.length >= LIMIT ? Promise.reject(new QueueFull()) : enqueue(j);
```
The limit is a named constant with a reason, as ADR 058 does for depth.

## How to measure

Longest wait and maximum queue length under an open-loop load that exceeds capacity.

## Source

<https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop>
