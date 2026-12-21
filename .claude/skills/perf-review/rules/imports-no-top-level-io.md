# No top-level I/O or work at import time

**Category:** Investigate

**Evidence:** None from this repository yet. Filed Investigate: report it as a question to measure, never as a defect.

## Bad

```ts
const config = JSON.parse(readFileSync("./config.json", "utf8")); // runs on import
const table = buildCodecTable(); // eager work nobody asked for
```

## Good

```ts
let table: CodecTable | undefined;
export const codecs = () => (table ??= buildCodecTable());
```

## How to measure

Import time of the entry in a fresh process, `bun -e 'await import("./entry.ts")'` under mitata or `performance.now()`, median of paired rounds.

## Source

<https://nodejs.org/api/esm.html#modules-ecmascript-modules>
