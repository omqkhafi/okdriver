#!/usr/bin/env bash
# The profiles behind question 2. Server up. Usage: profiles.sh /path/to/node24 > results/profiles.jsonl
set -euo pipefail
cd "$(dirname "$0")/.."
node24=("$1" --experimental-transform-types --no-warnings)
tag() { sed "s/^{/{\"runtime\":\"$1\",/"; }
for rung in 1-direct 2-wirecore 3-transport 4-coord-pool 5-full a2-wirecore a3-transport a4-coord-pool a5-full; do
  for c in 1 64; do
    "${node24[@]}" scripts/profile.ts --rung $rung --callers $c --mode counts | tag node
    bun scripts/profile.ts --rung $rung --callers $c --mode counts | tag bun
  done
done
for rung in 1-direct 2-wirecore 5-full a2-wirecore a5-full; do
  for c in 1 64; do
    "${node24[@]}" scripts/profile.ts --rung $rung --callers $c --mode alloc | tag node
    "${node24[@]}" scripts/profile.ts --rung $rung --callers $c --mode cpu | tag node
    bun scripts/profile.ts --rung $rung --callers $c --mode cpu | tag bun
  done
done
