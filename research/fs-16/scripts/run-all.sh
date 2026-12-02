#!/usr/bin/env bash
# Every recorded run, in order, one at a time (timing). Usage: bash scripts/run-all.sh   (from anywhere)
# The beta compiler is installed first, outside the repo's package.json: see README "Reproduce".
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p results/cells results/trace work
bun scripts/toy.ts
bun scripts/calibrate.ts
bun scripts/record-compiler.ts
for cell in "generated 500" "generated 1000" "inferred 500" "inferred 1000"; do bun scripts/run-cell.ts $cell; done
bun scripts/run-plants.ts
bun scripts/apply-rules.ts
bun scripts/run-supp.ts sweep
bun scripts/run-supp.ts naive
bun scripts/run-supp.ts remap
bun scripts/run-supp.ts beta "$PWD/work/ts-beta/node_modules/@typescript/typescript-linux-x64/lib/tsc"
