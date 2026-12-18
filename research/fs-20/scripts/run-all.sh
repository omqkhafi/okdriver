#!/usr/bin/env bash
# Runs the whole recorded study as the protocol says: two slots at the same time, each slot running its targets one after the other.
# Usage: scripts/run-all.sh   (needs Docker, bun, work/build/pgbouncer-1.26.1.tar.gz for the PgBouncer image, results/freeze.json)
set -u
cd "$(dirname "$0")/.."
mkdir -p work/logs
slot() { # slot number, targets...
  local s=$1; shift
  for t in "$@"; do
    echo "=== $t $(date -u +%T)"
    FS20_SLOT=$s bun scripts/run-target.ts "$t" 2>&1 | tail -40
  done
  echo "=== slot $s done $(date -u +%T)"
}
slot 0 direct pgbouncer-off pgbouncer-on pgdog-extended pgdog-extended_anonymous > work/logs/slot0.log 2>&1 &
slot 1 pgdog-disabled odyssey-on odyssey-off supavisor-default supavisor-on > work/logs/slot1.log 2>&1 &
wait
