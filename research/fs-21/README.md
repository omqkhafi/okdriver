# FS-21: session-independent decoding of dates, intervals and bytea

Research only. A PostgreSQL client, decoders, a runner and result files. It changes no OKDriver source, spec text, ADR or `AGENTS.md`;
the only files outside this folder are the evidence records EV-0040 to EV-0043. Spec area: none yet. Feature record: none (research).
It feeds ADR 016's binary OID list (with the ADR 057 note) and the P2-T07 type contract, and decides neither. Backlog rows CD-03, PR-04, RT-01.

Base: `origin/main` at `bc05d16530c8f5b99fc7eb0423271b23f7cbe51f`. Run date 2026-12-22. One 4-core x64 VM (Linux 6.18), Bun 1.5.0,
every server and pooler in Docker on that machine.

## Findings

**The frozen rule lands on outcome (a).** R1 (binary results) decoded 76,236 of 76,236 values correctly: no wrong value, parse failure,
refused connection or server error on any of the five targets, under any setting, however the setting arrived.

| rule | wrong values | what happens instead of a value |
| --- | --- | --- |
| R1 binary | 0 | nothing: every value decoded |
| R2 text, gated on `ParameterStatus`, strict parser | 0 | typed refusals for every non-default style; parse failures for `bytea` escape and, on Supavisor, for styles it was never told about |
| R3 text, startup settings forced, strict parser | 0 | connection refused (PgBouncer defaults), or parse failures wherever the setting is not in force |
| R2-gate-only (added after the freeze): gate, parser that does not check the shape | 100 to 1,064 per target | silent |
| T0 control: no gate, careless parser | 1,546 to 12,172 per target | silent |

1. **R2 and R3 did not produce a wrong value, but only because of the strict parser.** The hard line counts wrong values, so neither
   "fails" it; both fail to give a value. R2's gate alone lets wrong values through on every target.
2. **`bytea_output` is not a reported setting.** No `ParameterStatus` for it arrived in any scenario (`bytea_output reported` is 0
   throughout). A gate cannot see it. Its two forms can be told apart from the text itself, which this study did not build as a rule.
3. **Supavisor 2.10.1 (transaction mode, defaults) leaves the client's view wrong.** After another client's `SET`, or after the
   backend was replaced with a new role default, the reported `DateStyle` was stale in 11 of 11 scenarios with a non-default value and
   `IntervalStyle` in 7 of 7. The client was told nothing. This is where R2-gate-only returns wrong dates, timestamps and intervals.
4. **PgBouncer 1.26.1 (transaction mode) keeps the three reported settings right and leaks the fourth.** On handover and backend
   replacement it put `DateStyle`, `IntervalStyle` and `TimeZone` back to the client's values (0 stale), and `bytea_output = escape`
   stayed on the backend for the next client (4 of 4).
5. **A mid-session `SET` by the same client is reported.** On every target the latest `DateStyle` and `IntervalStyle` matched the
   backend (0 stale in the `set` mechanism). Values taken at login only are stale then (R2-login: the gate passes and the parser fails).
6. **Forcing settings at startup does not hold.**
   - Direct: it beats role and database defaults, and a later `SET` overrides it (12,864 parse failures on each server).
   - PgBouncer defaults: the connection is refused, `08P01 unsupported startup parameter: bytea_output`.
   - PgBouncer with `ignore_startup_parameters`: it connects. Only `bytea_output` was dropped; `DateStyle` and `IntervalStyle` were
     still applied, although both were on the ignore list and `track_extra_parameters` was empty.
   - Supavisor: it connects and drops all three. The backend kept the role default.
7. **PgBouncer reports the client's own startup string.** In the ignore configuration a client that sent `DateStyle=ISO` was told
   `ISO` at login while the backend showed `ISO, MDY`. A gate that requires `ISO, ` would refuse such a client.
8. **`timetz` text did not change under any of the four settings.** All 8,730 R2 decodes of it were correct with no gate. The reason
   for binary here is uniformity and cost, not session independence.
