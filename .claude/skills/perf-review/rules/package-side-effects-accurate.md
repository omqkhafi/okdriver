# `sideEffects` in package.json is accurate

**Category:** Investigate

**Evidence:** None from this repository yet. Filed Investigate: report it as a question to measure, never as a defect.

## Bad

```json
{ "sideEffects": false }
```
while a file registers a codec at import time: a bundler may drop it.

## Good

```json
{ "sideEffects": ["./dist/register.js"] }
```
or remove the import-time effect (see imports-no-top-level-io).

## How to measure

Bundle a consumer that imports one export with a bundler that honours the field and check that the module count shrinks and nothing breaks.

## Source

<https://webpack.js.org/guides/tree-shaking/>
