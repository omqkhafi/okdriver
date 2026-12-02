# FS-12: where does CPU go across runtimes, and does native help?

Research only; findings, no decision. This folder holds micro-benchmarks, a small WASM kernel with its C source, a rule frozen
before any measurement, scripts, terse result files and the tables built from them. It changes no OKDriver source, test, doc, ADR,
workflow or root file, and it makes no claim about OKDriver's speed. Spec area: none yet. Feature record: none (research). Feeds
ADR 020, which leaves "optional accelerator decided by FS-12".

Roadmap row, verbatim:

- Question: Where does CPU go across runtimes, and does native help?
- Prototype: Micro-benchmarks for string decoding, BigInt, object creation, buffer handling; a WASM kernel for bulk decode.
- Measurement: Cost per operation per runtime; boundary-crossing cost.
- Decision rule: Optional accelerator only at 30% or more gain on a named workload.

Base: `origin/main` at `86982c0df6c003ae4d21d512c0a1d54d6ae268ca`, where this branch was committed. The runs were taken on a checkout of `4517f3a84a80795ef8a0eb73a08883159f5079a8`, the main of that moment, three commits earlier
(#29 `AGENTS.md` merge procedure, #30 ADR 049, #31 FS-11); none of them touches `package.json` (the workerd pin), the root `.gitignore` or `research/fs-12`. Run date 2026-12-02, one 4-core 2.1 GHz Xeon VM (Linux 6.18, x64).
The runtime under test ran on cores 2 and 3; the driver on core 0. Every number below comes from a named script run on the committed
`results/` files; `scripts/run-all.sh` lists the whole run in the order it was run. The tables in this README are copied from
`results/tables.md` by `scripts/build-readme.ts`; `scripts/report.ts` writes that file. "Native" here means WebAssembly: no native addon was
built (see Not verified here).

## Verdict

**No accelerator is proposed. No W1 cell clears the frozen rule on all five runtimes**, so the rule's answer is "not at 30% on a named workload".

- **Rule outcome** (`results/verdict.json`, `scripts/rule.ts`; table `w1-cells`). The best accelerator beat the best JS decoder by at
  least 30% and outside the noise floor on at most two of five runtimes in any cell. Bun never reached 30% (best cell 17.4%, median
  6.1%), and workerd never did in the main run (best 20.5%, median 13.4%). Two cells cleared the threshold on two Node runtimes each (W1-n10-m8 on Node 22 and 26, W1-n1000-m8 on Node 22 and 24);
  none did on Bun or workerd, and when W1 was run again later the wins moved to other cells and to one runtime each (`w1-repeat-cells`).
- **The gain over a plain decoder is large, the gain over a specialised one is not.** Against `js-ref` (a plain loop, `o[key] = value`)
  the accelerator is at least 30% faster in 28 of 30 (cell, runtime) pairs (median 42.8%, table `summary`). Against `js-lit`/`js-gen`, the
  decoders written or generated per column set, the median gain per runtime is 6% to 29% (`w1-gain-range`). A shape-specialised JS decoder
  is 1.41 times faster than the plain loop at the median (0.96 to 1.88), which is most of what the kernel offers.
- **Where W1 time goes** (`w1x`, report only). In the accelerated path the kernel call, copy-in included, is 9 to 31 percent of the time;
  copy-in alone is 0 to 2 percent; building the row objects, strings, Dates and bigints in JS is about three quarters (57 to 109 percent
  of the full path, the stages are measured separately and do not add up exactly). A kernel that parsed in zero time and left object
  building in JS could save at most `1 - read-back / js-lit`: 8 to 53 percent depending on runtime and cell (`w1-ceiling`).
- **Boundary cost** (`boundary`, `summary`). One more crossing costs 1.2 to 2.2 ns per call over a non-inlined JS call on all five runtimes.
  Copying into linear memory costs about 90 to 136 ns fixed (16 bytes) and then runs at 18 to 40 GB/s from 4 KiB up. Copying out to a fresh
  `Uint8Array` with `slice` runs at the speed of a JS `slice` (allocation-bound, 3 to 7 GB/s at 1 MiB), so the kernel's gain exists only
  if results are read in place or turned into JS values directly.
- **Instruments on these workloads.** TextDecoder is 1.5 to 2.4 times slower than `Buffer.utf8Slice` for 4 to 32 byte strings on all five runtimes; for
  ASCII strings of 1 KiB and more, the TextDecoder family (`textdecoder-shared`, `buffer-utf8`) is best and the best scan-based candidate is 1.8 to 9.6 times slower (median 5.2; the character-by-character loops are far worse). Non-ASCII long strings cost 6 to
  99 microseconds per 16 KiB string depending on runtime (Node 22: 99 µs; Node 24, Node 26, Bun: 6 to 8 µs; workerd: 46 µs), a spread no other cell shows.
  Parsing int8 text to bigint through a number is 2 to 7 times faster than `BigInt(string)`; a bigint costs 1.4 to 2.9 times a number to produce
  and 4.5 to 23 times to add. Object literals, generated literals and class instances tie; `Object.fromEntries` is 4 to 42 times and a
  generic key loop 2 to 10 times slower. On Bun, `DataView` integer reads (22 ns) are 2.6 to 6.8 times slower than manual shifts or `Buffer.readInt*` (int32 and int16); on the V8 runtimes they take 2.3 to 3.4 ns.
- **What was refused** (`probes`). workerd refuses `eval` and `new Function` inside a request (it allows them while the module is evaluated,
  so a generator could run at start-up: `results/workerd-startup.json`) and `WebAssembly.compile` of bytes; a WASM module has to be bound statically by the deploy
  config. `js-gen` and the generated object builder do not exist on workerd.
- **Noise.** Null comparisons (the same code against itself) differ by 3.8 to 5.5 percent at the median per runtime but by 37 to 56 percent at the
  95th percentile (`null-gaps`). A whole-run repeat of W1 later moved the gain of the same cell and runtime by 7.3 points at the median, 30.5 at the 95th percentile and 35.5 at most (`w1-repeat-spread`).
  A gain of 10 to 40 percent on these allocation-heavy cells is inside that spread, which is why the rule asks for more than the noise floor and why the repeat matters.

## Method in short

- **Runtimes.** Node 22.23.5 (V8 12.4), Node 24.23.0 (V8 13.6), Node 26.14.0 (V8 14.6), Bun 1.4.5 (`bun --revision` gives `1.4.5+a7733435c`, JavaScriptCore),
  workerd 1.20261118.1 as pinned in `package.json` (`workerd 2026-11-18`, compatibility date 2026-11-01, no flags, started with
  `workerd serve --experimental`). The machine's `bun` is 1.4.4; the 1.4.5 build and Node 24 and 26 were fetched into the ignored `work/` with
  `bun add` of the platform packages (`results/builds.json`).
- **Service and driver.** Each runtime runs the same code (`scripts/lib/`) as a small HTTP service (`serve-node.ts` for Node and Bun, `serve-workerd.ts` bundled
  with `bun build` for workerd). The driver (`scripts/drive.ts`, Node 22 on core 0) asks it to prepare a cell (equality gate), calibrate, and run timed batches. Timing is
  `performance.now()` inside the service around a loop; CPU time is `process.cpuUsage()` where it works (Node, Bun) and `/proc` ticks of 10 ms read by the
  driver for workerd, whose `process.cpuUsage` throws.
- **Batch.** Per candidate and cell: the call count doubles from 1 until one run takes at least 20 ms, then scales to 50 ms; after 3 warm runs it is
  calibrated again and fixed. One operation is a decoded row, a string, a value, an object, a slice, a read or a copy (`ops` per call is in `rules.json` cells and the run files).
- **Series.** Per cell: 2 warm-up rounds dropped, then 15 rounds. Each round runs the candidates in order (series A) and then in reverse order (series B). B is the
  same code as A, so it is the null twin. The reported number is the median of the 15 series-A values; the null gap is `|medA - medB| / mean`; the noise floor
  is `max(5%, 2 x larger null gap of the two candidates compared)`.
- **Anti-elimination.** The last four outputs of each runner are held in an array and a number computed from each output is folded into a checksum.
  The runner's closure is shared, so call sites are polymorphic by design and a candidate is never inlined into the loop.
- **Equality gate** (`scripts/lib/suite.ts`, `prep`). Before a candidate is timed it is compared with the cell's reference on every edge case of its workload and on the cell's own input
  (`Object.is` for numbers so `-0` differs from `0`; bigint by value; Date by time; any view by bytes; objects by prototype and own keys in order; a thrown error counts as equal only if the
  reference throws the same message). W1 has 59 cases per cell: empty buffer, NULL in every column, int4 and int8 limits, 2^53 neighbours,
  leading zeros, text of 63/64/65 bytes and 5 KiB, a BOM, invalid UTF-8, leap days, years 0001 and 9999, regrowth of the kernel's buffers, and 38 single-fault error cases (bad tag, truncated, wrong column count, field length, bad digit, overflow,
  bad timestamp). A subset of inputs was generated from known values (random rows) or from `Date.parse` (timestamps), so the reference decoder is checked against something that is not a decoder.
- **Allocations.** Heap size and `gc` are readable on Node (`--expose-gc`) and Bun (`Bun.gc`) only. The study reports bytes retained per operation after a full collection,
  not bytes allocated and not GC counts. On workerd nothing of the sort is readable.

## Runtimes and what they refuse

<!-- table:runtimes -->
| runtime | build | engine | one timed run | runs per series | timer |
| --- | --- | --- | --- | --- | --- |
| Node 22 | Node v22.23.5 | V8 12.4.254.21-node.57 | 50 ms target | 15 | performance.now() |
| Node 24 | Node v24.23.0 | V8 13.6.233.17-node.66 | 50 ms target | 15 | performance.now() |
| Node 26 | Node v26.14.0 | V8 14.6.202.34-node.58 | 50 ms target | 15 | performance.now() |
| Bun 1.4.5 | Bun 1.4.5 (a7733435cf40429e3b35c36072769df2052b80f1) | JavaScriptCore | 50 ms target | 15 | performance.now() |
| workerd | workerd (Cloudflare-Workers) | V8 | 50 ms target | 15 | performance.now(), 1 ms steps |
<!-- /table:runtimes -->