9. **PostgreSQL 14 and 19 behaved the same** for every rule. The one difference in the corpus: 14 has no infinite interval.

Full counts per rule, target, mechanism and type are in `results/tables.md`.

## Proposed decision

For ADR 016 (the list). A new ADR decides; this study proposes.

| type | OID | proposed | reason | what the evidence does not cover |
| --- | --- | --- | --- | --- |
| date | 1082 | add to the binary list | text follows `DateStyle` | `date[]`, `daterange` |
| timestamp | 1114 | add | text follows `DateStyle` | arrays, ranges |
| timestamptz | 1184 | add | text follows `DateStyle` and `TimeZone` | arrays, ranges |
| interval | 1186 | add | text follows `IntervalStyle` | arrays |
| bytea | 17 | add | text follows `bytea_output`, which is never reported | arrays; a text decoder that reads both forms |
| timetz | 1266 | add, for uniformity | no setting changed its text; binary decoded every value | arrays |

For the P2-T07 type contract:

| point | proposal |
| --- | --- |
| Values that must be representable | `infinity` and `-infinity` (date, timestamp, timestamptz, and interval from PostgreSQL 17); BC years; years past 275760 (the end of JavaScript `Date`); microseconds; interval as three separate parts (months, days, microseconds); `timetz` offsets with seconds |
| Text that still reaches a decoder (simple query, raw text cells, arrays, ranges, composites) | parse strictly and raise a typed error on any other shape; never decide from `ParameterStatus` alone |
| `ParameterStatus` | may restrict, never prove: the same stance as ADR 051 decision 2 |
| Startup settings | do not rely on them for correctness behind a pooler |
| Infinite values and out-of-range years | a typed error or an explicit representation, never a clamped `Date` |

## Method

- **Frozen first.** `rules.json` and `protocol.json` were hashed (`results/frozen.sha256`, time in `results/frozen-at.txt`) and
  committed before the first recorded run. They are unchanged (`sha256sum -c results/frozen.sha256`).
- **Reference.** The server computes it with SQL on a direct connection: date subtraction and `extract` fields into integers, and
  `encode(.., 'hex')`. No decoder under test takes part. `scripts/check-reference.ts` compares it with hand-derived values on both
  servers (`results/reference-check.txt`, 0 failed).
- **Comparison.** Every decoder returns a canonical string (days or microseconds from 2000-01-01, `months,days,microseconds`,
  `microseconds,offset`, hex), and the runner compares it with the reference row by row.
- **Corpus** (88 rows on 19, 86 on 14): year 1, BC, year 294276 and date year 5874897, `infinity`, microseconds, DST edges, negative
  and mixed-sign intervals, months+days+time, hours near 2 billion, `timetz` offsets to 15:59 and with seconds, `bytea` empty, all 256
  byte values, backslashes, 200,000 bytes.
- **Settings.** 8 `DateStyle`, 4 `IntervalStyle`, 4 `TimeZone` (UTC, Asia/Riyadh, America/New_York, Asia/Kathmandu), 2 `bytea_output`.
  Direct targets run all 256 combinations by `SET`; everything else runs 19 profiles (the default, each other value alone, four mixes).
- **Mechanisms.** `set`, `role`, `database`; on poolers also `handover` (client B sets, client A queries; same backend in 19 of 19) and
  `recycle` (A logs in, the role default changes, the backend is terminated, A queries).
- **One flush, one Sync** carries the four `current_setting` values, the six text queries and the six binary queries, so the settings
  recorded are those of the backend that answered.
- **Planted faults.** `scripts/codec.test.ts` (`bun test ./scripts`) holds fixed bytes and strings, two planted binary faults and the
  strict parser's refusals. The T0 control shows the comparison does see wrong values.

