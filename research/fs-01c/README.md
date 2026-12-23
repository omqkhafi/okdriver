# FS-01c: what each FS-01 contract costs, why 64 callers cost so much, and a cheaper shape

Research only. This folder holds two copies of the PostgreSQL walking skeleton (`src/before` is the FS-01b copy, `src/after` the redesign), a
paired harness, the frozen rule, profiles and raw results. It changes no OKDriver source. Outside it: `spec/evidence/EV-0110.json` to `EV-0112.json`
and the dated note under ADR 044 decision 2. Spec area: none yet. Feature record: none (research).

Base: `origin/main` at `82734be06140ab01df0420b81d2ce04cc5eb843f`. Run date 2026-12-23 (UTC). Bun 1.5.0, Node 24.24.0, PostgreSQL 19.0.

## Result

**Outcome (c)** of `rules.json` (hashed before the recorded runs): a contract did not get under 1.05. The direct-against-direct check held in all
four phase and runtime cases.

| contract (ladder step) | before | after the redesign |
|---|---|---|
| WireCore (direct to 2) | measurable, both runtimes | **measurable**: Bun passes with 1 caller; 64 callers CPU 1.067, +0.5 us a query. Node inconclusive (1.125 CPU) |
| Transport (2 to 3; not a candidate) | pass | pass |
| ExecutionCoordinator + ConnectionPool (3 to 4) | measurable | Bun **pass** in all cells; Node inconclusive (interval too wide, not over the line) |
| Session, CodecRegistry, error mapper, descriptor (4 to 5) | measurable | **measurable**: passes with 1 caller; 64 callers Bun 1.093 CPU (+0.9 us), Node wall 1.132 (+1.5 us) |

The redesign removes most of the cost and not all of it. Whole path over direct, CPU, 64 callers over 8: Bun 2.498 to 1.068, Node 2.174 to 1.261.
Added CPU per query: Bun +14.6 to +0.6 us, Node +17.5 to +3.7 us. With 1 caller on Bun the whole redesigned path **passes** (wall 1.009, CPU 1.030).

## Per-step tables

Ratio is side B / side A of each pair: median [95% CI]. **M** measurable, **w** inconclusive (log width above ln 1.10, or the interval straddles
1.05), ok the null check. Every cell is 128 pairs. Base and rung microseconds, log widths and verdicts per cell: `results/tables.md`.

### Wall time, before the redesign

| step | Bun, 1 caller | Node, 1 caller | Bun, 64 over 8 | Node, 64 over 8 |
|---|---|---|---|---|
| A/A | 1.000 [0.995, 1.003] ok | 0.999 [0.996, 1.004] ok | 1.001 [0.991, 1.010] ok | 1.005 [0.993, 1.017] ok |
| direct to 2: WireCore | 1.085 [1.079, 1.091] **M** | 1.125 [1.121, 1.128] **M** | 1.721 [1.684, 1.758] **M** | 1.783 [1.744, 1.840] **M** |
| 2 to 3: Transport | 1.000 [0.997, 1.003] pass | 1.010 [1.006, 1.014] pass | 1.005 [0.993, 1.018] pass | 1.006 [1.001, 1.010] pass |
| 3 to 4: coordinator, pool | 1.017 [1.012, 1.021] pass | 1.030 [1.025, 1.034] pass | 1.190 [1.162, 1.204] **M** | 1.106 [1.102, 1.112] **M** |
| 4 to 5: session, codecs, errors, descriptor | 1.023 [1.018, 1.029] pass | 1.028 [1.020, 1.034] pass | 1.131 [1.124, 1.140] **M** | 1.048 [1.036, 1.057] w |
| whole path, direct to 5 (reported only) | 1.168 [1.155, 1.182] **M** | 1.196 [1.187, 1.206] **M** | 2.306 [2.214, 2.401] **M** | 2.054 [2.001, 2.106] **M** |

### Wall time, after the redesign

