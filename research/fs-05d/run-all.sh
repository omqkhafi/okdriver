#!/usr/bin/env bash
# Regenerates every result from scratch, in the order the study ran. Needs bun, Docker (the daemon may need `dockerd` started by hand), 4 vCPUs, `taskset`, and network access
# to Docker Hub, github.com (the PgBouncer tarball) and, for the PgBouncer image build, deb.debian.org. Core map: 0 load generator, 1 delay proxy and PgBouncer, 2-3 PostgreSQL.
# Raw per-run lines go to the ignored work/raw/, traces to work/trace/; plans are resumable (a finished run is skipped, a run that failed twice is a did-not-finish run). Run from research/fs-05d.
# The freeze (results/freeze.json, written by `bun scripts/freeze.ts write`) must exist before any measured plan; the driver checks it. The first freeze (results/freeze-1.json, protocol 1)
# was followed by a failed machine check, so the floors were measured again (plan null) and a second freeze (protocol 2, rules.json version 4) was written (README).
# Every cell of a plan is one step: scripts/real/run-plan.sh <plan> '<cell filter>' under `timeout 900` (the 15-minute cap of protocol.json plans.step).
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p work/logs results work/build
bun scripts/simplest.ts                                   # simplicity order -> results/simplest.json
bun scripts/regress.ts && bun scripts/toy-test.ts         # the copied rule on FS-05c's own s2 rows (its published verdict) and the toy tests
bun scripts/freeze.ts write                               # freeze 1 (rules.json as FS-05c's, protocol.json version 1)
scripts/real/pg-up.sh                                     # PostgreSQL 19.0 by digest on 127.0.0.1:55432, cores 2-3, table kv
taskset -c 0 bun scripts/real/selfcheck.ts | tee results/selfcheck.txt
cp results/fs05c-rtt.json results/rtt.json                # FS-05c's one-way delays (FS-05b's), reused
taskset -c 0 bun scripts/real/rtt-loaded.ts               # loaded round trips -> results/rtt.json
scripts/real/run-plan.sh mc && bun scripts/export-runs.ts mc && (bun scripts/machine-check.ts || true)   # failed: the machine differs
for cell in 'loop|m0-fast' 'd4|m0-fast' 'd20|m0-fast' 'loop|m2-sleep50-1' 'd20|m2-sleep50-1'; do timeout 900 scripts/real/run-plan.sh null "$cell"; done
bun scripts/export-runs.ts null && bun scripts/floors.ts
# rules.json (version 4: the four floors) and protocol.json (version 2) are then written by hand from results/null-floors.json, `bun scripts/freeze.ts rewrite`, and the tests are run again
for cell in 'loop|m0-fast' 'd4|m0-fast' 'd20|m0-fast' 'loop|m2-sleep50-1' 'd20|m2-sleep50-1'; do timeout 900 scripts/real/run-plan.sh s2 "$cell"; done
timeout 900 scripts/real/run-plan.sh correct && bun scripts/export-runs.ts s2 correct
# step 3: PgBouncer 1.26.1 (needs work/build/pgbouncer-1.26.1.tar.gz, sha256 00886a2994b4844cd37110970df777772cfc42a74c400522c82fba509a3f42d9)
scripts/pooler/pgbouncer-up.sh
(taskset -c 1 bun scripts/pooler/watch.ts &) ; sleep 2
for cell in 'loop|m0-fast' 'loopT|m0-fast' 'd20|m0-fast'; do timeout 900 scripts/real/run-plan.sh s3 "$cell"; done   # then: mv work/pooler-watch.jsonl work/pooler-watch-s3.jsonl and save `docker logs fs05c-pgbouncer` as work/pgbouncer-s3.log
STATS_PERIOD=1 scripts/pooler/pgbouncer-up.sh && scripts/pooler/qcount.sh   # count check against PostgreSQL's commit counter (watch file -> work/pooler-watch-s3q.jsonl)
bun scripts/export-runs.ts s3 s3q && bun scripts/pooler/report.ts && bun scripts/pooler/trace.ts
# everything below runs from the committed results/runs.jsonl alone
bun scripts/verdict.ts && bun scripts/tables.ts && bun scripts/summary.ts
bun scripts/toy-test.ts && bun scripts/regress.ts
bunx tsc -p tsconfig.json --noEmit