Targets: PostgreSQL 19.0 (`postgres@sha256:a3b48114…`), 14.25 (`postgres@sha256:c0e9c0e9…`), PgBouncer 1.26.1 built from the release
tarball (`sha256:00886a29…`), Supavisor 2.10.1 (`supabase/supavisor@sha256:b3bc49a2…`). Both poolers ran with a server pool of 1 in front
of PostgreSQL 19.0.

## Decode cost

Reported only; it decides nothing. A 1,000-row result per type, decode to the canonical string, median of 15 rounds. Text includes
making the string from the bytes. Raw rounds are in `results/bench.*.json`.

| type | Bun 1.5.0 text / binary, ns per row | Node 22.24.0 text / binary, ns per row |
| --- | --- | --- |
| date | 339 / 112 | 189 / 50 |
| timestamp | 587 / 112 | 668 / 157 |
| timestamptz | 877 / 136 | 552 / 94 |
| interval | 688 / 184 | 422 / 110 |
| timetz | 415 / 116 | 337 / 90 |
| bytea (32 bytes) | 159 / 122 | 341 / 161 |

Binary was not slower for any type. These are this study's decoders (strict regular expressions, `BigInt`), not a driver's, so the
ratios do not carry over. FS-09 measured `date`, `timestamptz` and `bytea` with different value types and, under its stricter rule, left
all three as text; its report-only third pass favoured binary for some of them (`research/fs-09/README.md`). `timestamp`, `interval` and
`timetz` were not in FS-09.

## Reproduce

```sh
cd research/fs-21
cp /root/.ccr/ca-bundle.crt work/build/ca.crt   # only behind a TLS-inspecting proxy; otherwise any CA bundle
curl -o work/build/pgbouncer-1.26.1.tar.gz https://www.pgbouncer.org/downloads/files/1.26.1/pgbouncer-1.26.1.tar.gz
docker build --network host --build-arg APT_PROXY=$HTTPS_PROXY -f scripts/docker/pgbouncer.Dockerfile -t fs21/pgbouncer:1.26.1 work/build
bun test ./scripts
bun scripts/check-reference.ts
bun scripts/run.ts            # all five targets; or name some: pg19 pg14 pgbouncer pgbouncer-ignore supavisor
bun scripts/capture.ts && bun scripts/bench.ts && node --experimental-strip-types scripts/bench.ts
bun scripts/report.ts         # results/tables.md
```

## Deviations

1. **The reference was wrong once and was replaced.** The first pg19 run used `extract(epoch ...)`, which rounded
   `294276-12-31 23:59:59.999999` up by one microsecond, so R1, R2 and R3 showed "wrong" for that row. That run was discarded and
   the reference now uses integer date and time-of-day arithmetic. The rules did not change.
2. **Leftover defaults.** The harness reset role and database defaults only at the start of a scenario, so a later target could load
   its corpus under the previous one's settings. Found while capturing the cost input. It now resets before loading and after each
   target, and every recorded result here is from a run after that fix. The counts did not change.
3. **R2-gate-only was added after the freeze**, to separate what the gate catches from what the parser catches. It is not a candidate.
4. The PgBouncer "drops parameters" configuration dropped only `bytea_output` (finding 6). The config that drops all of them is
   Supavisor's default.

## Not verified

- PgDog, Odyssey, RDS Proxy, Neon, Hyperdrive; session and statement pooling; PgBouncer in front of PostgreSQL 14; other versions of
  anything, including PostgreSQL 15 to 18.
- Arrays, ranges, multiranges, composites and domains of these types, and `time` (not in the brief).
- Parameters: text input of dates and intervals also depends on settings. Decoding only was studied.
- A text decoder that accepts both `bytea` forms.
- Supavisor with named prepared statements on; TLS to the server or pooler; the simple query protocol for the corpus.
- Why PgBouncer applies ignored tracked parameters, and why Supavisor drops them: observed, not traced to source.
- `TimeZone` staleness: the counts in the result files compare strings, so `Etc/UTC` against `UTC` counts as different. `TimeZone` is
  not gated and no finding uses them.