| step | Bun, 1 caller | Node, 1 caller | Bun, 64 over 8 | Node, 64 over 8 |
|---|---|---|---|---|
| A/A | 1.000 [0.995, 1.004] ok | 0.998 [0.994, 1.001] ok | 1.001 [0.993, 1.010] ok | 1.012 [0.984, 1.026] ok |
| direct to 2: WireCore | 1.007 [1.004, 1.009] pass | 1.007 [1.001, 1.012] pass | 1.057 [1.046, 1.065] w | 1.115 [1.046, 1.166] w |
| 2 to 3: Transport | 1.000 [0.995, 1.004] pass | 1.003 [0.996, 1.009] pass | 0.997 [0.986, 1.003] pass | 0.987 [0.967, 1.011] pass |
| 3 to 4: coordinator, pool | 1.000 [0.996, 1.005] pass | 1.023 [1.016, 1.030] pass | 0.941 [0.932, 0.947] pass | 0.940 [0.886, 0.985] w |
| 4 to 5: session, codecs, errors, descriptor | 1.005 [1.001, 1.008] pass | 1.011 [1.005, 1.016] pass | 1.081 [1.062, 1.095] **M** | 1.132 [1.080, 1.170] **M** |
| whole path, direct to 5 (reported only) | 1.009 [1.005, 1.016] pass | 1.043 [1.030, 1.054] w | 1.049 [1.024, 1.067] w | 1.190 [1.110, 1.280] w |

### CPU time, before the redesign

| step | Bun, 1 caller | Node, 1 caller | Bun, 64 over 8 | Node, 64 over 8 |
|---|---|---|---|---|
| A/A | 1.000 [0.995, 1.004] ok | 0.999 [0.991, 1.010] ok | 0.999 [0.987, 1.012] ok | 1.002 [0.993, 1.019] ok |
| direct to 2: WireCore | 1.225 [1.211, 1.243] **M** | 1.345 [1.305, 1.368] **M** | 1.782 [1.738, 1.824] **M** | 1.817 [1.771, 1.881] **M** |
| 2 to 3: Transport | 1.000 [0.995, 1.004] pass | 1.006 [1.000, 1.013] pass | 1.004 [0.993, 1.017] pass | 1.007 [1.000, 1.013] pass |
| 3 to 4: coordinator, pool | 1.037 [1.033, 1.042] pass | 1.059 [1.049, 1.076] w | 1.197 [1.169, 1.210] **M** | 1.136 [1.128, 1.144] **M** |
| 4 to 5: session, codecs, errors, descriptor | 1.048 [1.038, 1.064] w | 1.064 [1.046, 1.080] w | 1.137 [1.128, 1.147] **M** | 1.045 [1.031, 1.067] w |
| whole path, direct to 5 (reported only) | 1.407 [1.386, 1.425] **M** | 1.491 [1.454, 1.545] **M** | 2.498 [2.447, 2.541] **M** | 2.174 [2.100, 2.297] **M** |

### CPU time, after the redesign

| step | Bun, 1 caller | Node, 1 caller | Bun, 64 over 8 | Node, 64 over 8 |
|---|---|---|---|---|
| A/A | 1.000 [0.996, 1.004] ok | 0.997 [0.984, 1.016] ok | 0.999 [0.991, 1.009] ok | 1.012 [0.983, 1.030] ok |
| direct to 2: WireCore | 1.012 [1.005, 1.018] pass | 1.049 [0.989, 1.091] w | 1.067 [1.055, 1.077] **M** | 1.125 [1.021, 1.183] w |
| 2 to 3: Transport | 1.002 [0.999, 1.005] pass | 1.002 [0.986, 1.014] pass | 0.996 [0.987, 1.006] pass | 0.990 [0.966, 1.007] pass |
| 3 to 4: coordinator, pool | 1.007 [0.997, 1.013] pass | 1.023 [0.977, 1.156] w | 0.930 [0.920, 0.939] pass | 0.928 [0.894, 1.043] w |
| 4 to 5: session, codecs, errors, descriptor | 1.010 [1.003, 1.017] pass | 1.038 [1.032, 1.044] pass | 1.093 [1.074, 1.112] **M** | 1.145 [1.085, 1.236] w |
| whole path, direct to 5 (reported only) | 1.030 [1.020, 1.039] pass | 1.161 [1.137, 1.182] **M** | 1.068 [1.058, 1.081] **M** | 1.261 [1.147, 1.338] w |

