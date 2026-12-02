#!/usr/bin/env bash
# FS-17 supplementary stress, outside the rule: commit-late only, late delay 0..10 ms, 2000 cuts per cell, so that many cuts land
# within a few milliseconds of the lookup's own work (the KILL / the status read). Output: results/sweep/.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p work results/sweep/runs results/sweep/units
unit() {
  u="$1"
  case "$u" in
    pg*) bun scripts/study.ts "$u" default staged --sweep ;;
    *)   for profile in default gtid; do for shape in staged staged-fenced; do bun scripts/study.ts "$u" "$profile" "$shape" --sweep; done; done ;;
  esac
}
export -f unit
printf '%s\n' pg17 pg19 mysql84 mysql97 mariadb1011 mariadb118 | xargs -P 3 -I{} bash -c 'unit {} > work/sweep-{}.log 2>&1'
echo "sweep done"
