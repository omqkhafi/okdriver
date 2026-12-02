#!/usr/bin/env bash
# Step 3 count check: PostgreSQL's own commit counter (pg_stat_database.xact_commit; each Sync-terminated statement is one implicit transaction) before and after
# plan s3q, read straight from Postgres (port 25433), not through the pooler. Statistics are flushed by an idle backend within seconds, so each read waits 15 s.
# Result: work/qcount.json. results delivered <= commits <= statements sent (+ the few commits of the readings themselves) is checked by scripts/pooler/report.ts.
set -euo pipefail
cd "$(dirname "$0")/../.."
rd() { docker exec -e PGPASSWORD=fs05pw fs05b-pg psql -h 127.0.0.1 -p 25433 -U fs05 -d fs05 -qAt -c "select xact_commit from pg_stat_database where datname='fs05'"; }
sleep 15; BEFORE=$(rd)
scripts/real/run-plan.sh s3q
sleep 15; AFTER=$(rd)
echo "{\"before\": $BEFORE, \"after\": $AFTER}" > work/qcount.json
cat work/qcount.json
