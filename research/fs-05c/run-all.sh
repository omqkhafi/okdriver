#!/usr/bin/env bash
# Regenerates every result from scratch, in the order the study ran. Needs bun, Docker (the daemon may need `dockerd` started by hand), 4 vCPUs, `taskset`, and network access
# to Docker Hub, github.com (the PgBouncer tarball) and, for the PgBouncer image build, deb.debian.org. Core map: 0 load generator, 1 delay proxy and PgBouncer, 2-3 PostgreSQL.
# Raw per-run lines go to the ignored work/raw/, traces to work/trace/; plans are resumable (a finished run is skipped, a run that failed twice is a did-not-finish run). Run from research/fs-05c.
# The freeze (results/freeze.json, written by `bun scripts/freeze.ts write`) must exist before any measured plan; the driver checks it. The first freeze (results/freeze-1.json,
# protocol results/protocol-1.json) was followed by a failed machine check, so the floors were measured again and a second freeze (protocol.json version 2) was written (README).
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p work/logs results work/build
bun scripts/simplest.ts                                   # simplicity order -> results/simplest.json
bun scripts/regress.ts && bun scripts/toy-test.ts         # the copied rule on FS-05b's own data (rules-fs05b.json), and the toy test
scripts/real/pg-up.sh                                     # PostgreSQL 19.0 by digest on 127.0.0.1:55432, cores 2-3, table kv
taskset -c 0 bun scripts/real/selfcheck.ts | tee results/selfcheck.txt
cp results/fs05b-rtt.json results/rtt.json                # FS-05b's one-way delays, reused; rtt-probe is not run
taskset -c 0 bun scripts/real/rtt-loaded.ts               # loaded round trips -> results/rtt.json
# machine check (protocol 1): closed-loop reference rows against FS-05b's, then, because it failed, the null comparison and the second freeze
scripts/real/run-plan.sh mc && bun scripts/export-runs.ts mc && (bun scripts/machine-check.ts || true)
scripts/real/run-plan.sh null && bun scripts/export-runs.ts null && bun scripts/floors.ts
# rules.json and protocol.json (version 2) are then written by hand from results/null-floors.json, `bun scripts/freeze.ts rewrite`, and the toy test is run again
# step 2: direct cells, then the error-injection pass
scripts/real/run-plan.sh s2 && scripts/real/run-plan.sh correct && bun scripts/export-runs.ts s2 correct && bun scripts/verdict.ts   # writes results/variant.json
# step 3: PgBouncer 1.26.1 (needs work/build/pgbouncer-1.26.1.tar.gz, sha256 00886a2994b4844cd37110970df777772cfc42a74c400522c82fba509a3f42d9)
scripts/pooler/pgbouncer-up.sh
(taskset -c 1 bun scripts/pooler/watch.ts &) ; sleep 2
scripts/real/run-plan.sh s3                               # then: mv work/pooler-watch.jsonl work/pooler-watch-s3.jsonl and save `docker logs fs05c-pgbouncer` as work/pgbouncer-s3.log
# attribution after the s3 traces were read (post hoc; predictions committed first in results/s3x-predictions.json); restart the watch, then save the container log as work/pgbouncer-s3x.log
scripts/real/run-plan.sh s3x                              # watch file -> work/pooler-watch-s3x.jsonl
STATS_PERIOD=1 scripts/pooler/pgbouncer-up.sh && scripts/pooler/qcount.sh   # count check against PostgreSQL's commit counter (watch file -> work/pooler-watch-s3q.jsonl)
bun scripts/export-runs.ts s3 s3x s3q && bun scripts/pooler/report.ts && bun scripts/pooler/trace.ts && bun scripts/pooler/s3x.ts && bun scripts/depth.ts
# everything below runs from the committed results/runs.jsonl alone
bun scripts/verdict.ts && bun scripts/tables.ts && bun scripts/sensitivity.ts && bun scripts/summary.ts
bun scripts/toy-test.ts && bun scripts/regress.ts
bunx tsc -p tsconfig.json --noEmit
