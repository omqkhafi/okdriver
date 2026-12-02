#!/usr/bin/env bash
# Every recorded run, in order, one at a time (timing). Usage: bash scripts/run-all.sh   (from research/fs-16)
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p results/cells results/trace work
bun scripts/toy.ts
bun scripts/calibrate.ts
for cell in "generated 500" "generated 1000" "inferred 500" "inferred 1000"; do bun scripts/run-cell.ts $cell; done
bun scripts/run-plants.ts
bun scripts/apply-rules.ts
bun scripts/run-supp.ts sweep
bun scripts/run-supp.ts naive
