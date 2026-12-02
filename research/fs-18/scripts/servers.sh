#!/usr/bin/env bash
# Start (or stop) the four FS-18 servers. Usage: scripts/servers.sh up|down
# Needs a running Docker daemon. If Docker Hub rate-limits, pull from mirror.gcr.io/library/<image> and tag it.
# Throwaway root password, ports on 127.0.0.1 only. Servers get performance_schema statement history and the
# general log table; both are instruments of the study (see README, "Oracle").
set -euo pipefail
PW=fs18pw
PS="--performance-schema=ON --performance-schema-consumer-events-statements-current=ON --performance-schema-consumer-events-statements-history=ON --performance-schema-events-statements-history-size=200 --performance-schema-max-sql-text-length=8192 --performance-schema-max-digest-length=8192 --max-connections=300 --innodb-buffer-pool-size=128M --general-log=1 --log-output=TABLE --innodb-flush-log-at-trx-commit=0"
case "${1:-}" in
  up)
    for spec in my84:mysql:8.4:35001 my97:mysql:9.7:35002 ma1011:mariadb:10.11:35003 ma118:mariadb:11.8:35004; do
      IFS=: read -r id repo tag port <<<"$spec"
      docker rm -f "fs18-$id" >/dev/null 2>&1 || true
      if [ "$repo" = mysql ]; then
        docker run -d --rm --name "fs18-$id" -p "127.0.0.1:$port:3306" -e MYSQL_ROOT_PASSWORD=$PW -e MYSQL_ROOT_HOST=% "$repo:$tag" $PS --skip-log-bin --character-set-server=utf8mb4 >/dev/null
      else
        docker run -d --rm --name "fs18-$id" -p "127.0.0.1:$port:3306" -e MARIADB_ROOT_PASSWORD=$PW -e MARIADB_ROOT_HOST=% "$repo:$tag" $PS >/dev/null
      fi
    done ;;
  down) for id in my84 my97 ma1011 ma118; do docker rm -f "fs18-$id" >/dev/null 2>&1 || true; done ;;
  *) echo "usage: $0 up|down" >&2; exit 2 ;;
esac