### Added CPU time, microseconds per query (difference of the two medians), before to after

| step | Bun, 1 caller | Node, 1 caller | Bun, 64 over 8 | Node, 64 over 8 |
|---|---|---|---|---|
| direct to 2: WireCore | +4.0 to +0.3 | +8.6 to +1.3 | +6.3 to +0.6 | +11.8 to +1.8 |
| 2 to 3: Transport | -0.1 to +0.0 | +0.3 to +0.1 | +0.1 to -0.1 | +0.1 to +0.1 |
| 3 to 4: coordinator, pool | +0.8 to +0.1 | +2.1 to +1.6 | +3.0 to -0.7 | +3.5 to -0.7 |
| 4 to 5: session, codecs, errors, descriptor | +1.0 to +0.2 | +2.1 to +1.1 | +2.4 to +0.9 | +1.5 to +1.9 |
| whole path, direct to 5 (reported only) | +8.0 to +0.6 | +13.2 to +4.1 | +14.6 to +0.6 | +17.5 to +3.7 |
| direct client itself (whole-path run) | 19.2 | 25.9 | 9.7 | 15.1 |

## Root cause of the 64-caller cost

Profiled on the FS-01 shapes, rung 2 (`PgCore` on a raw socket) against direct. Files: `results/profiles.jsonl`, `results/ablation.jsonl`.

