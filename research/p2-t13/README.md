# P2-T13: startup parameter or SET after login, directly and behind transaction poolers

Research only. A runner and its results. It changes no OKDriver source; the spec, ADR 064 and EV-0130 to EV-0133 cite it.
Spec area: session contract.

Question: are `search_path`, `TimeZone` and `application_name` accepted, dropped or refused as startup parameters behind
PgBouncer (transaction mode) and Supavisor, does the value survive a change of server connection, and so where is the
reset target applied?

Base: `origin/main` at `34950e7`. Run date 2026-12-23. PostgreSQL 19.0 (`postgres:19.0`), PgBouncer 1.26.1 (built from the
release tarball, sha256 `00886a29…`, with FS-21's Dockerfile), Supavisor 2.10.1. One 4-core x64 VM, Bun, every server in
Docker on that machine, plaintext. Server pool of 1. Five runs per cell; **every cell gave the same answer in all five.**

## Startup-parameter table

`A` is the value client A chose, `B` another client's, `default` the server's. "Told" is A's latest `ParameterStatus`
against what the backend holds (quoting of `search_path` ignored).

| target | setting | delivery | A holds | told | a client that chose nothing | A after client B | A after the backend is terminated | told then | A after `DISCARD ALL` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| direct | all three | startup | A | accurate | default | A | not run | | **A** |
| direct | all three | SET | A | accurate | default | A | not run | | **default** |
| PgBouncer, defaults | all three | startup | A | accurate | default | A | A | accurate | not run |
| PgBouncer, defaults | all three | SET | A | accurate | default | A | A | accurate | not run |
| PgBouncer, `ignore_startup_parameters = search_path` | `search_path` | startup | **default (dropped)** | accurate | default | default | default | accurate | not run |
| Supavisor, defaults | `search_path` | startup | A | accurate | default | A | A | accurate | not run |
| Supavisor, defaults | `search_path` | SET | A | accurate | **A (leak)** | **B** | **default** | stale | not run |
| Supavisor, defaults | `TimeZone` | startup | **default (dropped)** | accurate | default | default | default | accurate | not run |
| Supavisor, defaults | `TimeZone` | SET | A | accurate | **A (leak)** | **B** | **default** | stale | not run |
| Supavisor, defaults | `application_name` | startup | **`Supavisor` (replaced)** | accurate | `Supavisor` | `Supavisor` | `Supavisor` | accurate | not run |
| Supavisor, defaults | `application_name` | SET | A | accurate | **A (leak)** | **B** | **`Supavisor`** | stale | not run |

The `ignore_startup_parameters` rows for the other two settings, and its `SET` rows, equal the PgBouncer defaults.
`results/table.md` has all 24 rows; `results/results.json` has every value, report and backend pid.

## Findings

1. **No pooler here refused any of the three at login.** The failures are silent: a value dropped or replaced.
2. **PgBouncer 1.26.1 with PostgreSQL 19.0 keeps all three**, sent either way. 1.26.0 started tracking every reported
   parameter, and PostgreSQL 18 started reporting `search_path` (PgBouncer's `NEWS.md`, `config.md`). Older versions of
   either were not run.
3. **`ignore_startup_parameters = search_path` drops the value without an error** (the 1.25 behaviour that PgBouncer
   1.26.1 restored for that setting).
4. **Supavisor 2.10.1 treats the three differently**: `search_path` applied (A's and the other client's backends had
   different pids), `TimeZone` dropped, `application_name` replaced.
5. **`SET` after login behind Supavisor reaches other clients and is lost with the server connection**, and the client is
   not told.
6. **Directly, only a startup parameter is a reset target.** `DISCARD ALL` restored it and removed a `SET` value.

## What this decides

The reset target is applied as **startup parameters**, never as `SET` after login behind a shared backend. Because a value
can be dropped without an error, a value the caller chose is read back once per connection, and a difference fails the
connect. ADR 064 writes this as a contract.

## Follow-up: does `COM_RESET_CONNECTION` keep the database?

Run date 2026-12-23, base `7da2c9f`. MySQL 8.4.13 (`mysql:8.4`) and MariaDB 11.4.14 (`mariadb:11.4`), a direct connection
with FS-18's wire client. 5 runs per case, all the same. `db_a` is the database given at connect.

| case | chosen | after `COM_RESET_CONNECTION` | after `COM_INIT_DB db_a` |
| --- | --- | --- | --- |
| `USE db_b` | `db_b` | **`db_b`** | `db_a` |
| `COM_INIT_DB db_b` | `db_b` | **`db_b`** | `db_a` |
| no database at connect, `USE db_b` | `db_b` | **`db_b`** | none to send |

Both servers gave these answers. A user variable set before the reset was `NULL` after it, so the reset ran. So the release
sends `COM_INIT_DB` with the connect-time database (ADR 064 decision 7). Not run: any pooler, other versions, the two
commands pipelined. `results/reset-database.json` has the rows; `bun scripts/reset-database.ts` reproduces them.

## Follow-up: is a schema change reported without a connect database?

Same servers and client, no database at connect, `SESSION_TRACK_SCHEMA` entries in the OK packet. 5 runs per case, all the
same, and both servers agreed.

| `session_track_schema` (global) | session statement | change by | reported on the change | reported by the reset | value after the reset |
| --- | --- | --- | --- | --- | --- |
| `ON` | none | `USE db_b` | `db_b` | nothing | `1` |
| `ON` | none | `COM_INIT_DB db_b` | `db_b` | nothing | `1` |
| `OFF` | none | `USE db_b` | **nothing** | nothing | `0` |
| `OFF` | `SET session_track_schema=1` | `USE db_b` | `db_b` | nothing | **`0`** |

So the driver sets `session_track_schema=1` at connect and after each reset, and closes a connection whose schema changed
(ADR 064 decision 7). `results/schema-tracking.json` has the rows; `bun scripts/schema-tracking.ts` reproduces them.

## Reproduce

```sh
cd research/p2-t13
docker build ... -t fs21/pgbouncer:1.26.1      # the command in research/fs-21/README.md
bun scripts/run.ts                              # all four targets; rewrites results/
```

## Not verified

- PgBouncer before 1.26, PostgreSQL before 19.0, PgDog, Odyssey, RDS Proxy, Neon, Hyperdrive; session and statement mode.
- `options=-c ...` (the contract never uses it), TLS, a pool larger than 1, a server restart or failover (the backend was
  terminated, which forces a new server connection from the same pooler).
- Why Supavisor treats the three settings differently: observed, not traced to source.
- The release procedure itself was not run: not the one flight, and not `DISCARD ALL` behind any pooler.
