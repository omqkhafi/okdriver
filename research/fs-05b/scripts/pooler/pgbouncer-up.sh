#!/usr/bin/env bash
# Step 3: PostgreSQL 19.0 on port 25433 (same image, flags and cores as pg-up.sh), PgBouncer 1.26.1 in transaction mode on 127.0.0.1:55432 in front of it.
# The harness and the delay proxies connect to 55432 unchanged (FS05B_PG_PORT stays at its default). PgBouncer is pinned to core 1, with the delay proxy.
# STATS_PERIOD (seconds, default 60 = PgBouncer's default) is how often SHOW STATS totals refresh; the s3q check runs with 1.
# Needs work/build/pgbouncer-1.26.1.tar.gz (sha256 00886a2994b4844cd37110970df777772cfc42a74c400522c82fba509a3f42d9, the value FS-06 recorded).
set -euo pipefail
cd "$(dirname "$0")/../.."
POOL_SIZE=${POOL_SIZE:-2}   # FS-06's value: a small server pool shared by the 8 client connections
docker rm -f fs05b-pgbouncer >/dev/null 2>&1 || true
PG_PORT=25433 scripts/real/pg-up.sh
if ! docker image inspect fs06/pgbouncer:1.26.1 >/dev/null 2>&1; then
  cp /root/.ccr/ca-bundle.crt work/build/ca.crt
  APORT=$(printf '%s' "${HTTPS_PROXY:-http://127.0.0.1:0}" | sed -E 's|.*:([0-9]+)/?$|\1|')
  docker build --network host --build-arg AGENT_PROXY_PORT="$APORT" -f scripts/pooler/pgbouncer.Dockerfile -t fs06/pgbouncer:1.26.1 work/build
fi
mkdir -p work/pgbouncer
SECRET=$(docker exec -e PGPASSWORD=fs05pw fs05b-pg psql -h 127.0.0.1 -p 25433 -U fs05 -d fs05 -tAc "select rolpassword from pg_authid where rolname='fs05'")
printf '"fs05" "%s"\n' "$SECRET" > work/pgbouncer/userlist.txt
cat > work/pgbouncer/pgbouncer.ini <<INI
[databases]
fs05 = host=127.0.0.1 port=25433 dbname=fs05 pool_size=${POOL_SIZE}

[pgbouncer]
listen_addr = 127.0.0.1
listen_port = 55432
auth_type = scram-sha-256
auth_file = /etc/pgbouncer/userlist.txt
admin_users = fs05
pool_mode = transaction
default_pool_size = ${POOL_SIZE}
max_client_conn = 200
server_tls_sslmode = disable
logfile = /dev/stdout
unix_socket_dir =
stats_period = ${STATS_PERIOD:-60}
INI
chmod -R a+rX work/pgbouncer
docker run -d --name fs05b-pgbouncer --network host --cpuset-cpus 1 -u 65534:65534 -v "$PWD/work/pgbouncer:/etc/pgbouncer:ro" fs06/pgbouncer:1.26.1 /etc/pgbouncer/pgbouncer.ini >/dev/null
for i in $(seq 1 30); do docker exec -e PGPASSWORD=fs05pw fs05b-pg psql -h 127.0.0.1 -p 55432 -U fs05 -d fs05 -qAt -c "select count(*) from kv" 2>/dev/null && break; sleep 1; done
docker exec -e PGPASSWORD=fs05pw fs05b-pg psql -h 127.0.0.1 -p 55432 -U fs05 -d pgbouncer -qAt -c "show version" 2>&1 | head -2
docker logs fs05b-pgbouncer 2>&1 | head -5
