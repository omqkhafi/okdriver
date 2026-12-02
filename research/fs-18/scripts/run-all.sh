#!/usr/bin/env bash
# One server, every measurement in order (they share the fs18 database, so they run one after the other).
# Usage: scripts/run-all.sh <server-id>   (servers must be up: scripts/servers.sh up)
set -euo pipefail
cd "$(dirname "$0")/.."
s="$1"
bun scripts/fuzz.ts "$s"
bun scripts/mutation.ts "$s"
for p in backslash-under-no-backslash-escapes addslashes-under-gbk no-ansi-quotes; do bun scripts/fuzz.ts "$s" --plant "$p" --strategy escape; done
bun scripts/mutation.ts "$s" --plant stale-mode-after-hidden-mutation --sequences 600
