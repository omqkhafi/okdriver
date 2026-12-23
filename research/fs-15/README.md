# FS-15: independent oracles in CI

Research only. A differential harness that runs one statement set through three independent clients per engine, reduces every result to one
canonical cell form and compares them pairwise. It changes no OKDriver source, no test outside this folder and no workflow.
Feature record: none (research). Spec area: none yet. Base: `5f6b039`.

**Outcome (a)** of the frozen rules (`rules.json`): gate-ready for all four engines. Zero flakes and zero differences in the recorded runs,
and every planted fault outside the listed limits was caught. Read [Not verified](#not-verified) before relying on it: the job has never run
on GitHub Actions.

## Oracles

All run headless. Server images are pinned by digest in `scripts/lib/env.ts`; reference drivers by `refclients/bun.lock`.

| engine | CLI oracle | reference drivers | server or library | statements | rows / cells per oracle |
| --- | --- | --- | --- | --- | --- |
| PostgreSQL | psql 19.0 (libpq, in the server container) | `pg` 8.23.1, `postgres` 4.3.0 | `postgres:19.0` | 34 | 1,053 / 3,199 |
| MySQL | mysql 8.4.13 | `mysql2` 3.27.0, `mariadb` 3.5.6 | `mysql:8.4` | 23 | 1,043 / 3,210 |
| MariaDB | mariadb 11.8.10 | `mysql2` 3.27.0, `mariadb` 3.5.6 | `mariadb:11.8` | 25 | 1,045 / 3,215 |
| SQLite | sqlite3 3.45.1 | `bun:sqlite` (Bun 1.5.0), `node:sqlite` (Node 22.24.0) | 3.45.1 (CLI), 3.54.1 (both others) | 26 | 1,050 / 3,171 |

The harness imports no OKDriver code. Drivers are asked for the server's text or bytes (type parsers replaced, `raw()`, `typeCast` returning a
buffer), so their value decoders are bypassed. SQLite has no wire text, so there each client's own value conversion is what is compared.

### Canonical form and comparison (`scripts/lib/canon.ts`)

- A cell is NULL, exact bytes (`x:hex`), the IEEE-754 bits of a float column (`f4:`, `f8:`), or for SQLite the storage class with the value
  (`i:`, `t:`, `b:`, `f8:`).
- Every pair of oracles is compared on result kind, column count, names, types (not SQLite), row count, every cell, affected rows and vendor
  error code (SQLite: primary result code). No tolerance.
- A difference names both oracles, the statement and the row and column.
- PostgreSQL sessions pin `TimeZone`, `DateStyle`, `IntervalStyle`, `bytea_output` and `extra_float_digits`.
- What all oracles of an engine share: the server's text, the float-text-to-bits step, and on PostgreSQL the `bytea` hex step.

### Cells an oracle cannot report

Listed in the corpus with a reason, frozen before the recorded runs, reproduced by `scripts/limits.sh` (`results/limits.txt`).

| statement | oracle | limit | still checked by |
| --- | --- | --- | --- |
| SQLite `text-nul` | `sqlite3` CLI, `node:sqlite` | text ends at the first NUL [V EV-0080] | **nothing**: only `bun:sqlite` returns it whole. `text-nul-server-side` checks `hex()` and `length()` instead |
| SQLite `real-negative-zero` | `sqlite3` CLI | `-0.0` prints as `0.0` [V EV-0081] | `bun:sqlite` against `node:sqlite` |
| SQLite `empty-result` | `sqlite3` CLI | no header for an empty result [V EV-0081] | column names by the other two |

The MySQL and MariaDB CLIs need two output forms: `--xml` marks NULL but turns a NUL byte into a space, so bytes come from `--batch` and only
NULL positions from `--xml` [V EV-0082]. Column types come from a third run with `--column-type-info`.

## Coverage of the contract

**0 of 0 behaviour ids.** No contract document exists yet: `spec/samples/` holds three samples, and ADR 053 says samples never count.

