#!/usr/bin/env bash
# FS-17: every measured run. Units run in parallel (3 at a time), each unit's (profile, shape) cells one after another.
# Needs the Docker daemon (start it by hand if needed: sudo dockerd &) and the images pulled from mirror.gcr.io/library:
#   postgres:17 postgres:19.0 mysql:8.4 mysql:9.7 mariadb:10.11 mariadb:11.8
# Output: results/runs/*.tsv and results/units/*.json. Logs go to work/ (ignored).
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p work
unit() {
  u="$1"
  case "$u" in
    pg*) for shape in staged pipelined-flush; do bun scripts/study.ts "$u" default "$shape"; done ;;
    *)   for profile in default gtid; do for shape in staged staged-fenced; do bun scripts/study.ts "$u" "$profile" "$shape"; done; done ;;
  esac
}
export -f unit
printf '%s\n' pg17 pg19 mysql84 mysql97 mariadb1011 mariadb118 | xargs -P 3 -I{} bash -c 'unit {} > work/study-{}.log 2>&1'
echo "all units done"
