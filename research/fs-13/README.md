# FS-13: is a generated FSM fast enough?

**Research code. No production claim.** Everything here is study code: it is never exported from `src/`, nothing in `src/` imports it, and
nothing says that any core in this folder is fit for use. This folder changes no OKDriver source, no ADR, no dependency (`package.json` and
`bun.lock` are untouched) and no root tooling. Spec area: none yet. Feature record: none (research). The numbers are one VM's, on the runtimes
and settings listed below; they are a bound for this setup, not a promise.

Base: `origin/main` at `86982c0df6c003ae4d21d512c0a1d54d6ae268ca`. The hand-written core is a copy of `research/fs-03/scripts/lib/core.ts` at
`874b3909f95b0e115f9721fdae7a073dd577360c` (see [SOURCES.md](SOURCES.md)). Nothing is imported across study folders.

Question (roadmap row FS-13, verbatim): *is a generated FSM fast enough?*
Prototype: *generated core versus a hand-written core for the same subset.* Measurement: *frame-parse and dispatch cost.*
Decision rule: *generated core is adopted if within noise; otherwise the generator emits specialised code until it is.*

## Findings in short

1. **The events are right, everywhere.** The hand-written core and all four generated levels produced the oracle's events in all 41,518 runs per core
   (whole stream, 24,866 single splits, one byte per chunk, 12,403 three-chunk splits, 4,220 seeded chunkings; 17 boundary classes, each hit) on Node 24.22.3,
   Bun 1.4.5 and the pinned workerd: **0 mismatches** in each of the three runtimes. All 14 planted cores that had to be caught were caught on all three, including
   the two the brief names: a generated core that drops a field (38,118 mismatching runs) and one that mis-dispatches a tag (27,100). Two fragmentation faults are invisible to the whole-stream run
   (0 mismatches) and were caught only by splits, each in the class it concerns: the header fault in the four classes inside the tag and length (301 of 301 splits each), the
   body fault at the last byte of a body (228 of 228). The generator's output is byte-identical in five environments (two Node 24 working directories with other time zones and locales,
   Node 22, two Bun 1.4.5 working directories) and equal to the committed files; a planted generator with a clock stamp and a random number was caught.
2. **The frozen rule adopts no level, because it has no verdict on node.** Two processes running the *same* hand-written core differed by a factor of up to 1.33 in one epoch of one cell and 0.54 in another
   (null band 26% to 46%, ceiling 25%), so all four node cells are unresolved. On Bun and workerd the null bands are 5% to 20% and 5% to 16%, every cell is resolved
   (the `shadow` plant, 2x work, is seen at 1.90 to 2.30 times), and the verdicts below are the rule's. See "Node, outside the frozen rule" for the node medians.
3. **Level 0 (generic, table-driven) is not within noise.** It is 1.53 to 3.37 times the hand-written core on Bun and 1.52 to 2.56 times on workerd (all eight resolved cells, outside the band)
   and, on node, outside even the unresolved bands (1.44 to 3.63). It allocates 3.3 to 9.5 times as many bytes per message on node. The cost is the interpreter: a `Map` lookup, an argument array per
   message and a spread call per event.
4. **Level 1 (inlined switch) is the first level within noise.** Median ratio to the hand-written core 0.96 to 1.03 on Bun and 1.01 to 1.08 on workerd, all eight resolved cells inside the band
   (the closest, workerd `mixed-16k`, is 1.08 against a band of 8%), and allocation 0.97 to 1.00 of the hand-written core's on node. The step from level 0 to level 1 is what closed the gap
   (level 1 over level 0: 0.26 to 0.72 of the time on every runtime and cell). Level 1 keeps fs-03's per-frame view, `DataView` and tuple, so its cost matches the hand-written core by construction.
5. **Level 2 (no per-frame allocation) removes most of the cost on 16 KiB chunks and adds cost on small chunks.** On `data-16k` and `mixed-16k` it is 0.17 to 0.41 of the hand-written core's time
   and 0.03 to 0.20 of its allocation. On `data-fragmented` it is 1.02 on Bun, **1.17 on workerd (outside a band of 6%)** and 1.40 on node (unresolved), and allocates 1.21 times the hand-written core's bytes,
   because it builds one `DataView` per pushed chunk and the fragmented cells push about 2.8 chunks per message. It does not pass the rule on workerd or on allocation.
6. **Level 3 (fixed-width fields read directly) closes that gap.** Within noise or faster on every resolved cell (0.23 to 0.46 on Bun, 0.21 to 0.78 on workerd) and 0.02 to 0.77 of the allocation. Level 3
   over level 2 on the fragmented cells: 0.44 to 0.72. The hand-written core here is fs-03's, untuned, so "faster" is relative to code that makes one view and two `DataView`s per `DataRow`;
   it is not a statement about the best a person could write.
7. **Size.** Minified and gzipped, levels 1 to 3 are 1,206, 1,192 and 1,183 bytes against 1,207 for the hand-written core; minified, 1.23 to 1.35 times; level 0 1.62 times (a schema table and an interpreter).
   Source text 7.7 to 8.0 KB against 6.1 KB. The generator is 316 lines and the table 60 lines.
8. **What the instrument can and cannot see.** A core doing all its work twice (`shadow`) is seen in all 8 resolved cells (1.90 to 2.30); one that decodes every frame twice (`redo-all`) in all 8 (1.09 to 1.78); one that
   decodes every fourth frame twice (`redo-quarter`, about +25% of decode) in 5 of the 8. "Within noise" here therefore means "not slower than 5% to 20% on Bun and workerd", not "equal".

## The rule, frozen first

`rules-v1.json` was written before any recorded benchmark run (`frozenAt` is inside the file). `rules.json` is version 2: it amends version 1 in one
place after the first recorded runs, the allocation plant, for a defect of the instrument that the rule's own sensitivity check exposed (Defects; `supersedes` in the
file says what changed and why; nothing about timing changed, so the timing files carry the v1 hash and v2 accepts them for that). Both are applied by `scripts/apply-rules.ts`, which
refuses a result file that carries another rules hash, started before the `frozenAt` of the hash it carries, did not reach its budget, or whose cores did not all compute the same
checksum on the same stream. In words:

- **Cells.** Four per runtime: a stream dominated by `DataRow` (5 result sets of 1,000 rows, 99.5% `DataRow`) and a mixed stream (SASL login, then 400
  small statements with notices and errors), each fed in 16,384-byte chunks and in chunks of 1 to 127 bytes (a seeded generator, so every boundary
  class occurs often).
- **Cost.** ns per message (elapsed over passes times messages per pass; a pass feeds the whole cell through one core) and bytes allocated per
  message. Both cores deliver the same events to the same sink; the sink consumes every value, so a core cannot skip decoding and look fast.
- **Noise floor from a null comparison.** The hand-written core runs a second time in a second, separate host (`hand-null`). Per epoch, ratio =
  epoch value of a core over epoch value of `hand`, where the epoch value is the minimum over 7 rounds of a sample of at least 120 ms. The band of a
  cell on a runtime is `max(0.05, the largest |hand-null / hand - 1| over the 9 epochs)`. "Within noise" is: the median over the epochs of the
  core's ratio is at most `1 + band`. It is one-sided: a core that is faster than the hand-written one passes (and is flagged faster when below
  `1 - band`).