For planning only, and as this study's judgement (`scripts/coverage.ts`, `results/coverage.json`; not coverage):

| set | ids | a differential oracle can decide | partly | cannot | exercised by this corpus |
| --- | --- | --- | --- | --- | --- |
| sample behaviour ids | 5 | 1 | 0 | 4 | 1 |
| feature ids (`spec/features/inventory.json`) | 33 | 4 | 14 | 15 | 2 |

- Sample ids an oracle can check: `errors.vendor-code-untouched` (SQLite: primary result code only). It cannot check
  `errors.shared-fields`, `outcomes.two-levels`, `outcomes.transaction-state-per-engine` or `result-modes.default-row-plain-object`: they
  describe OKDriver's own objects, which no other client has.
- Features it can decide: `text-and-binary-execution` (exercised, text protocol only), `returning` (exercised), `multi-result-sets` and
  `prepared-statements` (not exercised).
- Features it cannot: `query-cancellation`, `pooler-proxy-profiles`, `connection-pool`, `tls`, `authentication-allowlist`,
  `password-authentication`, `protocol-version-negotiation`, `one-round-trip-execution`, `multi-host-failover`, `dynamic-credentials`,
  `session-contract-checker`, `worker-execution`, `graceful-shutdown`, `observability`, `agent-safe-mode`. These are timing, wire exchange,
  pooler behaviour or OKDriver's own behaviour; they need recording proxies, fault harnesses or engine tests.

## Run time

A 4-core VM with the harness pinned by `taskset -c 0,1` and the server container by `--cpuset-cpus 0,1`, one engine at a time. A "set" is all
statements through all three oracles. Warm: 200 sets per engine on a running server, in four chunks of 50; the ranges are across chunks.
Cold: 10 starts, each a fresh container and one set.

| engine | warm set, median | warm set, max | server start to ready (cold) | cold set, median |
| --- | --- | --- | --- | --- |
| PostgreSQL | 7.1–7.7 s | 8.1 s | 2.2–2.3 s | 7.5 s |
| MySQL | 5.2–5.6 s | 5.9 s | 7.7–8.9 s | 5.5 s |
| MariaDB | 7.3–7.7 s | 8.2 s | 4.0–8.0 s | 7.7 s |
| SQLite | 0.12–0.13 s | 0.28 s | none | none |

Image pull and dependency install are not included. Server-engine time goes mostly into the CLI oracle (inference from the SQLite figure and
from one `docker exec` per CLI call, up to three calls per statement; not profiled).

## Flakiness

| engine | sets (warm + cold) | flaky | oracle errors or timeouts | differences |
| --- | --- | --- | --- | --- |
| PostgreSQL | 210 | 0 | 0 | 0 |
| MySQL | 210 | 0 | 0 | 0 |
| MariaDB | 210 | 0 | 0 | 0 |
| SQLite | 200 | 0 | 0 | 0 |

With 0 flakes in about 200 sets, the flake rate per set is below about 1.5 % at 95 % confidence (rule of three). That is a bound, not zero.
Nothing retries: the only repeated probe is server readiness. No flake occurred, so there is no cause to report.

A flake is a result that differs from the same oracle's first result **within its chunk** of 50, or an oracle error. Result hashes are not kept
across chunks; agreement across chunks rests on every set having zero differences among three oracles, so it would miss all three changing
together.