<!-- table:probes -->
| probe | Node 22 | Node 24 | Node 26 | Bun 1.4.5 | workerd |
| --- | --- | --- | --- | --- | --- |
| eval | ok: 2 | ok: 2 | ok: 2 | ok: 2 | refused: EvalError: Code generation from strings disallowed for this context |
| new Function | ok: 2 | ok: 2 | ok: 2 | ok: 2 | refused: EvalError: Code generation from strings disallowed for this context |
| Buffer | ok: function | ok: function | ok: function | ok: function | ok: function |
| Buffer.utf8Slice | ok: function | ok: function | ok: function | ok: function | ok: function |
| TextDecoder latin1 | ok: A | ok: A | ok: A | ok: A | ok: A |
| BigInt64Array | ok: function | ok: function | ok: function | ok: function | ok: function |
| WebAssembly.Module(bytes) | ok: true | ok: true | ok: true | ok: true | refused: Error: no bytes on this runtime |
| WebAssembly.compile(bytes) | ok | ok | ok | ok | refused: WebAssembly.compile(): Wasm code generation disallowed by embedder |
| instantiate bound module | ok: object | ok: object | ok: object | ok: object | ok: object |
| SIMD in module | ok: module loaded (built with -msimd128 -mbulk-memory) | ok: module loaded (built with -msimd128 -mbulk-memory) | ok: module loaded (built with -msimd128 -mbulk-memory) | ok: module loaded (built with -msimd128 -mbulk-memory) | ok: module loaded (built with -msimd128 -mbulk-memory) |
<!-- /table:probes -->

workerd's timer moves in 1 ms steps (single shots below that read 0); batches of 50 ms make that a 2 percent resolution, and the in-runtime time against the driver's wall time is
checked per runtime (`timer-check` in `results/tables.md`; medians 0.95 to 0.97, lower where garbage is collected between timed runs, see Defects).

## The rule

`rules.json` (sha256 in `results/rules.sha256`, time in `results/rules.frozen-at.txt`) names the workloads, cells, candidates and the rule before any run, and `scripts/drive.ts` refuses to run if the suite's cell and candidate names differ from it.
Applied by `scripts/rule.ts`:

- gain = `1 - median_ns(best accelerator) / median_ns(best JS)` (time reduction), in the same cell and runtime, boundary costs inside both numbers;
- a cell qualifies on a runtime if gain is at least 30%, above the noise floor, and the accelerator was equal on every case;
- a cell qualifies if it qualifies on all of `ship_runtimes`: Node 22, Node 24, Node 26, Bun 1.4.5 and workerd (fixed in advance; a runtime with no data counts as not qualified);
- best JS = lowest median among `js-ref`, `js-lit`, `js-gen` that were available and equal on that runtime; best accelerator = lowest among `wasm`, `wasm-lit` (`wasm-nocopy` is report only);
- only W1 is named for the rule: W2 to W5 have no accelerator candidate (`rules.json` says why).

**Toy test** (`scripts/rule-toy.ts`, `results/rule-toy.txt`): 13 cases on invented numbers, each flipping one clause (threshold 29% / exactly 30%, one runtime short, noise floor, equality gate, missing runtime,
unavailable `js-gen`, report-only candidate, throughput reading, best-of-accelerators). All 13 held. The toy found a defect in the toy itself (see Defects).

**Planted fault.** `kernel/decode.c` built with `-DPLANTED_SKIP` (`kernel/decode-planted.wasm`) decodes half the rows and writes no timestamps yet reports every row. On all five runtimes the equality gate rejects it
("differs on 54 of 59 cases", `planted.<runtime>.json`). It was then timed anyway, with the gate switched off in `scripts/rule.ts` (`plantedCheck`), to show the gate is what protects the rule:

<!-- table:planted -->
| runtime | cell | equality gate on the planted kernel | planted ns/row if timed | best JS ns/row | gain it would claim |
| --- | --- | --- | --- | --- | --- |
| Node 22 | W1-n1000-m4 | unequal: differs on 54 of 59: one-row, all-null, int4-extremes | 195 | js-lit 431 | 54.8% |
| Node 22 | W1-n20000-m4 | unequal: differs on 54 of 59: one-row, all-null, int4-extremes | 341 | js-gen 618 | 44.8% |
| Node 24 | W1-n1000-m4 | unequal: differs on 54 of 59: one-row, all-null, int4-extremes | 189 | js-gen 422 | 55.2% |
| Node 24 | W1-n20000-m4 | unequal: differs on 54 of 59: one-row, all-null, int4-extremes | 304 | js-gen 427 | 28.8% |
| Node 26 | W1-n1000-m4 | unequal: differs on 54 of 59: one-row, all-null, int4-extremes | 251 | js-gen 779 | 67.7% |
| Node 26 | W1-n20000-m4 | unequal: differs on 54 of 59: one-row, all-null, int4-extremes | 419 | js-lit 833 | 49.7% |
| Bun 1.4.5 | W1-n1000-m4 | unequal: differs on 54 of 59: one-row, all-null, int4-extremes | 246 | js-gen 397 | 38.1% |
| Bun 1.4.5 | W1-n20000-m4 | unequal: differs on 54 of 59: one-row, all-null, int4-extremes | 222 | js-gen 483 | 54.0% |
| workerd | W1-n1000-m4 | unequal: differs on 54 of 59: one-row, all-null, int4-extremes | 217 | js-lit 730 | 70.3% |
| workerd | W1-n20000-m4 | unequal: differs on 54 of 59: one-row, all-null, int4-extremes | 364 | js-lit 717 | 49.3% |
<!-- /table:planted -->

## Equality gate

<!-- table:equality -->
| runtime | cells | cases compared (sum over cells) | candidate x cell pairs | equal, timed | unequal, not timed | unavailable | refused on this input | reference vs independent expectation | planted pairs (never timed) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Node 22 | 38 | 747 | 167 | 165 | 0 | 0 | 2 | 66 checked, 0 failed | 6 |
| Node 24 | 38 | 747 | 167 | 165 | 0 | 0 | 2 | 66 checked, 0 failed | 6 |
| Node 26 | 38 | 747 | 167 | 165 | 0 | 0 | 2 | 66 checked, 0 failed | 6 |
| Bun 1.4.5 | 38 | 747 | 167 | 165 | 0 | 0 | 2 | 66 checked, 0 failed | 6 |
| workerd | 38 | 747 | 167 | 157 | 0 | 8 | 2 | 66 checked, 0 failed | 6 |
<!-- /table:equality -->

Every candidate that was available passed on every case, except three kinds of status that are not failures: `unavailable` (workerd has no `Function`, so `js-gen` and `generated`), and `refused` (the report-only
`number-only` correctly refuses 16 to 19 digit values, which is what the ADR 046 integer rule would do). The reference decoder agreed with the independent expectation in all 66 checks on each runtime.
Candidates not timed, with reasons, are listed in `results/tables.md` (`not-timed`).

## W1: DataRow bytes to plain objects, with and without the kernel

Input: N text-format `D` messages of M columns (M = 4: int4, int8, text, timestamp; M = 8: the same twice). int8 becomes `bigint` (always), a timestamp becomes a `Date` at
millisecond precision read as UTC, NULL becomes `null`, text is UTF-8 decoded. Candidates: `js-ref` (plain loop), `js-lit` (written out for the two shapes, int8 via a number up to 15 digits), `js-gen` (source generated per
schema with `Function`), `wasm` (kernel with copy-in, generic read-back), `wasm-lit` (kernel with copy-in, literal read-back), `wasm-nocopy` (report only: the input is already in linear memory, not a shippable path).

**Kernel** (`kernel/decode.c`, 6.4 KB of C, `decode.wasm` 3.0 KB, built by `kernel/build.sh` with the system clang 18 and `wasm-ld`, `-O3 -msimd128 -mbulk-memory`, 4 MiB initial memory, no imports). It validates framing, parses int4/int8/timestamp into column
arrays in linear memory with a NULL mask per column, and for text returns the offset into the input and the length plus an "any byte not ASCII" bit. Strings are created in JS from the
caller's own buffer, so the kernel cannot save that cost. The toolchain is not in the repo and not in `package.json`.

