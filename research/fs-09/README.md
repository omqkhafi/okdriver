# FS-09: JIT, AOT or interpreter?

Research only; findings, no decision. This folder holds a plan language, three decoder back ends, a capture of what PostgreSQL 19.0 sends in text and in binary, a rule frozen before any measured run, scripts, terse result files and the tables built from them. It changes no OKDriver source, test, doc, ADR, workflow or root file, adds no dependency, and makes no claim about OKDriver's speed. Spec area: none yet. Feature record: none (research). Feeds ADR 016 (binary results only for a fixed OID list; "the OID list is not settled; FS-09 decides it") and ADR 020 (no native or WASM core requirement).

Roadmap row, verbatim:

- Question: JIT, AOT or interpreter?
- Prototype: three decoder back ends for the same plans; binary versus text per type
- Measurement: ns per row and allocations on V8, JavaScriptCore and workerd
- Decision rule: JIT where `Function` is allowed, AOT elsewhere; binary only for types where it wins with significance

Base: `origin/main` at `2366e3da66e0bd8da02ba1d18a721b706d63e0c2` (FS-12, #32), the commit this branch was made from; the runs were taken on that checkout. Run date 2026-12-02, one 4-core 2.30 GHz Xeon VM (Linux 6.18, x64). The service under test ran on cores 2 and 3, the driver on core 0. `rules.json` was frozen at 2026-12-02T17:41:47Z (`results/rules.sha256`), after the toy test and before the first measured run. The tables in this README are copied from `results/tables.md` by `scripts/build-readme.ts`; `scripts/report.ts` writes that file. `SOURCES.md` lists what was copied from other study folders; nothing is imported across folders. Not done: the MySQL part (see Not verified here).

## Verdict

**The roadmap's backend rule is not contradicted, but the data support a simpler one; the format rule offers binary for three types.** All claims are "stands" claims of the frozen rule: at least 10 percent, outside the noise floor, in the main pass and in the repeat pass, both candidates equal to the server's values.

- **JIT and AOT are the same speed.** Over 30 units (15 cells x 2 formats) on each runtime, JIT against AOT has no significant difference in 29 and one unconfirmed; median ratio 1.00 on all three (range 0.78 to 1.46, `backend-ratio`, `backend-rule`). The roadmap strategy (JIT where `Function` is allowed in a request, AOT elsewhere) loses no unit on any runtime, and neither does "AOT everywhere". So the rule holds as a statement about speed and does not need to be a rule: the two back ends run the same source text.
- **On workerd the choice is not JIT or AOT, it is whether the plan is known before the first request.** `Function` is allowed while the module is evaluated and refused inside a request (`probes`). A JIT built at module start for the plans known then ran as fast as the AOT module (ratio 1.00). A plan first seen in a request cannot be generated there and falls back to the interpreter (`runtime-plan`); AOT cannot help either, because it needs the plan at build time.
- **Generated code beats the interpreter by less than FS-12 suggested, and only for some types.** Interpreter over generated code: median 1.31 (Node 24), 1.25 (Bun), 1.19 (workerd) over the 30 units, range 0.91 to 6.02 (`backend-ratio`). The rule's "generated code is justified" clause (a stand in at least 24 of 30 units) is **not met on any runtime**: 21, 12 and 14 of 30. The gain is large where the work is arithmetic on fixed-width fields (int2, int4, bool: 2.7 to 4.1 times) and small where the time is spent making strings or parsing (text, numeric, uuid, jsonb, date, timestamptz, bytea: 1.06 to 1.28 times, `codegen-by-cell`). "Interpreter everywhere" loses 23, 14 and 15 units.
- **Binary is offered for int4, int8 (as bigint) and float8 only** (`format-summary`). float8 binary is 6 to 27 times cheaper than text (a `Number` from a string against eight bytes); int4 and int8 binary are 2 to 4 times cheaper with generated code. numeric, bool, text, timestamptz, date, uuid, bytea, jsonb and int2/int8-as-number stay text under the rule (`format-rule`). The control cell `text`, which decodes both formats with the same function, produced 0 false positives in 9 pairs (`control`).
- **The frozen rule is strict, and it left large gains unconfirmed.** The noise floor of 2 x the null gap is wide on Bun (null gap p95 23 percent) and workerd, so several back-end pairs sit at "unconfirmed" (significant in one pass only) although the gain is 20 to 60 percent in both. Report-only readings: with the floor and the repeat clause dropped, int2, int8 as number, uuid and bytea also win by 10 percent or more in both passes everywhere (`format-relaxed`); a third pass with 40 rounds, added after the rule had been applied and counting for nothing, gives binary on all three runtimes for int2, int8 as number, uuid and bytea, on Node and Bun for timestamptz, on Bun for date, and no stand for the rest (`third-pass`). numeric is the one type where binary is slower on Bun (up to 76 percent, `format-rule`) and allocates more there; it also takes 31 percent more bytes on the wire (`wire-bytes`).
- **int8 as number is cheaper than as bigint**: 28 against 57 ns per row in binary and 90 against 151 in text with generated code on Node 24, similar on Bun and workerd (`ns-per-row`). The number reading refuses values outside +-(2^53-1); no integer rule is chosen here.
- **Allocation.** On the two V8 runtimes the bytes allocated per row are the same for all three back ends of one plan within a few percent (they build the same objects; the exceptions are single small cells on workerd, where the log's 0.1 MB resolution shows, and M-12 on Node at 5 percent; `alloc`); the format changes it where text parsing makes temporary strings: float8 text allocates 992 bytes per row against 127 in binary on Node, numeric text 901 against 535; uuid and int8 binary allocate more than text (2246 against 1800, 218 against 185). workerd's V8 uses compressed pointers (a 2-property object is 20 bytes there, 40 on Node), so absolute numbers do not compare across those two. Bun's reading (an eden-collection count) is rough: its own check on objects of known size is off by 25, 15 and 29 percent (`alloc-instruments`), so only large differences on Bun mean anything.
- **Correctness.** Every one of the 90 candidates per runtime (15 cells x 3 back ends x 2 formats) returned the values the server holds, in all 58,752 values per runtime (reference computed by SQL, not by a decoder), agreed with the interpreter on 1,080 mutated inputs and on 40 (workerd: 20) crafted cases (`gate`). The four planted faults were caught on all three runtimes (`planted`).
- **Noise.** Null comparisons differ by 2 to 5 percent at the median but 12 to 23 percent at the 95th percentile and up to 34 percent; the same candidate's median moved between the main pass and the repeat pass by 5 to 12 percent at the median, 25 to 41 at the 95th percentile and up to 78 (`noise`).

## Method in short

- **Runtimes.** Node 24.23.0 (V8 13.6), Bun 1.4.5 (`bun --revision` gives `1.4.5+a7733435c`, JavaScriptCore) and workerd 1.20261118.1 as pinned in `package.json` (`workerd 2026-11-18`, compatibility date 2026-11-01, no flags in the timed passes, started with `workerd serve --experimental`). The machine's own `bun` is 1.4.4 and its Node is 22.23.5; Node 22 only drives the runs. Node 24 and Bun 1.4.5 were fetched into the ignored `work/rt/` with `bun add` (`results/builds.json`).
- **Service and driver.** Each runtime runs the same code (`scripts/lib/`) as a small HTTP service (`serve-node.ts` for Node and Bun, `serve-workerd.ts` bundled with `bun build` for workerd). The driver (`scripts/drive.ts`) loads the fixture, asks the service for the gate, calibrates and runs timed batches. Timing is `performance.now()` inside the service around a loop.
- **Input.** `scripts/capture.ts` starts `postgres:19.0` in Docker (`PostgreSQL 19.0 (Debian 19.0-2.pgdg13+1)`), builds one table per cell inside the server (`fs09.r(i, k)` is an md5-based generator, so the server makes the data), asks for the same rows with result format code 0 and then 1 through the extended protocol (Parse, Bind, Describe, Execute, Sync, with `TimeZone=UTC`) and keeps the raw DataRow messages and the RowDescription OIDs. It then asks the server for a reference value of every cell with SQL (`encode(float8send(x),'hex')`, `x::text`, `floor(extract(epoch from x)*1000)`, `encode(convert_to(x,'UTF8'),'hex')`, `encode(x,'hex')`, `x - date '1970-01-01'`; run by `psql -At`), so the reference is produced by no decoder under test. Each cell has edge rows first (limits, NULL in every column, leap days, years 0001 and 9999, a BOM, 4-byte UTF-8, empty values, NaN and the infinities, trailing-zero numerics) and then 128 generated benchmark rows. The gate checks all rows; the timing uses the 128 generated rows only. `fixtures/pg19.json.gz` is the capture (286 KB), `results/inputs.sha256` its hash.
- **Batch and series.** As FS-12: per candidate and cell, the call count doubles from 1 until a run takes 20 ms, then scales to 50 ms; after 3 warm runs it is calibrated again and fixed. 2 warm-up rounds are dropped, then 15 rounds; each round runs the six candidates in order (series A) and then in reverse order (series B). B is the same code as A, so it is the null twin. The reported number is the median of the 15 series-A values; the null gap is `|medA - medB| / mean`. One call decodes 128 rows; ns per row is the time per call over 128.
- **Anti-elimination.** The decoder returns the row array, the harness keeps the last four results in an array and folds their lengths into a checksum, and one loop function is shared by all candidates, so the call site is polymorphic and a decoder is never inlined into the loop.
- **Two passes.** The whole matrix ran twice in a fresh process each time, the repeat pass after the main pass of all three runtimes, the planted faults and the allocation passes (`scripts/run-all.sh` has the order). A claim stands only if both passes support it.
- **Allocations.** Three instruments, because no runtime offers a counter that the others share; each was checked on objects of known size before it was used (`alloc-instruments`). Node: the `heapUsed` delta of a run in a heap whose semi-space (128 MiB) is larger than the run, so no scavenge happens (exact), and the same calls again with a 16 MiB semi-space and `--trace-gc`, bytes = sum over collections of (heap before - heap after the previous one); the two agree at a median ratio 1.002 (0.996 to 1.057, `alloc-methods`). workerd: the same `--trace-gc` arithmetic, with V8 flags set through the config's `v8Flags` in a separate pass (the timed passes ran with none; output unbuffered by `stdbuf`). Bun: JavaScriptCore's eden collections counted from `BUN_JSC_logGC=basic`, times the bytes per eden collection calibrated on 12 million 32-byte objects. What none of them reads: GC counts as such on Bun, retained bytes after decoding (FS-12's reading), allocations in native memory beyond what the heap accounts for.

## What the three back ends are

A **plan** is a list of columns, each with a name, a type and a wire format (`scripts/lib/plan.ts`). Input is a buffer of consecutive DataRow messages; output is an array of plain row objects (ADR 017). `scripts/lib/codecs.ts` holds, per (type, format), a function and, for the simple ones, an inline snippet; they are written separately so that the gate compares them.

- **Interpreter** (`makeInterp`): one generic loop over the plan: per column a function from a table, a row object built with dynamic keys.
- **JIT** (`genSource`, `jitBuild`): source text generated per plan (framing checks, one block per column, an object literal) and built with `new Function`. The block of a fixed-width binary type is inline code (`dv.getInt32(q)`); the others call the same functions the interpreter uses.
- **AOT** (`scripts/emit-aot.ts`): the same text, written at build time as one ES module per plan and loaded as a module (`work/aot/`, 30 modules, 44 KB). The runtime refuses a module whose length and FNV hash differ from `genSource`'s text (planted fault P4).

**How AOT gets its plans.** From a schema known at build time: here the 30 plans of the 15 cells, in a real driver the result columns of each prepared statement as the server describes them (RowDescription type OIDs, `Describe` of the statement) captured by a build step, or declared by the application. The plan check against the server's OIDs (`planMatchesServer`) refuses a plan whose types do not match the columns (P3). **A plan only known at run time** has no module: the interpreter always works; the JIT works where code generation is allowed at that moment (Node, Bun: yes; workerd: not inside a request); so a loader picks AOT if the plan key has a module, else JIT if generation is allowed now, else the interpreter (`runtime-plan` shows the three answers on each runtime; on workerd the generated decoder is refused with `EvalError`). Source size per plan is 1.3 to 3.2 KB (`aot-size`); a module per plan is what a bundle would carry.

## Runtimes and what they refuse

<!-- table:runtimes -->
| runtime | build | engine | Function at module start | Function inside a request | timer |
| --- | --- | --- | --- | --- | --- |
| Node 24 | Node v24.23.0 | V8 13.6.233.17-node.66 | allowed | allowed | performance.now() |
| Bun 1.4.5 | Bun 1.4.5 (a7733435cf40429e3b35c36072769df2052b80f1) | V8 14.6.202.34-node.20 | allowed | allowed | performance.now() |
| workerd | workerd | V8 (workerd) | allowed | refused | performance.now(), 1 ms steps |
<!-- /table:runtimes -->

<!-- table:probes -->
| probe | Node 24 | Bun 1.4.5 | workerd |
| --- | --- | --- | --- |
| new Function | ok: 1 | ok: 1 | refused: Code generation from strings disallowed for this context |
| eval | ok: 2 | ok: 2 | refused: Code generation from strings disallowed for this context |
| Function built now, source from genSource | ok: 2 | ok: 2 | refused: Code generation from strings disallowed for this context |
| back ends built at start: jit | all ok | all ok | all ok |
| back ends built at start: aot | all ok | all ok | all ok |
| heapUsed | readable | not readable | not readable |
| gc | callable | callable | not callable |
<!-- /table:probes -->

<!-- table:runtime-plan -->
| runtime | plan known only at run time (int4 binary, text, bool binary) | AOT | interpreter | JIT built now | what a loader would pick |
| --- | --- | --- | --- | --- | --- |
| Node 24 | `x:int4.b,y:text.t,z:bool.b` | no module for this plan | x=n7;y=shi;z=btrue | x=n7;y=shi;z=btrue | jit |
| Bun 1.4.5 | `x:int4.b,y:text.t,z:bool.b` | no module for this plan | x=n7;y=shi;z=btrue | x=n7;y=shi;z=btrue | jit |
| workerd | `x:int4.b,y:text.t,z:bool.b` | no module for this plan | x=n7;y=shi;z=btrue | throws EvalError | interp |
<!-- /table:runtime-plan -->

workerd's timer moves in 1 ms steps (single shots below that read 0) and does not move while the module is evaluated, so the one-time costs of building on workerd are not readable (`one-time`, "n/m"). Batches of 50 ms make the timed runs resolve to 2 percent; the in-runtime time over the driver's wall time is in `timer-ratio`.

<!-- table:timer-ratio -->
| runtime | in-runtime time over driver wall time: median | lowest |
| --- | --- | --- |
| Node 24 | 0.96 | 0.87 |
| Bun 1.4.5 | 0.97 | 0.93 |
| workerd | 0.96 | 0.92 |
<!-- /table:timer-ratio -->

## The rule

`rules.json` (sha256 in `results/rules.sha256`, time in `results/rules.frozen-at.txt`) names the cells, candidates, significance and rules before any measured run; `scripts/drive.ts` refuses to run a measured pass without the hash file and refuses to run if the suite's cells differ from it. Applied by `scripts/rule.ts` through `scripts/lib/rulelib.ts`:

- **Significance** ("X beats Y"): gain = `1 - median_ns(X) / median_ns(Y)` in the same cell and runtime; significant in a pass if gain >= 10 percent and above the noise floor `max(5%, 2 x larger null gap of the two)`; it **stands** if significant in the main pass and in the repeat pass in the same direction and both candidates were equal to the server's values in both. Significant in one pass only: "unconfirmed", never counted. Opposite directions: "contradicted". Otherwise "no significant difference", which does not say the two are equal.
- **R1, format.** Per type cell and runtime, binary against text on each back end; the class on a runtime is "binary" if binary stands on every back end; a type is offered in binary iff its class is binary on all three runtimes. Everything else stays text. `T-text` is a control (both formats use the same function): any pair that stands is a false positive.
- **R2, back end.** Per runtime, 30 units (cell x format). The roadmap strategy uses JIT if code generation is allowed inside a request there (measured), else AOT; other strategies: AOT everywhere, interpreter everywhere. A strategy loses a unit if another back end beats its back end. 0 losses: supported; 1 to 3: supported with named exceptions; 4 or more: not supported. Generated code is justified on a runtime if the strategy's back end beats the interpreter in at least 80 percent of the units. JIT against AOT is reported as counts.
- **Report only:** allocations, one-time costs, wire bytes, the mixed-row cells, timer ratios, AOT source sizes, the relaxed reading and the third pass.

**Toy test** (`scripts/rule-toy.ts`, `results/rule-toy.txt`): 29 cases on invented numbers, each flipping one clause (9.9 percent against exactly 10, a floor of 15 percent, the larger null gap, a win in one pass only, opposite passes, an unequal candidate, one back end short, one runtime short, a missing runtime, the class thresholds 0, 3 and 4, 24 of 30 against 23, the control cell). All 29 held on the first run, which proves little, so `scripts/rule-toy-mutations.sh` breaks the rule three ways (minimum effect 5 percent; floor without the null gap; main-pass win counted without the repeat) and each mutation made 2 or 3 cases fail (`results/rule-toy-mutations.txt`).

**Planted faults** (`planted`; `scripts/planted.ts`, built at module start like every other back end): P1 a generated or interpreted decoder that drops column c1 (4 variants), P2 int8 binary read through a 32-bit read (2), P3 an int4 plan on a column the server sends as int8, P4 an AOT module whose text differs. All were rejected on all three runtimes: P1 by the key check ("row 0: keys c0,c2,c3"), P2 by the values ("row 0 col 1 int8b: got 2147483647 want 9223372036854775807", 120 of 576 values), P3 by the OID check and by the length check of the decoder, P4 at build time. The faults were then timed anyway:

<!-- table:planted -->
| fault | Node 24 | Bun 1.4.5 | workerd | what it is |
| --- | --- | --- | --- | --- |
| P1 | 4/4 caught | 4/4 caught | 4/4 caught | a generated or interpreted decoder that drops column c1 |
| P2 | 2/2 caught | 2/2 caught | 2/2 caught | int8 binary read through a 32-bit read |
| P3 | 1/1 caught | 1/1 caught | 1/1 caught | an int4 plan on a column the server sends as int8 |
| P4 | 1/1 caught | 1/1 caught | 1/1 caught | an AOT module whose text differs from the generator output |
<!-- /table:planted -->

<!-- table:planted-timing -->
| runtime | planted decoder | planted ns/row | honest decoder (same back end) | honest ns/row | gain it would claim if the gate were off |
| --- | --- | --- | --- | --- | --- |
| Node 24 | P1-drop-col1-jit-text | 346 | jit-text | 411 | 16% |
| Node 24 | P1-drop-col1-interp-text | 536 | interp-text | 541 | 1% |
| Node 24 | P1-drop-col1-jit-binary | 275 | jit-binary | 281 | 2% |
| Node 24 | P1-drop-col1-interp-binary | 257 | interp-binary | 276 | 7% |
| Node 24 | P2-int8-32bit-jit-binary | 193 | jit-binary | 190 | -1% |
| Node 24 | P2-int8-32bit-interp-binary | 277 | interp-binary | 273 | -1% |
| Bun 1.4.5 | P1-drop-col1-jit-text | 259 | jit-text | 262 | 1% |
| Bun 1.4.5 | P1-drop-col1-interp-text | 299 | interp-text | 301 | 1% |
| Bun 1.4.5 | P1-drop-col1-jit-binary | 216 | jit-binary | 242 | 11% |
| Bun 1.4.5 | P1-drop-col1-interp-binary | 267 | interp-binary | 263 | -2% |
| Bun 1.4.5 | P2-int8-32bit-jit-binary | 217 | jit-binary | 218 | 1% |
| Bun 1.4.5 | P2-int8-32bit-interp-binary | 303 | interp-binary | 296 | -2% |
| workerd | P1-drop-col1-jit-text | 472 | jit-text | 489 | 4% |
| workerd | P1-drop-col1-interp-text | 585 | interp-text | 619 | 5% |
| workerd | P1-drop-col1-jit-binary | 410 | jit-binary | 398 | -3% |
| workerd | P1-drop-col1-interp-binary | 473 | interp-binary | 489 | 3% |
| workerd | P2-int8-32bit-jit-binary | 439 | jit-binary | 423 | -4% |
| workerd | P2-int8-32bit-interp-binary | 505 | interp-binary | 501 | -1% |
<!-- /table:planted-timing -->

These faults do not make a decoder much faster (largest claim 16 percent, mostly under 5, often negative), so the timing does not show the gate preventing a false win here; what the gate prevents is shown by the first table: a planted decoder is found, not timed.

## Correctness gate

<!-- table:gate -->
| runtime | cells | candidates | equal to the server and timed | values checked | values wrong | mutated inputs compared with the interpreter | differ | crafted cases | crafted failed | plan vs server OIDs refused |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Node 24 | 15 | 90 | 90 | 58752 | 0 | 1080 | 0 | 40 | 0 | 0 |
| Bun 1.4.5 | 15 | 90 | 90 | 58752 | 0 | 1080 | 0 | 40 | 0 | 0 |
| workerd | 15 | 90 | 90 | 58752 | 0 | 1080 | 0 | 20 | 0 | 0 |
<!-- /table:gate -->

Per cell: all rows (edge rows and benchmark rows) of every candidate against the server's reference, with a check that each row object has exactly the keys `c0..` in order; 12 inputs per candidate, one clean and 11 mutated (bad tag, truncated, truncated header, column count +1 and -1, field length +1000, -1 and 0, garbage first byte, message length -1 and +1) compared by outcome (rows or the error code) with the interpreter of the same plan; 20 crafted single-column cases on the interpreter and the JIT (2^53 +-1 for the number reading in both formats, int64 limits, bad digits, wrong fixed lengths, jsonb version byte, bytea digit errors, short numeric header). On workerd the crafted cases cover the interpreter only, because a JIT cannot be built in a request. The plan check against the RowDescription OIDs passed for every cell (the "refused" column counts refusals of the honest plans: 0). One property of the value model is worth knowing: the JSON document `null` and SQL NULL are both `null` in a plain row object, so the gate treats them as equal for jsonb.

## ns per row

Time per row of one call of 128 rows, median of 15 series-A values, main pass. `interp`, `jit`, `aot` against text and binary of the same rows; text and binary are different bytes (see `wire-bytes`).

<!-- table:ns-per-row -->
| cell | runtime | interp text | jit text | aot text | interp binary | jit binary | aot binary |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T-int2 | Node 24 | 115 | 51.6 | 51.3 | 85.1 | 22.9 | 23.9 |
| T-int2 | Bun 1.4.5 | 178 | 56.4 | 54.7 | 133 | 22.1 | 22.8 |
| T-int2 | workerd | 97.3 | 37.0 | 36.7 | 70.2 | 16.9 | 15.2 |
| T-int4 | Node 24 | 167 | 77.6 | 78.3 | 82.0 | 21.5 | 21.5 |
| T-int4 | Bun 1.4.5 | 86.7 | 60.6 | 59.7 | 56.0 | 24.3 | 22.8 |
| T-int4 | workerd | 105 | 33.1 | 33.1 | 68.6 | 14.7 | 15.3 |
| T-int8b | Node 24 | 229 | 151 | 157 | 117 | 56.6 | 55.4 |
| T-int8b | Bun 1.4.5 | 143 | 117 | 110 | 89.8 | 57.1 | 56.3 |
| T-int8b | workerd | 198 | 124 | 130 | 83.9 | 34.2 | 34.8 |
| T-int8n | Node 24 | 153 | 90.1 | 85.6 | 110 | 28.0 | 28.0 |
| T-int8n | Bun 1.4.5 | 93.6 | 64.7 | 83.2 | 77.6 | 34.0 | 34.0 |
| T-int8n | workerd | 154 | 83.0 | 87.3 | 100 | 22.8 | 22.4 |
| T-float8 | Node 24 | 648 | 572 | 537 | 99.1 | 33.7 | 33.0 |
| T-float8 | Bun 1.4.5 | 896 | 717 | 722 | 66.3 | 26.7 | 28.2 |
| T-float8 | workerd | 815 | 715 | 488 | 104 | 32.4 | 34.0 |
| T-numeric | Node 24 | 467 | 390 | 401 | 388 | 279 | 290 |
| T-numeric | Bun 1.4.5 | 812 | 587 | 609 | 730 | 806 | 678 |
| T-numeric | workerd | 478 | 403 | 407 | 362 | 298 | 319 |
| T-bool | Node 24 | 96.5 | 22.9 | 23.6 | 96.0 | 24.3 | 26.0 |
| T-bool | Bun 1.4.5 | 57.0 | 27.2 | 25.7 | 63.9 | 23.7 | 25.3 |
| T-bool | workerd | 75.2 | 15.1 | 15.9 | 76.3 | 15.6 | 15.2 |
| T-text | Node 24 | 992 | 855 | 848 | 977 | 849 | 843 |
| T-text | Bun 1.4.5 | 1081 | 966 | 899 | 987 | 828 | 843 |
| T-text | workerd | 777 | 687 | 691 | 763 | 698 | 684 |
| T-timestamptz | Node 24 | 298 | 238 | 234 | 213 | 166 | 166 |
| T-timestamptz | Bun 1.4.5 | 182 | 156 | 154 | 120 | 93.6 | 93.7 |
| T-timestamptz | workerd | 1174 | 1128 | 1074 | 1074 | 956 | 957 |
| T-date | Node 24 | 283 | 226 | 258 | 253 | 193 | 192 |
| T-date | Bun 1.4.5 | 153 | 105 | 106 | 112 | 82.7 | 76.8 |
| T-date | workerd | 1204 | 1153 | 999 | 1053 | 970 | 977 |
| T-uuid | Node 24 | 754 | 673 | 690 | 554 | 511 | 561 |
| T-uuid | Bun 1.4.5 | 1001 | 882 | 996 | 655 | 563 | 509 |
| T-uuid | workerd | 1006 | 858 | 856 | 611 | 547 | 542 |
| T-bytea | Node 24 | 679 | 512 | 528 | 386 | 295 | 295 |
| T-bytea | Bun 1.4.5 | 298 | 265 | 258 | 226 | 189 | 203 |
| T-bytea | workerd | 453 | 443 | 356 | 252 | 206 | 211 |
| T-jsonb | Node 24 | 2617 | 2532 | 2421 | 2763 | 2579 | 2535 |
| T-jsonb | Bun 1.4.5 | 2740 | 2378 | 2297 | 2958 | 2804 | 2862 |
| T-jsonb | workerd | 2539 | 2393 | 2370 | 2525 | 2418 | 2439 |
| M-4 | Node 24 | 384 | 286 | 303 | 294 | 239 | 247 |
| M-4 | Bun 1.4.5 | 448 | 378 | 382 | 360 | 314 | 327 |
| M-4 | workerd | 610 | 514 | 488 | 506 | 436 | 419 |
| M-12 | Node 24 | 1964 | 1575 | 1662 | 1706 | 1314 | 1284 |
| M-12 | Bun 1.4.5 | 2707 | 2172 | 2163 | 2314 | 2259 | 2194 |
| M-12 | workerd | 2258 | 1995 | 1964 | 1995 | 1620 | 1648 |
<!-- /table:ns-per-row -->

<!-- table:backend-ratio -->
| runtime | interp / jit | interp / aot | jit / aot |
| --- | --- | --- | --- |
| Node 24 | 1.31 (1.03 to 4.21) | 1.30 (0.99 to 4.10) | 1.00 (0.87 to 1.07) |
| Bun 1.4.5 | 1.25 (0.91 to 6.02) | 1.26 (1.01 to 5.85) | 1.00 (0.78 to 1.19) |
| workerd | 1.19 (1.02 to 4.98) | 1.21 (1.04 to 5.01) | 1.00 (0.93 to 1.46) |
<!-- /table:backend-ratio -->

<!-- table:codegen-by-cell -->
| cell | Node 24 (units of 2 where JIT beats interp) | Bun 1.4.5 (units of 2 where JIT beats interp) | workerd (units of 2 where AOT beats interp) | median interp / generated ratio over the 6 units |
| --- | --- | --- | --- | --- |
| T-int2 | 2 | 2 | 2 | 3.44 |
| T-int4 | 2 | 2 | 2 | 2.74 |
| T-int8b | 2 | 1 | 2 | 1.55 |
| T-int8n | 2 | 1 | 2 | 2.02 |
| T-float8 | 2 | 1 | 1 | 2.08 |
| T-numeric | 2 | 0 | 0 | 1.19 |
| T-bool | 2 | 2 | 2 | 4.08 |
| T-text | 1 | 0 | 0 | 1.14 |
| T-timestamptz | 2 | 1 | 0 | 1.21 |
| T-date | 1 | 1 | 0 | 1.28 |
| T-uuid | 1 | 0 | 0 | 1.13 |
| T-bytea | 0 | 1 | 1 | 1.24 |
| T-jsonb | 0 | 0 | 0 | 1.06 |
| M-4 | 1 | 0 | 1 | 1.22 |
| M-12 | 1 | 0 | 1 | 1.23 |
<!-- /table:codegen-by-cell -->

## Back end rule (R2)

<!-- table:backend-rule -->
| runtime | strategy | back end | units lost (of 30) | class | beats interpreter (units) | generated code justified (24 of 30) | jit beats aot / aot beats jit / unconfirmed / contradicted / none |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Node 24 | roadmap: JIT where Function is allowed, AOT elsewhere | jit | 0 | supported | 21/30 | no | 0 / 0 / 1 / 0 / 29 |
| Node 24 | AOT everywhere | aot | 0 | supported | 18/30 | no | 0 / 0 / 1 / 0 / 29 |
| Node 24 | interpreter everywhere | interp | 23 | not supported | - | - | 0 / 0 / 1 / 0 / 29 |
| Bun 1.4.5 | roadmap: JIT where Function is allowed, AOT elsewhere | jit | 0 | supported | 12/30 | no | 0 / 0 / 1 / 0 / 29 |
| Bun 1.4.5 | AOT everywhere | aot | 0 | supported | 11/30 | no | 0 / 0 / 1 / 0 / 29 |
| Bun 1.4.5 | interpreter everywhere | interp | 14 | not supported | - | - | 0 / 0 / 1 / 0 / 29 |
| workerd | roadmap: JIT where Function is allowed, AOT elsewhere | aot | 0 | supported | 14/30 | no | 0 / 0 / 1 / 0 / 29 |
| workerd | AOT everywhere | aot | 0 | supported | 14/30 | no | 0 / 0 / 1 / 0 / 29 |
| workerd | interpreter everywhere | interp | 15 | not supported | - | - | 0 / 0 / 1 / 0 / 29 |
<!-- /table:backend-rule -->

No unit is lost by the roadmap strategy or by AOT everywhere (so there is no loss table). JIT and AOT differ significantly in no unit; the one unconfirmed unit was significant in one pass only.

## Format rule (R1)

Each cell reads `verdict gain-main/gain-repeat`: B binary stands, T text stands, `~` no significant difference, `?` unconfirmed (significant in one pass only), `!` contradicted; the gain is the time binary saves over text in percent.

<!-- table:format-rule -->
| type | runtime | interp | jit | aot | class on this runtime | binary offered |
| --- | --- | --- | --- | --- | --- | --- |
| int2 | Node 24 | ? +26/+28 | B +56/+55 | ? +53/+47 | no stand | no |
|  | Bun 1.4.5 | B +25/+33 | B +61/+55 | B +58/+55 | binary |  |
|  | workerd | ? +28/+13 | B +54/+55 | B +59/+57 | no stand |  |
| int4 | Node 24 | B +51/+48 | B +72/+77 | B +72/+77 | binary | **yes** |
|  | Bun 1.4.5 | B +35/+29 | B +60/+57 | B +62/+60 | binary |  |
|  | workerd | B +34/+35 | B +56/+52 | B +54/+51 | binary |  |
| int8b | Node 24 | B +49/+54 | B +63/+63 | B +65/+64 | binary | **yes** |
|  | Bun 1.4.5 | B +37/+42 | B +51/+53 | B +49/+55 | binary |  |
|  | workerd | B +58/+64 | B +72/+74 | B +73/+73 | binary |  |
| int8n | Node 24 | B +28/+25 | B +69/+68 | B +67/+67 | binary | no |
|  | Bun 1.4.5 | ? +17/+33 | B +47/+54 | B +59/+52 | no stand |  |
|  | workerd | B +35/+34 | B +73/+73 | B +74/+74 | binary |  |
| float8 | Node 24 | B +85/+85 | B +94/+93 | B +94/+94 | binary | **yes** |
|  | Bun 1.4.5 | B +93/+93 | B +96/+97 | B +96/+97 | binary |  |
|  | workerd | B +87/+86 | B +95/+95 | B +93/+95 | binary |  |
| numeric | Node 24 | B +17/+25 | B +28/+19 | ? +28/+9 | no stand | no |
|  | Bun 1.4.5 | ? +10/-43 | ? -37/-76 | ? -11/-60 | no stand |  |
|  | workerd | ? +24/+18 | ? +26/+28 | ? +22/+22 | no stand |  |
| bool | Node 24 | ~ +1/+8 | ~ -6/+6 | ~ -10/+1 | no stand | no |
|  | Bun 1.4.5 | ~ -12/+5 | ? +13/+2 | ~ +2/+10 | no stand |  |
|  | workerd | ~ -1/-0 | ~ -3/+0 | ~ +4/-6 | no stand |  |
| text | Node 24 | ~ +2/+1 | ~ +1/+3 | ~ +1/-1 | no stand | no |
|  | Bun 1.4.5 | ~ +9/+10 | ~ +14/-6 | ~ +6/+2 | no stand |  |
|  | workerd | ~ +2/-8 | ~ -2/+15 | ~ +1/+10 | no stand |  |
| timestamptz | Node 24 | B +29/+29 | B +30/+30 | B +29/+27 | binary | no |
|  | Bun 1.4.5 | B +34/+35 | B +40/+43 | B +39/+43 | binary |  |
|  | workerd | ? +9/+16 | B +15/+16 | B +11/+11 | no stand |  |
| date | Node 24 | B +11/+20 | ? +14/+13 | B +26/+15 | no stand | no |
|  | Bun 1.4.5 | ? +27/+15 | B +21/+40 | B +28/+27 | no stand |  |
|  | workerd | ~ +13/+4 | ~ +16/+2 | ~ +2/+5 | no stand |  |
| uuid | Node 24 | B +26/+24 | B +24/+19 | B +19/+20 | binary | no |
|  | Bun 1.4.5 | ? +35/+35 | ? +36/+25 | ? +49/+35 | no stand |  |
|  | workerd | ? +39/+38 | ? +36/+40 | ? +37/+37 | no stand |  |
| bytea | Node 24 | B +43/+33 | B +42/+35 | B +44/+35 | binary | no |
|  | Bun 1.4.5 | ? +24/+20 | B +29/+34 | ? +21/+26 | no stand |  |
|  | workerd | B +44/+40 | B +53/+47 | B +41/+41 | binary |  |
| jsonb | Node 24 | ~ -6/-5 | ~ -2/-5 | ~ -5/+1 | no stand | no |
|  | Bun 1.4.5 | ~ -8/+6 | ~ -18/+6 | ~ -25/+5 | no stand |  |
|  | workerd | ~ +1/+1 | ~ -1/-3 | ~ -3/+2 | no stand |  |
<!-- /table:format-rule -->

<!-- table:format-summary -->
| binary offered (stands on every back end of every ship runtime) | text (everything else) |
| --- | --- |
| int4, int8b, float8 | int2, int8n, numeric, bool, text, timestamptz, date, uuid, bytea, jsonb |
<!-- /table:format-summary -->

<!-- table:control -->
| control cell | pairs | pairs that stand (false positives) |
| --- | --- | --- |
| T-text | 9 | 0 |
<!-- /table:control -->

Report only, not the rule: the same types if the floor and the repeat clause are dropped, and a third whole pass of 40 rounds on the six types the rule left unconfirmed (run after the rule had been applied, so that it decides nothing; per back end, third pass alone, same 10 percent and floor test):

<!-- table:format-relaxed -->
| type | binary gain, smallest over 3 runtimes x 3 back ends x 2 passes | largest (a negative value is text faster) | both passes at least +10% everywhere (floor and repeat clause ignored) | offered by the frozen rule |
| --- | --- | --- | --- | --- |
| int2 | +13 | +61 | yes | no |
| int4 | +29 | +77 | yes | yes |
| int8b | +37 | +74 | yes | yes |
| int8n | +17 | +74 | yes | no |
| float8 | +85 | +97 | yes | yes |
| numeric | -76 | +28 | no | no |
| bool | -12 | +13 | no | no |
| text | -8 | +15 | no | no |
| timestamptz | +9 | +43 | no | no |
| date | +2 | +40 | no | no |
| uuid | +19 | +49 | yes | no |
| bytea | +20 | +53 | yes | no |
| jsonb | -25 | +6 | no | no |
<!-- /table:format-relaxed -->

<!-- table:third-pass -->
| type | runtime | interp | jit | aot | class on the third pass alone |
| --- | --- | --- | --- | --- | --- |
| int2 | Node 24 | B +29 | B +57 | B +57 | binary |
|  | Bun 1.4.5 | B +34 | B +56 | B +58 | binary |
|  | workerd | B +28 | B +58 | B +58 | binary |
| int8n | Node 24 | B +28 | B +69 | B +68 | binary |
|  | Bun 1.4.5 | B +31 | B +56 | B +52 | binary |
|  | workerd | B +33 | B +68 | B +71 | binary |
| timestamptz | Node 24 | B +26 | B +28 | B +27 | binary |
|  | Bun 1.4.5 | B +41 | B +37 | B +37 | binary |
|  | workerd | ~ +7 | B +11 | ~ +9 | no stand |
| date | Node 24 | B +13 | ~ +10 | B +11 | no stand |
|  | Bun 1.4.5 | B +25 | B +32 | B +28 | binary |
|  | workerd | ~ +7 | ~ +7 | ~ +4 | no stand |
| uuid | Node 24 | B +22 | B +17 | B +21 | binary |
|  | Bun 1.4.5 | B +39 | B +36 | B +41 | binary |
|  | workerd | B +40 | B +35 | B +38 | binary |
| bytea | Node 24 | B +32 | B +35 | B +35 | binary |
|  | Bun 1.4.5 | B +19 | B +24 | B +20 | binary |
|  | workerd | B +40 | B +51 | B +39 | binary |
<!-- /table:third-pass -->

### Wire size

<!-- table:wire-bytes -->
| cell | text bytes per row | binary bytes per row | binary / text |
| --- | --- | --- | --- |
| T-int2 | 41.9 | 30.4 | 0.73 |
| T-int4 | 42.8 | 37.8 | 0.89 |
| T-int8b | 53.5 | 52.8 | 0.99 |
| T-int8n | 53.5 | 52.8 | 0.99 |
| T-float8 | 60.7 | 52.7 | 0.87 |
| T-numeric | 57.2 | 75.0 | 1.31 |
| T-bool | 26.7 | 26.7 | 1.00 |
| T-text | 90.9 | 90.9 | 1.00 |
| T-timestamptz | 126 | 52.7 | 0.42 |
| T-date | 60.2 | 37.9 | 0.63 |
| T-uuid | 157 | 82.5 | 0.53 |
| T-bytea | 213 | 114 | 0.54 |
| T-jsonb | 219 | 223 | 1.02 |
| M-4 | 77.6 | 58.7 | 0.76 |
| M-12 | 275 | 206 | 0.75 |
<!-- /table:wire-bytes -->

### Mixed rows (report only)

M-4 (int4, int8, text, timestamptz) and M-12 (one column of each of 12 types) in all-text and all-binary form. Binary saves 13 to 26 percent on Node in both passes; on Bun and workerd the saving is 11 to 25 percent in most units and negative in a few (M-4 AOT on Bun -19 and M-12 JIT on workerd -2 in the repeat pass, M-12 JIT and AOT on Bun -4 and -1 in the main pass). A row that mixes formats by the rule's answer (binary only for int4, int8, float8) was not run.

<!-- table:mixed -->
| cell | runtime | back end | text ns/row | binary ns/row | binary gain, main | binary gain, repeat |
| --- | --- | --- | --- | --- | --- | --- |
| M-4 | Node 24 | interp | 384 | 294 | +23 | +26 |
| M-4 | Node 24 | jit | 286 | 239 | +16 | +25 |
| M-4 | Node 24 | aot | 303 | 247 | +18 | +26 |
| M-4 | Bun 1.4.5 | interp | 448 | 360 | +20 | +14 |
| M-4 | Bun 1.4.5 | jit | 378 | 314 | +17 | +4 |
| M-4 | Bun 1.4.5 | aot | 382 | 327 | +14 | -19 |
| M-4 | workerd | interp | 610 | 506 | +17 | +16 |
| M-4 | workerd | jit | 514 | 436 | +15 | +25 |
| M-4 | workerd | aot | 488 | 419 | +14 | +20 |
| M-12 | Node 24 | interp | 1964 | 1706 | +13 | +18 |
| M-12 | Node 24 | jit | 1575 | 1314 | +17 | +15 |
| M-12 | Node 24 | aot | 1662 | 1284 | +23 | +18 |
| M-12 | Bun 1.4.5 | interp | 2707 | 2314 | +15 | +20 |
| M-12 | Bun 1.4.5 | jit | 2172 | 2259 | -4 | +16 |
| M-12 | Bun 1.4.5 | aot | 2163 | 2194 | -1 | +11 |
| M-12 | workerd | interp | 2258 | 1995 | +12 | +11 |
| M-12 | workerd | jit | 1995 | 1620 | +19 | -2 |
| M-12 | workerd | aot | 1964 | 1648 | +16 | +4 |
<!-- /table:mixed -->

## Allocations

Bytes allocated per decoded row, with the instrument of each runtime (Node: exact `heapUsed`; Bun: eden count; workerd: `--trace-gc` arithmetic). Bun's rows come from a second run of the allocation pass (see Defects 3).

<!-- table:alloc -->
| cell | runtime | interp text | jit text | aot text | interp binary | jit binary | aot binary |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T-int2 | Node 24 | 74.5 | 74.5 | 74.5 | 74.5 | 74.5 | 74.5 |
| T-int2 | Bun 1.4.5 | 116 | 93.7 | 93.3 | 117 | 99.5 | 77.8 |
| T-int2 | workerd | 37.3 | 37.2 | 37.2 | 37.3 | 37.2 | 37.4 |
| T-int4 | Node 24 | 74.5 | 74.5 | 74.5 | 74.5 | 74.5 | 74.5 |
| T-int4 | Bun 1.4.5 | 114 | 99.5 | 90.2 | 120 | 52.9 | 80.9 |
| T-int4 | workerd | 37.3 | 37.6 | 37.2 | 37.3 | 37.2 | 37.4 |
| T-int8b | Node 24 | 185 | 185 | 185 | 218 | 213 | 209 |
| T-int8b | Bun 1.4.5 | 261 | 241 | 241 | 268 | 154 | 178 |
| T-int8b | workerd | 114 | 114 | 113 | 125 | 120 | 119 |
| T-int8n | Node 24 | 96.2 | 96.2 | 96.2 | 96.2 | 101 | 103 |
| T-int8n | Bun 1.4.5 | 116 | 104 | 112 | 127 | 113 | 80.5 |
| T-int8n | workerd | 53.9 | 53.8 | 54.1 | 54.4 | 55.6 | 55.1 |
| T-float8 | Node 24 | 992 | 992 | 992 | 127 | 127 | 127 |
| T-float8 | Bun 1.4.5 | 644 | 584 | 585 | 104 | 113 | 108 |
| T-float8 | workerd | 627 | 626 | 628 | 76.6 | 76.8 | 77.1 |
| T-numeric | Node 24 | 901 | 901 | 901 | 535 | 535 | 535 |
| T-numeric | Bun 1.4.5 | 614 | 596 | 501 | 870 | 851 | 922 |
| T-numeric | workerd | 570 | 570 | 571 | 392 | 393 | 395 |
| T-bool | Node 24 | 74.5 | 74.5 | 74.5 | 74.5 | 74.5 | 74.5 |
| T-bool | Bun 1.4.5 | 104 | 87.1 | 93.3 | 132 | 90.2 | 87.1 |
| T-bool | workerd | 37.3 | 37.4 | 37.4 | 37.3 | 37.2 | 37.2 |
| T-text | Node 24 | 1177 | 1177 | 1168 | 1154 | 1154 | 1154 |
| T-text | Bun 1.4.5 | 564 | 447 | 529 | 551 | 518 | 558 |
| T-text | workerd | 716 | 715 | 715 | 716 | 715 | 717 |
| T-timestamptz | Node 24 | 490 | 490 | 490 | 496 | 505 | 505 |
| T-timestamptz | Bun 1.4.5 | 396 | 311 | 381 | 316 | 350 | 347 |
| T-timestamptz | workerd | 277 | 275 | 276 | 276 | 281 | 280 |
| T-date | Node 24 | 491 | 491 | 491 | 491 | 491 | 491 |
| T-date | Bun 1.4.5 | 286 | 294 | 399 | 385 | 347 | 398 |
| T-date | workerd | 275 | 276 | 275 | 276 | 276 | 276 |
| T-uuid | Node 24 | 1800 | 1801 | 1801 | 2246 | 2246 | 2246 |
| T-uuid | Bun 1.4.5 | 616 | 497 | 557 | 1074 | 1008 | 1157 |
| T-uuid | workerd | 1063 | 1066 | 1068 | 1465 | 1463 | 1464 |
| T-bytea | Node 24 | 981 | 981 | 982 | 981 | 981 | 981 |
| T-bytea | Bun 1.4.5 | 570 | 546 | 546 | 402 | 442 | 512 |
| T-bytea | workerd | 713 | 713 | 711 | 713 | 713 | 717 |
| T-jsonb | Node 24 | 2808 | 2809 | 2809 | 2808 | 2809 | 2809 |
| T-jsonb | Bun 1.4.5 | 1054 | 1150 | 1150 | 1150 | 1054 | 1150 |
| T-jsonb | workerd | 1603 | 1603 | 1603 | 1603 | 1609 | 1609 |
| M-4 | Node 24 | 490 | 490 | 490 | 498 | 497 | 496 |
| M-4 | Bun 1.4.5 | 301 | 329 | 312 | 340 | 320 | 284 |
| M-4 | workerd | 294 | 294 | 295 | 297 | 296 | 295 |
| M-12 | Node 24 | 2551 | 2425 | 2425 | 2365 | 2233 | 2229 |
| M-12 | Bun 1.4.5 | 1046 | 1000 | 1084 | 1293 | 1234 | 1234 |
| M-12 | workerd | 1548 | 1486 | 1481 | 1471 | 1398 | 1408 |
<!-- /table:alloc -->

<!-- table:alloc-instruments -->
| runtime | instrument | object | bytes per object by the instrument | bytes per object when kept (the engine's own accounting) | note |
| --- | --- | --- | --- | --- | --- |
| Node 24 | heapUsed delta, no scavenge | obj2 | 40.1 | 40.0 |  |
| Node 24 | heapUsed delta, no scavenge | obj4 | 56.2 | 56.0 |  |
| Node 24 | heapUsed delta, no scavenge | u8-100 | 200 | 200 |  |
| Node 24 | V8 --trace-gc arithmetic | obj2 | 40.0 | 40.0 | 6 gc lines |
| Node 24 | V8 --trace-gc arithmetic | obj4 | 56.4 | 56.0 | 7 gc lines |
| Node 24 | V8 --trace-gc arithmetic | u8-100 | 200 | 200 | 6 gc lines |
| Bun 1.4.5 | JSC eden collections x calibrated bytes | obj2 | 24.1 | 32.0 | 7 eden, 2 full |
| Bun 1.4.5 | JSC eden collections x calibrated bytes | obj4 | 55.0 | 48.0 | 12 eden, 2 full |
| Bun 1.4.5 | JSC eden collections x calibrated bytes | u8-100 | 206 | 160 | 12 eden, 2 full |
| workerd | V8 --trace-gc arithmetic | obj2 | 20.1 | - | 4 gc lines |
| workerd | V8 --trace-gc arithmetic | obj4 | 28.1 | - | 4 gc lines |
| workerd | V8 --trace-gc arithmetic | u8-100 | 148 | - | 5 gc lines |
<!-- /table:alloc-instruments -->

<!-- table:alloc-methods -->
| runtime | candidates where the two Node methods agree: median ratio log / exact | range |
| --- | --- | --- |
| Node 24 | 1.002 | 0.996 to 1.057 |
<!-- /table:alloc-methods -->

## One-time costs (report only)

Mean over 20 fresh instances: build, first call and calls 2 to 10, in µs. Generating the source is its own column; the JIT build column is `Function` plus `make` on that source. AOT's per-plan cost is a module load, which was not timed. The first calls include the engine's own warm-up; a steady interpreter call is the last column. workerd's timer cannot resolve these.

<!-- table:one-time -->
| runtime | plan | source bytes | generate source (µs) | interp: build / first call / calls 2 to 10 (µs) | JIT: Function + make / first call / calls 2 to 10 (µs) | steady interp call (µs) |
| --- | --- | --- | --- | --- | --- | --- |
| Node 24 | M-4 binary | 1492 | 6.65 | 1.57 / 129 / 72.1 | 40.5 / 186 / 102 | 55.8 |
| Node 24 | M-12 binary | 3234 | 15.0 | 1.92 / 434 / 300 | 84.6 / 542 / 324 | 233 |
| Node 24 | M-12 text | 3037 | 17.1 | 2.23 / 523 / 259 | 70.6 / 776 / 370 | 224 |
| Bun 1.4.5 | M-4 binary | 1492 | 11.4 | 2.37 / 180 / 39.4 | 45.1 / 182 / 75.6 | 32.1 |
| Bun 1.4.5 | M-12 binary | 3234 | 13.9 | 1.65 / 350 / 168 | 106 / 397 / 254 | 159 |
| Bun 1.4.5 | M-12 text | 3037 | 13.2 | 1.50 / 447 / 379 | 82.8 / 492 / 297 | 255 |
| workerd | M-4 binary | 1492 | n/m | n/m / 300 / 106 | refused here (code generation not allowed now) | 100 |
| workerd | M-12 binary | 3234 | n/m | n/m / 300 / 256 | refused here (code generation not allowed now) | 300 |
| workerd | M-12 text | 3037 | n/m | n/m / 600 / 367 | refused here (code generation not allowed now) | 300 |
<!-- /table:one-time -->

<!-- table:aot-size -->
| cell | text plan: source bytes | binary plan: source bytes |
| --- | --- | --- |
| T-int2 | 1264 | 1394 |
| T-int4 | 1264 | 1394 |
| T-int8b | 1265 | 1406 |
| T-int8n | 1265 | 1798 |
| T-float8 | 1266 | 1402 |
| T-numeric | 1267 | 1267 |
| T-bool | 1386 | 1378 |
| T-text | 1264 | 1264 |
| T-timestamptz | 1271 | 1826 |
| T-date | 1264 | 1518 |
| T-uuid | 1264 | 1264 |
| T-bytea | 1265 | 1302 |
| T-jsonb | 1265 | 1265 |
| M-4 | 1350 | 1492 |
| M-12 | 3037 | 3234 |
<!-- /table:aot-size -->

## Noise

<!-- table:noise -->
| runtime | candidates | null gap median | null gap p95 | null gap max | main vs repeat shift of a median: median | p95 | max |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Node 24 | 90 | 3% | 12% | 16% | 7% | 36% | 41% |
| Bun 1.4.5 | 90 | 5% | 23% | 32% | 12% | 41% | 78% |
| workerd | 90 | 2% | 18% | 34% | 5% | 25% | 39% |
<!-- /table:noise -->

## Reproduce

```sh
research/fs-09/scripts/run-all.sh   # everything, in the order it was run; needs node 22, bun, docker (postgres:19.0 from mirror.gcr.io/library), taskset, stdbuf, 4 cores
node research/fs-09/scripts/report.ts > research/fs-09/results/tables.md && node research/fs-09/scripts/build-readme.ts
bunx tsc -p research/fs-09/tsconfig.json
```

`run-all.sh` does not contain the third pass or the second allocation run; they are two lines each: `node scripts/drive.ts <rt> --no-onetime --cells '^T-(int2|int8n|timestamptz|date|uuid|bytea)$' --runs 40 --out results/third.<rt>.json` and `node scripts/alloc.ts bun` (then `workerd`) after the Node pass. Scratch (runtimes, the generated AOT modules, the worker bundle) lives in the ignored `work/`. `results/rules.sha256` pins `rules.json`; `results/inputs.sha256` pins the fixture.

## Decisions beyond the brief

- **Significance** is the frozen definition above: 10 percent minimum effect, the floor `max(5%, 2 x larger null gap)`, and the repeat clause. The 10 percent is mine; FS-12 used 30 percent for an accelerator, which would be too high for choosing a wire format.
- **A binary form is offered only if it stands on every back end of every ship runtime** (interpreter included), so that the answer does not depend on which back end runs.
- **Value model.** int2, int4: number; int8: bigint (`int8b`) or number refusing +-(2^53-1) (`int8n`), both reported, none preferred; float8: number; numeric: the server's string (lossless; a number or a decimal object would change the binary result); bool: boolean; text/varchar: string; timestamptz: `Date` at millisecond precision (the floor of the instant), UTC only, years 0001 to 9999, no `infinity`; date: `Date` at UTC midnight; uuid: lowercase string; bytea: a fresh `Uint8Array`; jsonb: `JSON.parse` of the document. These choices decide which format wins (numeric and uuid as strings favour text; as bytes or numbers they might not).
- **Data.** 128 benchmark rows per cell, 4 columns of one type (a per-type cell) so that the type dominates the row cost, NULL in every second column in 1 row of 8, text values of 3 to 32 characters with 10 percent non-ASCII, int digit counts spread over the type's range.
- **Same helpers.** The interpreter and the generated code share the string helpers (`strFrom`, `strAscii`, copied from FS-12) and the non-inlined codecs; the three back ends therefore differ in framing, per-column dispatch and row construction, not in how a string is made. FS-12's per-runtime best choice of string method was not re-tuned.
- **Added after the main run, report only:** the third pass, the relaxed reading, the Bun and workerd allocation re-run; none of them is in the rule.
- **Planted faults** are built at module start (workerd can only generate code then) and reported separately from the candidates.
- **AOT on workerd** is a module in the bundle; `bun build --target browser` makes the bundle, no deploy tool was used.
- **The roadmap rule is read at runtime:** "JIT where `Function` is allowed" means allowed inside a request, which the probes measured (workerd: refused).
- **A type annotation in `scripts/lib/gate.ts` was fixed after the runs** to make `tsc` pass; behaviour did not change (the gate was rerun locally on Node 22, 0 failures).

## Not verified here

- **MySQL.** The MySQL 8.4 binary against text protocol question was not done. It needs a MySQL result-row decoder per type, the prepared-statement path (COM_STMT_PREPARE and COM_STMT_EXECUTE; the FS-17 client only has COM_QUERY), its own fixture, rules and toy test. Nothing was started; no number in this folder says anything about MySQL.
- **Other engines of the plan:** PostgreSQL 19.0 only; PostgreSQL 17 or 18, other servers speaking the protocol, and `extra_float_digits` other than the default were not tried. The server's own types beyond the 12: arrays, ranges, intervals, `timestamp` without zone, `time`, `money`, geometric types, `char(n)`, enums.
- **Values:** `infinity` for date and timestamptz, BC dates and years above 9999, other session time zones (all runs `TimeZone=UTC`, text offsets other than `+00` are parsed but untested), numerics with more than a few dozen digits, jsonb documents larger than a few hundred bytes, strings above 64 bytes in volume, NULL-heavy or very wide rows.
- **Cloudflare production isolates:** only local workerd 1.20261118.1 ran; production's timer, memory limits, CPU limits and cold start were not tried. Whether production allows `Function` at module start (this workerd does) was not tested.
- **Other runtimes and builds:** Node 22 and 26, Bun 1.4.4 and canary, JavaScript flags, other heap sizes; macOS, Windows, arm64 (everything ran on x64).
- **Delivery:** DataRow messages arrive here as one buffer; chunking across reads, a message split over two chunks, streaming decode, backpressure, and the network cost of the larger or smaller wire format were not in the measurement. Binary's byte saving or cost (`wire-bytes`) is real wire data but its effect on time is not measured. PostgreSQL's own cost of producing each format was not measured either.
- **Code size and start-up:** the AOT bundle of a real schema (hundreds of plans), parse and compile time of many generated modules, V8 code caching or snapshots, and memory held by generated functions.
- **Allocations:** GC counts and pause times, retained bytes after decode, and Bun's absolute allocation (instrument error 15 to 29 percent on known objects).
- **Mixed-format rows** by the rule's answer (a row with some columns in text and some in binary) were not run, although the server can send them.
- **Concurrency:** several decoders at once, many connections, shared isolates.
- **Whether the null comparison covers the machine's noise over hours:** the repeat pass moved some medians by tens of percent (see Noise).

## Defects the instruments had

1. **Allocation of known objects was optimised away on Bun.** The first known-size loop stored each object in one variable that nobody read; JavaScriptCore removed the allocations (2 eden collections for 96 MB). Objects now go into a ring of 1024 slots. Found while probing, before the freeze.
2. **A jsonb `null` is SQL NULL in a row object.** The first gate run flagged 12 candidates on every runtime; the cause is the value model, not a decoder. The gate now treats them as equal for jsonb only.
3. **Bun's first allocation pass was quantised.** Call counts were sized from a 40-call probe that never reached one eden collection, so every Bun row sat on a step of about 4 bytes per row. The pass now sizes calls from Node's exact pass; the Bun and workerd passes were run again and replaced the first files (not committed). The second Bun instrument check is worse than the first on single object kinds (24.1 against 29.8 bytes for a 32-byte object): the eden size is not constant, so the instrument is rough.
4. **The toy test passed 29 of 29 on its first run.** That proves little; the three mutations of `rule-toy-mutations.sh` were added and each is caught. One toy case was named for 3 losses and expected 6; it was rewritten as two cases.
5. **`checkRows` counted a dropped column as "of 0 values"** because it returned before counting; the message read "144 of 0 values differ". Fixed before the freeze.
6. **Node 22 refused the copied SCRAM client** (TypeScript parameter properties are not erasable); the capture runs under Bun and `tsconfig.json` drops `erasableSyntaxOnly`.
7. **workerd's timer** does not move at module start and moves in 1 ms steps in a request: one-time costs there are `n/m` or quantised, and `process.memoryUsage()` exists and returns zeros. Allocation on workerd needs V8 flags and the process's own log.
8. **The planted-fault timing says little**: a dropped column or a 32-bit read does not change the time much in this suite, so it is not evidence about the gate (see above).
9. **Within-run noise is not run-to-run noise.** Null gaps reach 34 percent; medians moved between passes by up to 78 percent (Bun). The frozen floor is based on the null gap and the repeat clause is what protects the rule; both made the rule strict, and a third pass is reported next to it.
10. **Timing region misses deferred cost** (garbage collected after the timer stops): in-runtime time over wall time has a median of 0.96 to 0.97 and a lowest of 0.87; allocation-heavy candidates are under-counted by at most that.
11. **The generator's AOT/JIT equality is a hash, not a text compare** inside the runtime (length and FNV-1a); `emit-aot.ts` writes the exact text and `results/aot-sources.json` has its sha256.

## Observations on locked decisions

Observations only; nothing here reopens a decision.

- **ADR 016 (binary results only for a fixed OID list; the list is open for FS-09).** By the frozen rule the list is int4 (OID 23), int8 (20, as bigint) and float8 (701). The relaxed readings add int2 (21), int8 as number, uuid (2950) and bytea (17); numeric (1700), bool (16), text and varchar (25, 1043), timestamptz (1184), date (1082) and jsonb (3802) stay text, and the numbers do not argue for binary on any of them. All of this is about decoding time on the client; it does not use wire size, server cost or the integer rule.
- **ADR 017 (default row is a plain object).** The interpreter builds its rows with dynamic keys and the generated code with one object literal; the 1.2 to 1.3 times median between them (up to 6 times) is the cost of not knowing the shape.
- **ADR 020 (no native or WASM core requirement).** Generated JavaScript is as fast as the same generated JavaScript loaded as a module, so nothing in these numbers needs native code; the packaging fact that matters is that workerd refuses `Function` inside a request.
- **ADR 046 (integer rule).** int8 as number costs about half of int8 as bigint in binary and about 60 percent in text on Node (28 against 57; 90 against 151 ns per row with generated code), with the range refusal at 2^53-1 built into the number reading.

## Proposed decision

Nothing is decided here. What the numbers support, per question; evidence in the tables named.

| question | what the numbers support | does not support | evidence |
| --- | --- | --- | --- |
| JIT where `Function` is allowed, AOT elsewhere | as a statement about speed it holds on all three runtimes (0 losses of 30), because JIT and AOT tie (29 of 30 units: no significant difference) | a claim that one is faster than the other | `backend-rule`, `backend-ratio` |
| what to do on workerd | generated code for every plan known at module start (JIT at start, or an AOT module in the bundle: same speed); the interpreter for a plan first seen in a request | JIT inside a request | `probes`, `runtime-plan`, `backend-rule` |
| generated code against the interpreter | worth it for fixed-width numeric columns (int2, int4, int8, bool, float8 binary: 2 to 4 times and more); a 1.1 to 1.3 times gain for string-dominated types and for wide mixed rows | "generated code beats the interpreter on 80 percent of units" (21, 12 and 14 of 30) | `codegen-by-cell`, `backend-rule` |
| binary by the frozen rule | int4, int8 (bigint), float8 | numeric (slower on Bun), bool, text, jsonb (no difference) | `format-summary`, `format-rule` |
| binary in report-only readings | also int2, int8 as number, uuid, bytea on all three runtimes; timestamptz on Node and Bun; date on Bun | timestamptz and date on workerd (7 to 11 percent) | `format-relaxed`, `third-pass` |
| int8 | both decodings measured; number about twice as cheap as bigint | choosing between them (the repo has no PostgreSQL integer rule) | `ns-per-row` |
| allocations | the back end does not change bytes per row on V8; the format does for float8 and numeric (binary allocates less) and uuid and int8 (binary allocates more) | any absolute figure for Bun; comparing bytes across Node and workerd | `alloc`, `alloc-instruments` |
| MySQL binary against text | nothing | anything | not done |
