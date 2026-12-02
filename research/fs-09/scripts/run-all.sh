#!/usr/bin/env bash
# The whole study in the order it was run. Needs: node 22 (the machine's), bun (fetches runtimes, runs the PostgreSQL client and bundles the worker), docker (PostgreSQL 19.0 image
# from mirror.gcr.io/library, MySQL 8.4 is not used), taskset, stdbuf, 4 cores. Scratch (runtimes, generated modules, the worker bundle) goes to the ignored work/. No package.json is created here.
set -euo pipefail
cd "$(dirname "$0")/.."
unset BUN_OPTIONS NODE_OPTIONS
mkdir -p work/rt results
if [ ! -x work/rt/node_modules/@oven/bun-linux-x64/bin/bun ]; then
  (cd work/rt && echo '{"name":"scratch","private":true}' > package.json && bun add node-linux-x64@24.23.0 @oven/bun-linux-x64@1.4.5)
fi
bun scripts/capture.ts                                  # PostgreSQL 19.0 in Docker: text and binary DataRows of the same rows, OIDs, and the server's own reference values -> fixtures/pg19.json.gz
node scripts/emit-aot.ts                                # the AOT build step: one module per plan -> work/aot/, sizes and hashes -> results/aot-sources.json
node scripts/rule-toy.ts > results/rule-toy.txt         # the frozen rule on invented numbers
scripts/rule-toy-mutations.sh > results/rule-toy-mutations.txt || true
if [ ! -f results/rules.sha256 ]; then sha256sum rules.json > results/rules.sha256; date -u +%Y-%m-%dT%H:%M:%SZ > results/rules.frozen-at.txt; fi
sha256sum -c results/rules.sha256                       # refuses a changed rules.json
sha256sum fixtures/pg19.json.gz > results/inputs.sha256
for r in node24 bun workerd; do taskset -c 0 node scripts/drive.ts $r; done                                   # gate, calibration, interleaved series: main pass
for r in node24 bun workerd; do taskset -c 0 node scripts/planted.ts $r; done                                 # planted faults
for r in node24 bun workerd; do taskset -c 0 node scripts/alloc.ts $r; done                                   # allocations, with the instrument checks
for r in node24 bun workerd; do taskset -c 0 node scripts/drive.ts $r --no-onetime --out results/repeat.$r.json; done   # the whole matrix again: repeat pass
node scripts/builds-info.ts > results/builds.json
node scripts/rule.ts > results/verdict.json
node scripts/report.ts > results/tables.md && node scripts/build-readme.ts
bunx tsc -p tsconfig.json