<!-- table:w1-rule -->
| cell | runtime | best JS (ns/row) | best accelerator (ns/row) | gain (time) | noise floor | gain with out-of-region time added (report only) | throughput reading (report only) | qualifies on this runtime |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| W1-n10-m4 | Node 22 | js-lit 370 | wasm-lit 281 | 24.1% | 5.0% | 24.6% | 31.8% | no |
| W1-n10-m4 | Node 24 | js-lit 402 | wasm-lit 312 | 22.4% | 9.7% | 22.4% | 28.9% | no |
| W1-n10-m4 | Node 26 | js-lit 490 | wasm-lit 384 | 21.7% | 19.3% | 22.2% | 27.7% | no |
| W1-n10-m4 | Bun 1.4.5 | js-lit 373 | wasm-lit 411 | -10.1% | 32.6% | -9.3% | -9.2% | no |
| W1-n10-m4 | workerd | js-lit 452 | wasm-lit 359 | 20.5% | 20.6% | 21.7% | 25.8% | no |
| W1-n10-m8 | Node 22 | js-lit 844 | wasm-lit 542 | 35.7% | 13.3% | 35.0% | 55.6% | yes |
| W1-n10-m8 | Node 24 | js-ref 1252 | wasm-lit 504 | 59.8% | 82.1% | 61.2% | 148.5% | no |
| W1-n10-m8 | Node 26 | js-lit 1000 | wasm-lit 685 | 31.5% | 7.7% | 32.1% | 45.9% | yes |
| W1-n10-m8 | Bun 1.4.5 | js-gen 854 | wasm 838 | 1.9% | 30.3% | 0.3% | 1.9% | no |
| W1-n10-m8 | workerd | js-lit 979 | wasm-lit 840 | 14.2% | 14.8% | 14.2% | 16.6% | no |
| W1-n1000-m4 | Node 22 | js-gen 429 | wasm 337 | 21.4% | 74.0% | 21.7% | 27.2% | no |
| W1-n1000-m4 | Node 24 | js-gen 513 | wasm-lit 326 | 36.5% | 71.4% | 36.2% | 57.4% | no |
| W1-n1000-m4 | Node 26 | js-lit 747 | wasm-lit 624 | 16.4% | 9.6% | 16.7% | 19.6% | no |
| W1-n1000-m4 | Bun 1.4.5 | js-gen 491 | wasm-lit 405 | 17.4% | 17.6% | 13.9% | 21.1% | no |
| W1-n1000-m4 | workerd | js-lit 704 | wasm-lit 637 | 9.5% | 39.7% | 10.7% | 10.5% | no |
| W1-n1000-m8 | Node 22 | js-lit 1046 | wasm-lit 700 | 33.1% | 13.3% | 33.4% | 49.5% | yes |
| W1-n1000-m8 | Node 24 | js-gen 1095 | wasm-lit 619 | 43.5% | 27.0% | 48.1% | 77.0% | yes |
| W1-n1000-m8 | Node 26 | js-gen 1513 | wasm-lit 1259 | 16.8% | 5.0% | 17.5% | 20.2% | no |
| W1-n1000-m8 | Bun 1.4.5 | js-lit 1038 | wasm-lit 927 | 10.7% | 20.8% | 11.4% | 12.0% | no |
| W1-n1000-m8 | workerd | js-lit 1529 | wasm-lit 1359 | 11.1% | 18.3% | 9.7% | 12.5% | no |
| W1-n20000-m4 | Node 22 | js-lit 615 | wasm-lit 548 | 10.9% | 6.1% | 11.3% | 12.3% | no |
| W1-n20000-m4 | Node 24 | js-gen 427 | wasm-lit 519 | -21.7% | 36.6% | 1.3% | -17.8% | no |
| W1-n20000-m4 | Node 26 | js-lit 911 | wasm-lit 765 | 16.0% | 7.6% | 11.2% | 19.1% | no |
| W1-n20000-m4 | Bun 1.4.5 | js-gen 533 | wasm 506 | 5.1% | 50.1% | 5.7% | 5.4% | no |
| W1-n20000-m4 | workerd | js-lit 900 | wasm 788 | 12.5% | 108.1% | 1.9% | 14.3% | no |
| W1-n20000-m8 | Node 22 | js-gen 1376 | wasm-lit 1144 | 16.9% | 5.0% | 19.3% | 20.3% | no |
| W1-n20000-m8 | Node 24 | js-lit 1147 | wasm-lit 1051 | 8.4% | 62.6% | 16.3% | 9.1% | no |
| W1-n20000-m8 | Node 26 | js-lit 1536 | wasm-lit 1513 | 1.5% | 32.5% | 22.5% | 1.5% | no |
| W1-n20000-m8 | Bun 1.4.5 | js-gen 928 | wasm 862 | 7.1% | 17.4% | 10.8% | 7.6% | no |
| W1-n20000-m8 | workerd | js-lit 1775 | wasm 1500 | 15.5% | 40.3% | 13.6% | 18.3% | no |
<!-- /table:w1-rule -->

<!-- table:w1-cells -->
| cell | qualifies on every ship runtime | qualifies on |
| --- | --- | --- |
| W1-n10-m4 | no | none |
| W1-n10-m8 | no | Node 22, Node 26 |
| W1-n1000-m4 | no | none |
| W1-n1000-m8 | no | Node 22, Node 24 |
| W1-n20000-m4 | no | none |
| W1-n20000-m8 | no | none |
<!-- /table:w1-cells -->

<!-- table:w1-gain-range -->
| runtime | gain of the best accelerator over the best JS, six cells, main run | repeat run |
| --- | --- | --- |
| Node 22 | 10.9% to 35.7%, median 22.8% | 6.2% to 40.3%, median 24.7% |
| Node 24 | -21.7% to 59.8%, median 29.4% | 13.8% to 42.7%, median 24.5% |
| Node 26 | 1.5% to 31.5%, median 16.6% | -10.8% to 25.1%, median 20.8% |
| Bun 1.4.5 | -10.1% to 17.4%, median 6.1% | -8.3% to 16.8%, median 7.0% |
| workerd | 9.5% to 20.5%, median 13.4% | -15.0% to 31.9%, median 8.0% |
<!-- /table:w1-gain-range -->

Repeat (`scripts/drive.ts <runtime> --cells '^W1-' --out results/repeat.<runtime>.json`, run later, same protocol, `results/verdict-repeat.json`):

<!-- table:w1-repeat-cells -->
| cell | main run: qualifies on every ship runtime | repeat run: qualifies on every ship runtime | main: qualifies on | repeat: qualifies on |
| --- | --- | --- | --- | --- |
| W1-n10-m4 | no | no | none | none |
| W1-n10-m8 | no | no | Node 22, Node 26 | Node 22 |
| W1-n1000-m4 | no | no | none | Node 22 |
| W1-n1000-m8 | no | no | Node 22, Node 24 | none |
| W1-n20000-m4 | no | no | none | none |
| W1-n20000-m8 | no | no | none | none |
<!-- /table:w1-repeat-cells -->

The same cell and runtime moves between the two runs (for example W1-n1000-m4 on Node 22: 21.4% then 40.3%; W1-n10-m8 on workerd: 14.2% then 31.9%; W1-n20000-m4 on Node 24: -21.7% then 13.8%), more than the within-run noise floors, which is why a gain of 30
to 40 percent on one or two runtimes is not treated as a finding.

<!-- table:w1-repeat-spread -->
| difference in gain between the main run and the repeat, same cell and runtime | value |
| --- | --- |
| median | 7.3% |
| 95th percentile | 30.5% |
| largest | 35.5% |
| pairs | 30 |
<!-- /table:w1-repeat-spread --> Full per-candidate numbers with null gaps:

<!-- table:w1-detail -->
| cell | candidate | Node 22 ns/row | Node 24 ns/row | Node 26 ns/row | Bun 1.4.5 ns/row | workerd ns/row |
| --- | --- | --- | --- | --- | --- | --- |
| W1-n10-m4 | js-ref (ref) | 505 (±1.5%) | 658 (±2.2%) | 695 (±3.4%) | 521 (±1.9%) | 747 (±2.0%) |
| W1-n10-m4 | js-lit (js) | 370 (±0.2%) | 402 (±4.8%) | 490 (±9.6%) | 373 (±5.3%) | 452 (±3.0%) |
| W1-n10-m4 | js-gen (js) | 426 (±3.2%) | 425 (±4.2%) | 525 (±4.3%) | 420 (±2.9%) | unavailable |
| W1-n10-m4 | wasm (accel) | 346 (±0.4%) | 390 (±2.0%) | 472 (±4.2%) | 412 (±1.8%) | 489 (±4.3%) |
| W1-n10-m4 | wasm-lit (accel) | 281 (±0.4%) | 312 (±0.2%) | 384 (±3.4%) | 411 (±16.3%) | 359 (±10.3%) |
| W1-n10-m4 | wasm-nocopy (report) | 278 (±2.7%) | 307 (±0.5%) | 371 (±4.4%) | 370 (±4.3%) | 376 (±2.8%) |
| W1-n10-m8 | js-ref (ref) | 1587 (±24.4%) | 1252 (±41.1%) | 1391 (±2.1%) | 1349 (±3.6%) | 1425 (±0.0%) |
| W1-n10-m8 | js-lit (js) | 844 (±6.6%) | 1306 (±33.0%) | 1000 (±1.5%) | 873 (±5.9%) | 979 (±1.9%) |
| W1-n10-m8 | js-gen (js) | 889 (±6.4%) | 1283 (±38.2%) | 1035 (±2.0%) | 854 (±10.9%) | unavailable |
| W1-n10-m8 | wasm (accel) | 647 (±0.4%) | 742 (±6.2%) | 882 (±2.7%) | 838 (±15.2%) | 960 (±4.3%) |
| W1-n10-m8 | wasm-lit (accel) | 542 (±5.8%) | 504 (±11.3%) | 685 (±3.9%) | 884 (±0.9%) | 840 (±7.4%) |
| W1-n10-m8 | wasm-nocopy (report) | 525 (±2.4%) | 559 (±0.1%) | 679 (±3.2%) | 912 (±9.0%) | 844 (±10.5%) |
| W1-n1000-m4 | js-ref (ref) | 771 (±7.6%) | 737 (±24.3%) | 966 (±4.1%) | 726 (±6.3%) | 1027 (±0.0%) |
| W1-n1000-m4 | js-lit (js) | 471 (±8.3%) | 560 (±12.1%) | 747 (±4.8%) | 534 (±17.0%) | 704 (±19.8%) |
| W1-n1000-m4 | js-gen (js) | 429 (±2.6%) | 513 (±15.7%) | 767 (±0.1%) | 491 (±8.8%) | unavailable |
| W1-n1000-m4 | wasm (accel) | 337 (±37.0%) | 326 (±4.0%) | 697 (±4.1%) | 440 (±1.0%) | 685 (±15.0%) |
| W1-n1000-m4 | wasm-lit (accel) | 423 (±31.7%) | 326 (±35.7%) | 624 (±3.3%) | 405 (±1.5%) | 637 (±4.7%) |
| W1-n1000-m4 | wasm-nocopy (report) | 425 (±12.0%) | 374 (±10.2%) | 624 (±4.3%) | 458 (±10.7%) | 630 (±2.0%) |
| W1-n1000-m8 | js-ref (ref) | 1602 (±1.8%) | 1623 (±14.9%) | 2032 (±0.9%) | 1573 (±0.4%) | 2292 (±5.6%) |
| W1-n1000-m8 | js-lit (js) | 1046 (±2.4%) | 1240 (±12.8%) | 1547 (±3.9%) | 1038 (±10.4%) | 1529 (±9.2%) |
| W1-n1000-m8 | js-gen (js) | 1053 (±2.3%) | 1095 (±13.5%) | 1513 (±1.8%) | 1042 (±14.5%) | unavailable |
| W1-n1000-m8 | wasm (accel) | 813 (±19.2%) | 806 (±4.2%) | 1499 (±5.7%) | 972 (±4.1%) | 1515 (±4.0%) |
| W1-n1000-m8 | wasm-lit (accel) | 700 (±6.6%) | 619 (±8.4%) | 1259 (±1.8%) | 927 (±4.8%) | 1359 (±1.9%) |
| W1-n1000-m8 | wasm-nocopy (report) | 663 (±8.9%) | 651 (±4.5%) | 1273 (±3.8%) | 886 (±3.6%) | 1250 (±7.7%) |
| W1-n20000-m4 | js-ref (ref) | 809 (±1.9%) | 979 (±12.8%) | 1114 (±6.9%) | 726 (±11.1%) | 1283 (±6.7%) |
| W1-n20000-m4 | js-lit (js) | 615 (±3.1%) | 552 (±0.4%) | 911 (±3.6%) | 536 (±13.5%) | 900 (±54.1%) |
| W1-n20000-m4 | js-gen (js) | 648 (±5.7%) | 427 (±12.6%) | 956 (±0.8%) | 533 (±11.1%) | unavailable |
| W1-n20000-m4 | wasm (accel) | 577 (±16.5%) | 572 (±0.1%) | 841 (±7.7%) | 506 (±25.0%) | 788 (±3.1%) |
| W1-n20000-m4 | wasm-lit (accel) | 548 (±1.9%) | 519 (±18.3%) | 765 (±3.8%) | 576 (±13.8%) | 833 (±27.3%) |
| W1-n20000-m4 | wasm-nocopy (report) | 547 (±8.1%) | 513 (±19.0%) | 771 (±2.3%) | 460 (±10.0%) | 813 (±3.1%) |
| W1-n20000-m8 | js-ref (ref) | 2131 (±17.8%) | 1793 (±12.2%) | 2070 (±4.5%) | 1295 (±14.1%) | 2850 (±32.7%) |
| W1-n20000-m8 | js-lit (js) | 1511 (±10.4%) | 1147 (±31.3%) | 1536 (±16.3%) | 988 (±2.0%) | 1775 (±20.2%) |
| W1-n20000-m8 | js-gen (js) | 1376 (±1.1%) | 1234 (±15.8%) | 1795 (±10.5%) | 928 (±8.7%) | unavailable |
| W1-n20000-m8 | wasm (accel) | 1442 (±4.0%) | 1197 (±23.0%) | 1931 (±4.6%) | 862 (±6.9%) | 1500 (±3.4%) |
| W1-n20000-m8 | wasm-lit (accel) | 1144 (±0.8%) | 1051 (±2.9%) | 1513 (±0.6%) | 871 (±4.1%) | 2025 (±10.4%) |
| W1-n20000-m8 | wasm-nocopy (report) | 1158 (±0.8%) | 903 (±9.1%) | 1725 (±2.8%) | 1019 (±0.5%) | 1850 (±12.9%) |
<!-- /table:w1-detail -->