- **Resolved cells only.** A cell is unresolved, and gives no verdict, if its null band is above 0.25, or if the `shadow` plant (a core that does all
  its work twice) is not above `1 + band`: then the instrument could not see a slower core there. A level with an unresolved cell has no verdict on
  that runtime and cannot be adopted.
- **Allocation (node only).** bytes per message of the level at most `1 + band` times the hand-written core's, band from the same kind of null
  (`hand-null`, floor 0.05), with an allocation plant that has to be seen.
- **Adoption.** The events are right everywhere (below), the level's time verdict is `pass` on node, bun and workerd, and its allocation verdict
  is `pass`. The adopted level is the first of s0, s1, s2, s3 that satisfies all of it; if none does, the answer is that no level was within noise.

The rule was tried on a toy before any recorded timing run (`scripts/toy-rule.ts`): synthetic result files in the real schema go through the real
verdict function, and each scenario says in advance what the rule must answer. The version 1 toy passed before the timing runs; after the amendment the toy was extended
(hash handling) and run again before the allocation run, and only that run's summary is committed (`results/toy/summary.json`):

<!-- table:toy -->
| scenario | expected | got | band (node, widest cell) | ok |
| --- | --- | --- | --- | --- |
| generic is 1.6x slower, switch is equal, the rest faster | s1-switch | s1-switch | +-15% | yes |
| switch is 2% slower on a quiet instrument: inside the floor band, adopted | s1-switch | s1-switch | +-5% | yes |
| the generic core is already equal | s0-generic | s0-generic | +-15% | yes |
| switch is 15% slower than the band: first adoption at the third level | s2-no-alloc | s2-no-alloc | +-5% | yes |
| switch is 4% slower: the verdict must follow the band the null measured | by-band | none | +-5% | yes |
| every level 1.1x slower with a quiet instrument: nothing is adopted | none | none | +-5% | yes |
| too noisy: process noise 30%, band above bandMax, no verdict anywhere | none | none | +-372% | yes |
| insensitive: the shadow plant (2x) shows as 1.02x | none | none | +-15% | yes |
| allocation: switch allocates 2x the hand-written core, others do not | s2-no-alloc | s2-no-alloc | +-5% | yes |
| allocation plant not detected (the plant allocates as much as the hand-written core) | none | none | +-15% | yes |
| one runtime fails: workerd 1.3x slower on the switch level | s2-no-alloc | s2-no-alloc | +-5% | yes |
| fast but wrong: one mismatch in the correctness run | none | none | +-15% | yes |
| budget not reached: 8 epochs instead of the frozen number | none | none | - | yes |
| timing result carries a hash that is neither version | none | none | - | yes |
| timing result with the version 1 hash but started before version 1 was frozen | none | none | - | yes |
| allocation file carries the version 1 hash | none | none | +-15% | yes |
| allocation file started before version 2 was frozen | none | none | +-15% | yes |
| a core computed another checksum than the hand-written one | none | none | - | yes |
<!-- /table:toy -->

Pilot runs (4 epochs, 6 rounds, in the ignored `work/pilot/`) came before `rules.json`; they chose the estimator (minimum over rounds), the
`shadow` plant and the split of node flags between timing and allocation hosts. They are not results.

## What was built

```
table/messages.json      the message table (a data file; the roadmap's DSL does not exist yet)
gen/generate.ts          the generator: table -> one TypeScript core, four levels, nine planted faults
cores/hand.ts            the hand-written core: fs-03's framing and dispatch, adapted to the event contract (SOURCES.md)
cores/generated/         the four committed generator outputs, one per specialisation step
cores/plants/            deliberately wrong generator outputs, used only to test the instruments
lib/                     event contract, independent oracle, corpus, streams, chunking, sinks, benchmark loop
scripts/                 conformance, determinism, benchmark driver and hosts, rule, report, README tables
results/                 every committed result file; README tables are built from them only
```

**Subset.** `Authentication` (Ok, CleartextPassword, MD5Password, SASL, SASLContinue, SASLFinal; any other code is `authenticationUnknown`),
`ParameterStatus`, `BackendKeyData`, `ReadyForQuery`, `RowDescription`, `DataRow`, `CommandComplete`, `ErrorResponse`, `NoticeResponse`,
`ParseComplete`, `BindComplete`; any other tag is `unknownMessage`. Framing is the PostgreSQL one: tag byte, int32 length that counts itself,
payload; a length below 4 or above 2^30 + 4 is a `ProtocolError`.

