#!/usr/bin/env bash
# The whole study in the order it was run. Needs: node 22 (the machine's), bun (to fetch runtimes and bundle the worker), clang 18 + wasm-ld
# for the kernel, taskset, 4 cores. Scratch installs go to the ignored work/ folder; no package.json is created in this folder.
set -euo pipefail
cd "$(dirname "$0")/.."
unset BUN_OPTIONS NODE_OPTIONS
mkdir -p work/rt results
if [ ! -x work/rt/node_modules/@oven/bun-linux-x64/bin/bun ]; then
  (cd work/rt && echo '{"name":"scratch","private":true}' > package.json && bun add node-linux-x64@24.23.0 node-linux-x64-alias@npm:node-linux-x64@26.14.0 @oven/bun-linux-x64@1.4.5)
fi
kernel/build.sh
sha256sum rules.json kernel/decode.wasm kernel/decode-planted.wasm > results/inputs.sha256
D="taskset -c 0 node scripts/drive.ts"
node scripts/rule-toy.ts > results/rule-toy.txt                       # the rule on invented numbers
for r in node22 node24 node26 bun workerd; do $D $r; done              # equality gate, calibration, interleaved series, per runtime
for r in node22 node24 node26 bun workerd; do taskset -c 0 node scripts/planted.ts $r; done    # planted fault: gate result and what the rule says with and without the gate
for r in node22 node24 node26 bun workerd; do $D $r --cells '^W1-' --out results/repeat.$r.json; done   # W1 again, later, as a reproducibility check
for r in node22 node24 node26 bun workerd; do $D $r --cells '^B-' --merge; done                          # B cells re-run after fixing the wasm copy candidates (see README)
for r in node22 node24 node26 bun workerd; do $D $r --cells '^W1X-' --out results/breakdown.$r.json; done   # where the time goes inside the accelerated path (report only)
scripts/startup-probe.sh                                                                                   # whether workerd allows Function at start-up
node scripts/builds-info.ts > results/builds.json
node scripts/rule.ts > results/verdict.json
node scripts/rule.ts repeat > results/verdict-repeat.json
node scripts/report.ts > results/tables.md
node scripts/build-readme.ts
bunx tsc -p tsconfig.json