**Ruled out.** Per query, direct and rung 2 are identical: 1 socket write of 83 bytes, 1 data event, at most 1 statement in flight per connection,
6 promises (Node, 64 callers), 1 microtask turn from the data event to the caller (1 caller). So the gap is not lost pipelining (the direct rung
does not pipeline either, and ADR 058's scheduler is on neither side), not lost write coalescing, and not extra awaits at rung 2.

**Cause: allocation per query and per message.**

| Node, sampled heap bytes per query | 1 caller | 64 over 8 |
|---|---|---|
| direct | 1409 | 2213 |
| rung 2 | 4724 | 5469 |
| full path (rung 5) | 8173 | 8806 |
| redesigned rung 2 | 1501 | 2305 |
| redesigned full path | 2121 | 2209 |

(The bytes include the harness's own.) The paired split of rung 2 (exploratory, 16 pairs a cell, before the rule was hashed), added CPU
microseconds per query at 64 callers:

| variant against direct | Bun | Node |
|---|---|---|
| all of rung 2 | +6.2 | +10.6 |
| direct encode, then copied through a new `ByteWriter` and `take()` | +1.5 | +5.9 |
| FS-01 encode, direct receive | +1.6 | +7.5 |
| direct encode, FS-01 receive | +3.4 | +6.5 |

- **Node: the write side.** `new ByteWriter` makes a `Uint8Array(128)` with its own `ArrayBuffer` and a `DataView`, and `take()` makes a second
  `ArrayBuffer`. Copying the same bytes through them costs more than half of rung 2. The direct client takes its buffer from Node's pool.
- **Bun: mostly the read side.** A `DataView` per chunk and per message body, a `subarray` per message, a `slice` per value, an event array and
  event object, a result object, and a text decode of the column name and the command tag on every query.
- The two halves do not add up (Node 7.5 + 6.5 against 10.6), so read them as sizes, not shares.
- **Why 64 callers look so much worse than 1.** The added cost does not shrink when the client gets busy (it grows: WireCore step +4.0 to +6.3 us on
  Bun, +8.6 to +11.8 on Node), while the direct client's own CPU per query falls by about half, because wake-ups and reads are shared between
  callers. The same or more microseconds over half the base.
- One row per query here, so per-row and per-query allocation are not separated. No separate cost was found for indirect calls.
- The full path added 8 promises a query over direct (14 against 6, Node) and 3 microtask turns, and an `addEventListener` for every queued caller
  (0.4 us in the Node profile).

## The redesigned shapes (`src/after`)

| contract | what changed |
|---|---|
| WireCore | `query(sql, params)` returns one exactly sized `Buffer.allocUnsafe`; no writer object, no `EncodedParam` per parameter. `receive` reads in place by offset: no `DataView`, no `subarray` per message, no event objects; it calls a sink. Column names and decoders are reused while the `RowDescription` bytes are identical. The command tag is read without decoding it |
| CodecRegistry | a decoder is `(buf, start, end)`, so no slice per value. Parameter encoding moved into the engine's core |
| Transport | `write` takes one chunk, not an array |
| Coordinator, pool | callbacks, granted in the caller's stack: no promise, lease object or wrapper. A signal listener only when the caller passed a signal and has to queue |
| Session | the oldest request in its own field (a push into an emptied array allocates); requests are answered by `done` or `fail` |
| Client | one promise per query; one object is the admission waiter, the pool waiter and the request. On Node, 4 promises a query against direct's 6 |

`platform/` and `transports/` name no engine and import none (`scripts/after.test.ts`). All nine rungs and the direct client send byte-identical
startup and statement bytes on both runtimes (`results/bytes.txt`). Behaviour kept and tested against the server: values and column names,
affected rows, the error classes and redaction, commit and rollback, abort before and while queued, queue timeout, a killed backend.

Behaviour that differs from the FS-01 shape:

- A failure found before sending (dead connection, unencodable parameter) is reported one microtask later, so a long queue of them cannot recurse.
- Decoders now run inside the socket's data handler. A decoder that throws fails its own statement (class `internal`, phase `fetch`).
- There is no lease object, so no guard against a double release: the client is the only caller of `release`.

## What is still over the line, and why

Diagnosis after the recorded runs, outside the rule (`results/sensitivity.md`; 4 processes of 8 pairs).

- **Segment length matters on Node.** Every segment opens fresh connections and forces a GC, and V8 then throws away optimised code
  ("embedded weak objects cleared" in `--trace-deopt`) and compiles it again, on threads that `cpuUsage` counts. The redesign has more
  functions to recompile than the direct client. With segments five times longer, the redesigned whole path on Node at 64 callers is 1.127 CPU
  (1.261 recorded), and on Bun 1.050 (1.068). The verdicts keep FS-01b's segment sizes.
- **WireCore** stays at 1.078 CPU with long segments at 64 callers, on both runtimes (+0.8 us Bun, +0.9 us Node), and at 1.01 to 1.02 with 1 caller. On
  Bun, the redesigned encode alone and decode alone are each 1.026. On Node each half alone is 1.14, more than the whole step, so **the Node cost
  is not attributed**. What the core does that the direct client does not: it computes lengths and writes the SQL on each call (the direct client
  copies bytes prepared once), dispatches six messages, compares the `RowDescription` and builds rows. That is a description of the code, not a
  measured split.
- **Client and session (4 to 5).** Part is the harness: rung 5 sits behind an `async` function that reads `rows[0][0]`, rung 4 does not. With the
  same wrapper on rung 4, the step at 64 callers is 1.045 CPU on Bun (1.093 recorded) and 1.109 on Node (1.145, wide). The rest is the driver:
  a `QueryResult` object, a larger request object and the session layer.
- **Coordinator and pool read below 1.00 at 64 callers** because rung 3 uses the harness's own small pool, which awaits twice per query. That step
  compares the redesigned coordinator and pool with that stand-in, not with nothing.

## Proposed decision (for P2-T04, by a new ADR)

Shape rules for the query hot path. "Evidence" says what this study showed; no rule alone was measured except the first.

| rule | evidence |
|---|---|
| 1. The request is one buffer of exact size from the runtime's pool; no `ArrayBuffer` per query | Node +5.9 us of +10.6 (split above) |
| 2. Read the reply in place: no `DataView`, `subarray` or `slice` per message or value; decoders take `(buf, start, end)` | part of the decode half, +3.4 us Bun, +6.5 us Node |
| 3. A core reports through a sink's methods, not arrays of event objects | part of the same |
| 4. One promise per query from caller to socket; admission and checkout grant through callbacks, in the caller's stack | step 3 to 4: measurable before, Bun passes after |
| 5. No lease, wrapper or closure per checkout; no signal listener without a caller's signal | same |
| 6. Reuse column metadata while the description bytes are unchanged | not measured alone |
| 7. No push into an empty array on the hot path | a heap sample of an earlier redesign showed 151 B a query from one |
| 8. Track heap bytes per query as an exact number beside timing (PERF.md), against the direct client | 8806 to 2209 B; direct 2213 |
| 9. The gate states the segment length, and reports a long-segment run for Node | 1.261 recorded against 1.127 long |

These rules do **not** bring every step under 1.05. WireCore and the client and session layer stay measurably over at 64 callers. P2-T04 has to
decide whether to accept that cost (under 1 us a query on Bun for each), to measure a prepared-frame cache and a flatter client, or to leave
those two engine-owned.

## Method

As FS-01b (paired segments in one process, ABBA, 8 processes of 16 pairs, 3,000 queries with 1 caller, 10,000 with 64 over 8, percentile bootstrap
over processes then pairs, client on CPUs 0-1, server on 2-3) with two changes, both in `rules.json`: side A is the rung before, and the width
gate is on the log ratio, `ln(hi) - ln(lo) <= ln 1.10`, so a high ratio is not penalised by its size. Each phase has its own A/A.

Disclosures:

- Before the rule was hashed and committed: profiles, the split of rung 2, microbenchmarks, and short exploratory runs of the redesigned steps (2
  processes of 6 pairs) that led to three changes of `src/after` and one of the harness (rung 4's class was made once, not per segment).
  The thresholds are from the task and did not move. The exploratory runs of the redesign are not kept.
- The recorded runs used commit `c427cc6`. Afterwards `rungs.ts` and `ablate.ts` gained diagnosis-only rungs, and `sensitivity*.ts` were added.
- Nothing was committed or pushed while a timed run was going. No single run took 15 minutes.

## Not verified

- One VM, loopback, one server version, one statement, one row, one column. No network latency; a real round trip shrinks the wall ratios.
- The column-metadata reuse hits on every query here. A workload of changing statements pays the description decode each time.
- Pipelining and ADR 058's shared scheduler: the session keeps a queue, but never held more than one statement, and nothing batches writes.
- The structural verdicts are re-checked only as "no engine name or engine import in platform and transports", on PostgreSQL. The new shapes were
  not run on MySQL, MariaDB, SQLite or a service integration, so the two-class test of FS-01 is not re-run.
- The shapes assume Node's `Buffer`. No Workers or edge runtime was run. TLS, authentication, backpressure and large or split results were not timed
  (a reply split at any byte is tested).
- The direct client at 64 callers on Bun took 9.7 us of CPU here and 14.1 us in FS-01b, with the same code. Why was not studied; ratios across the
  two studies are not comparable, only paired ratios within a run.
- The order effect (median ratio by which side ran first) is in `results/summary.json` and was not studied.

## Not done (proposals)

- A prepared-frame cache for the encoder, and a split of the Node WireCore cost with a tool that sees compiled code (`perf`).
- A gate whose segments do not discard connections, so that re-optimisation is outside the number.
- Running the redesigned contracts on the other engines before P2-T04 writes the final ones.

## Reproduction

From the repository root, with Docker and a Node 24 binary:

```bash
research/fs-01c/scripts/pg.sh up
bunx tsc -p research/fs-01c/tsconfig.json
bun test research/fs-01c
bun research/fs-01c/scripts/bytes-proof.ts
for set in before after full; do
  bun research/fs-01c/scripts/run.ts $set bun
  bun research/fs-01c/scripts/run.ts $set node /path/to/node24
done
bun research/fs-01c/scripts/summarize.ts
research/fs-01c/scripts/profiles.sh /path/to/node24 > research/fs-01c/results/profiles.jsonl
bun research/fs-01c/scripts/sensitivity.ts bun
bun research/fs-01c/scripts/sensitivity.ts node /path/to/node24
bun research/fs-01c/scripts/sensitivity.ts bun - split
bun research/fs-01c/scripts/sensitivity.ts node /path/to/node24 split
bun research/fs-01c/scripts/sensitivity-summary.ts
research/fs-01c/scripts/pg.sh down
```
