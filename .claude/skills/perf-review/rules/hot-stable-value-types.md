# Stable value types per variable

**Category:** Investigate

**Evidence:** None from this repository yet. Filed Investigate: report it as a question to measure, never as a defect.

## Bad

```ts
let size = 0; ... size = "unknown"; // number sometimes, string other times
```

## Good

```ts
let size = 0; let sizeKnown = false;
```

## How to measure

As for stable object shapes; do not change a type for speed without the paired result.

## Source

<https://v8.dev/blog/elements-kinds>
