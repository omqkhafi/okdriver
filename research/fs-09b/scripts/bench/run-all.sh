#!/usr/bin/env bash
# Main pass of all runtimes, then the repeat pass in fresh processes. Stop the servers first (scripts/servers.sh down).
set -euo pipefail
cd "$(dirname "$0")/../.."
for pass in main repeat; do for rt in node24 bun workerd; do timeout 900 taskset -c 0 bun scripts/bench/drive.ts $rt $pass; done; done
