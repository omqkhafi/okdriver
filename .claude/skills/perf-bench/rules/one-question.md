# One question per session

**Category:** Recommended

**Evidence:** Owner brief; the FS studies each answer one question (`research/fs-*/README.md`).

## Bad

A run that measures connect, query, decode and pool at once, then reads a story out of it.

## Good

Write the question first ("does codec X decode a 1 KB text column faster than `TextDecoder`?"). Measure only what answers it.

## How to measure

The PR names the question in its first line and every number answers it.

## Source

<https://github.com/evanwashere/mitata>
