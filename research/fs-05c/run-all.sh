#!/usr/bin/env bash
# Regenerates every result from scratch, in the order the study ran. Needs bun, Docker (the daemon may need `dockerd` started by hand), 4 vCPUs, `taskset`, and network access
# to Docker Hub, github.com (the PgBouncer tarball) and, for the PgBouncer image build, deb.debian.org. Core map: 0 load generator, 1 delay proxy and PgBouncer, 2-3 PostgreSQL.
# Raw per-run lines go to the ignored work/raw/; plans are resumable (a finished run is skipped, a run that failed twice is a did-not-finish run). Run from research/fs-05b.
# The delay proxies listen on ports 22501-22503 and 22601-22603 (FS-05 used 555xx and 556xx, which fall in the ephemeral port range of some sandboxes).
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p work/logs results work/build
bun scripts/simplest.ts                                   # simplicity order, before any measurement -> results/simplest.json
scripts/real/pg-up.sh                                     # PostgreSQL 19.0 by digest on 127.0.0.1:55432, cores 2-3, table kv
taskset -c 0 bun scripts/real/selfcheck.ts | tee results/selfcheck.txt
taskset -c 0 bun scripts/real/rtt-probe.ts                # round trips -> results/rtt.json
taskset -c 0 bun scripts/real/rtt-loaded.ts               # loaded round trips
# step 1: null comparison, floors, freeze (rules.json is written by hand from results/null-floors.json), toy test
scripts/real/run-plan.sh null && bun scripts/export-runs.ts null && bun scripts/floors.ts
bun scripts/toy-test.ts | tee results/toy-test.txt
# step 2: real direct cells, then the error-injection correctness pass
scripts/real/run-plan.sh s2 && scripts/real/run-plan.sh correct && bun scripts/export-runs.ts s2 correct
# step 3: PgBouncer 1.26.1 (needs work/build/pgbouncer-1.26.1.tar.gz, sha256 00886a2994b4844cd37110970df777772cfc42a74c400522c82fba509a3f42d9)
scripts/pooler/pgbouncer-up.sh
(taskset -c 1 bun scripts/pooler/watch.ts &) ; sleep 2
scripts/real/run-plan.sh s3                               # then: mv work/pooler-watch.jsonl work/pooler-watch-s3.jsonl and save `docker logs fs05b-pgbouncer` as work/pgbouncer.log
scripts/real/run-plan.sh s3x                              # attribution cell (outside the rule); same watch file handling -> work/pooler-watch-s3x.jsonl
STATS_PERIOD=1 scripts/pooler/pgbouncer-up.sh && scripts/pooler/qcount.sh   # count check against PostgreSQL's commit counter (watch file -> work/pooler-watch-s3q.jsonl)
bun scripts/export-runs.ts s3 s3x s3q && bun scripts/pooler/report.ts
# step 4: delayed sharing-off cells with 100,000 fast statements per open-loop run
scripts/real/pg-up.sh && scripts/real/run-plan.sh s4 && bun scripts/export-runs.ts s4
# everything below runs from the committed results/runs.jsonl alone
bun scripts/verdict.ts && bun scripts/tables.ts && bun scripts/sensitivity.ts && bun scripts/summary.ts
bun scripts/toy-test.ts
bunx tsc -p tsconfig.json --noEmit
