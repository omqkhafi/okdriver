# mitata with do_not_optimize, warmup and JSON output

**Category:** Recommended

**Evidence:** Owner brief.

## Bad

```ts
console.time("x"); for (let i = 0; i < 1e6; i++) decode(buf); console.timeEnd("x"); // result unused, may be optimized away
```

## Good

```ts
import { bench, do_not_optimize, run } from "mitata";
bench("decode 1 KB", () => do_not_optimize(decode(buf)));
const out = await run({ format: "json" }); // raw data out, warmup is done by mitata
```
Add `mitata` as a devDependency only in a PR that contains a file importing it.

## How to measure

Keep the JSON as the raw data of the run; the PR quotes numbers from it.

## Source

<https://github.com/evanwashere/mitata>
