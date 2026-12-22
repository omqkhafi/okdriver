#!/usr/bin/env bash
# Every recorded step in order. Needs bun, Docker, network access to Docker Hub, ghcr.io and pgbouncer.org, and the
# PgBouncer image (below). Each step is one `timeout 900` process (the 15-minute cap). Run from research/fs-19.
#   mkdir -p work/build && curl -sSfo work/build/pgbouncer-1.26.1.tar.gz https://www.pgbouncer.org/downloads/files/1.26.1/pgbouncer-1.26.1.tar.gz
#   (sha256 00886a2994b4844cd37110970df777772cfc42a74c400522c82fba509a3f42d9)
#   cp <the CA bundle apt needs> work/build/ca.crt
#   docker build --network host --build-arg APT_PROXY="$HTTPS_PROXY" -f scripts/docker/pgbouncer.Dockerfile -t fs19/pgbouncer:1.26.1 work/build
# Usage: scripts/run-all.sh [target ...]
set -u
cd "$(dirname "$0")/.."
bun scripts/freeze.ts check || exit 1
mkdir -p work/logs
step() { echo "== $* $(date -u +%T)"; timeout 900 bun scripts/study.ts "$@" > "work/logs/$(echo "$*" | tr ' =-' '___').log" 2>&1 || echo "STEP FAILED ($?): $*"; }
TARGETS=("$@")
[ ${#TARGETS[@]} -eq 0 ] && TARGETS=(direct-pg14 direct-pg19 pgbouncer supavisor pgdog odyssey)
for t in "${TARGETS[@]}"; do
  case "$t" in
    direct-*) for c in reach sweep tx pipeline freeze cost; do step "$t" "$c"; done ;;
    *) step "$t" reach; for v in F0 F1 F2 F3; do step "$t" sweep --variant=$v; done; for c in cross tx pipeline cost; do step "$t" "$c"; done ;;
  esac
done
echo "== done $(date -u +%T)"
