#!/usr/bin/env bash
# FS-17: everything after run-all.sh and run-sweep.sh, one after another (cost last, on a quiet machine), then the report scripts.
set -euo pipefail
cd "$(dirname "$0")/.."
bun scripts/environment.ts > /dev/null
bun scripts/probes.ts > work/probes.log 2>&1
bun scripts/retention.ts > work/retention.log 2>&1
bun scripts/cost.ts > work/cost.log 2>&1
bun scripts/report-sweep.ts > /dev/null
bun scripts/report-probes.ts > /dev/null
bun scripts/report-cost.ts > /dev/null
echo "rest done"