**Where the time goes inside the accelerated path** (`scripts/drive.ts <runtime> --cells '^W1X-'`, group `W1X` in `scripts/lib/w1x.ts`, report only, results in `breakdown.<runtime>.json`). Stages are measured as separate candidates, so they do not add up exactly.
The `full` row is `wasm-lit`.

<!-- table:w1x -->
| cell | stage | Node 22 ns/row (share of full) | Node 24 ns/row (share of full) | Node 26 ns/row (share of full) | Bun 1.4.5 ns/row (share of full) | workerd ns/row (share of full) |
| --- | --- | --- | --- | --- | --- | --- |
| W1X-n10-m4 | full | 295 | 326 | 538 | 373 | 516 |
| W1X-n10-m4 | copy-in+call | 74.0 (25%) | 73.1 (22%) | 73.0 (14%) | 93.3 (25%) | 105 (20%) |
| W1X-n10-m4 | call-only | 70.5 (24%) | 73.6 (23%) | 71.3 (13%) | 96.6 (26%) | 101 (20%) |
| W1X-n10-m4 | copy-in-only | 2.26 (1%) | 2.21 (1%) | 2.36 (0%) | 3.52 (1%) | 2.94 (1%) |
| W1X-n10-m4 | read-back-only | 212 (72%) | 233 (71%) | 403 (75%) | 291 (78%) | 349 (68%) |
| W1X-n10-m4 | js-lit | 413 (140%) | 412 (126%) | 784 (146%) | 355 (95%) | 563 (109%) |
| W1X-n1000-m4 | full | 274 | 308 | 804 | 471 | 684 |
| W1X-n1000-m4 | copy-in+call | 71.7 (26%) | 67.0 (22%) | 75.7 (9%) | 98.5 (21%) | 83.0 (12%) |
| W1X-n1000-m4 | call-only | 69.5 (25%) | 67.4 (22%) | 74.0 (9%) | 106 (23%) | 85.3 (12%) |
| W1X-n1000-m4 | copy-in-only | 1.75 (1%) | 1.73 (1%) | 1.81 (0%) | 1.76 (0%) | 1.81 (0%) |
| W1X-n1000-m4 | read-back-only | 205 (75%) | 336 (109%) | 617 (77%) | 267 (57%) | 557 (81%) |
| W1X-n1000-m4 | js-lit | 428 (156%) | 531 (172%) | 910 (113%) | 437 (93%) | 879 (128%) |
| W1X-n1000-m8 | full | 673 | 633 | 1573 | 742 | 1413 |
| W1X-n1000-m8 | copy-in+call | 188 (28%) | 175 (28%) | 179 (11%) | 191 (26%) | 218 (15%) |
| W1X-n1000-m8 | call-only | 182 (27%) | 170 (27%) | 186 (12%) | 186 (25%) | 227 (16%) |
| W1X-n1000-m8 | copy-in-only | 3.40 (1%) | 3.30 (1%) | 3.34 (0%) | 3.36 (0%) | 3.41 (0%) |
| W1X-n1000-m8 | read-back-only | 508 (75%) | 461 (73%) | 1271 (81%) | 555 (75%) | 1167 (83%) |
| W1X-n1000-m8 | js-lit | 1082 (161%) | 944 (149%) | 1998 (127%) | 860 (116%) | 1630 (115%) |
| W1X-n20000-m8 | full | 1076 | 969 | 1855 | 763 | 1400 |
| W1X-n20000-m8 | copy-in+call | 243 (23%) | 229 (24%) | 265 (14%) | 238 (31%) | 264 (19%) |
| W1X-n20000-m8 | call-only | 224 (21%) | 223 (23%) | 234 (13%) | 246 (32%) | 270 (19%) |
| W1X-n20000-m8 | copy-in-only | 11.3 (1%) | 11.9 (1%) | 11.6 (1%) | 12.5 (2%) | 12.2 (1%) |
| W1X-n20000-m8 | read-back-only | 882 (82%) | 793 (82%) | 1190 (64%) | 561 (74%) | 1525 (109%) |
| W1X-n20000-m8 | js-lit | 1301 (121%) | 1083 (112%) | 1877 (101%) | 878 (115%) | 1650 (118%) |
<!-- /table:w1x -->

<!-- table:w1-ceiling -->
| cell | Node 22: 1 - read-back / js-lit | Node 24: 1 - read-back / js-lit | Node 26: 1 - read-back / js-lit | Bun 1.4.5: 1 - read-back / js-lit | workerd: 1 - read-back / js-lit |
| --- | --- | --- | --- | --- | --- |
| W1X-n10-m4 | 48.7% (kernel stages 25% of full) | 43.6% (kernel stages 22% of full) | 48.6% (kernel stages 14% of full) | 18.0% (kernel stages 25% of full) | 37.9% (kernel stages 20% of full) |
| W1X-n1000-m4 | 52.1% (kernel stages 26% of full) | 36.7% (kernel stages 22% of full) | 32.1% (kernel stages 9% of full) | 38.9% (kernel stages 21% of full) | 36.7% (kernel stages 12% of full) |
| W1X-n1000-m8 | 53.1% (kernel stages 28% of full) | 51.1% (kernel stages 28% of full) | 36.4% (kernel stages 11% of full) | 35.5% (kernel stages 26% of full) | 28.4% (kernel stages 15% of full) |
| W1X-n20000-m8 | 32.2% (kernel stages 23% of full) | 26.8% (kernel stages 24% of full) | 36.6% (kernel stages 14% of full) | 36.1% (kernel stages 31% of full) | 7.6% (kernel stages 19% of full) |
<!-- /table:w1-ceiling -->

## W2: UTF-8 bytes to string

K strings per call from one buffer (1,024 of 4 to 32 bytes, or 8 to 16 of 1 to 64 KiB), plain ASCII except two cells with multi-byte characters. Each cell shows the reference (`textdecoder-shared`), the best candidate per runtime and, when the runner-up is within the
noise floor, the runner-up. Full per-candidate table: `w2-full` in `results/tables.md`. No accelerator candidate exists for W2: this was written in `rules.json` as "a WASM kernel cannot create a JS string". That is too strong: a kernel could transcode UTF-8 to UTF-16 in linear memory and hand it to
`TextDecoder('utf-16le')`. It was not built, and the non-ASCII long-string cell (`W2-l16k-na`) is where it would matter (see Observations).

