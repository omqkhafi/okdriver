#!/usr/bin/env bash
# PostgreSQL 19.0 for the ladder. Usage: pg.sh up|down. Host network, so the client reaches the server over
# loopback with no docker proxy in the path. Pinned to CPUs 2-3; the client runs on 0-1.
set -euo pipefail
case "${1:-up}" in
  up)
    docker rm -f fs01b-pg >/dev/null 2>&1 || true
    docker run -d --name fs01b-pg --network host --cpuset-cpus 2,3 \
      -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=fs01 postgres:19.0 \
      -c listen_addresses=127.0.0.1 -c port=55439 -c max_connections=200 -c fsync=off >/dev/null
    for _ in $(seq 60); do docker exec fs01b-pg pg_isready -h 127.0.0.1 -p 55439 -d fs01 -q && exit 0; sleep 1; done
    echo "server did not start" >&2; exit 1 ;;
  down) docker rm -f -v fs01b-pg >/dev/null 2>&1 || true ;;
esac
