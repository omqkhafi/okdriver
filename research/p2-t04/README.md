# P2-T04: allocation budget of the pooled query path

Spec area: Driver Contract (`spec/driver-contract/contract.json`, `hot-path.allocation-budget`). ADR 065.

Base: `origin/main` at `14c7f77650597d95e3f6919ae511c0b37ee19ae2`. Run date 2026-12-23 (UTC). Bun 1.5.0, Node 24.24.0, PostgreSQL 19.0 in Docker on loopback (host network), trust login, 4 vCPU Intel Xeon 2.10 GHz.

## Reproduce

From the repository root, with the server at `OKDRIVER_PG` (default `127.0.0.1:55440/postgres/okd`):

```
bun research/p2-t04/scripts/run.ts /path/to/node24    # the gate; exits non-zero over the margin
# also needs MySQL 8.4 at OKDRIVER_MYSQL (127.0.0.1:55306/root/okd) and MariaDB 11.4 at OKDRIVER_MARIADB (127.0.0.1:55307/root/okd)
bun research/p2-t04/scripts/time.ts /path/to/node24   # timing, report only
```

## Gate

`rules.json` (hash in `results/rules.sha256`) was written before the first run: the whole path, `pool.query("SELECT $1::int8", [v])` with object rows, may allocate at most **256 B** per query more than a direct client that returns a bare bigint (`scripts/direct-pg.ts`: own socket, `onread`, exact-size request). Raw windows: `results/alloc.json`.

| runtime | callers / connections | direct B | whole path B | added B | verdict |
| --- | --- | --- | --- | --- | --- |
| Bun 1.5.0 | 1 / 1 | 769 | 997 | 228 | pass |
| Bun 1.5.0 | 64 / 8 | 1112 | 998 | -114 | pass |
| Node 24.24.0 | 1 / 1 | 866 | 1114 | 248 | pass, by 8 B |
| Node 24.24.0 | 64 / 8 | 1721 | 1071 | -650 | pass |

The negative figures are the direct side's own queue: its callers wait through a promise per wait, and the whole path's coordinator does not. They are not a saving of the protocol path. **The 1 / 1 rows are the ones that bind.**

The first runs failed (Bun +457 B, Node +399 B). The margin was not changed. What was changed: one promise executor for all queries in place of a closure per call; closures moved out of per-query methods, whose scope object was built on every call; an integer monotonic clock in place of `Date.now()`; and a smaller request object. On Node the 1 / 1 cell then sat on the line (256 and 257 B over repeated runs) until the options field was moved to a second class.

### How a cell is judged

`rules-processes.json` (hash in `results/rules-processes.sha256`), committed before the first run under it, for every cell of the gate. Each side runs in **5 fresh processes, the sides alternating**, and its figure is the **median process**. `run.ts` prints the lowest and highest process beside it. Margins, statements and window sizes did not change. `--only "node mysql 1/1"` runs one cell and writes no result file. Before this, one process per side decided a cell; the figures in the tables of this file were taken that way.

The cause, on Node 24.24.0 and the MySQL direct client with one caller (EV-0247): some processes read 753 B where the others read 793 B, in all five windows. 8 of 159 processes did, about 5%.

- A sampling heap profile with object sizes, taken in an extra window after the measured ones, puts the whole difference at one site: allocations made in the frames of the harness's own worker loop, about 40 B per query. Node's stream functions allocate the same in both kinds; only their inlining differs.
- With `--trace-opt` and `--trace-deopt`, the four low processes traced never compiled Node's internal `writeGeneric` with TurboFan: its Maglev code was dropped ("dependent prototype chain changed") and not replaced by a TurboFan compile. The processes at 793 B did compile it.
- With compilation on the main thread (`--no-concurrent-recompilation`, `--single-threaded`, `--predictable`; one run of each) the direct client reads 753 B. So the split follows the timing of V8's background compiler.
- **Not shown:** which object the 40 B are, and that `writeGeneric` causes it rather than goes with it. The profiler gives sizes of folded allocations, not types.
- **Not removed from the harness:** the flags that make compilation deterministic also move the whole path (1046 B to 1076 B with the first three, 1021 B with `--no-maglev`), so they change what the gate measures.

### How bytes are counted

- Node: `heapUsed` plus `arrayBuffers` delta, with a young generation of 1024 MiB; a run in which a collection happens is refused.
- Bun: `BUN_JSC_useGC=false`, `heapUsed` delta, plus the bytes asked of `Buffer.alloc`, `allocUnsafe` and `from`, which `heapUsed` does not include. A buffer made any other way is not counted, on either side.
- Figures of one runtime are not comparable with the other's.

## MySQL-family cells (P2-T03d)

`rules-mysql.json` (hash in `results/rules-mysql.sha256`), committed before the first run: the same 256 B over a direct client (`scripts/direct-mysql.ts`), with `SELECT CAST(<n> AS SIGNED) AS v` in the text protocol. MySQL 8.4.13 and MariaDB 11.4.14. CI runs one job per engine and runtime, all of them in a full run and on a pull request those the change reaches (ADR 078), and the job `alloc-gate` passes only when every planned one did. With the hand-written cores (`tools/gen-protocol/bench/gate-p2-t03d-before.json`) and with the generated readers that replaced their parsers (`…-after.json`):

| runtime | engine, callers / connections | added B, hand-written | added B, generated |
| --- | --- | --- | --- |
| Bun 1.5.0 | MySQL 1 / 1 | 229 | 229 |
| Bun 1.5.0 | MariaDB 1 / 1 | 228 | 229 |
| Node 24.24.0 | MySQL 1 / 1 | 253 | 253 |
| Node 24.24.0 | MariaDB 1 / 1 | 253 | 253 |

With 64 callers on 8 connections every cell adds less than nothing, for the reason given above.

## Timing (report only, PS-STD-01)

Direct client against the whole path, back to back in segments of 30 000 queries, order alternating per pair, 24 pairs per cell over 4 processes; client on CPUs 0-1, server on 2-3. Ratio is whole path over direct: median of the pairs with a bootstrap 95% interval. `A/A` is the direct client on both sides. Raw: `results/timing.json`.

| runtime | callers / conns | A/A wall | wall | wall µs direct → path | A/A CPU | CPU |
| --- | --- | --- | --- | --- | --- | --- |
| Node | 1 / 1 | 0.987 [0.972, 1.004] | 1.027 [1.014, 1.056] | 64.1 → 65.4 | 0.999 [0.980, 1.016] | 1.076 [1.053, 1.116] |
| Node | 64 / 8 | 0.987 [0.939, 1.035] | 1.046 [1.007, 1.118] | 16.1 → 17.2 | 0.970 [0.942, 1.036] | 1.119 [1.015, 1.197] |
| Bun | 1 / 1 | 1.024 [0.991, 1.028] | 1.045 [1.014, 1.058] | 68.1 → 70.5 | 1.016 [1.001, 1.026] | 1.061 [1.021, 1.085] |
| Bun | 64 / 8 | 1.038 [1.005, 1.077] | 1.022 [0.967, 1.063] | 18.5 → 18.8 | 1.032 [1.003, 1.074] | 1.023 [0.960, 1.089] |

Read with the A/A column: on Bun with 64 callers the null check itself is off by 1.03 to 1.04, so that cell says nothing. On Node the whole path costs 2 to 5% more wall time and 8 to 12% more client CPU, in intervals that are wide with 64 callers.

## Not measured

Allocation on SQLite; `pool.transaction`, `connect()` and a held connection's `query`; calls with options; more than one row or column; TLS; any remote link.