<!-- table:w2-compact -->
| cell | reference | Node 22: ref → best ns/string | Node 24: ref → best ns/string | Node 26: ref → best ns/string | Bun 1.4.5: ref → best ns/string | workerd: ref → best ns/string |
| --- | --- | --- | --- | --- | --- | --- |
| W2-s4 | textdecoder-shared | 61.9 → **buffer-utf8** 29.1 (0.47x) | 127 → **ascii-concat** 40.6 (0.32x) | 138 → **ascii-concat** 42.7 (0.31x) ≈ ascii-array | 102 → **buffer-latin1-checked** 45.1 (0.44x) ≈ ascii-concat | 180 → **ascii-array** 39.8 (0.22x) ≈ ascii-concat |
| W2-s8 | textdecoder-shared | 61.5 → **buffer-utf8** 29.1 (0.47x) | 129 → **buffer-utf8** 54.8 (0.43x) ≈ buffer-latin1-checked | 140 → **ascii-array** 56.8 (0.41x) ≈ buffer-utf8 | 102 → **buffer-latin1-checked** 43.3 (0.43x) | 199 → **ascii-array** 62.1 (0.31x) |
| W2-s16 | textdecoder-shared | 64.2 → **buffer-utf8** 30.2 (0.47x) | 120 → **buffer-utf8** 56.7 (0.47x) | 127 → **buffer-utf8** 61.6 (0.49x) | 98.4 → **buffer-latin1-checked** 62.5 (0.64x) ≈ buffer-utf8 | 179 → **ascii-array** 76.7 (0.43x) |
| W2-s32 | textdecoder-shared | 64.7 → **buffer-utf8** 33.4 (0.52x) | 124 → **buffer-utf8** 59.0 (0.48x) | 123 → **buffer-utf8** 65.4 (0.53x) | 120 → **buffer-utf8** 65.5 (0.55x) ≈ buffer-latin1-checked | 179 → **buffer-utf8** 98.4 (0.55x) ≈ buffer-latin1-checked |
| W2-s16-na | textdecoder-shared | 85.5 → **buffer-utf8** 45.4 (0.53x) | 162 → **buffer-utf8** 95.0 (0.59x) | 172 → **buffer-utf8** 94.3 (0.55x) ≈ buffer-latin1-checked | 147 → **buffer-latin1-checked** 99.3 (0.68x) ≈ buffer-utf8 | 233 → **buffer-utf8** 143 (0.61x) ≈ buffer-latin1-checked |
| W2-l1k | textdecoder-shared | 212 → **buffer-utf8** 209 (0.98x) ≈ textdecoder-shared | 304 → **buffer-utf8** 295 (0.97x) ≈ textdecoder-shared | 231 → **textdecoder-shared** 231 ≈ buffer-utf8 | 422 → **textdecoder-shared** 422 ≈ buffer-utf8 | 366 → **textdecoder-shared** 366 ≈ buffer-utf8 |
| W2-l4k | textdecoder-shared | 776 → **textdecoder-shared** 776 | 872 → **buffer-utf8** 858 (0.98x) ≈ textdecoder-shared | 460 → **textdecoder-shared** 460 ≈ textdecoder-new | 1116 → **textdecoder-shared** 1116 ≈ textdecoder-new | 846 → **textdecoder-shared** 846 |
| W2-l16k | textdecoder-shared | 2567 → **textdecoder-shared** 2567 ≈ textdecoder-new | 2398 → **textdecoder-shared** 2398 ≈ textdecoder-new | 1520 → **textdecoder-shared** 1520 ≈ textdecoder-new | 2962 → **textdecoder-shared** 2962 ≈ textdecoder-new | 1463 → **textdecoder-shared** 1463 ≈ textdecoder-new |
| W2-l64k | textdecoder-shared | 14050 → **textdecoder-new** 13610 (0.97x) ≈ textdecoder-shared | 11220 → **textdecoder-shared** 11220 ≈ buffer-utf8 | 7073 → **textdecoder-shared** 7073 ≈ textdecoder-new | 12840 → **textdecoder-new** 12470 (0.97x) ≈ textdecoder-shared | 6788 → **textdecoder-shared** 6788 ≈ textdecoder-new |
| W2-l16k-na | textdecoder-shared | 98780 → **buffer-utf8** 95070 (0.96x) ≈ textdecoder-new | 8084 → **textdecoder-shared** 8084 ≈ textdecoder-new | 7057 → **buffer-utf8** 6945 (0.98x) ≈ textdecoder-shared | 6257 → **textdecoder-shared** 6257 ≈ textdecoder-new | 46090 → **textdecoder-shared** 46090 ≈ textdecoder-new |
<!-- /table:w2-compact -->

## W3: BigInt

Text parse (`W3-parse-s/m/l`, 1 to 9, 10 to 15 and 16 to 19 digits), bigint from 8 big-endian bytes (`W3-bytes-s/l`), and 1,000 additions (`W3-sum`). `number-only` is report only: it is the number path with a refusal above 2^53-1, the shape of ADR 046's integer rule; it is not timed on the 16 to 19 digit and full-range cells because it refuses them.

<!-- table:w3-compact -->
| cell | reference | Node 22: ref → best ns/value | Node 24: ref → best ns/value | Node 26: ref → best ns/value | Bun 1.4.5: ref → best ns/value | workerd: ref → best ns/value |
| --- | --- | --- | --- | --- | --- | --- |
| W3-parse-s | str-BigInt | 122 → **num-BigInt** 27.7 (0.23x) | 153 → **num-BigInt** 29.5 (0.19x) | 166 → **num-BigInt** 44.5 (0.27x) | 230 → **num-BigInt** 33.0 (0.14x) | 145 → **num-BigInt** 27.0 (0.19x) |
| W3-parse-m | str-BigInt | 154 → **num-BigInt** 44.7 (0.29x) | 175 → **num-BigInt** 46.7 (0.27x) | 182 → **halves** 78.9 (0.43x) | 267 → **num-BigInt** 44.3 (0.17x) | 183 → **num-BigInt** 42.5 (0.23x) |
| W3-parse-l | str-BigInt | 202 → **halves** 87.0 (0.43x) ≈ num-BigInt | 203 → **halves** 93.8 (0.46x) ≈ num-BigInt | 202 → **num-BigInt** 99.6 (0.49x) ≈ halves | 296 → **halves** 85.6 (0.29x) ≈ num-BigInt | 208 → **num-BigInt** 79.7 (0.38x) ≈ halves |
| W3-bytes-s | dv-getBigInt64 | 17.2 → **dv-getBigInt64** 17.2 | 10.4 → **dv-getBigInt64** 10.4 | 8.21 → **dv-getBigInt64** 8.21 | 10.0 → **buf-readBigInt64BE** 9.72 (0.97x) ≈ dv-getBigInt64 | 7.27 → **dv-getBigInt64** 7.27 |
| W3-bytes-l | dv-getBigInt64 | 18.9 → **dv-getBigInt64** 18.9 | 10.9 → **dv-getBigInt64** 10.9 | 6.62 → **dv-getBigInt64** 6.62 | 9.60 → **dv-getBigInt64** 9.60 ≈ buf-readBigInt64BE | 7.11 → **dv-getBigInt64** 7.11 |
| W3-sum | sum-bigint | 7.91 → **sum-number** 0.635 (0.08x) | 9.56 → **sum-number** 0.633 (0.07x) | 8.98 → **sum-number** 1.99 (0.22x) | 15.5 → **sum-number** 0.661 (0.04x) | 8.18 → **sum-number** 0.644 (0.08x) |
<!-- /table:w3-compact -->

## W4: object creation per row

1,000 objects of 4 or 8 fields from already-decoded values (number, bigint, string, Date, 3 percent null). `class` is report only: its instances are not plain objects (ADR 017), and it is compared on own properties only.

<!-- table:w4-compact -->
| cell | reference | Node 22: ref → best ns/object | Node 24: ref → best ns/object | Node 26: ref → best ns/object | Bun 1.4.5: ref → best ns/object | workerd: ref → best ns/object |
| --- | --- | --- | --- | --- | --- | --- |
| W4-m4 | literal | 8.14 → **literal** 8.14 ≈ generated | 13.7 → **literal** 13.7 ≈ generated | 7.24 → **literal** 7.24 | 14.9 → **literal** 14.9 ≈ generated | 8.30 → **literal** 8.30 |
| W4-m8 | literal | 13.0 → **literal** 13.0 ≈ generated | 21.6 → **generated** 21.2 (0.98x) ≈ literal | 18.9 → **literal** 18.9 | 23.4 → **literal** 23.4 ≈ generated | 12.3 → **literal** 12.3 |
<!-- /table:w4-compact -->

## W5: buffer handling

Views against copies of 16 B to 64 KiB slices of a 1 MiB buffer, `DataView` against manual shifts against `Buffer` reads for unaligned big-endian int32 and int16, and concatenation of two chunks. A view and a copy are equal as bytes but not as lifetimes: FS-03 found that
a runtime can reuse the buffer a view points into.

<!-- table:w5-compact -->
| cell | reference | Node 22: ref → best ns/op | Node 24: ref → best ns/op | Node 26: ref → best ns/op | Bun 1.4.5: ref → best ns/op | workerd: ref → best ns/op |
| --- | --- | --- | --- | --- | --- | --- |
| W5-slice-16 | subarray | 27.7 → **subarray** 27.7 | 39.0 → **subarray** 39.0 | 37.8 → **subarray** 37.8 | 43.1 → **slice** 41.2 (0.96x) ≈ buffer-copy | 37.1 → **subarray** 37.1 |
| W5-slice-256 | subarray | 36.0 → **subarray** 36.0 | 43.5 → **subarray** 43.5 | 37.9 → **subarray** 37.9 | 45.3 → **subarray** 45.3 | 35.4 → **subarray** 35.4 |
| W5-slice-4k | subarray | 40.5 → **subarray** 40.5 ≈ buffer-view | 40.6 → **subarray** 40.6 | 65.2 → **subarray** 65.2 ≈ buffer-view | 48.5 → **subarray** 48.5 ≈ buffer-view | 34.9 → **subarray** 34.9 |
| W5-slice-64k | subarray | 35.5 → **subarray** 35.5 | 38.5 → **subarray** 38.5 | 38.7 → **subarray** 38.7 ≈ buffer-view | 44.1 → **subarray** 44.1 | 35.0 → **subarray** 35.0 |
| W5-int32 | dv-shared | 2.34 → **dv-shared** 2.34 | 2.50 → **dv-shared** 2.50 | 2.35 → **dv-shared** 2.35 | 22.4 → **buffer-readInt** 5.98 (0.27x) | 3.43 → **dv-shared** 3.43 |
| W5-int16 | dv-shared | 2.96 → **dv-shared** 2.96 | 3.28 → **dv-shared** 3.28 | 2.97 → **dv-shared** 2.97 | 23.1 → **buffer-readInt** 3.41 (0.15x) ≈ shifts | 2.52 → **dv-shared** 2.52 |
| W5-concat-64 | concat-set | 314 → **buffer-concat** 225 (0.72x) ≈ concat-set | 318 → **buffer-concat** 218 (0.69x) ≈ concat-set | 313 → **buffer-concat** 133 (0.42x) | 60.6 → **concat-set** 60.6 ≈ buffer-concat | 391 → **concat-set** 391 |
| W5-concat-8k | concat-set | 4861 → **buffer-concat** 4391 (0.90x) ≈ concat-set | 30170 → **buffer-concat** 3387 (0.11x) | 4740 → **concat-set** 4740 | 2555 → **buffer-concat** 2485 (0.97x) ≈ concat-set | 3289 → **concat-set** 3289 ≈ buffer-concat |
<!-- /table:w5-compact -->

## Boundary cost of the kernel module

