#!/usr/bin/env bash
# Every recorded run, in order, one at a time (timing). Usage: bash scripts/run-all.sh   (from anywhere)
# The rules (rules.json) and the toy come first; the formulations in api/ must not change after this starts.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p results/cells results/trace work
bun scripts/toy.ts
bun scripts/calibrate.ts
bun scripts/record-compiler.ts
for cell in "baseline 500" "baseline 1000" "A 500" "A 1000" "B 500" "B 1000" "C 500" "C 1000"; do bun scripts/run-cell.ts $cell; done
bun scripts/run-plants.ts
bun scripts/apply-rules.ts
bun scripts/run-supp.ts
bun scripts/prefix.ts A 500 1000
bun scripts/prefix.ts B 500 1000
for d in "baseline 500" "A 500" "A 1000" "B 500" "B 1000" "C 500" "C 1000"; do bun scripts/dominators.ts $d > /dev/null; done
bun scripts/differential.ts
bun scripts/report.ts --readme
