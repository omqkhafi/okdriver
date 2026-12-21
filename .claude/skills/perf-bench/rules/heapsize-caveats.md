# `bun:jsc` heapSize caveats

**Category:** Investigate

**Evidence:** None from this repository yet. Filed Investigate: report it as a question to measure, never as a defect.

## Bad

```ts
import { heapSize } from "bun:jsc";
const before = heapSize(); work(); console.log(heapSize() - before); // no GC, no repeat
```

## Good

```ts
import { heapSize } from "bun:jsc";
Bun.gc(true); const before = heapSize();
for (let i = 0; i < N; i++) keep.push(work());
Bun.gc(true); const per = (heapSize() - before) / N;
```
It counts the JS heap, not buffers outside it. Say that in the report.

## How to measure

Run it three times; a spread larger than the difference means "not measured".

## Source

<https://bun.sh/docs/project/benchmarking>
