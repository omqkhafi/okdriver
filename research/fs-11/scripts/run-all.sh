#!/bin/sh
# Every measured run, from the repository root: sh research/fs-11/scripts/run-all.sh
# Needs the Docker daemon (sudo dockerd &) and the six images pulled from mirror.gcr.io/library (postgres:17 postgres:19 mysql:8.4 mysql:9.7 mariadb:10.11 mariadb:11.8).
set -e
cd "$(dirname "$0")/../../.."
F=research/fs-11
mkdir -p $F/work/logs
bun $F/scripts/fetch-oracle.ts             # mysqlbinlog for the two MySQL lines (the image has none); signature checked
bun $F/scripts/toy-rules.ts > /dev/null    # the rule on synthetic results, first
bun $F/scripts/check-copies.ts > /dev/null
for batch in "pg17 mysql84 mariadb1011" "pg19 mysql97 mariadb118"; do
  for u in $batch; do ( bun $F/scripts/prepare.ts $u && bun $F/scripts/study.ts $u ) > $F/work/logs/$u.log 2>&1 & done
  wait
  for u in $batch; do docker rm -f fs11-$u > /dev/null 2>&1 || true; done
done
bun $F/scripts/count-lines.ts > /dev/null
bun $F/scripts/apply-rules.ts > /dev/null || true
bun $F/scripts/readme-tables.ts
