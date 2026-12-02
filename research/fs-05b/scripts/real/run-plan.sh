#!/usr/bin/env bash
# Runs a plan under the pinned core map (load generator on core 0, delay proxy on core 1, Postgres on cores 2-3) and restarts the driver
# after a watchdog exit (code 3): stray proxies are killed, finished runs are skipped. Usage: scripts/real/run-plan.sh <plan> [cellFilter]
set -uo pipefail
cd "$(dirname "$0")/../.."
for i in $(seq 1 30); do
  pkill -f delayproxy.ts >/dev/null 2>&1 || true; sleep 1
  taskset -c 0 bun scripts/real/driver.ts "$@" && exit 0
  echo "driver exited with $? (restart $i)"
done
exit 1
