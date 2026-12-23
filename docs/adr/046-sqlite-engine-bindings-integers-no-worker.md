# 046. SQLite engine: three bindings behind one embedded contract, a fixed integer rule, no worker, Durable Objects in the service class

## Status
Accepted

Decided on 2026-11-22 under the owner's delegation, from FS-08 (`research/fs-08/`). A new ADR can change it.

## Context
The roadmap lists `bun:sqlite`, `node:sqlite` and `better-sqlite3` as SQLite bindings, leaves the integer-width rule and
the worker question to FS-08, and guesses that Durable Objects SQLite "may fit the embedded contract better". The
roadmap's decision rule for workers: adopt only above a measured result-size or query-time threshold. FS-08 ran the
three bindings on Bun 1.4.5 and Node 22.23.5, 24.22.3 and 26.13.1 (all bundle SQLite 3.54.1) and Durable Objects SQLite
on local workerd 1.20261118.1.

## Decision
1. **Bindings.** `bun:sqlite` on Bun, `node:sqlite` on Node, and `better-sqlite3` only as an optional peer the caller
   installs; never a dependency. `node:sqlite` loads without a flag from Node 22.13.0 and not on 22.12.0. The engine never
   passes `--experimental-sqlite`: on an older Node without `better-sqlite3` it reports itself unavailable.
2. **Loading.** Each binding lives in its own module under `engines/sqlite` and is loaded by a literal dynamic import, so
   a runtime never loads another runtime's module (a static `bun:sqlite` import fails on Node). The external allowlist of
   `engines/sqlite` gains `bun:sqlite`, `node:sqlite` and `better-sqlite3`.
3. **Capabilities** come from per-binding probes and are claimed only when a named check passed (ADR 044). None of the
   three is a superset of the others.
4. **Integer rule.** Read every integer cell in the binding's lossless mode (bigint). Take the column's declared type from
   statement metadata (null for expressions). A declared `BIGINT`, `INT8` or `UNSIGNED BIG INT` column gives bigint. Any
   other integer cell gives number when `|v| <= 2^53-1` and a data error otherwise. REAL, TEXT, BLOB and NULL are never
   touched. The bindings' default modes are not used: `better-sqlite3` and `bun:sqlite` round silently and `node:sqlite`
   is not uniform.
5. **STRICT.** The roadmap's pair "STRICT recommended" and "declared 64-bit decodes to bigint" does not hold: SQLite
   refuses `BIGINT` in a STRICT table. STRICT tables follow decision 4 on their INTEGER columns; full 64-bit values in a
   STRICT table need a per-column opt-in in the type contract. An expression such as `max(x)` has no declared type and
   raises the data error above 2^53-1.
6. **Explicit configuration.** The engine sets `journal_mode`, `synchronous`, `foreign_keys` and `busy_timeout` at open and
   never relies on a binding's defaults (they differ: `foreign_keys` is 0 on `bun:sqlite`, `busy_timeout` is 5000 on
   `better-sqlite3`). The values are fixed in the engine specification.
   *Note (2026-12-23): `journal_mode` is no longer set by default; WAL stays an explicit opt-in (ADR 063 decision 5,
   ADR 064 decision 8).*
7. **Extensions.** The engine never calls a binding's extension loader without an explicit caller opt-in. `bun:sqlite` and
   `better-sqlite3` load an extension with no opt-in of their own.
8. **Closing.** The engine closes `bun:sqlite` with `close(true)`; plain `close()` leaves the connection open while
   statements are alive.
9. **No worker.** Worker execution is not adopted. The engine runs in the calling thread and its blocking is documented.
   A new ADR can reopen this with a study that uses a packed-buffer result path.
10. **Durable Objects SQLite is a service-class integration**, not embedded. Its `int64` capability is false: integers
    come back as JavaScript numbers (rounded above 2^53-1) and bigint parameters are refused, which the error mapper
    reports as a typed error. D1 is not decided here.
11. **The ledger is the record.** Where the roadmap's SQLite claims differ from the FS-08 table (no binding has a
    collation API; `serialize` of a WAL database cannot be deserialized; Durable Objects does not fit embedded), the FS-08
    table wins.
12. **Library floor and open order (added 2026-12-22).** For the embedded engine of decisions 1 to 9:
    - The engine accepts only a SQLite library that has the WAL-reset fix [V EV-0024]: version 3.51.3 or later, 3.50.x
      with x >= 7, or 3.44.x with x >= 6. It reads `sqlite_version()` at open and refuses any other version with a typed
      error that names the version and the fixed releases.
    - At open the engine sets the pragmas of decision 6 in this order: `busy_timeout` first, then `journal_mode`,
      `synchronous`, `foreign_keys` [V EV-0025].
      *Note (2026-12-23): `journal_mode` is no longer set by default (ADR 063 decision 5, ADR 064 decision 8). On an
      opt-in to WAL it keeps this place in the order.*