`B-call`: 1,000 calls with one i32 argument and result, rotating over eight distinct targets on each side so that the call site cannot be inlined away (a void call to one target measured the loop: about 0.4 ns in a smoke run that was not kept). `B-copy-N`: copy N bytes in and out.
`wasm-in` copies into linear memory and returns a view of it; `wasm-in-out` copies in and copies out with `slice`; `wasm-kcopy` has the data already in memory and has the kernel copy it (`memory.copy`); `js-slice` is the JS copy to beat.

<!-- table:boundary -->
| cell | candidate | Node 22 ns/op | Node 24 ns/op | Node 26 ns/op | Bun 1.4.5 ns/op | workerd ns/op |
| --- | --- | --- | --- | --- | --- | --- |
| B-call | js-id | 4.00 | 4.72 | 4.39 | 3.82 | 4.59 |
| B-call | wasm-id | 6.18 | 6.38 | 5.62 | 5.06 | 6.30 |
| B-copy-16 | js-slice | 48.0 (0.3 GB/s) | 65.9 (0.2 GB/s) | 75.3 (0.2 GB/s) | 38.9 (0.4 GB/s) | 62.0 (0.3 GB/s) |
| B-copy-16 | wasm-in | 99.8 (0.2 GB/s) | 123 (0.1 GB/s) | 125 (0.1 GB/s) | 90.1 (0.2 GB/s) | 136 (0.1 GB/s) |
| B-copy-16 | wasm-in-out | 110 (0.1 GB/s) | 123 (0.1 GB/s) | 116 (0.1 GB/s) | 91.4 (0.2 GB/s) | 166 (0.1 GB/s) |
| B-copy-16 | wasm-kcopy | 87.5 (0.2 GB/s) | 90.3 (0.2 GB/s) | 81.5 (0.2 GB/s) | 71.2 (0.2 GB/s) | 106 (0.2 GB/s) |
| B-copy-256 | js-slice | 234 (1.1 GB/s) | 515 (0.5 GB/s) | 2222 (0.1 GB/s) | 74.4 (3.4 GB/s) | 387 (0.7 GB/s) |
| B-copy-256 | wasm-in | 132 (1.9 GB/s) | 120 (2.1 GB/s) | 108 (2.4 GB/s) | 93.3 (2.7 GB/s) | 130 (2.0 GB/s) |
| B-copy-256 | wasm-in-out | 337 (0.8 GB/s) | 611 (0.4 GB/s) | 560 (0.5 GB/s) | 123 (2.1 GB/s) | 518 (0.5 GB/s) |
| B-copy-256 | wasm-kcopy | 98.4 (2.6 GB/s) | 96.7 (2.6 GB/s) | 86.1 (3.0 GB/s) | 68.8 (3.7 GB/s) | 106 (2.4 GB/s) |
| B-copy-4k | js-slice | 2280 (1.8 GB/s) | 1803 (2.3 GB/s) | 3340 (1.2 GB/s) | 920 (4.5 GB/s) | 2058 (2.0 GB/s) |
| B-copy-4k | wasm-in | 158 (25.9 GB/s) | 231 (17.8 GB/s) | 169 (24.2 GB/s) | 217 (18.9 GB/s) | 168 (24.4 GB/s) |
| B-copy-4k | wasm-in-out | 2388 (1.7 GB/s) | 1458 (2.8 GB/s) | 2444 (1.7 GB/s) | 1159 (3.5 GB/s) | 2065 (2.0 GB/s) |
| B-copy-4k | wasm-kcopy | 134 (30.6 GB/s) | 139 (29.5 GB/s) | 138 (29.8 GB/s) | 110 (37.4 GB/s) | 129 (31.8 GB/s) |
| B-copy-64k | js-slice | 8822 (7.4 GB/s) | 19870 (3.3 GB/s) | 18940 (3.5 GB/s) | 5029 (13.0 GB/s) | 25120 (2.6 GB/s) |
| B-copy-64k | wasm-in | 1701 (38.5 GB/s) | 1722 (38.1 GB/s) | 1917 (34.2 GB/s) | 1747 (37.5 GB/s) | 1653 (39.6 GB/s) |
| B-copy-64k | wasm-in-out | 11500 (5.7 GB/s) | 20830 (3.1 GB/s) | 19770 (3.3 GB/s) | 14300 (4.6 GB/s) | 22860 (2.9 GB/s) |
| B-copy-64k | wasm-kcopy | 1652 (39.7 GB/s) | 1670 (39.2 GB/s) | 1706 (38.4 GB/s) | 1649 (39.7 GB/s) | 1673 (39.2 GB/s) |
| B-copy-1m | js-slice | 153800 (6.8 GB/s) | 211600 (5.0 GB/s) | 254000 (4.1 GB/s) | 147900 (7.1 GB/s) | 181500 (5.8 GB/s) |
| B-copy-1m | wasm-in | 48460 (21.6 GB/s) | 49510 (21.2 GB/s) | 46750 (22.4 GB/s) | 45390 (23.1 GB/s) | 46080 (22.8 GB/s) |
| B-copy-1m | wasm-in-out | 234100 (4.5 GB/s) | 280300 (3.7 GB/s) | 272500 (3.8 GB/s) | 242900 (4.3 GB/s) | 335100 (3.1 GB/s) |
| B-copy-1m | wasm-kcopy | 56470 (18.6 GB/s) | 46590 (22.5 GB/s) | 43440 (24.1 GB/s) | 58890 (17.8 GB/s) | 42470 (24.7 GB/s) |
<!-- /table:boundary -->

One-time costs (not in any per-call number; `scripts/lib/suite.ts`, `oneTime`). workerd's single shots are quantised at 1 ms; the batch mean resolves what they cannot but includes collecting the instances created earlier in the batch (each has a 4 MiB memory),
which is probably why Bun's and workerd's batch means (12.6 and 8.75 ms) are far above their single-shot medians (0.055 ms and below the timer step). That was not investigated. The steady state instantiates once.