Differences seen in smoke runs before the freeze (not recorded) were harness bugs (the `postgres` package's module shape, the `mariadb`
connector's write result, the CLI column-info parser) and the three oracle limits above.

## Planted faults

`bun scripts/plant.ts <engine>`, `results/faults-<engine>.json`. A fault is put into one oracle's result at a time. Caught means a difference
naming that oracle, the statement and, for a cell, the row and column, with no difference between the two unfaulted oracles. The unfaulted
control had 0 differences on every engine.

| engine | wrong value | dropped row | swapped column |
| --- | --- | --- | --- |
| PostgreSQL | 447 / 447 | 87 / 87 | 357 / 357 |
| MySQL | 480 / 480 | 57 / 57 | 342 / 342 |
| MariaDB | 495 / 495 | 63 / 63 | 351 / 351 |
| SQLite | 350 / 354 | 72 / 72 | 281 / 281 |

The 4 SQLite misses are exactly the limited cells: `real-negative-zero` in the CLI, and `text-nul` in each of the three clients.

On PostgreSQL a stand-in typed decoder (`scripts/subject/`, copied from FS-06; not OKDriver) was also compared with the oracles. Unmodified it
had 0 differences. All 8 planted decoder mistakes were caught:

| decoder mistake | differences |
| --- | --- |
| `int8` through `Number` | 9 |
| `int4` off by one | 6,249 |
| `float8` through `Math.fround` | 6 |
| `bytea` drops the last byte | 6 |
| text read as latin1 | 15 |
| NULL becomes `''` | 117 |
| boolean inverted | 6 |
| `timestamptz` through `Date` | 3 |

## Proposed CI job

`proposed/oracles.yml`: one job per engine on `ubuntu-24.04`, three sets and the planted-fault check, any difference or oracle error fails,
no retry. Not installed.

## Proposed decision (for P3-T06 and the release gate)

| question | proposal |
| --- | --- |
| Which oracles | The three per engine above, pinned. Two are not enough: with three, a difference shows which one is out of line |
| Subject | P3-T06 adds OKDriver as a fourth column, returning the same canonical form from its **decoded** values; oracles stay as they are |
| Expected values | Add hand-written expected values for a small core of types, to catch an error every oracle shares |
| Binary and parameters | P3-T06 adds prepared statements with parameters and OKDriver's binary path; the reference drivers support both |
| Limits | A limit needs a reproduction and a named statement that still checks the value, or is reported as unchecked |
| When it becomes required | On pull requests once the job has run on GitHub Actions with no flake; until then, not required. Run time per engine fits a pull-request job |
| Release gate | All four engine jobs green on the release commit (ADR 006), plus a longer repeat (50 sets per engine) for the flake bound |
| A flaky oracle | Find the cause and fix it, or record a limit with its reproduction. No retry, no skip |

## Not verified

- **Never run on GitHub Actions.** The 2-core figure is a pinned cpuset on a 4-core VM, not a hosted runner; image pulls and install are not
  timed. The runner image's `sqlite3` version was not checked from here.
- All oracles of an engine read the same server: a server bug, or a mistake all three share, is invisible. No hand-derived expected values.
- Text protocol only. No binary results, no parameters, no prepared statements, no multi-result sets, no `COPY` or bulk paths.
- The SQLite oracles share the SQLite library family (two of them the same version), so they check the clients' value conversion, not SQLite.
- One server version per engine; no TLS, no pooler, no non-UTF-8 client encoding.
- The decoder faults ran on a stand-in PostgreSQL decoder only.

## Not done

Proposals, not done here: a canonical-form module shared with the Conformance Suite; MySQL-family and SQLite subjects for planted decoder
faults; one long-lived CLI process per engine to shorten the set; a nightly run against newer server versions.

## Reproduce

Needs Docker, `bun`, `node` 22 and `sqlite3` 3.45.1. From `research/fs-15`:

```sh
(cd refclients && bun install --frozen-lockfile)
sha256sum -c results/frozen.sha256
bun test ./harness.test.ts
bun scripts/run.ts up postgres                   # also mysql, mariadb; not sqlite
taskset -c 0,1 bun scripts/run.ts set postgres 50 warm-postgres-1
taskset -c 0,1 bun scripts/run.ts cold postgres 10 cold-postgres
bun scripts/plant.ts postgres                    # needs the server up
bun scripts/coverage.ts
sh scripts/limits.sh > results/limits.txt
```