## Consequences
- The integer rule costs x1.06 to x1.27 on a point select, x1.16 to x2.03 on 100 rows and x1.23 to x2.00 on 10,000 rows
  (medians of 21 runs per binding and runtime).
- On Node 22 `node:sqlite` lacks `serialize`, `deserialize`, statement `close`, the statement cache and `setAuthorizer`, so
  those capabilities are false there.
- EmbeddedCore (ADR 044) was run in FS-01 on `bun:sqlite` only. P2-T04 runs all three bindings against the final contract
  before EmbeddedCore can leave class ownership.
- SQLite work is synchronous: in FS-01 the binding blocked the event loop for 2.0 s behind another process's lock, connect
  included. Aborts and timeouts apply only while a caller is queued (ADR 044).
- The worker finding stands on measurements: it adds about 0.2 to 0.3 ms per request and never won latency; structured
  clone of 100,000 wide rows on Node 24 took 652 ms with a 173 ms block against 297 ms in-thread; it did cut the longest
  main-thread block to about 0.1 to 1.3 ms from a 10 ms query. A packed ArrayBuffer cut the transfer block from 173 ms to
  6 ms.

## Evidence
- `research/fs-08/README.md` and `results/`: integer rule verified on 882 of 882 result sets across three bindings and
  four runtimes, with failing negative controls; capability diff per binding and runtime; the worker matrix; Durable
  Objects rows (10 of 12 match the service shape, 1 the embedded shape, 1 neither).
- Not verified: production Cloudflare (everything is local workerd), `SQLITE_LOCKED` on `better-sqlite3`, D1, WASM, OPFS,
  macOS and Windows, allocations, the packed-buffer path under the integer rule. Reference reader was CPython's `sqlite3`
  (a different SQLite version).

## Basis
FS-08 findings; ADR 029, 039, 044, 005; the roadmap's FS-08 decision rule.

## Note (2026-12-22)
Decision 12 is new. Decisions 1 to 11 are not rewritten.

**Why these versions.** SQLite documents a WAL-reset database corruption bug that is likely present from 3.7.0 through 3.51.2 and fixed in 3.51.3 (2026-03-13) and later [V EV-0024]. It needs a database in WAL mode, two or more connections on one file, and writes or checkpoints at the same instant. The bindings that FS-08 ran bundle 3.54.1, so the rule refuses only a system or older library. The bindings were not re-run for this note.

**Backports.** SQLite also backported the fix to 3.44.6 and 3.50.7, so later patch releases of those two lines are accepted. The WAL page names the backports; the changes page lists the fix under 3.51.3 and later releases and has no entry for either backport.

**Why the order.** A busy handler is set per connection, and `PRAGMA busy_timeout` sets it. Without one, `SQLITE_BUSY` is returned at once on meeting a lock [V EV-0025]. Setting it first means that no later statement of the open runs without one. SQLite's documentation does not say that `busy_timeout` must come before the other pragmas, and a busy handler is not guaranteed to be invoked, so the order promises no successful open.

**Not decided here.** D1 (decision 10) and the SQLite-family service class (libSQL and Turso Cloud over Hrana, Turso Database, Durable Objects) are decided by FS-23 before P2-T04. Durable Objects stays in the service class as decision 10 says until then. Decision 12 does not apply to it: it authorizes neither `sqlite_version()` nor `busy_timeout` (FS-08).

**Not verified.** Whether `PRAGMA journal_mode=WAL` waits on the busy handler, and which lock it takes. None of the pages read says either.

**Sources.** <https://www.sqlite.org/wal.html>, <https://www.sqlite.org/changes.html>, <https://www.sqlite.org/releaselog/3_51_3.html>, <https://www.sqlite.org/c3ref/busy_handler.html>, <https://www.sqlite.org/pragma.html#pragma_busy_timeout>.

**Basis of decision 12.** The owner's task brief and the backlog item WR-02 (`spec/needs/2026-12-weekly-research.md`).

## Note (2026-12-23): the D1 HTTP API (ADR 071)
The D1 HTTP API is out of pre-1.0 scope. The D1 service engine takes the Workers binding only. Decisions 1 to 12 are not rewritten.

**The risk.** A caller outside a Worker has no D1 target. The REST pages type `params` as an array of strings (FS-23, documentation only, not run): a core that sends every value as a string could store a number in an untyped column as text, without an error. Nothing was run against the API, so neither the type rule nor the atomicity of its batch is known. Adding it later needs its own evidence and a new ADR.
