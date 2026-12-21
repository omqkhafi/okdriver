# Await independent work together

**Category:** Investigate

**Evidence:** None from this repository yet. Filed Investigate: report it as a question to measure, never as a defect.

## Bad

```ts
const a = await loadTypes();
const b = await loadSettings(); // does not depend on a
```

## Good

```ts
const [a, b] = await Promise.all([loadTypes(), loadSettings()]);
```
When both go to the same connection, check that they pipeline and do not just queue.

## How to measure

Round trips per operation (exact count from a trace) and wall time of the operation, paired.

## Source

<https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise/all>