<!-- table:one-time -->
| one-time cost (ms) | Node 22: median of 15 single shots / batch mean | Node 24: median of 15 single shots / batch mean | Node 26: median of 15 single shots / batch mean | Bun 1.4.5: median of 15 single shots / batch mean | workerd: median of 15 single shots / batch mean |
| --- | --- | --- | --- | --- | --- |
| compile(bytes) | 0.003 / 0.00313 | 0.041 / 0.00308 | 0.006 / 0.00433 | 0.09 / 0.0996 | not applicable: no bytes on this runtime (the module is boun |
| instantiate(module) | 0.041 / 0.313 | 0.022 / 0.283 | 0.025 / 0.256 | 0.055 / 12.6 | < 0.001 / 8.75 |
| instantiate + first decode of 1000 rows | 0.275 / 0.577 | 0.397 / 0.432 | 0.422 / 0.484 | 1.237 / 6.26 | < 0.001 / 1.06 |
| Function source generation (W4 shape, m=4) | 0.001 / 0.000493 | 0.001 / 0.000565 | 0.001 / 0.000313 | 0.001 / 0.000225 | refused |
<!-- /table:one-time -->

## CPU and retained memory

wall ns / CPU ns / retained bytes per op for selected cells. CPU is process CPU time per operation (user plus system, all threads, so JIT and GC threads are included): `t` marks workerd's 10 ms tick source. Retained bytes are read after a full collection (Node, Bun); `–` where unreadable.

<!-- table:cpu-alloc -->
| cell | candidate | Node 22: wall ns / CPU ns / retained B per op | Node 24: wall ns / CPU ns / retained B per op | Node 26: wall ns / CPU ns / retained B per op | Bun 1.4.5: wall ns / CPU ns / retained B per op | workerd: wall ns / CPU ns / retained B per op |
| --- | --- | --- | --- | --- | --- | --- |
| W1-n1000-m4 | js-ref | 771 / 946 / 231 | 737 / 843 / 216 | 966 / 970 / 215 | 726 / 758 / 192 | 1027 / 1135 t / – |
| W1-n1000-m4 | js-lit | 471 / 548 / 232 | 560 / 692 / 215 | 747 / 837 / 215 | 534 / 561 / 176 | 704 / 751 t / – |
| W1-n1000-m4 | js-gen | 429 / 464 / 230 | 513 / 614 / 215 | 767 / 765 / 215 | 491 / 538 / 176 | unavailable |
| W1-n1000-m4 | wasm | 337 / 376 / 228 | 326 / 333 / 213 | 697 / 721 / 213 | 440 / 462 / 192 | 685 / 741 t / – |
| W1-n1000-m4 | wasm-lit | 423 / 544 / 228 | 326 / 389 / 213 | 624 / 683 / 213 | 405 / 443 / 176 | 637 / 726 t / – |
| W1-n20000-m8 | js-ref | 2131 / 2827 / 456 | 1793 / 2254 / 428 | 2070 / 2302 / 426 | 1295 / 2000 / 347 | 2850 / 3533 t / – |
| W1-n20000-m8 | js-lit | 1511 / 1898 / 427 | 1147 / 1516 / 396 | 1536 / 1707 / 394 | 988 / 1334 / 331 | 1775 / 2183 t / – |
| W1-n20000-m8 | js-gen | 1376 / 1745 / 425 | 1234 / 1391 / 394 | 1795 / 2255 / 394 | 928 / 1459 / 330 | unavailable |
| W1-n20000-m8 | wasm-lit | 1144 / 2149 / 426 | 1051 / 1432 / 395 | 1513 / 1812 / 393 | 871 / 1098 / 329 | 2025 / 2450 t / – |
| W2-s16 | textdecoder-shared | 64.2 / 65.6 / 40 | 120 / 124 / 40 | 127 / 129 / 40 | 98.4 / 112 / 56 | 179 / 209 t / – |
| W2-s16 | ascii-apply | 129 / 135 / 40 | 134 / 130 / 40 | 145 / 140 / 40 | 245 / 295 / 56 | 127 / 152 t / – |
| W2-s16 | ascii-array | 87.2 / 88.3 / 40 | 86.3 / 86.4 / 40 | 82.6 / 82.7 / 40 | 188 / 229 / 56 | 76.7 / 91.2 t / – |
| W2-s16 | buffer-utf8 | 30.2 / 31.6 / 40 | 56.7 / 59.9 / 40 | 61.6 / 61.5 / 40 | 63.7 / 78.4 / 56 | 96.9 / 102 t / – |
| W2-l16k | textdecoder-shared | 2567 / 2693 / 16416 | 2398 / 2432 / 16416 | 1520 / 1568 / 16416 | 2962 / 2961 / 32798 | 1463 / 1538 t / – |
| W2-l16k | ascii-apply | 93910 / 132800 / 16560 | 107200 / 109000 / 16560 | 97580 / 95990 / 16560 | 58520 / 70430 / 32974 | 83330 / 89050 t / – |
| W2-l16k | buffer-latin1-checked | 17570 / 17490 / 16416 | 13070 / 12600 / 16416 | 12280 / 11770 / 16416 | 10760 / 14140 / 32798 | 11020 / 13640 t / – |
| W3-parse-m | str-BigInt | 154 / 166 / 32 | 175 / 180 / 32 | 182 / 199 / 32 | 267 / 285 / 40 | 183 / 182 t / – |
| W3-parse-m | num-BigInt | 44.7 / 48.3 / 32 | 46.7 / 47.4 / 32 | 96.4 / 94.0 / 32 | 44.3 / 48.5 / 40 | 42.5 / 44.1 t / – |
| W3-parse-m | number-only | 29.5 / 30.4 / 8 | 27.4 / 27.7 / 8 | 27.4 / 27.9 / 8 | 15.1 / 14.8 / 8 | 29.9 / 30.4 t / – |
| W4-m4 | literal | 8.14 / 8.24 / 64 | 13.7 / 14.0 / 64 | 7.24 / 18.7 / 64 | 14.9 / 15.4 / 56 | 8.30 / 8.85 t / – |
| W4-m4 | class | 8.34 / 8.31 / 64 | 14.2 / 14.2 / 64 | 7.12 / 8.51 / 64 | 14.7 / 15.1 / 56 | 9.06 / 9.12 t / – |
| W4-m4 | assign-loop | 63.0 / 65.1 / 64 | 59.3 / 62.4 / 64 | 61.1 / 61.6 / 64 | 30.9 / 31.5 / 72 | 55.4 / 58.6 t / – |
| W4-m4 | generated | 10.0 / 10.1 / 64 | 14.3 / 14.2 / 64 | 13.4 / 13.8 / 64 | 15.1 / 15.1 / 56 | unavailable |
| W5-slice-256 | subarray | 36.0 / 37.3 / 105 | 43.5 / 42.6 / 113 | 37.9 / 39.2 / 113 | 45.3 / 45.3 / 74 | 35.4 / 39.9 t / – |
| W5-slice-256 | slice | 277 / 297 / 449 | 306 / 323 / 465 | 259 / 256 / 465 | 75.5 / 78.4 / 314 | 374 / 438 t / – |
| W5-slice-256 | buffer-copy | 165 / 192 / 365 | 108 / 117 / 372 | 97.7 / 101 / 369 | 80.5 / 81.3 / 314 | 969 / 1227 t / – |
<!-- /table:cpu-alloc -->

CPU time over wall time for the W1 candidates on Node and Bun is 0.95 to 1.88, median 1.13 (`summary`): the extra is background JIT and GC threads. On Node 22 retained bytes per row are equal within 2 percent between the JS and the accelerated paths for W1
(about 230 B per 4-column row; Bun differs by candidate, 176 to 192 B): the objects, strings, Dates and bigints are the same ones.

Noise, per runtime, over all candidate and cell series pairs:

<!-- table:null-gaps -->
| runtime | candidate x cell series pairs | median null gap | 95th percentile | largest |
| --- | --- | --- | --- | --- |
| Node 22 | 203 | 4.2% | 34.8% | 99.8% |
| Node 24 | 203 | 4.0% | 36.2% | 165.5% |
| Node 26 | 203 | 3.8% | 55.5% | 138.4% |
| Bun 1.4.5 | 203 | 5.3% | 42.1% | 100.2% |
| workerd | 195 | 4.3% | 40.0% | 183.2% |
<!-- /table:null-gaps -->

<!-- table:summary -->
| statement (from the main run files) | value |
| --- | --- |
| W1: js-lit faster than js-ref, (cell, runtime) pairs | 29 of 30 |
| W1: js-ref / js-lit time ratio | 0.96 to 1.88, median 1.41 |
| W1: js-gen faster than js-lit, pairs where both exist | 11 of 24 |
| W1: js-lit / js-gen time ratio | 0.86 to 1.29, median 0.99 |
| W1: wasm / wasm-lit time ratio (generic against literal read-back) | 0.74 to 1.47, median 1.12 |
| W1: wasm-lit / wasm-nocopy time ratio (what copy-in costs) | 0.85 to 1.25, median 1.01 |
| W1: gain of the best accelerator over js-ref, the reference decoder, 30 pairs | 21.2% to 65.8%, median 42.8%; at least 30% in 28 of 30 |
| W1: process CPU time / wall time, Node and Bun, all W1 candidates | 0.95 to 1.88, median 1.13 |
| W2 short strings: textdecoder-shared / buffer-utf8 time ratio, s4 s8 s16 s32, five runtimes | 1.54 to 2.40, median 2.07 |
| W3 text parse: str-BigInt / best of num-BigInt and halves, s m l | 3.74 to 6.98, median 5.17; 2.31 to 6.03, median 3.73; 2.03 to 3.45, median 2.32 |
| W3: best text parse (halves) / dv-getBigInt64, full 64-bit range | 4.60 to 15.55, median 8.92 |
| W2, cells of 1 KiB and more, ASCII: best scan-based candidate / best TextDecoder-family candidate (scan: ascii-*, td-latin1-checked, buffer-latin1-checked; family: textdecoder-shared, textdecoder-new, buffer-utf8) | 1.79 to 9.56, median 5.20 |
| W2, 16 KiB strings with multi-byte characters: textdecoder-shared ns per string | Node 22 98780, Node 24 8084, Node 26 7057, Bun 1.4.5 6257, workerd 46090 |
| W3: best text parse / dv-getBigInt64, values within 32 bits (W3-parse-s against W3-bytes-s) | 1.61 to 5.42, median 3.29 |
| W3: dv-getBigInt64 ns per value, full range | Node 22 18.9, Node 24 10.9, Node 26 6.62, Bun 1.4.5 9.60, workerd 7.11 |
| W5 int16 on Bun: dv-shared / shifts and dv-shared / buffer-readInt | 3.62 and 6.79 |
| W5 int32 dv-shared ns: V8 runtimes and Bun | Node 22 2.34, Node 24 2.50, Node 26 2.35, Bun 1.4.5 22.4, workerd 3.43 |
| W5 concat-64: buffer-concat / concat-set | Node 22 0.72, Node 24 0.69, Node 26 0.42, Bun 1.4.5 1.00, workerd 2.34 |
| W3: best bigint parse / number-only parse, 10 to 15 digits | 1.42 to 2.94, median 1.71 |
| W3: sum-bigint / sum-number | 4.51 to 23.42, median 12.69 |
| W4: assign-loop / literal, m4 and m8 | 2.06 to 9.75, median 6.91 |
| W4: fromEntries / literal, m4 and m8 | 4.30 to 41.88, median 24.79 |
| W4: generated / literal, where Function is allowed | 0.98 to 1.85, median 1.12 |
| W5 int32: dv-shared / shifts and dv-shared / buffer-readInt, Bun only | 2.64 and 3.74 |
| W5 int32: dv-new / dv-shared, five runtimes | 2.23 to 30.90, median 25.61 |
| W5 slice-64k: slice / subarray (copy against view) | 300.05 to 950.90, median 446.32 |
| B: wasm-id / js-id (one extra boundary crossing per call), ns difference | Node 22 +2.2, Node 24 +1.7, Node 26 +1.2, Bun 1.4.5 +1.2, workerd +1.7 |
<!-- /table:summary -->

## Reproduce

```sh
research/fs-12/scripts/run-all.sh          # everything, in the order it was run; needs node 22, bun, clang 18 with wasm-ld, taskset, 4 cores
node research/fs-12/scripts/report.ts > research/fs-12/results/tables.md && node research/fs-12/scripts/build-readme.ts
bunx tsc -p research/fs-12/tsconfig.json
```

`results/inputs.sha256` has the hashes of `rules.json` and both `.wasm` files used. Scratch (runtimes, the workerd bundle) lives in the ignored `work/`.

## Decisions beyond the brief

- **Gain** is read as time reduction, `1 - accelerator / best JS`, the stricter of the two readings; the throughput reading (`best JS / accelerator - 1`) is printed next to it and gates nothing.
- **Ship set** is all five runtimes, fixed before measuring; which subset qualifies is reported as an observation.
- **Named workload.** Only W1 is named for the rule, each of its six cells (N = 10, 1,000, 20,000 rows; M = 4, 8) is judged on its own, and a cell must qualify on every ship runtime. Two accelerator candidates (`wasm`, `wasm-lit`) take the best; the best-of-three JS side is symmetrical.
- **W1 semantics** (mine): int8 always becomes `bigint`; timestamps are `Date` at millisecond precision read as UTC without time zone, years 0001 to 9999; text is not validated beyond what TextDecoder does; int4/int8 accept `-` and digits only. The kernel returns offsets and text is decoded in JS from the caller's own buffer.
- **No W1 cell with the ADR 046 integer rule** (number up to 2^53-1, else an error): `number-only` in W3 covers the number side.
- **Candidates added** to the starting list: `td-latin1-checked` (W2), `buffer-concat` and `dv-new` (W5); `class`, `wasm-nocopy` and `number-only` are report only. The workload W1X (stage breakdown) and the repeat pass were added after the main run; they are not in the rule.
- **"Empty call"** became the smallest call that cannot be inlined (one i32 in and out, eight targets), because a void call measured the loop.
- **Null comparison** is a twin series B in the same round, not a separate run; the reported median is series A only.
- **Rules amended before the first measurement run** (`results/rules.frozen-at.txt`): `td-latin1-checked` added, `B-call` reworded. Smoke runs with 2 to 3 runs per series were used to debug the harness and discarded; they did not choose a candidate or a threshold.
- **Scale.** 50 ms per timed run, 15 runs per series, 4 MiB initial kernel memory (my choice), `-msimd128 -mbulk-memory`, the kernel's text-field ASCII bit.
- **Instruments only retained bytes**, not allocated bytes or GC counts: neither was readable on all runtimes through one method.
- **B cells re-run** after a fix (Defects 5) and merged into the run files (`reran` in each file); other cells are as first measured.
- **Tooling.** `bun add` (not npm) fetched Node 24, Node 26 and Bun 1.4.5 into `work/rt`, with a scratch `package.json` that lives only there; the system clang and `wasm-ld` build the kernel; the `.wasm` files and their source are committed (about 5 KB).

## Not verified here

- macOS and Windows; other CPU architectures (everything ran on x64; arm64 and its JIT code were not tried, nor was a CPU without SIMD).
- Cloudflare production isolates: only local workerd 1.20261118.1 was run. Its timer moved here (production freezes it during CPU work), its `Function` and WASM rules were probed, production CPU and memory limits, cold start and module size limits were not.
- Other Bun builds: only 1.4.5 (not the 1.4.4 on the machine's PATH, not a canary).
- A native addon (N-API or another): none was built; "does native help?" was answered for WASM only.
- Real databases and real rows: all inputs are synthetic and deterministic; no network, no TLS, no binary result format in the kernel (only text).
- Other Node 22, 24, 26 patch releases; V8 flags or heap sizes other than the defaults; `--max-semi-space-size` and similar were not tried.
- Allocated bytes and GC counts; heap and `gc` on workerd.
- A UTF-8 to UTF-16 transcoding kernel for W2; JS generation at workerd start-up (allowed there) for `js-gen`; a kernel that builds JS values directly (not possible from WASM).
- Concurrency (several decoders at once), many module instances, memory growth beyond 20,000 rows.
- Whether the null comparison covers the machine's noise over hours: the repeat suggests it does not.

## Defects the instruments had

1. **Kernel wrapper compounded its input capacity** (`Decoder.layout` multiplied it by 1.25 on every relayout). Found by the equality gate: `wasm` differed from the reference on 42 to 55 of 59 cases on `W1-n20000-m8` once earlier cells had run. Fixed before any measured run.
2. **The toy test's invented numbers were defective**: series A and B of the noisy toy ended with the same median, so its null gap was zero and the noise-floor case passed for the wrong reason. The toy expectation failed, which exposed it; `rule.ts` also now takes medians from the per-run arrays and never from a stored median.
3. **Empty-call benchmark measured the loop** (about 0.4 ns for both JS and WASM: both calls were inlined). Reworked to rotate over eight distinct targets (`rules.json` amended before measuring).
4. **workerd:** `process.cpuUsage` exists and throws; a start-up probe said `Function` works (it does while the module is evaluated, not in a request), which broke the one-time cost run. Both are probed per request now.
5. **`B-copy` WASM candidates built a new `Uint8Array` view on every call.** Fixed to reuse one view, then the B cells were re-run on all five runtimes and merged. The 16-byte copy-in changed from 112 to 100 ns on Node 22, so the fixed cost is mostly `set` and the returned `subarray`, not the view.
6. **A candidate returned -0** (`number-only` for the text `-0`); found by the gate, fixed (`+ 0`).
7. **Timing region misses deferred cost.** Garbage created inside a run is sometimes collected after the timer stops (between runs), so allocation-heavy candidates (copies, large strings) are under-counted. The in-runtime time over the driver's wall time per candidate is stored (`timerRatio`) and summarised (`timer-check`): medians 0.95 to 0.97; lowest 0.27 on workerd (a 64 KiB `Buffer` copy), 0.65 on Node 24, 0.72 on Node 26, 0.73 on Node 22 and 0.82 on Bun. The rule has a report-only sensitivity column (`w1-rule`, "gain with out-of-region time added"); it does not change the verdict. Cells with ratios far below 0.9 (`W5-slice-*`, `W5-concat-8k`, `B-copy-4k` and up) should be read as lower bounds on the copying candidates.
8. **Single-shot one-time costs on workerd were quantised at 1 ms**, so a batch mean was added; the batch mean carries instance collection (see the one-time table).
9. **Within-run noise is not run-to-run noise.** The null comparison caught A/B differences up to 183 percent (largest) and a median of 4 percent, but the repeat run moved some W1 gains by 30 points. The floors are therefore a lower bound on what a single run can resolve.
10. **`rules.json` claimed W2 and W3 cannot have an accelerator** ("a WASM kernel cannot create a JS string"). The UTF-16 hand-off above makes that too strong for W2 (it stayed untested).
11. **Local noise.** Some candidates have 10 to 50 percent spread inside one series (Node's scavenges, large allocations). Cells where the best and the runner-up are within the floor are marked `≈` in the compact tables; no ranking between them is claimed.

## Observations on locked decisions

Observations only; nothing here reopens a decision.

- **ADR 020 (no native or WASM core requirement; optional accelerator decided by FS-12).** The measurement does not contradict "no requirement": no W1 cell reached the 30 percent rule on all five runtimes, the accelerated path spends about three quarters of its time in JS object building, and
  the best JS decoders are within 6 to 29 percent (median) of it. The ADR's basis, "Workers cannot load N-API", was not tested (no native addon was built), and "modest native advantage measured independently" was not reproduced for native; for WASM the median gain over the best JS decoder is 6 to 29 percent
  depending on runtime. Packaging facts relevant to any future optional accelerator: workerd refuses `WebAssembly.compile` of bytes ("Wasm code generation disallowed by embedder"), so a module can only be a statically bound deploy artefact there, and `Function` is refused inside a request, so a generated decoder
  would have to be produced at start-up or not at all. Node, Node 24, Node 26 and Bun accept both. A module of 3 KB instantiates in tens of microseconds on Node (steady state); the kernel needs no imports.
- **ADR 016 (binary results only for a fixed OID list).** Reading a bigint from 8 big-endian bytes (`dv-getBigInt64`, 6.6 to 18.9 ns) is 4.6 to 15.6 times cheaper than the best text parse of a full-range int8 (`halves`, 86 to 103 ns), and 1.6 to 5.4 times cheaper for values of 1 to 9 digits (`W3-bytes-s` against `W3-parse-s`). For int4, a shared `DataView`
  read is 2.3 to 3.4 ns on V8 (22 ns on Bun, where manual shifts or `Buffer.readInt32BE` take 6.0 to 8.5 ns). The W1 kernel parses text only; the binary types of a fixed OID list would not need it. This says nothing about wire size or about types outside the list.
- **ADR 046 (integer rule).** The rule keeps most integers as numbers and turns a declared 64-bit column into bigint. On the workloads measured here a bigint costs 1.4 to 2.9 times a number to parse (10 to 15 digits) and 4.5 to 23 times to add, and `number-only` on the cell with 16 to 19 digit values refuses, which is the data error the rule describes.
  W1 always produced bigint for int8, so its object-building share includes the bigint cost; with the integer rule applied, int8 columns that fit would be numbers and cost less. SQLite's bindings were not measured here.

## Proposed decision

Nothing is decided here. Per workload, which JS implementation the numbers support and whether an accelerator is supported. Evidence is in the tables named in the last column.

| workload | JS implementation the numbers support | accelerator | evidence |
| --- | --- | --- | --- |
| W1 DataRow to plain objects | a decoder specialised to the column set: `js-lit` (written out) everywhere; `js-gen` where `Function` is allowed ties it (11 of 24 pairs faster, median ratio 0.99) and does not exist on workerd; the plain loop `js-ref` is 1.41 times slower (median) | no: no cell clears 30 percent on all five ship runtimes; Bun at most 17.4 percent, workerd at most 20.5 percent in the main run; a repeat run does not reproduce the two- and one-runtime wins | `w1-rule`, `w1-cells`, `w1-repeat-cells`, `w1x`, `summary` |
| W2 UTF-8 to string, 4 to 32 bytes | a `Buffer` slice where a `Buffer` exists (`utf8Slice` is 1.5 to 2.4 times faster than the shared TextDecoder; best or tied on Node from 8 bytes; on Bun `latin1Slice` after an ASCII check is best to 16 bytes); at 4 bytes an ASCII loop wins on Node 24, Node 26 and workerd; on workerd `ascii-array` up to 16 bytes | none built | `w2-compact`, `w2-full` |
| W2 UTF-8 to string, 1 KiB and more | the shared TextDecoder (or `utf8Slice` where tied); the best scan-based candidate is 1.8 to 9.6 times slower (median 5.2) and character loops far worse | none built; a UTF-16 transcoding kernel for non-ASCII long strings is untested | `w2-compact` |
| W3 int8 text to bigint | via a number: `num-BigInt` up to 15 digits, `halves` or `num-BigInt` at 16 to 19; `BigInt(string)` is 2 to 7 times slower | none | `w3-compact`, `summary` |
| W3 int8 binary to bigint | `DataView.getBigInt64`; `Buffer.readBigInt64BE` ties on Bun only | none | `w3-compact` |
| W3 bigint against number | number where the integer rule allows (1.4 to 2.9 times cheaper to produce, 4.5 to 23 times to add) | none | `w3-compact`, `summary` |
| W4 object per row | an object literal per shape (written out, or generated where `Function` is allowed, ratio 0.98 to 1.85); `class` ties but is not a plain object; `Object.fromEntries` (4 to 42 times) and a generic key loop (2 to 10 times) lose | none | `w4-compact`, `summary` |
| W5 views and copies | a view (`subarray`) where the lifetime allows: 300 to 950 times cheaper than a 64 KiB `slice`; an explicit copy otherwise | none | `w5-compact`, `summary` |
| W5 integer reads | V8 runtimes: one shared `DataView`; Bun: `Buffer.readInt*` or shifts (its `DataView` reads are 2.6 to 6.8 times slower); never a new `DataView` per read (2.2 to 31 times) | none | `w5-compact`, `summary` |
| W5 concatenation | no portable winner: at 64 bytes `Buffer.concat` takes 0.42 to 0.72 of the set-based copy's time on Node, ties on Bun and takes 2.3 times on workerd; the 8 KiB cells are too noisy to rank | none | `w5-compact` |
| B kernel boundary | not applicable | a crossing costs 1.2 to 2.2 ns; copy-in is cheap, copy-out is as dear as a JS copy; the cost of an accelerator is in what is done with its output | `boundary`, `summary` |
