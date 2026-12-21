# Load optional dependencies lazily

**Category:** Investigate

**Evidence:** None from this repository yet. Filed Investigate: report it as a question to measure, never as a defect.

## Bad

```ts
import { gunzipSync } from "node:zlib"; // loaded on every start, used only when compression is on
```

## Good

```ts
const { gunzipSync } = await import("node:zlib"); // only on the compressed path, literal specifier
```

## How to measure

Time to first query on a cold process, and module count of the entry, with and without the feature. Report both.

## Source

<https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Operators/import>