**Event contract** (`lib/events.ts`). One method per message or sub-element (`dataRow(count)` then `dataRowColumn(buf, off, len)` per column,
`rowDescription(count)` then `rowDescriptionField(...)` per field, `errorResponse()` then `errorResponseField(code, value)`, and so on). Strings
are decoded UTF-8; bytes are a window `(buf, off, len)` on a buffer that is valid only during the call (fs-03's lifetime rule), `len` -1 for a NULL
column. Both kinds of core implement exactly this, so the sink is the same and the events are comparable.

**The generator** reads the table and emits a core. It is pure: the output depends on the table text, the level and the plant name. The levels are
cumulative, each adds one thing, in the order the brief names them:

| level | file | what it does |
| --- | --- | --- |
| 0 generic | `s0-generic.ts` | table-driven: a schema literal, a `Map` lookup by tag, a field-by-field interpreter, a fresh argument array per message, `sink[name](...args)` |
| 1 inlined switch | `s1-switch.ts` | the dispatch is a `switch` on the tag; every message has its own straight-line decoder with static call sites. Still one payload view and one `DataView` per frame and a tuple per C string, like the hand-written core |
| 2 no per-frame allocation | `s2-no-alloc.ts` | decoders work on `(buf, off, end)` of the chunk: no payload view, no per-frame `DataView`, no tuple; one `DataView` per pushed chunk |
| 3 fixed-width fields read directly | `s3-fixed-width.ts` | integers are read from the bytes (`b[o] << 24 \| ...`); no `DataView` at all |

**Planted faults** (`cores/plants/`, `gen/generate.ts`): `drop-field` (the `typeMod` of a `RowDescription` field is read but delivered as 0),
`mis-dispatch` (`NoticeResponse` is delivered as `ErrorResponse`), `header-split` (a header assembled from two chunks gives a body length that still counts the four length bytes), `body-tail` (a partial body is dispatched one byte early); both of these have `MAX_PAYLOAD` cut to 1 MiB so that a misframed stream cannot ask for a gigabyte, `nondeterministic` (a build stamp from the clock and a random number),
and for the instruments of speed: `alloc` (one `Uint8Array(64)` per message), `redo-all` and `redo-quarter` (every, or every fourth, frame decoded
twice, which also duplicates its events), `shadow` (a second whole decoder with a sink that does nothing runs on every chunk: the same events, about
twice the work). `drop-field` and `mis-dispatch` exist at all four levels, `header-split` and `body-tail` at levels 1 and 3 (the two framing templates), the rest once.

**Measuring hosts.** One host per core (a child process for node and bun, a workerd server for workerd), so each runs monomorphic call sites; all
pinned to the same two CPUs; started in a seeded shuffled order each epoch; samples interleaved across cores with the order rotated. Node
timing hosts run with default flags; the allocation host gets `--expose-gc` and a 64 MiB young generation so that one pass never triggers a
scavenge (a collection inside the window voids the repeat). workerd runs the repo's pinned binary on a generated capnp config with no network
service; the bundle is built by Bun's bundler from the same core file, unminified. Timing inside workerd uses `performance.now()`, which advances in
this build (checked against the driver's clock below).

| runtime | version |
| --- | --- |
| Node.js | v24.22.3 (`/opt/node24`; the VM default `node` is 22.23.5 and ran only the determinism check) |
| Bun | 1.4.5, `bun --revision` 1.4.5+a7733435c (the VM default is 1.4.4, used only as the package runner for `tsc`) |
| workerd | 2026-11-18, npm `workerd@1.20261118.1`, the repo's pin; compatibility date 2026-11-01 |
| host | 4 vCPU VM, the benchmark hosts pinned to CPUs 1 and 2, the driver to CPU 0 |

## Correctness first

Before any speed was looked at, every core was run against an oracle that shares no code with the cores or the generator. `lib/oracle.ts`
holds messages as plain values, encodes them to bytes, and writes out the events each message must produce, without parsing anything. A hand-written
core that disagrees with the oracle is as wrong as a generated one. The corpus (`lib/corpus.ts`):

<!-- table:corpus -->
| case | bytes | messages | events | expected error |
| --- | --- | --- | --- | --- |
| kitchen-sink | 1339 | 55 | 134 |  |
| short | 159 | 12 | 18 |  |
| login-sasl | 71 | 5 | 6 |  |
| large-frames | 205878 | 4 | 8 |  |
| bench-data-head | 10717 | 60 | 408 |  |
| bench-mixed-head | 12296 | 140 | 579 |  |
| bad-length-0 | 24 | 3 | 3 | bad message length 0 for type 68 |
| bad-length-1 | 24 | 3 | 3 | bad message length 1 for type 68 |
| bad-length-3 | 24 | 3 | 3 | bad message length 3 for type 68 |
| bad-length--1 | 24 | 3 | 3 | bad message length -1 for type 68 |
| bad-length--5 | 24 | 3 | 3 | bad message length -5 for type 68 |
| bad-length--2147483648 | 24 | 3 | 3 | bad message length -2147483648 for type 68 |
| bad-length-1073741829 | 24 | 3 | 3 | bad message length 1073741829 for type 68 |
| bad-length-2147483647 | 24 | 3 | 3 | bad message length 2147483647 for type 68 |
| bad-length-first-frame | 5 | 1 | 0 | bad message length 2 for type 90 |
<!-- /table:corpus -->

Every case is fed in five ways:

<!-- table:modes -->
| mode | what is fed | runs per core |
| --- | --- | --- |
| whole | the whole stream as one chunk | 15 |
| single-split | two chunks, every split offset (large frames: a stride and every offset within 7 bytes of a frame start) | 24866 |
| bytewise | one byte per chunk (cases up to 20,000 bytes) | 14 |
| pairs | three chunks, every pair of offsets (the 159-byte case) | 12403 |
| random | seeded chunkings with chunks of 0 to 64 bytes (0 to 9,000 for the large-frame case), empty chunks included | 4220 |
<!-- /table:modes -->

The single splits cover every boundary class of the framing and of the message bodies; the oracle knows where frames and fields start, so the
classes are counted from it, not from a core:

<!-- table:coverage -->
| boundary class | single splits made here |
| --- | --- |
| frame-start | 286 |
| after-tag | 301 |
| in-length-1 | 301 |
| in-length-2 | 301 |
| in-length-3 | 301 |
| body-start | 260 |
| body-interior | 22888 |
| last-body-byte | 228 |
| in-column-count | 155 |
| in-column-length | 2331 |
| column-start | 729 |
| in-column-data | 705 |
| column-end | 642 |
| in-cstring | 98 |
| cstring-end | 17 |
| in-fixed-field | 468 |
| after-field-code | 20 |
<!-- /table:coverage -->

The same run was made on Node 24, Bun 1.4.5 and inside the pinned workerd (`results/conformance-*.json`). The correct cores:

<!-- table:conformance -->
| runtime | core | runs | mismatches | event digest vs oracle |
| --- | --- | --- | --- | --- |
| node | hand | 41518 | 0 | equal |
| node | s0-generic | 41518 | 0 | equal |
| node | s1-switch | 41518 | 0 | equal |
| node | s2-no-alloc | 41518 | 0 | equal |
| node | s3-fixed-width | 41518 | 0 | equal |
| bun | hand | 41518 | 0 | equal |
| bun | s0-generic | 41518 | 0 | equal |
| bun | s1-switch | 41518 | 0 | equal |
| bun | s2-no-alloc | 41518 | 0 | equal |
| bun | s3-fixed-width | 41518 | 0 | equal |
| workerd | hand | 41518 | 0 | equal |
| workerd | s0-generic | 41518 | 0 | equal |
| workerd | s1-switch | 41518 | 0 | equal |
| workerd | s2-no-alloc | 41518 | 0 | equal |
| workerd | s3-fixed-width | 41518 | 0 | equal |
<!-- /table:conformance -->

The planted faults must be caught. Mismatching runs out of 41,518 per runtime; "whole: 0" means that the whole-stream run, which a core that fails only on fragmentation passes, showed no mismatch.
The column on the right says which split classes showed a mismatch (a fault in the header path shows in the length classes, and so on); the two cores right for speed-test purposes (`alloc`, `shadow`) must produce no mismatch:

<!-- table:plants -->
| planted core | node mismatches | bun | workerd | split classes where a mismatch showed (node) |
| --- | --- | --- | --- | --- |
| drop-field-s0 | 38118 | 38118 | 38118 | every class |
| mis-dispatch-s0 | 27100 | 27100 | 27100 | every class |
| drop-field-s1 | 38118 | 38118 | 38118 | every class |
| mis-dispatch-s1 | 27100 | 27100 | 27100 | every class |
| drop-field-s2 | 38118 | 38118 | 38118 | every class |
| mis-dispatch-s2 | 27100 | 27100 | 27100 | every class |
| drop-field-s3 | 38118 | 38118 | 38118 | every class |
| mis-dispatch-s3 | 27100 | 27100 | 27100 | every class |
| header-split-s1 | 9276 (whole: 0) | 9276 (whole: 0) | 9276 (whole: 0) | after-tag, in-length-1, in-length-2, in-length-3 |
| body-tail-s1 | 2780 (whole: 0) | 2780 (whole: 0) | 2780 (whole: 0) | body-start, last-body-byte, cstring-end, in-column-count, in-fixed-field, in-column-length, column-start, in-column-data |
| header-split-s3 | 9276 (whole: 0) | 9276 (whole: 0) | 9276 (whole: 0) | after-tag, in-length-1, in-length-2, in-length-3 |
| body-tail-s3 | 2780 (whole: 0) | 2780 (whole: 0) | 2780 (whole: 0) | body-start, last-body-byte, cstring-end, in-column-count, in-fixed-field, in-column-length, column-start, in-column-data |
| alloc-s1 | 0 (whole: 0) | 0 (whole: 0) | 0 (whole: 0) | none (events are right) |
| shadow-s1 | 0 (whole: 0) | 0 (whole: 0) | 0 (whole: 0) | none (events are right) |
| redo-all-s1 | 41212 | 41212 | 41212 | every class |
| redo-quarter-s1 | 38612 | 38612 | 38612 | every class |
<!-- /table:plants -->

**Determinism of the generator** (`scripts/determinism.ts`): every output is regenerated in five environments (two Node 24 working directories with
other time zones and locales, the VM's Node 22, two Bun 1.4.5 working directories) and compared by sha256 with the committed file; a planted
generator with a clock stamp and a random number must be caught.

<!-- table:determinism -->
| check | result |
| --- | --- |
| outputs regenerated | 20 |
| environments | node24 cwd=study TZ=UTC LANG=C; node24 cwd=/ TZ=Pacific/Auckland LC_ALL=tr_TR.UTF-8; node22 (repo default) cwd=study; bun 1.4.5 cwd=study TZ=UTC; bun 1.4.5 cwd=/ TZ=Asia/Kolkata |
| every output byte-identical to the committed file in every environment, and between two runs in one process | yes |
| planted nondeterministic generator: distinct hashes in three runs | 3 |
| planted generator caught | yes |
<!-- /table:determinism -->

## Results

### The streams

<!-- table:streams -->
| cell | stream | chunks | messages | bytes | DataRow | other messages |
| --- | --- | --- | --- | --- | --- | --- |
| data-16k | data | 54 x 16,384 B | 5025 | 884402 | 99.5% | ParseComplete 5, BindComplete 5, RowDescription 5, CommandComplete 5, ReadyForQuery 5 |
| data-fragmented | data | 13912, 1 to 127 B | 5025 | 884402 | 99.5% | ParseComplete 5, BindComplete 5, RowDescription 5, CommandComplete 5, ReadyForQuery 5 |
| mixed-16k | mixed | 18 x 16,384 B | 4246 | 293591 | 52.5% | AuthSASL 1, AuthSASLContinue 1, AuthSASLFinal 1, AuthOk 1, ParameterStatus 12, BackendKeyData 1, ReadyForQuery 401, ParseComplete 400, BindComplete 368, RowDescription 368, CommandComplete 368, NoticeResponse 61, ErrorResponse 32 |
| mixed-fragmented | mixed | 4598, 1 to 127 B | 4246 | 293591 | 52.5% | AuthSASL 1, AuthSASLContinue 1, AuthSASLFinal 1, AuthOk 1, ParameterStatus 12, BackendKeyData 1, ReadyForQuery 401, ParseComplete 400, BindComplete 368, RowDescription 368, CommandComplete 368, NoticeResponse 61, ErrorResponse 32 |
<!-- /table:streams -->

### Time

Per runtime and cell: the hand-written core's ns per message (median over the nine epochs of the per-epoch minimum), the null ratios, the band, and
each level's median ratio to the hand-written core (`w` within noise, `F` faster than the band, `OUT` slower than the band). "resolved" is the
rule's: null band at most 0.25 and the `shadow` plant seen.

<!-- table:timing -->
**node** (v24.22.3); ns per message of the hand-written core, null ratios, band, then median ratio to hand per level (w = within noise, F = faster than the band, OUT = slower than the band)

| cell | hand ns/msg | null (hand-null / hand) | band | s0-generic | s1-switch | s2-no-alloc | s3-fixed-width | resolved |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| data-16k | 236.8 | 1.01 to 1.33 | +-33% | 3.63 OUT | 0.98 w | 0.17 F | 0.20 F | NO |
| data-fragmented | 1337.7 | 0.54 to 1.07 | +-46% | 1.52 OUT | 0.99 w | 1.40 w | 1.05 w | NO |
| mixed-16k | 305.9 | 0.92 to 1.28 | +-28% | 2.14 OUT | 1.05 w | 0.37 F | 0.39 F | NO |
| mixed-fragmented | 771.7 | 0.74 to 1.13 | +-26% | 1.44 OUT | 1.04 w | 1.06 w | 0.76 w | NO |

**bun** (1.4.5+a7733435c); ns per message of the hand-written core, null ratios, band, then median ratio to hand per level (w = within noise, F = faster than the band, OUT = slower than the band)

| cell | hand ns/msg | null (hand-null / hand) | band | s0-generic | s1-switch | s2-no-alloc | s3-fixed-width | resolved |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| data-16k | 156.8 | 0.93 to 1.05 | +-7% | 3.37 OUT | 0.96 w | 0.25 F | 0.23 F | yes |
| data-fragmented | 946.2 | 0.95 to 1.04 | +-5% | 1.53 OUT | 0.99 w | 1.02 w | 0.45 F | yes |
| mixed-16k | 196.0 | 0.80 to 1.08 | +-20% | 2.49 OUT | 1.03 w | 0.40 F | 0.40 F | yes |
| mixed-fragmented | 632.8 | 0.98 to 1.05 | +-5% | 1.59 OUT | 0.99 w | 0.89 F | 0.46 F | yes |

**workerd** (workerd 2026-11-18 (npm 1.20261118.1)); ns per message of the hand-written core, null ratios, band, then median ratio to hand per level (w = within noise, F = faster than the band, OUT = slower than the band)

| cell | hand ns/msg | null (hand-null / hand) | band | s0-generic | s1-switch | s2-no-alloc | s3-fixed-width | resolved |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| data-16k | 246.2 | 0.96 to 1.05 | +-5% | 2.56 OUT | 1.01 w | 0.23 F | 0.21 F | yes |
| data-fragmented | 891.8 | 0.97 to 1.06 | +-6% | 1.54 OUT | 1.01 w | 1.17 OUT | 0.78 F | yes |
| mixed-16k | 332.5 | 0.92 to 1.02 | +-8% | 1.87 OUT | 1.08 w | 0.41 F | 0.43 F | yes |
| mixed-fragmented | 633.3 | 0.97 to 1.16 | +-16% | 1.52 OUT | 1.07 w | 0.96 w | 0.69 F | yes |
<!-- /table:timing -->

What the instrument can see (median ratio of the planted slowdowns to the hand-written core; `shadow` gates the cell, the other two are reported):

<!-- table:plantsTiming -->
| runtime | cell | band | redo-quarter (+25% decode) | redo-all (decode twice) | shadow (everything twice, gates the cell) |
| --- | --- | --- | --- | --- | --- |
| node | data-16k | +-33% | 1.15 not seen | 1.40 seen | 2.08 seen |
| node | data-fragmented | +-46% | 1.00 not seen | 1.01 not seen | 2.05 seen |
| node | mixed-16k | +-28% | 1.24 not seen | 1.67 seen | 2.24 seen |
| node | mixed-fragmented | +-26% | 1.10 not seen | 1.20 not seen | 2.04 seen |
| bun | data-16k | +-7% | 1.12 seen | 1.39 seen | 2.04 seen |
| bun | data-fragmented | +-5% | 1.03 not seen | 1.09 seen | 1.90 seen |
| bun | mixed-16k | +-20% | 1.22 seen | 1.61 seen | 2.16 seen |
| bun | mixed-fragmented | +-5% | 1.07 seen | 1.22 seen | 1.97 seen |
| workerd | data-16k | +-5% | 1.13 seen | 1.47 seen | 2.17 seen |
| workerd | data-fragmented | +-6% | 1.04 not seen | 1.13 seen | 2.08 seen |
| workerd | mixed-16k | +-8% | 1.31 seen | 1.78 seen | 2.30 seen |
| workerd | mixed-fragmented | +-16% | 1.14 not seen | 1.43 seen | 2.24 seen |
<!-- /table:plantsTiming -->

### Which step closed which gap

ns per message (median over the epochs of the per-epoch minimum), and the ratio of each step to the one before it. A ratio below 1 is the step
paying; the table is descriptive and shows no band.

<!-- table:steps -->
| runtime | cell | hand | s0 | s1 | s2 | s3 | s1 / s0 (switch) | s2 / s1 (no allocation) | s3 / s2 (fixed width) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| node | data-16k | 236.8 | 864.7 | 220.6 | 40.4 | 48.3 | 0.26 | 0.18 | 1.20 |
| node | data-fragmented | 1337.7 | 2081.6 | 1313.4 | 2223.0 | 1307.6 | 0.63 | 1.69 | 0.59 |
| node | mixed-16k | 305.9 | 678.7 | 334.4 | 117.0 | 118.8 | 0.49 | 0.35 | 1.02 |
| node | mixed-fragmented | 771.7 | 1138.4 | 817.9 | 820.7 | 582.7 | 0.72 | 1.00 | 0.71 |
| bun | data-16k | 156.8 | 532.8 | 152.8 | 39.6 | 36.4 | 0.29 | 0.26 | 0.92 |
| bun | data-fragmented | 946.2 | 1447.3 | 921.6 | 969.2 | 424.9 | 0.64 | 1.05 | 0.44 |
| bun | mixed-16k | 196.0 | 482.8 | 206.6 | 79.0 | 79.7 | 0.43 | 0.38 | 1.01 |
| bun | mixed-fragmented | 632.8 | 978.7 | 624.1 | 560.6 | 282.9 | 0.64 | 0.90 | 0.50 |
| workerd | data-16k | 246.2 | 633.7 | 251.4 | 55.3 | 53.4 | 0.40 | 0.22 | 0.97 |
| workerd | data-fragmented | 891.8 | 1359.9 | 884.5 | 1028.2 | 682.3 | 0.65 | 1.16 | 0.66 |
| workerd | mixed-16k | 332.5 | 619.5 | 357.7 | 136.5 | 142.0 | 0.58 | 0.38 | 1.04 |
| workerd | mixed-fragmented | 633.3 | 942.1 | 668.2 | 606.3 | 438.4 | 0.71 | 0.91 | 0.72 |
<!-- /table:steps -->

### Allocation

Node 24, bytes allocated per message (heap growth over one pass with no collection inside the window, median of 7 repeats; run alone under rules v2,
`results/alloc-node.json`). `hand-null` is the second hand-written host. `plant:alloc-s1` is the v2 plant.

<!-- table:alloc -->
| cell (node 24, bytes per message) | hand | hand-null | s0-generic | s1-switch | s2-no-alloc | s3-fixed-width | plant:alloc-s1 | plant:shadow-s1 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| data-16k | 286.1 | 286.1 | 2718.1 | 285.7 | 8.2 | 6.3 | 565.8 | 570.8 |
| data-fragmented | 760.5 | 760.5 | 3193.3 | 760.1 | 917.6 | 582.3 | 1040.1 | 1520.1 |
| mixed-16k | 404.7 | 404.8 | 1791.6 | 390.8 | 79.3 | 78.6 | 671.9 | 767.0 |
| mixed-fragmented | 613.4 | 614.4 | 2005.1 | 596.7 | 484.1 | 339.3 | 876.3 | 1186.2 |

As a ratio to `hand` (the allocation rule: at most 1 + band, band 0.05 at least):

| cell | s0-generic | s1-switch | s2-no-alloc | s3-fixed-width | plant:alloc-s1 | plant:shadow-s1 |
| --- | --- | --- | --- | --- | --- | --- |
| data-16k | 9.50 | 1.00 | 0.03 | 0.02 | 1.98 | 1.99 |
| data-fragmented | 4.20 | 1.00 | 1.21 | 0.77 | 1.37 | 2.00 |
| mixed-16k | 4.43 | 0.97 | 0.20 | 0.19 | 1.66 | 1.90 |
| mixed-fragmented | 3.27 | 0.97 | 0.79 | 0.55 | 1.43 | 1.93 |
<!-- /table:alloc -->

Allocating API calls per message, counted by wrapping `subarray`, `DataView`, `Uint8Array` and `TextDecoder.decode` for one pass. Same on every runtime
because it counts calls, not heap. It does not see tuples, argument arrays, closures or objects (which is why `s0` and `s1` look like the hand-written
core here and are not in the allocation table above).

<!-- table:api -->
| cell (node) | core | subarray / msg | new DataView / msg | new Uint8Array / msg | TextDecoder.decode / msg |
| --- | --- | --- | --- | --- | --- |
| data-16k | hand | 1.02 | 2.00 | 0.01 | 0.01 |
| data-16k | s0-generic | 1.02 | 2.00 | 0.01 | 0.01 |
| data-16k | s1-switch | 1.02 | 2.00 | 0.01 | 0.01 |
| data-16k | s2-no-alloc | 0.03 | 0.02 | 0.01 | 0.01 |
| data-16k | s3-fixed-width | 0.03 | 0.00 | 0.01 | 0.01 |
| data-fragmented | hand | 3.71 | 2.00 | 0.99 | 0.01 |
| data-fragmented | s0-generic | 3.71 | 2.00 | 0.99 | 0.01 |
| data-fragmented | s1-switch | 3.71 | 2.00 | 0.99 | 0.01 |
| data-fragmented | s2-no-alloc | 3.69 | 3.81 | 0.99 | 0.01 |
| data-fragmented | s3-fixed-width | 3.69 | 0.00 | 0.99 | 0.01 |
| mixed-16k | hand | 1.60 | 1.61 | 0.01 | 0.60 |
| mixed-16k | s0-generic | 1.60 | 2.00 | 0.01 | 0.60 |
| mixed-16k | s1-switch | 1.60 | 2.00 | 0.01 | 0.60 |
| mixed-16k | s2-no-alloc | 0.60 | 0.01 | 0.01 | 0.60 |
| mixed-16k | s3-fixed-width | 0.60 | 0.00 | 0.01 | 0.60 |
| mixed-fragmented | hand | 2.59 | 1.61 | 0.97 | 0.60 |
| mixed-fragmented | s0-generic | 2.59 | 2.00 | 0.97 | 0.60 |
| mixed-fragmented | s1-switch | 2.59 | 2.00 | 0.97 | 0.60 |
| mixed-fragmented | s2-no-alloc | 2.09 | 1.65 | 0.97 | 0.60 |
| mixed-fragmented | s3-fixed-width | 2.09 | 0.00 | 0.97 | 0.60 |

The same counts on bun and workerd: yes, identical in all 20 rows.
<!-- /table:api -->

### Cold first pass

ns per message of the very first pass of a fresh host through `data-16k` (median over 9 fresh hosts): compile and warm-up included. Reported only.

<!-- table:firstPass -->
| runtime | hand | s0 | s1 | s2 | s3 |
| --- | --- | --- | --- | --- | --- |
| node | 11226.6 | 5752.9 | 1684.3 | 978.9 | 946.3 |
| bun | 1930.0 | 2616.6 | 933.5 | 819.2 | 694.1 |
| workerd | 995.0 | 1990.0 | 796.0 | 597.0 | 597.0 |
<!-- /table:firstPass -->

### The clocks

The samples are timed inside each host (in workerd, `performance.now()` moves in 1 ms steps). The driver also timed every `sample` call from outside, for all runtimes (the call includes pipe or HTTP
latency and the host's own start-up of the sample):

<!-- table:wall -->
| runtime | requested sample ms | median outside wall ms of a sample call | min | max |
| --- | --- | --- | --- | --- |
| node | 120 | 122.2 | 120.5 | 185.0 |
| bun | 120 | 121.7 | 120.5 | 153.6 |
| workerd | 120 | 122.6 | 120.4 | 140.4 |
<!-- /table:wall -->

### Generated code size

Source of each core, and the minified bundle (Bun 1.4.5 bundler). `s0` carries a schema table and an interpreter; `s1` to `s3` are straight-line.
The generator itself is `gen/generate.ts`; the table is `table/messages.json`.

<!-- table:sizes -->
| core | source bytes | lines | gzip | minified bytes | minified gzip | minified vs hand |
| --- | --- | --- | --- | --- | --- | --- |
| hand | 6145 | 139 | 2181 | 2982 | 1207 | 1.00 |
| s0-generic | 7763 | 101 | 2468 | 4820 | 1633 | 1.62 |
| s1-switch | 7976 | 207 | 1934 | 4032 | 1206 | 1.35 |
| s2-no-alloc | 7716 | 191 | 1947 | 3661 | 1192 | 1.23 |
| s3-fixed-width | 8000 | 190 | 1955 | 3775 | 1183 | 1.27 |
<!-- /table:sizes -->

### Verdict of the frozen rule

Rules v2 on the committed files (`results/verdict.json`):

<!-- table:verdict -->
| level | events | time: node | bun | workerd | allocation: node | adopted by the frozen rule |
| --- | --- | --- | --- | --- | --- | --- |
| s0-generic | right | no verdict | fail | fail | fail | no |
| s1-switch | right | no verdict | pass | pass | pass | no |
| s2-no-alloc | right | no verdict | pass | fail | fail | no |
| s3-fixed-width | right | no verdict | pass | pass | pass | no |

Summary line of `apply-rules.ts`: no level is within noise on every runtime and cell with allocation not above the hand-written core.
<!-- /table:verdict -->

The same files under rules v1 as frozen (`results/verdict-v1.json`; its allocation column has no verdict because the v1 plant was insensitive, and its correctness
block names the plant that v2 replaced, so ignore its "adopted" column):

<!-- table:verdictV1 -->
| level (rules v1 as frozen, same timing files) | time: node | bun | workerd | allocation: node (the v1 plant was insensitive) |
| --- | --- | --- | --- | --- |
| s0-generic | no verdict | fail | fail | no verdict |
| s1-switch | no verdict | pass | pass | no verdict |
| s2-no-alloc | no verdict | pass | fail | no verdict |
| s3-fixed-width | no verdict | pass | pass | no verdict |
<!-- /table:verdictV1 -->

### Node, outside the frozen rule

Node has no verdict because its null band is above the ceiling in every cell. The numbers are all in the committed file; they are reproduced here
with the band as measured, with no ceiling applied. This is a reading of the data after the fact, not a result of the rule:

<!-- table:nodePostHoc -->
| node cell | null ratios (min to max) | band | s0-generic median ratio | s1-switch median ratio | s2-no-alloc median ratio | s3-fixed-width median ratio |
| --- | --- | --- | --- | --- | --- | --- |
| data-16k | 1.01 to 1.33 | +-33% | 3.63 (outside the band) | 0.98 (inside the band) | 0.17 (inside the band) | 0.20 (inside the band) |
| data-fragmented | 0.54 to 1.07 | +-46% | 1.52 (outside the band) | 0.99 (inside the band) | 1.40 (inside the band) | 1.05 (inside the band) |
| mixed-16k | 0.92 to 1.28 | +-28% | 2.14 (outside the band) | 1.05 (inside the band) | 0.37 (inside the band) | 0.39 (inside the band) |
| mixed-fragmented | 0.74 to 1.13 | +-26% | 1.44 (outside the band) | 1.04 (inside the band) | 1.06 (inside the band) | 0.76 (inside the band) |
<!-- /table:nodePostHoc -->

## Reproduce

```bash
# one-off: Bun 1.4.5 into the ignored work/ (its own directory with a package.json, so nothing lands in the repo root)
mkdir -p research/fs-13/work/bun145-pkg research/fs-13/work/bun145 && (cd research/fs-13/work/bun145-pkg && echo '{}' > package.json && bun add @oven/bun-linux-x64@1.4.5 \
  && cp node_modules/@oven/bun-linux-x64/bin/bun ../bun145/bun) && research/fs-13/work/bun145/bun --revision
cd research/fs-13
N=/opt/node24/bin/node
$N gen/generate.ts --all                                # regenerate cores/ (byte-identical)
$N scripts/determinism.ts && $N scripts/streams-info.ts && $N scripts/toy-rule.ts
$N scripts/conformance.ts --out results/conformance-node.json
work/bun145/bun scripts/conformance.ts --out results/conformance-bun.json
$N scripts/conformance-workerd.ts
for rt in node bun workerd; do taskset -c 0 $N scripts/bench-driver.ts --runtime $rt; done   # the recorded runs; hosts are pinned to CPUs 1,2
$N scripts/sizes.ts
$N scripts/apply-rules.ts && $N scripts/build-readme.ts
cd ../.. && bunx tsc -p research/fs-13/tsconfig.json
```

Every report script reads only the committed `results/` files. Scratch output (Bun, bundles, workerd configs, pilots, raw logs) goes to the ignored `work/`.

## Decisions beyond the brief

- **The message table is a JSON data file**, as the brief says; its vocabulary (`u8`, `i16`, `i32`, `cstring`, `bytes`, `nbytes`, `array`, `list`, a discriminator with variants) is mine, shaped by this subset. Arrays and lists must be the last field of a message or variant; the generator refuses anything else.
- **The event contract is mine** and is the contract both kinds of core implement. Bytes are `(buf, off, len)` windows rather than views, strings are decoded. fs-03 builds no views for columns and decodes no strings unless asked; the hand-written core here adapts that to events (SOURCES.md lists every change). A different contract (a view per column, or no strings) would move the numbers.
- **The hand-written core is not tuned**, on purpose: the brief says copy fs-03. It makes one `subarray` and one `DataView` per frame and a tuple per C string. A tuned hand-written core would look like level 3; the comparison with level 3 is therefore "generated against fs-03's code", not "generated against the best a person could write".
- **"Within noise" is one-sided.** The brief's rule is "adopted if within noise"; a core that is faster than the hand-written one is not a reason to refuse it. A core below `1 - band` is reported as faster.
- **The noise floor is the band of a null comparison in a second host, with a floor of 5% and a ceiling of 25%** (below). The estimator of a sample set is the minimum over the rounds of an epoch, the statistic over epochs the median; 9 epochs of 7 rounds each. These came from the pilots.
- **Four cells, two of them fragmented**, because the 16 KiB cells hardly ever split a frame and the brief names "every byte boundary class". The fragmented cells are the place where the per-chunk cost of the framing shows.
- **The null core runs in its own host** (a second process or workerd server), not as a second instance in the same host, so that one core's call sites stay monomorphic and the null also carries process-to-process differences.
- **Plants for the instruments** beyond the two the brief names (a dropped field, a mis-dispatched tag): a fragmentation fault in the header path and one in the body path, a nondeterministic generator, an allocating core, three slower cores. `shadow` gates the cells; `redo-all` and `redo-quarter` are reported to show what smaller slowdowns the band can see.
- **Allocation is measured on node only**; on Bun and workerd the only thing reported is the number of allocating API calls per message. No gate rests on those.
- **Correctness runs on all three runtimes**, not only where the speed is measured, because "no runtime compatibility claim without actual testing". The large-frame case is sampled (a stride and every offset within 7 bytes of a frame start), the all-pairs enumeration is run on the 159-byte case only.
- **Tables are built, prose is typed.** Every table is built by `scripts/build-readme.ts` from the committed result files; numbers in the prose were copied from those tables.
- **One recorded run per runtime.** The node run was not repeated to get a resolved verdict; the rule's answer for node is "no verdict" and stays that way. The only amendment of the rules (version 2, allocation plant) is described under Defects.
- **Generated outputs are committed**, in `cores/generated/` and `cores/plants/`, one file per step as the brief asks; the determinism check regenerates them and compares sha256.
- **Bun 1.4.5 came from the `@oven/bun-linux-x64@1.4.5` package** (the binary the `bun` package would install), into the ignored `work/`; the VM's own Bun is 1.4.4.

## Not verified here

- **Real PostgreSQL bytes.** The corpus and both benchmark streams are encoded by the study's oracle; no frame in this folder was captured from a server. Row shapes (6 text columns, 10% to 20% NULL, 20 to 160 byte text) are my choice; wide rows, binary-format columns, very large values, and result sets of tiny rows would move the per-message cost and may move the ratio.
- **Malformed bodies.** Only framing errors (a length outside the legal range) are tested for the same error text. A body that is shorter than its own fields, a count that exceeds the body, or an unterminated string is not compared: the hand-written core and the generated cores bound their reads differently (the hand-written one reads past a short body through `DataView` and throws a `RangeError`; the generated ones read `undefined`).
- **Other protocols and other subsets.** MySQL, MariaDB and SQLite frames, PostgreSQL copy, replication and notification messages, and the frontend (encoder) side were not generated or measured. A table with more messages makes `s0` slower and the generated switch longer; nothing here says by how much.
- **A real connection.** No socket, no TLS, no backpressure, no scheduler: the core is fed from memory, so I/O and the transports' own copying are not in the numbers. The cost per message here is a small part of a real query.
- **Other versions and other machines.** One VM, 4 vCPUs, with hosts pinned to two of them; Node 24.22.3, Bun 1.4.5, workerd 2026-11-18. Not Node 22 or 26, not Bun canary, not another CPU, not workerd on the production edge (its isolates, limits and clocks differ from `workerd serve`), not Deno (out of scope).
- **Bundlers and minifiers.** The sizes are from Bun's bundler. The workerd bundle is unminified. Other minifiers, source maps and compression at the edge were not tried.
- **Cold starts and memory.** The very first pass through a fresh host is reported once per runtime, from 9 fresh hosts each; compile time and memory of the generated code were not measured otherwise. The `s0` schema interpreter and the larger `s1` to `s3` files are loaded at start-up; for short-lived isolates that cost is not in the per-message numbers.
- **Allocation on Bun and workerd.** No counter that sees allocation was found there (see Defects); the allocation gate rests on node. API-call counts do not see tuples, argument arrays, closures or objects.
- **Whether generated code stays equal as the table grows**, and whether a human could review a thousand lines of it: not tried. The correctness here rests on the oracle, not on reading the output.
- **Concurrency.** One core per host, one stream, no interleaving of several connections in one isolate; a megamorphic call site (several generated cores in one process) was avoided on purpose and not measured.
- **The conformance run does not cover every split of the large-frame case** (a stride and the edges), and pair splits only on one 159-byte case; random chunkings are seeded and finite.

## Defects the instruments had

- **Process defect, reverted.** I installed Bun 1.4.5 with `bun add` in a directory that had no `package.json`; Bun walked up and wrote the dependency into the repo root `package.json` and `bun.lock`. I restored both with `git checkout` straight away, before any commit; the diff of this PR contains nothing outside `research/fs-13/`. The one-off install in "Reproduce" gives its own `package.json`.
- **Pilot 1, flags on the timing hosts.** The first pilot ran node hosts with the 64 MiB young generation meant for the allocation pass; that sizes the young generation far beyond the CPU caches and made every sample slower and noisier. Timing hosts now run with default flags; only the allocation host has the large young generation.
- **Pilot 1, estimator.** Medians of 3 rounds spread 30% to 90% inside an epoch on this shared VM; the estimator became the minimum over 7 rounds.
- **Pilot 1, a slot effect in the null.** In one pilot `hand-null` came out 8% to 28% slower than `hand` in all three epochs of one cell, with `hand` always started first. Start order is now shuffled per epoch. The cause was not isolated; the null band records whatever remains.
- **Pilot 2, the slowdown plant.** The first plant was level 3 with extra work, which is about as fast as the hand-written core and so showed a ratio of about 1.0 against it. The plants are now built on level 1 and relative to the hand-written core; `redo-all` was visible only in the 16 KiB cells (in the fragmented cells most of the cost is per chunk, not per message), so `shadow`, which repeats the framing too, became the gating plant.
- **Bun has no heap counter that sees allocation.** After `Bun.gc(true)`, 20,000 `new Uint8Array(100)` kept in a 10-slot array grew `heapStats().heapSize` by 36,800 bytes and `objectCount` by 405 (collections ran inside the window); `process.memoryUsage()` agrees. A pilot allocation pass on Bun gave the same 2.9 bytes per message for the hand-written and the generic core. workerd's `process.memoryUsage()` returns zeros and `workerd serve` has no V8 flag option. Allocation is therefore gated on node only, and Bun and workerd report API-call counts.
- **The API-call counter** wraps `subarray`, `TextDecoder.decode`, `DataView` and `Uint8Array` on globals for one pass. It changes the timing of that pass (so it is never a timed one) and sees only those four calls.
- **Toy, first run.** Every positive scenario failed because the toy's ladder had no entry for the new `shadow` plant, so every cell was unresolved and nothing could be adopted: the rule did what it should, the toy was wrong. Fixed before any recorded run.
- **Conformance, first run.** It took far too long because the hex dump of a 70,000-byte column was built digit by digit and hashed in full; a lookup table and a head-and-tail digest fixed it. The digest is a convenience; the exact comparison against the oracle is `same()`.
- **workerd clock.** `performance.now()` inside workerd advances during CPU work in this build (a 300 ms sample read 300 ms inside and about 303 ms outside in a pilot); the recorded runs carry the driver's wall time of every sample call so the two clocks can be compared (table in Results).
- **Rules v1 had an insensitive allocation plant (the one amendment).** The first recorded runs showed that `plant:alloc-s3` (level 3 plus one `Uint8Array(64)` per message) allocates about as much as the hand-written core (1.00 to 1.13 times on node), because level 3 allocates almost nothing and the hand-written core a lot. The rule's own sensitivity check marked the allocation cells unresolved. This is a defect of the instrument, not a result I disliked. `rules.json` is now version 2: it changes only the allocation plant (to level 1 plus the same allocation), and says so in `supersedes.why`; `rules-v1.json` is the file as frozen. The timing files carry the v1 hash and v2 accepts them for that reason (nothing about timing changed); the allocation phase was run again, alone, under v2 (`results/alloc-node.json`). `results/verdict-v1.json` is the v1 verdict on the same files. The toy has scenarios for the hash handling.
- **Planted faults that were themselves dangerous.** The first `header-split` read the length at the wrong offset; for a split `ParseComplete` header that is a request for an 800 MB buffer, and the conformance run on workerd thrashed. The first `body-tail` could loop forever (the dispatch condition became unreachable once a chunk overshot it). Both were rewritten (`header-split` now forgets the four length bytes, `body-tail` dispatches early only when a chunk ends one byte before the end of a body), and both have `MAX_PAYLOAD` cut to 1 MiB.
- **A stale workerd.** I killed the first conformance run with `pkill -f`; its workerd survived, kept a port and a CPU, and made the next run fail with "Address already in use". Killed by pid; the recorded benchmark runs were over by then and were not affected.
- **Node's null band is wide.** In the recorded node run two processes running the same hand-written core differed by up to a factor of 1.3 in a cell (and in one epoch of `data-fragmented` the hand-written core was 1.9 times slower than its own repeat). The frozen ceiling (0.25) therefore declared all four node cells unresolved. This is the rule working as written; it is also a finding about the instrument on node (Results).
- **A bug in the generator's own command line, found by the determinism check.** Without `--out` the CLI took the next argument as the output path, so `generate.ts --level 3` wrote its output to a file named `--level` in the working directory instead of to standard output; the first determinism run therefore compared empty outputs and reported differences. Fixed (`--out` is read only if given). The first run left one 8 KB stray file `--level` in the working directory of its two `cwd=/` configurations: the one in the study folder was removed; **`/--level` at the filesystem root, outside the repository, was not removed** (the removal was refused by a safety check and I did not work around it); it is harmless, `rm -- /--level` removes it.
- **workerd's `performance.now()` has 1 ms steps.** The cold first-pass values on workerd are multiples of 199 ns per message (1 ms over 5,025 messages) and are too coarse to compare; the 120 ms samples are off by at most 0.8% from this.
- **Edits after the recorded runs.** Three cosmetic edits to scripts came after the recorded runs and the result files were not regenerated: an unused field removed from the corpus type, a redundant variable removed from the allocation-only branch of the driver, a redundant ternary removed from the workerd host. The generator, the cores, the streams and the rules did not change after the runs; the determinism check ran after the last change to the generator.
- **Known limits, not fixed:** the oracle and the cores share the text format of `lib/sinks.ts` (`fmt`, `hex`), so a mistake in that format would be invisible to the comparison; the two streams are generated from one seed each, so nothing here measures run-to-run variation of the data.

## Observations on locked decisions

ADR 012 ("Executable spec generates the core artifacts"; status line: "generated-core speed Open (FS-13)"):

- The decision itself is not touched. What this folder adds to its open question is the table in "Results": which of four generator outputs were within the frozen noise of the copied fs-03 core, per runtime and cell, and what the step from one output to the next bought. It does not say that a spec written in the roadmap's DSL would generate the same code; the table here is a stand-in with a narrower vocabulary.
- The evidence is for a framing-and-dispatch parser of server messages, not for a state machine. This subset has no states (fs-03's state handling, SCRAM and result bookkeeping were not copied). If ADR 012's "FSM" includes transitions, ReadyForQuery-driven queues or pipelining, those are untested.

ADR 011 (sans-IO protocol cores):

- All cores here are sans-IO: bytes in, events out, no socket. Nothing in the numbers depends on a transport. The lifetime rule they all follow (windows on the delivered chunk are valid only during the call, a partial frame is copied once) is the one fs-03 measured on `Bun.connect` and `net`.

ADR 020 (no native or wasm core requirement):

- The generated cores are plain JavaScript on three runtimes, with no native or wasm piece; whatever speed they reach, they reach as JavaScript.

ADR 026 (the compiler does not depend on the TypeScript compiler API) and ADR 042 (layout):

- The generator is a short TypeScript program that writes TypeScript text from a JSON table; it uses no compiler API. It lives in a research folder and is imported by nothing in `src/`.

## Proposed decision

Nothing is decided here. A later ADR (ADR 012's open question) decides; this table only says what the evidence in this folder would allow.

| Option | What the evidence says | Preconditions that would apply |
| --- | --- | --- |
| A generated core in the most generic shape (table-driven interpreter, level 0) | Outside noise on every resolved cell (1.5 to 3.4 times the hand-written core) and 3.3 to 9.5 times its allocation. Not adoptable on speed | none; this is a Reject for this output shape |
| The generator emits an inlined `switch` with straight-line decoders (level 1) | Within noise on Bun and workerd in all 8 cells (0.96 to 1.08), allocation equal to the hand-written core, minified-gzip size equal. No verdict on node: the instrument's null band (26% to 46%) is above the frozen ceiling | a quieter node measurement (more hosts per epoch, or a pinned young generation, decided before the run); the events stay under the oracle and the split enumeration on all runtimes; the generator's output is regenerated and diffed in CI (determinism check) |
| The generator emits level 3 (no per-frame view, no `DataView`, integers read from bytes) | Within noise or faster on every resolved cell (0.21 to 0.78), allocation 0.02 to 0.77 of the hand-written core's; faster than fs-03's untuned code, so the hand-written side of the comparison would need a tuned core before the speed-up counts as a claim | as above, plus a hand-written core that is as tuned as level 3 if the roadmap rule is to mean "as fast as a person can write" |
| Level 2 only (no per-frame allocation, one `DataView` per chunk) | Do not stop here: slower than the hand-written core on workerd's fragmented stream (1.17, outside a band of 6%) and allocates more on node's (1.21 times) | none |
| Keep a hand-written core for the PostgreSQL subset | Nothing here argues against it; fs-03's code is within noise of level 1 | none |
| The subset, the contract and the streams | One subset of one protocol, one event contract, synthetic bytes, memory-fed (Not verified here) | real server bytes, wide rows, malformed bodies, a state machine on top, a second protocol (MySQL) before the row is read as covering the platform |

If the roadmap rule ("adopted if within noise; otherwise the generator emits specialised code until it is") is applied as frozen, the answer in this folder is: not decided, because one of three runtimes cannot be resolved by this instrument; on the two that can, the first adoptable output shape is level 1, and level 3 is the one that is also faster and allocates less.
