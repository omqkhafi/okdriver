# FS-16b: can the generated API pass the 100 ms per-expression gate?

Research only. This folder holds three formulations of the shared builders over one generated schema, the generator additions they need, the frozen rule `rules.json`, the instruments copied from `research/fs-16/`, small result files and the rule's verdict. It changes no OKDriver source, test, doc, ADR, `AGENTS.md`, `package.json`, `bun.lock` or root file, and nothing in `research/fs-16/`. Spec area: none yet. Feature record: none (research). It decides nothing and reserves no ADR number.

Parent study: `research/fs-16/README.md` (PR #34). It found the generated variant inside the time, memory and ratio gates and over the per-expression gate (374 ms at 500 tables, 800 ms at 1000; call site 04 and, after ablating the operator check, call site 15). The owner decision of 2026-12-02 keeps the 100 ms gate. This study asks only whether a different formulation of the shared builders gets under it. It does not revisit the inferred variant or the budget.

Base: `origin/main` at `c9b2ca4` (spec: Evidence Registry and the [V] citation check, #40). Run date 2026-12-17. Compiler: the repo's TypeScript 7.0.2 native binary (`results/compiler.json`), run directly.

## Findings in short

1. **No formulation passes every gate. The frozen rule's outcome is "none passes".** All three pass time, memory and ratio in all four configs by a wide margin (0.76 to 0.99 s and 251 to 339 MB at 500 tables, ratios 1.78x to 2.19x). All three fail only the two expression gates: A 257 ms at 500 and 447 ms at 1000, B 143 and 344 ms, C 184 and 385 ms (median of the largest `checkExpression` over 3 traced runs). The re-measured FS-16 baseline reads 332 and 638 ms.
2. **A (operators as generated per-column metadata) removes the operator check and nothing else.** Call site 04 leaves the top of the list, check time falls by about half (1.9 s to 1.0 s cold-default), but the 4-join chain (site 15) stays at 314 ms (500) and 555 ms (1000). It is now the largest expression and the only one far over: outside site 15, A is 128 ms and 254 ms.
3. **The 4-join chain is the join, not the chain.** Site 15 breakdown on A: the other calls of the chain cost under 1 ms each of their own time; each `join` costs its own, growing with the number of tables in scope and with the schema: 100, 52, 121, 156 ms of self time at 500 tables and 183, 112, 224, 293 ms at 1000. The dominant relations are `L` to `keyof Pairs` (the ON column's constraint against the registry of partners) and `JoinTargets<Tabs>` to `Tabs`. Replacing the ON column's type by `string` takes the 4-join prefix from 321 ms to 63 ms (one traced run, 500 tables, not recorded): about four fifths of the chain is the ON column's type. The reading, not independently confirmed: `Pairs[L]` lists the partner columns across every adjacent table (dozens for an id column) and `Extract` filters that list on every call.
4. **B (ON column looked up by left column and joined table) brings site 15 under the gate: 29 ms at 500 and 70 ms at 1000** (first trace run), with the 4 joins costing 98, 72, 7 and 12 ms of self time at 500. It does not pass, because the cost moves to the first use: the first `join` of the program (call site 11) is the largest expression, 143 ms at 500 and 344 ms at 1000, and call site 17 reads 295 ms at 1000. B's "first-use" cost is a one-time cost of the first expression that touches a large registry; whichever call site comes first pays it.
5. **C (the floor) is not under the gate either.** Plain lookups on per-operator registries, overloads, no type parameter constrained by the scope's column union: 184 ms at 500, 385 ms at 1000 (call site 04, the first `where`). Its relation counts are tiny (7 to 12 `structuredTypeRelatedTo` events in a trace against 280 for the baseline), so what is left is not relation work. It passes the collapse check (40 of 40 assertions, 25 of 25 negatives, 11 of 11 planted faults caught by name) and a differential check against the baseline on 40,069 probe statements with zero differences.
6. **A supplementary single-checker reading puts B under 100 ms.** With `--singleThreaded`, one traced run, the same 40 call sites checked first and then again in a copy: B's largest expression in the first copy is 38 ms at 500 and 79 ms at 1000; in the second copy 1 and 4 ms (the cost of an expression once the shared types exist). A is 249 and 398 ms and C 81 and 169 ms in the first copy. The gate as frozen is the default four-checker trace (`cold-default`), where B reads 143 and 344 ms. Why the two differ by a factor of 4 is not established here (CPU contention between four checkers on 4 CPUs is the candidate); the frozen verdict does not use this row.
7. **A cost of the generated metadata is file size.** `schema.ts` at 500 tables: 2.53 MB (baseline), 2.84 MB (A), 4.59 MB (B), 5.34 MB (C); at 1000: 5.4, 6.1, 9.9, 11.5 MB. Shipping that is not measured here.

## The rule, frozen first

`rules.json` was written before any formulation, generator change or recorded run existed (`firstFrozenAt` 2026-12-17T22:44:11Z; git history has it in the first commit of this study together with the formulations, which came after it in time). The first thing run after it was the toy. The toy found one gap in the frozen text and two mistakes in its own scenarios; the gap was amended before any recorded run (`amendments`, `frozenAt` 2026-12-17T22:45:31Z): a formulation whose 500-table cell did not finish cannot have fault runs that finish either, so the rule would have labelled it "unverified" instead of "did not finish"; both fail, only the label changed. `scripts/apply-rules.ts` refuses a cell that carries another rules hash or started before `frozenAt`.

Gates per formulation (the parent's, read the way the parent read them): at 500 tables, in each of the four configs, median wall time at most 10 s and highest peak memory at most 2,000,000,000 bytes; at 1000 tables, median wall time at most 3 times the 500-table time, per config; and **no single `checkExpression` over 100 ms**, any file, median of the largest over 3 traced cold-default runs, at 500 and at 1000 tables. Collapse check on each finished cell: all 40 assertions and 25 negatives pass. All 11 planted faults caught by name on every formulation, plus an unplanted control.

Every formulation gets exactly one status, the first that applies (the two the parent lacked are defined cases, not "invalid"):

| status | meaning | consequence |
| --- | --- | --- |
| invalid | an instrument defect in its cells (missing cell, other rules hash, started before the freeze, not 40 call sites, too few repeats or trace runs, planted control disagreeing with the cell's collapse check) | the whole outcome is invalid |
| **did not compile** | the measured program has any diagnostic in any run of the 500 or 1000 cell | the formulation fails every gate; numbers reported, gate nothing |
| collapsed | compiles and finishes, but the collapse check reports diagnostics or counts below the minimum | fails (fast and wrong) |
| unverified | the collapse check did not finish, or (when the 500 cell finished) a planted fault was not caught by name or its run did not finish | cannot pass |
| **did not finish** | the first cold-default run of a cell timed out (600 s) or hit the 11 GB cap, or a later run did, or a trace run did | each gate that depends on the missing run counts as over; "not measured" is not a pass |
| fails gates / passes | by the gates | |

Outcomes, in order: **invalid** (calibration failed, fewer than 11 faults ran, or a formulation is invalid); **A or B passes every gate**; **only C passes every gate** (the floor is reachable, no proposal-grade formulation reaches it); **none passes every gate, one or more pass everything except site 15** (a formulation whose only failing gates are the two expression gates, and whose largest expression outside call site 15 is within 100 ms at both sizes); **none passes**. The outcome is evidence for a later ADR and decides nothing.

Tried on a toy first through the real verdict function (`scripts/toy.ts`, `results/toy.json`): synthetic cells in the real result schema, each scenario with the verdict it must get. All scenarios get it; the scenarios that bear on the new cases are "did not compile at 500 and 1000", "did not compile at 1000 only", "1000 cell did not finish", "500 cell did not finish" (with and without its fault runs finishing), "trace runs of the 1000 cell did not finish", "fast and collapsed", "over site 15 only (90 ms elsewhere)" and "100.001 ms outside site 15".

<!-- BEGIN toy -->
| scenario | expected | got |
| --- | --- | --- |
| A, B and C pass every gate | A or B passes every gate | A or B passes every gate |
| only A passes (B and C over the expression gate at 500 and 1000) | A or B passes every gate | A or B passes every gate |
| only B passes | A or B passes every gate | A or B passes every gate |
| only C passes | only C passes every gate | only C passes every gate |
| A exactly at 10.000 s, 2,000,000,000 bytes, ratio 3.0, expression 100 ms; B and C fail | A or B passes every gate | A or B passes every gate |
| A at 100.001 ms at 500 tables, everything else within; B and C fail | none passes | none passes |
| A within at 500 and 100.001 ms at 1000 tables; B and C fail | none passes | none passes |
| A 10.001 s at 500 tables; B and C fail | none passes | none passes |
| A 2,000,000,001 bytes; B and C fail | none passes | none passes |
| A ratio 3.01 (time within); B and C fail | none passes | none passes |
| A over in warm-single only; B and C fail | none passes | none passes |
| one outlier run of 30 s among 7 runs of 2.5 s (median holds); B and C fail | A or B passes every gate | A or B passes every gate |
| nobody passes, one formulation fails only the expression gate over site 15 (90 ms elsewhere) | none passes every gate, one or more pass everything except site 15 | none passes every gate, one or more pass everything except site 15 |
| same, but 100.001 ms outside site 15 at 1000 tables | none passes | none passes |
| over site 15 only, but the time gate is over too | none passes | none passes |
| C is the one that fails only on site 15; A and B fail otherwise | none passes every gate, one or more pass everything except site 15 | none passes every gate, one or more pass everything except site 15 |
| A did not compile at 500 and 1000 (diagnostics in the measured program), B passes | A or B passes every gate | A or B passes every gate |
| A did not compile, B and C fail | none passes | none passes |
| A did not compile at 1000 only, fast; B and C fail | none passes | none passes |
| A 1000-table cell did not finish, 500 cell within; B and C fail | none passes | none passes |
| A 1000-table cell did not finish, B passes | A or B passes every gate | A or B passes every gate |
| A 500-table cell did not finish (all four configs timed out), B and C pass | A or B passes every gate | A or B passes every gate |
| A 500-table cell did not finish and its fault runs did not finish either; B passes | A or B passes every gate | A or B passes every gate |
| everything did not finish | none passes | none passes |
| cell did not finish but one config is not marked timed out | invalid | invalid |
| B trace runs of the 1000 cell did not finish (memory cap), A passes | A or B passes every gate | A or B passes every gate |
| B trace runs of the 1000 cell did not finish, A and C fail | none passes | none passes |
| fast and collapsed: A tests fail, time 0.5 s, B passes | A or B passes every gate | A or B passes every gate |
| fast and collapsed: every formulation's tests fail | none passes | none passes |
| collapse check finished but only 39 assertions (A), B passes | A or B passes every gate | A or B passes every gate |
| collapse check of A at 500 tables did not finish (600 s), B passes | A or B passes every gate | A or B passes every gate |
| only 24 negatives on every formulation | none passes | none passes |
| 39 call sites | invalid | invalid |
| 1000-table cell missing | invalid | invalid |
| cell started before the rules were frozen | invalid | invalid |
| cell carries another rules hash | invalid | invalid |
| 6 repeats instead of 7 | invalid | invalid |
| planted fault not caught on A only, B passes | A or B passes every gate | A or B passes every gate |
| planted fault not caught on A only, A would pass, B and C fail | none passes | none passes |
| planted fault caught but not by name, on C only | A or B passes every gate | A or B passes every gate |
| planted fault run did not finish on B, A fails, C fails | none passes | none passes |
| only 10 planted faults | invalid | invalid |
| planted control fails on A, A's own collapse check passes (disagree) | invalid | invalid |
| planted control fails on A and A's collapse check fails too (agree: collapsed), B passes | A or B passes every gate | A or B passes every gate |
| no planted control for C | invalid | invalid |
| calibration reads 2 s for a 1 s sleep | invalid | invalid |
| calibration missing | invalid | invalid |
| planted faults missing | invalid | invalid |
<!-- END toy -->

## What was built

All four programs read the same schema model (`scripts/model.ts`, seed 16: 500 tables, 6,287 columns, 1,211 foreign keys; 1000 tables, 12,761 columns, 2,473 foreign keys) and the parent's `fixtures/calls.ts`, `fixtures/tests.ts` and `fixtures/common.ts` (40 call sites, 40 assertions, 25 negatives; same bytes). A program is `schema.ts` (generated per formulation) + `layer.ts` + `builders.ts` + `common.ts` + `calls.ts`; the collapse check adds `tests.ts`.

- **baseline** (control, not in the verdict): the parent's generated formulation, `api/baseline/`, and a generator output byte-identical to the parent's (2,533,121 bytes at 500). Measured again on this machine.
- **A, `api/a/`**: operators as generated per-column metadata. The generator emits `QOps`, one entry per qualified column, each an alias (`Eq`, `EqN`, `Ord`, `OrdN`, `Str`, `StrN`, six aliases at the head of `schema.ts`) giving the value each operator takes, `never` where the column does not allow it, and `null` for `is` when the column can be null. Which class a column is in is decided from the model's kind, not from the type text. `where()` takes `OpArg<C, O>`, a lookup of `QOps[C][O]`, instead of relating `ColValue<C>` to `Ordered`. Nothing else differs from the baseline. A json column is nullable by construction (`JsonValue` contains `null`), which the baseline's rule also yields; found by reading before the first compile.
- **B, `api/b/`**: A plus the join written against what the site-15 traces of A showed. The generator emits `On`, the legal ON partners by (left column, joined table). `join` and `leftJoin` become `join<L extends keyof On, J extends keyof On[L] & string>(table: Exclude<J, Tabs>, left: L & ScopeCol<Tabs>, right: On[L][J])`: the left column's scope is enforced on the argument, not on the type parameter. `Pairs`, `JoinOnRight` and `JoinTargets` are not used.
- **C, `api/c/`**: the floor. No flat `QOps`. Four value registries by operator group, flat by qualified column for `select` (`QNN`, `QOrd`, `QLike`, `QNull`) and nested by table for `update().where` (`TNN`, `TOrd`, `TLike`, `TNull`); `where` is five overloads over them (the operator must be a literal); `columns` takes `C extends keyof QCols` with the scope on the argument; `join` as in B; `returning`, `values` and `set` are plain `TableRows[T]` lookups. No type parameter is constrained by the scope's column union.

Files copied from `research/fs-16/` **unchanged**: `scripts/model.ts`, `scripts/calibrate.ts`, `scripts/record-compiler.ts`, `fixtures/*` (3 files), `tsconfig.json`. **Changed**: `scripts/lib.ts` (formulations, layer and builders per formulation, formulation hashes), `scripts/gen-schema.ts` (inferred renderer removed, `QOps`, `On`, operator registries added; baseline output identical), `scripts/analyze-trace.ts` (largest expression outside site 15, `relations` and `chainEvents` helpers), `scripts/apply-rules.ts` and `scripts/toy.ts` (new rule), `scripts/run-cell.ts` (600 s limit, shas, outside-site-15 field), `scripts/plants.ts` and `scripts/run-plants.ts` (same 11 faults, patched by regex so they apply to the three builders; two schema patches skip object-typed registry entries), `scripts/dominators.ts`, `scripts/run-supp.ts` (2000 tables and steady-state rows; the parent's sweep and extra inferred layers dropped), `scripts/report.ts`, `scripts/run-all.sh`, `.gitignore`. **New**: `api/*`, `scripts/prefix.ts` (site-15 breakdown), `scripts/differential.ts`, `scripts/dev.ts`, `scripts/dev-ablate.ts` (development helpers). Dropped: `scripts/ablate.ts`, `scripts/dev-bisect.ts`, the inferred layers.

## Method

As the parent: native binary, `--noEmit --extendedDiagnostics`; default invocation (4 checkers) and `--singleThreaded`; cold (fresh process, no incremental state) and warm (`--incremental`, `calls.ts` changed by one comment line). 7 repeats (3 if the first run exceeds 60 s), median wall time, highest `ru_maxrss`; 3 traced cold-default runs for the expression gate, 11 GB cap polled every 100 ms, 600 s limit for every run. Host: 4 CPUs, 16 GB, Linux 6.18, Bun 1.4.4; runs one at a time; calibration (`results/calibration.json`) before the cells. 2000 tables is a supplementary row (3 repeats, cold-default). The site-15 breakdown cuts the chain after 0 to 4 joins, each prefix a program of its own (so each pays for what it first uses), one traced run, at 500 and 1000 tables on A (and on B for comparison); the self time of each call is the duration minus the nested `checkExpression` events. The dominant relations are the largest `structuredTypeRelatedTo` events grouped by the two types they relate (type ids looked up in `types_N.json`); tracing overhead is included in all trace numbers and none of the gated times.

The formulations were fixed before the first recorded cell and committed (with the frozen rule) before it. The pipeline was killed once by a worker restart during its last step (the differential check); only that step was run again. The planted-fault run and the differential check had also been run once during development, with identical code; the recorded files are from `run-all.sh`.

## Results

### What the rule says

<!-- BEGIN gates -->
Outcome of the frozen rule: **none passes**. Passing: none. All but site 15: none.

| formulation | gate | result | value |
| --- | --- | --- | --- |
| A | **status** | fails gates | - |
| A | time500 cold-default | pass | 0.987 s median (max 10) |
| A | memory500 cold-default | pass | 339 MB highest (max 2000) |
| A | ratio1000 cold-default | pass | 1.876x (max 3) |
| A | time500 cold-single | pass | 1.496 s median (max 10) |
| A | memory500 cold-single | pass | 366 MB highest (max 2000) |
| A | ratio1000 cold-single | pass | 1.914x (max 3) |
| A | time500 warm-default | pass | 0.731 s median (max 10) |
| A | memory500 warm-default | pass | 151 MB highest (max 2000) |
| A | ratio1000 warm-default | pass | 1.782x (max 3) |
| A | time500 warm-single | pass | 0.724 s median (max 10) |
| A | memory500 warm-single | pass | 147 MB highest (max 2000) |
| A | ratio1000 warm-single | pass | 1.785x (max 3) |
| A | expression500 | **over** | 257.5 ms median of largest (max 100); largest overall 313.5 ms |
| A | expression1000 | **over** | 446.8 ms median of largest (max 100); largest overall 555.1 ms |
| A | (reading) expression500 excluding site 15 | over | 128.2 ms median of largest outside site 15 |
| A | (reading) expression1000 excluding site 15 | over | 253.6 ms median of largest outside site 15 |
| B | **status** | fails gates | - |
| B | time500 cold-default | pass | 0.758 s median (max 10) |
| B | memory500 cold-default | pass | 309 MB highest (max 2000) |
| B | ratio1000 cold-default | pass | 1.980x (max 3) |
| B | time500 cold-single | pass | 1.034 s median (max 10) |
| B | memory500 cold-single | pass | 274 MB highest (max 2000) |
| B | ratio1000 cold-single | pass | 2.124x (max 3) |
| B | time500 warm-default | pass | 0.389 s median (max 10) |
| B | memory500 warm-default | pass | 118 MB highest (max 2000) |
| B | ratio1000 warm-default | pass | 2.193x (max 3) |
| B | time500 warm-single | pass | 0.392 s median (max 10) |
| B | memory500 warm-single | pass | 116 MB highest (max 2000) |
| B | ratio1000 warm-single | pass | 2.133x (max 3) |
| B | expression500 | **over** | 143.4 ms median of largest (max 100); largest overall 166.7 ms |
| B | expression1000 | **over** | 344.3 ms median of largest (max 100); largest overall 348.2 ms |
| B | (reading) expression500 excluding site 15 | over | 143.4 ms median of largest outside site 15 |
| B | (reading) expression1000 excluding site 15 | over | 344.3 ms median of largest outside site 15 |
| C | **status** | fails gates | - |
| C | time500 cold-default | pass | 0.924 s median (max 10) |
| C | memory500 cold-default | pass | 251 MB highest (max 2000) |
| C | ratio1000 cold-default | pass | 2.090x (max 3) |
| C | time500 cold-single | pass | 1.201 s median (max 10) |
| C | memory500 cold-single | pass | 233 MB highest (max 2000) |
| C | ratio1000 cold-single | pass | 2.157x (max 3) |
| C | time500 warm-default | pass | 0.764 s median (max 10) |
| C | memory500 warm-default | pass | 139 MB highest (max 2000) |
| C | ratio1000 warm-default | pass | 2.120x (max 3) |
| C | time500 warm-single | pass | 0.767 s median (max 10) |
| C | memory500 warm-single | pass | 137 MB highest (max 2000) |
| C | ratio1000 warm-single | pass | 2.116x (max 3) |
| C | expression500 | **over** | 184.1 ms median of largest (max 100); largest overall 230.1 ms |
| C | expression1000 | **over** | 384.8 ms median of largest (max 100); largest overall 410.2 ms |
| C | (reading) expression500 excluding site 15 | over | 184.1 ms median of largest outside site 15 |
| C | (reading) expression1000 excluding site 15 | over | 384.8 ms median of largest outside site 15 |
<!-- END gates -->

### Cells

<!-- BEGIN facts -->
| formulation | tables | columns | foreign keys | schema.ts bytes | cell finished | collapse check | tests program check s |
| --- | --- | --- | --- | --- | --- | --- | --- |
| baseline | 500 | 6,287 | 1,211 | 2,533,121 | yes | pass | 2.24 |
| baseline | 1000 | 12,761 | 2,473 | 5,434,257 | yes | pass | 4.74 |
| A | 500 | 6,287 | 1,211 | 2,836,921 | yes | pass | 1.07 |
| A | 1000 | 12,761 | 2,473 | 6,063,509 | yes | pass | 2.07 |
| B | 500 | 6,287 | 1,211 | 4,593,785 | yes | pass | 0.62 |
| B | 1000 | 12,761 | 2,473 | 9,925,241 | yes | pass | 1.33 |
| C | 500 | 6,287 | 1,211 | 5,342,277 | yes | pass | 0.94 |
| C | 1000 | 12,761 | 2,473 | 11,479,106 | yes | pass | 2.06 |
<!-- END facts -->

<!-- BEGIN cells -->
| formulation | tables | config | wall s (median) | check s (median) | peak MB (highest) | Types | Instantiations | runs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| baseline | 500 | cold-default | 1.91 | 1.72 | 376 | 223,852 | 75,083 | 7 |
| baseline | 500 | cold-single | 2.32 | 2.13 | 368 | 181,687 | 70,470 | 7 |
| baseline | 500 | warm-default | 1.68 | 1.54 | 210 | 161,727 | 70,642 | 7 |
| baseline | 500 | warm-single | 1.70 | 1.55 | 218 | 161,472 | 70,642 | 7 |
| baseline | 1000 | cold-default | 3.80 | 3.46 | 707 | 439,026 | 101,049 | 7 |
| baseline | 1000 | cold-single | 4.78 | 4.42 | 693 | 354,984 | 91,936 | 7 |
| baseline | 1000 | warm-default | 3.42 | 3.17 | 386 | 314,520 | 92,108 | 7 |
| baseline | 1000 | warm-single | 3.44 | 3.19 | 378 | 314,265 | 92,108 | 7 |
| A | 500 | cold-default | 0.99 | 0.79 | 339 | 102,855 | 89,275 | 7 |
| A | 500 | cold-single | 1.50 | 1.30 | 366 | 59,480 | 83,280 | 7 |
| A | 500 | warm-default | 0.73 | 0.60 | 151 | 31,395 | 81,222 | 7 |
| A | 500 | warm-single | 0.72 | 0.60 | 147 | 31,140 | 81,222 | 7 |
| A | 1000 | cold-default | 1.85 | 1.49 | 647 | 195,125 | 117,357 | 7 |
| A | 1000 | cold-single | 2.86 | 2.49 | 684 | 108,873 | 105,554 | 7 |
| A | 1000 | warm-default | 1.30 | 1.09 | 259 | 52,002 | 101,188 | 7 |
| A | 1000 | warm-single | 1.29 | 1.07 | 259 | 51,747 | 101,188 | 7 |
| B | 500 | cold-default | 0.76 | 0.54 | 309 | 101,403 | 22,992 | 7 |
| B | 500 | cold-single | 1.03 | 0.82 | 274 | 49,951 | 20,526 | 7 |
| B | 500 | warm-default | 0.39 | 0.24 | 118 | 23,518 | 18,468 | 7 |
| B | 500 | warm-single | 0.39 | 0.23 | 116 | 23,263 | 18,468 | 7 |
| B | 1000 | cold-default | 1.50 | 1.09 | 595 | 200,092 | 27,608 | 7 |
| B | 1000 | cold-single | 2.20 | 1.80 | 522 | 97,583 | 22,834 | 7 |
| B | 1000 | warm-default | 0.85 | 0.56 | 208 | 44,098 | 18,468 | 7 |
| B | 1000 | warm-single | 0.84 | 0.55 | 207 | 43,843 | 18,468 | 7 |
| C | 500 | cold-default | 0.92 | 0.70 | 251 | 92,130 | 6,124 | 7 |
| C | 500 | cold-single | 1.20 | 0.97 | 233 | 41,156 | 5,084 | 7 |
| C | 500 | warm-default | 0.76 | 0.57 | 139 | 24,556 | 5,205 | 7 |
| C | 500 | warm-single | 0.77 | 0.57 | 137 | 24,301 | 5,205 | 7 |
| C | 1000 | cold-default | 1.93 | 1.47 | 476 | 181,732 | 8,124 | 7 |
| C | 1000 | cold-single | 2.59 | 2.16 | 417 | 79,616 | 6,084 | 7 |
| C | 1000 | warm-default | 1.62 | 1.25 | 241 | 46,158 | 6,205 | 7 |
| C | 1000 | warm-single | 1.62 | 1.27 | 239 | 45,903 | 6,205 | 7 |
<!-- END cells -->

Spread of the repeats:

<!-- BEGIN spread -->
| formulation | tables | config | wall s of each run | peak MB, lowest to highest |
| --- | --- | --- | --- | --- |
| baseline | 500 | cold-default | 1.91 1.93 1.91 1.94 1.88 1.93 1.88 | 352 to 376 |
| baseline | 500 | cold-single | 2.32 2.33 2.41 2.32 2.30 2.32 2.33 | 328 to 368 |
| baseline | 500 | warm-default | 1.66 1.70 1.69 1.64 1.68 1.68 1.66 | 201 to 210 |
| baseline | 500 | warm-single | 1.68 1.69 1.71 1.69 1.70 1.70 1.70 | 201 to 218 |
| baseline | 1000 | cold-default | 3.81 3.76 3.85 3.80 3.77 3.76 3.80 | 645 to 707 |
| baseline | 1000 | cold-single | 4.80 4.73 4.78 4.70 4.75 4.81 4.85 | 622 to 693 |
| baseline | 1000 | warm-default | 3.42 3.50 3.45 3.46 3.42 3.33 3.38 | 353 to 386 |
| baseline | 1000 | warm-single | 3.42 3.46 3.48 3.39 3.46 3.44 3.36 | 351 to 378 |
| A | 500 | cold-default | 1.00 1.02 0.99 0.97 1.03 0.97 0.97 | 314 to 339 |
| A | 500 | cold-single | 1.45 1.56 1.60 1.50 1.48 1.58 1.50 | 317 to 366 |
| A | 500 | warm-default | 0.71 0.74 0.75 0.72 0.72 0.74 0.73 | 142 to 151 |
| A | 500 | warm-single | 0.73 0.72 0.72 0.71 0.72 0.72 0.73 | 143 to 147 |
| A | 1000 | cold-default | 1.85 1.89 1.86 1.79 1.87 1.84 1.85 | 592 to 647 |
| A | 1000 | cold-single | 2.85 2.85 2.88 2.86 2.87 2.81 2.87 | 608 to 684 |
| A | 1000 | warm-default | 1.31 1.33 1.29 1.29 1.30 1.28 1.30 | 251 to 259 |
| A | 1000 | warm-single | 1.30 1.26 1.28 1.29 1.30 1.30 1.29 | 255 to 259 |
| B | 500 | cold-default | 0.74 0.77 0.76 0.73 0.79 0.78 0.76 | 275 to 309 |
| B | 500 | cold-single | 1.04 1.03 1.07 1.03 1.02 1.06 1.03 | 258 to 274 |
| B | 500 | warm-default | 0.38 0.39 0.40 0.40 0.41 0.38 0.39 | 111 to 118 |
| B | 500 | warm-single | 0.39 0.38 0.39 0.39 0.40 0.39 0.39 | 113 to 116 |
| B | 1000 | cold-default | 1.52 1.50 1.48 1.48 1.48 1.50 1.55 | 525 to 595 |
| B | 1000 | cold-single | 2.20 2.20 2.18 2.21 2.21 2.19 2.20 | 486 to 522 |
| B | 1000 | warm-default | 0.85 0.84 0.84 0.86 0.85 0.86 0.87 | 205 to 208 |
| B | 1000 | warm-single | 0.82 0.83 0.86 0.84 0.83 0.85 0.84 | 197 to 207 |
| C | 500 | cold-default | 0.96 0.92 0.93 0.91 0.93 0.88 0.92 | 237 to 251 |
| C | 500 | cold-single | 1.21 1.18 1.20 1.22 1.19 1.19 1.21 | 210 to 233 |
| C | 500 | warm-default | 0.78 0.78 0.76 0.77 0.76 0.76 0.76 | 136 to 139 |
| C | 500 | warm-single | 0.77 0.77 0.76 0.77 0.79 0.77 0.76 | 128 to 137 |
| C | 1000 | cold-default | 1.91 1.91 1.94 1.89 2.03 1.98 1.93 | 454 to 476 |
| C | 1000 | cold-single | 2.61 2.62 2.56 2.58 2.59 2.64 2.58 | 386 to 417 |
| C | 1000 | warm-default | 1.62 1.61 1.59 1.62 1.61 1.67 1.62 | 238 to 241 |
| C | 1000 | warm-single | 1.62 1.64 1.62 1.62 1.64 1.60 1.63 | 224 to 239 |
<!-- END spread -->

The re-measured baseline reads 1.9 s at 500 tables cold-default where the parent read 2.56 s on its machine state; both are far inside the gate and the comparison between formulations here is within one session.

### Largest single expression (trace)

<!-- BEGIN expression -->
| formulation | tables | largest checkExpression per trace run, ms | median ms (gate) | largest outside site 15 per run, ms (reading) | site 15, ms (first run) | largest call sites, ms (first run) | events in the trace (first run) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| baseline | 500 | 332.1, 327.1, 338.6 | 332.1 | 251.2, 256.5, 233.3 | 332.1 | 15 332.1, 04 251.2, 25 140.6, 05 126.8 | structuredTypeRelatedTo 280, checkVariableDeclaration 26, checkExpression 119 |
| baseline | 1000 | 637.8, 626.9, 652.2 | 637.8 | 552.5, 436.7, 564.0 | 637.8 | 15 637.8, 04 552.5, 25 292.4, 06 285.1 | structuredTypeRelatedTo 505, checkExpression 137, checkVariableDeclaration 26 |
| A | 500 | 313.5, 257.5, 250.0 | 257.5 | 113.3, 137.6, 128.2 | 313.5 | 15 313.5, 13 113.3, 11 82.8, 14 77.8 | checkExpression 138, checkVariableDeclaration 27, structuredTypeRelatedTo 81 |
| A | 1000 | 555.1, 431.0, 446.8 | 446.8 | 223.9, 253.6, 276.8 | 555.1 | 15 555.1, 13 223.9, 11 186.8, 14 133.3 | checkExpression 143, structuredTypeRelatedTo 124, checkVariableDeclaration 27 |
| B | 500 | 143.4, 119.0, 166.7 | 143.4 | 143.4, 119.0, 166.7 | 28.7 | 11 143.4, 19 67.7, 35 54.1, 04 35.3 | checkExpression 113, checkVariableDeclaration 25, structuredTypeRelatedTo 44 |
| B | 1000 | 330.9, 348.2, 344.3 | 344.3 | 330.9, 348.2, 344.3 | 69.9 | 11 330.9, 17 294.7, 15 69.9, 37 66.3 | structuredTypeRelatedTo 87, checkExpression 161, checkVariableDeclaration 27 |
| C | 500 | 171.7, 230.1, 184.1 | 184.1 | 171.7, 230.1, 184.1 | 52.1 | 04 171.7, 03 103.8, 05 83.4, 11 57.2 | checkExpression 105, structuredTypeRelatedTo 7, checkVariableDeclaration 20 |
| C | 1000 | 384.8, 363.8, 410.2 | 384.8 | 384.8, 363.8, 410.2 | 111.6 | 04 384.8, 05 180.4, 11 125.4, 03 122.2 | checkExpression 150, structuredTypeRelatedTo 11, checkVariableDeclaration 23 |
<!-- END expression -->

"Largest call sites" are the per-site maxima of the first trace run. A's site 15 and B's site 11 are the single expressions that decide each gate. B has no expression at site 15 above 70 ms.

<!-- BEGIN files -->
| formulation | tables | schema.ts | layer.ts | builders.ts | calls.ts | structuredTypeRelatedTo, summed | types per checker |
| --- | --- | --- | --- | --- | --- | --- | --- |
| baseline | 500 | 318 | 567 | 171 | 2,152 | 3,329 | 20,923 + 21,795 + 19,688 + 161,442 |
| baseline | 1000 | 690 | 1,159 | 407 | 4,437 | 8,443 | 41,830 + 43,895 + 39,062 + 314,235 |
| A | 500 | 396 | 800 | 211 | 1,140 | 637 | 21,601 + 30,469 + 19,675 + 31,106 |
| A | 1000 | 833 | 1,641 | 517 | 2,173 | 1,524 | 43,162 + 61,197 + 39,049 + 51,713 |
| B | 500 | 532 | 702 | 207 | 683 | 307 | 28,177 + 25,399 + 24,595 + 23,228 |
| B | 1000 | 1,218 | 1,321 | 630 | 1,542 | 1,017 | 56,355 + 50,975 + 48,950 + 43,808 |
| C | 500 | 517 | 294 | 311 | 746 | 88 | 29,453 + 13,685 + 24,686 + 24,302 |
| C | 1000 | 1,053 | 573 | 637 | 1,567 | 200 | 58,933 + 27,633 + 49,258 + 45,904 |

Milliseconds of `checkSourceFile` per file in the first trace run (a file is checked by one checker; the checkers run in parallel); the last two columns are the summed `structuredTypeRelatedTo` events, which nest inside the others, and the types each checker created.
<!-- END files -->

### The site-15 breakdown (diagnostic)

Prefixes of call site 15 (`select("order_items")` with 0 to 4 joins), each its own program, one traced run. "Step ms" is the change of the largest expression from the previous prefix; the first-use cost of the program sits in the first join.

<!-- BEGIN site15-A -->
**A, 500 tables**

| prefix (own program, cold) | check ms | largest expression ms | step ms | relations: events / ms | dominant relations |
| --- | --- | --- | --- | --- | --- |
| select + 0 joins | 652 | 0 | - | 17 / 183 | `C(TypeParameter)` to `(String)` (1x, 20 ms); `ScopeCol(Conditional)` to `(String)` (1x, 20 ms) |
| select + 1 join | 707 | 103.2 | 103.2 | 23 / 138 | `JoinTargets(Conditional)` to `Tabs(TypeParameter)` (2x, 24 ms); `(IndexedAccess)` to `Tabs(TypeParameter)` (2x, 24 ms) |
| select + 2 joins | 675 | 123.2 | 20.0 | 19 / 209 | `JoinTargets(Conditional)` to `Tabs(TypeParameter)` (2x, 43 ms); `(IndexedAccess)` to `Tabs(TypeParameter)` (2x, 43 ms) |
| select + 3 joins | 711 | 200.9 | 77.7 | 26 / 225 | `L(TypeParameter)` to `keyof Pairs` (2x, 40 ms); `keyof QCols & Q` to `keyof QCols` (1x, 27 ms) |
| select + 4 joins | 742 | 307.3 | 106.4 | 30 / 204 | `L(TypeParameter)` to `keyof Pairs` (4x, 50 ms); `JoinTargets(Conditional)` to `Tabs(TypeParameter)` (2x, 25 ms) |
| select + 4 joins + columns + where + rows (site 15) | 742 | 454.5 | - | 32 / 354 | `L(TypeParameter)` to `keyof Pairs` (3x, 59 ms); `keyof QCols & Q` to `keyof QCols` (1x, 43 ms) |

Self time of each call of the full site 15 (A, 500 tables): `.join("products", "order_items.product…` 99.5 ms; `.join("categories", "products.category…` 52.3 ms; `.join("orders", "order_items.order_id"…` 120.7 ms; `.join("users", "orders.user_id", "user…` 156.2 ms; `.where("categories.slug", "=", "tools"…` 25.3 ms

**A, 1000 tables**

| prefix (own program, cold) | check ms | largest expression ms | step ms | relations: events / ms | dominant relations |
| --- | --- | --- | --- | --- | --- |
| select + 0 joins | 1350 | 0 | - | 24 / 209 | `keyof Pairs & L` to `keyof Pairs` (1x, 37 ms); `keyof QOps & Q` to `keyof QOps` (1x, 19 ms) |
| select + 1 join | 1387 | 250.5 | 250.5 | 38 / 471 | `JoinTargets(Conditional)` to `Tabs(TypeParameter)` (2x, 80 ms); `(IndexedAccess)` to `Tabs(TypeParameter)` (2x, 80 ms) |
| select + 2 joins | 1427 | 223.6 | -26.9 | 40 / 611 | `P & keyof RowOf<T>` to `(Index)` (1x, 75 ms); `P(TypeParameter)` to `(Index)` (1x, 75 ms) |
| select + 3 joins | 1436 | 284.3 | 60.7 | 46 / 721 | `L(TypeParameter)` to `keyof Pairs` (2x, 61 ms); `JoinTargets(Conditional)` to `Tabs(TypeParameter)` (1x, 57 ms) |
| select + 4 joins | 1536 | 584.5 | 300.2 | 44 / 512 | `L(TypeParameter)` to `keyof Pairs` (2x, 79 ms); `JoinTargets(Conditional)` to `Tabs(TypeParameter)` (2x, 45 ms) |
| select + 4 joins + columns + where + rows (site 15) | 1508 | 849.4 | - | 48 / 669 | `L(TypeParameter)` to `keyof Pairs` (3x, 77 ms); `P & keyof RowOf<T>` to `(Index)` (1x, 73 ms) |

Self time of each call of the full site 15 (A, 1000 tables): `.join("products", "order_items.product…` 183.4 ms; `.join("categories", "products.category…` 111.6 ms; `.join("orders", "order_items.order_id"…` 224.1 ms; `.join("users", "orders.user_id", "user…` 293.1 ms; `.where("categories.slug", "=", "tools"…` 36.7 ms
<!-- END site15-A -->

On B the same cut:

<!-- BEGIN site15-B -->
**B, 500 tables**

| prefix (own program, cold) | check ms | largest expression ms | step ms | relations: events / ms | dominant relations |
| --- | --- | --- | --- | --- | --- |
| select + 0 joins | 543 | 0 | - | 8 / 61 | `J(TypeParameter)` to `(Index)` (2x, 41 ms); `keyof QCols & Q` to `keyof QCols` (1x, 7 ms) |
| select + 1 join | 584 | 103.1 | 103.1 | 20 / 102 | `J(TypeParameter)` to `(Index)` (2x, 42 ms); `keyof QCols & Q` to `keyof QCols` (1x, 8 ms) |
| select + 2 joins | 573 | 95 | -8.1 | 11 / 53 | `J(TypeParameter)` to `(Index)` (1x, 11 ms); `keyof QCols & Q` to `keyof QCols` (1x, 10 ms) |
| select + 3 joins | 582 | 100.9 | 5.9 | 16 / 74 | `keyof QCols & Q` to `keyof QCols` (1x, 13 ms); `J(TypeParameter)` to `(Index)` (1x, 11 ms) |
| select + 4 joins | 571 | 90.2 | -10.7 | 16 / 118 | `P & keyof RowOf<T>` to `(Index)` (1x, 20 ms); `P(TypeParameter)` to `(Index)` (1x, 20 ms) |
| select + 4 joins + columns + where + rows (site 15) | 616 | 255.5 | - | 19 / 107 | `keyof QOps & Q` to `keyof QOps` (1x, 22 ms); `J(TypeParameter)` to `(Index)` (2x, 21 ms) |

Self time of each call of the full site 15 (B, 500 tables): `.join("products", "order_items.product…` 98.2 ms; `.join("categories", "products.category…` 71.6 ms; `.join("orders", "order_items.order_id"…` 7 ms; `.join("users", "orders.user_id", "user…` 12.3 ms; `, "products.title", "categories.name",…` 18.2 ms; `.where("categories.slug", "=", "tools"…` 48 ms

**B, 1000 tables**

| prefix (own program, cold) | check ms | largest expression ms | step ms | relations: events / ms | dominant relations |
| --- | --- | --- | --- | --- | --- |
| select + 0 joins | 1118 | 0 | - | 29 / 255 | `keyof QCols & Q` to `keyof QCols` (1x, 52 ms); `J(TypeParameter)` to `(Index)` (2x, 46 ms) |
| select + 1 join | 1174 | 160.6 | 160.6 | 26 / 345 | `J(TypeParameter)` to `(Index)` (2x, 173 ms); `keyof QCols & Q` to `keyof QCols` (1x, 25 ms) |
| select + 2 joins | 1141 | 191.9 | 31.3 | 28 / 271 | `J(TypeParameter)` to `(Index)` (2x, 41 ms); `ScopeCol(Conditional)` to `(String)` (2x, 32 ms) |
| select + 3 joins | 1182 | 209.3 | 17.4 | 26 / 274 | `ScopeCol(Conditional)` to `(String)` (2x, 34 ms); `(IndexedAccess)` to `(String)` (2x, 34 ms) |
| select + 4 joins | 1147 | 363 | 153.7 | 22 / 255 | `J(TypeParameter)` to `(Index)` (2x, 86 ms); `P & keyof RowOf<T>` to `(Index)` (1x, 19 ms) |
| select + 4 joins + columns + where + rows (site 15) | 1182 | 511.8 | - | 32 / 493 | `P & keyof RowOf<T>` to `(Index)` (1x, 74 ms); `P(TypeParameter)` to `(Index)` (1x, 74 ms) |

Self time of each call of the full site 15 (B, 1000 tables): `.join("products", "order_items.product…` 329.4 ms; `.join("categories", "products.category…` 15.3 ms; `.join("orders", "order_items.order_id"…` 14.9 ms; `.join("users", "orders.user_id", "user…` 15.9 ms; `, "products.title", "categories.name",…` 51.8 ms; `.where("categories.slug", "=", "tools"…` 84 ms
<!-- END site15-B -->

What the breakdown says. On A each join has its own cost that grows with the scope (1, 2, 3, 4 tables) and with the schema; the dominant relations name the ON column's conditional (`L` to `keyof Pairs`) and `JoinTargets` to `Tabs`. On B the second to fourth joins cost 7 to 15 ms of self time at both sizes and the first join carries about 100 ms at 500 and about 330 ms at 1000. The prefix programs of B read noisy (a prefix is a program that pays its own first use; the 4-join prefix reads below the 1-join prefix at 500 tables); read the self-time lines, not the step column, for B.

### Largest relations per formulation (12 largest `structuredTypeRelatedTo` events of one traced run)

Baseline, 500 tables: `NonNullable<ColValue<C>>` to `Ordered` (10 of 12, 820 ms) and `QCols[C] & ColValue<C> & {}` to `Ordered` (2, 185 ms), as in the parent. A, B: the operator check is gone; what is left is `C` to `keyof QOps` (`where`'s lookup, 48 ms at 500 and 299 ms at 1000 on A), `L` to `keyof Pairs` and `JoinTargets` to `Tabs` on A, `J` to `(Index)` (the join's constraint) on B, `P & keyof RowOf<T>` to an index (`returning`) at 1000. C: 12 relation events in a trace, the largest `Array<…>` to `ReadonlyArray<…>` at 60 ms (500) and 119 ms (1000), outside any call-site expression.

<!-- BEGIN dom-baseline-500 -->
| source type | target type | events | ms together |
| --- | --- | --- | --- |
| `NonNullable<ColValue<C>>` | `Ordered` | 10 | 820 |
| `QCols[C] & ColValue<C> & {}` | `Ordered` | 2 | 185 |

All `structuredTypeRelatedTo` events of that run: 286, 3,419 ms.
<!-- END dom-baseline-500 -->

<!-- BEGIN dom-A-500 -->
| source type | target type | events | ms together |
| --- | --- | --- | --- |
| `C(TypeParameter)` | `keyof QOps` | 2 | 48 |
| `L(TypeParameter)` | `keyof Pairs` | 2 | 39 |
| `JoinTargets(Conditional)` | `Tabs(TypeParameter)` | 1 | 33 |
| `(IndexedAccess)` | `Tabs(TypeParameter)` | 1 | 33 |
| ``inventory_snapshots.${C}`` | `keyof QOps` | 1 | 27 |
| `keyof QCols & Q` | `keyof QCols` | 1 | 19 |
| ``ledger_entries.${C}`` | `keyof QOps` | 1 | 18 |
| ``orders.${C}`` | `keyof QOps` | 1 | 17 |
| ``users.${C}`` | `keyof QOps` | 1 | 16 |
| `P & keyof RowOf<T>` | `(Index)` | 1 | 16 |

All `structuredTypeRelatedTo` events of that run: 70, 525 ms.
<!-- END dom-A-500 -->

<!-- BEGIN dom-A-1000 -->
| source type | target type | events | ms together |
| --- | --- | --- | --- |
| `C(TypeParameter)` | `keyof QOps` | 5 | 299 |
| `P & keyof RowOf<T>` | `(Index)` | 1 | 93 |
| `P(TypeParameter)` | `(Index)` | 1 | 93 |
| ``inventory_snapshots.${C}`` | `keyof QOps` | 1 | 81 |
| ``ledger_entries.${C}`` | `keyof QOps` | 1 | 46 |
| `L(TypeParameter)` | `keyof Pairs` | 1 | 44 |
| ``orders.${C}`` | `keyof QOps` | 1 | 41 |
| `JoinTargets(Conditional)` | `Tabs(TypeParameter)` | 1 | 36 |

All `structuredTypeRelatedTo` events of that run: 104, 1,459 ms.
<!-- END dom-A-1000 -->

<!-- BEGIN dom-B-500 -->
| source type | target type | events | ms together |
| --- | --- | --- | --- |
| `C(TypeParameter)` | `keyof QOps` | 6 | 89 |
| `J(TypeParameter)` | `(Index)` | 1 | 67 |
| ``ledger_entries.${C}`` | `keyof QOps` | 1 | 40 |
| ``orders.${C}`` | `keyof QOps` | 1 | 31 |
| ``inventory_snapshots.${C}`` | `keyof QOps` | 1 | 25 |
| ``users.${C}`` | `keyof QOps` | 1 | 15 |
| `P & keyof RowOf<T>` | `(Index)` | 1 | 8 |

All `structuredTypeRelatedTo` events of that run: 38, 335 ms.
<!-- END dom-B-500 -->

<!-- BEGIN dom-B-1000 -->
| source type | target type | events | ms together |
| --- | --- | --- | --- |
| `C(TypeParameter)` | `keyof QOps` | 4 | 150 |
| `P & keyof RowOf<T>` | `(Index)` | 1 | 110 |
| `P(TypeParameter)` | `(Index)` | 1 | 110 |
| ``users.${C}`` | `keyof QOps` | 1 | 92 |
| ``orders.${C}`` | `keyof QOps` | 1 | 70 |
| `J(TypeParameter)` | `(Index)` | 1 | 66 |
| ``ledger_entries.${C}`` | `keyof QOps` | 1 | 41 |
| ``inventory_snapshots.${C}`` | `keyof QOps` | 1 | 40 |
| `keyof QOps & Q` | `keyof QOps` | 1 | 25 |

All `structuredTypeRelatedTo` events of that run: 86, 1,044 ms.
<!-- END dom-B-1000 -->

<!-- BEGIN dom-C-500 -->
| source type | target type | events | ms together |
| --- | --- | --- | --- |
| `Array(Object)` | `ReadonlyArray(Object)` | 1 | 60 |
| `J(TypeParameter)` | `(Index)` | 2 | 17 |
| `keyof QCols & Q` | `keyof QCols` | 1 | 10 |
| `Q(TypeParameter)` | `(String)` | 1 | 4 |
| `(Conditional)` | `(String)` | 1 | 4 |
| `ScopeCol(Conditional)` | `(String)` | 1 | 4 |
| `(IndexedAccess)` | `(String)` | 1 | 3 |
| `T(TypeParameter)` | `keyof TableInserts` | 1 | 2 |
| `keyof On[L] & string` | `\"order_items\" \| \"orders\"` | 1 | 0 |
| `keyof On[L] & string` | `\"order_items\"` | 1 | 0 |
| `\"media_logs.ends_at\" & Q` | `\"media_logs.ends_at\"` | 1 | 0 |

All `structuredTypeRelatedTo` events of that run: 12, 103 ms.
<!-- END dom-C-500 -->

<!-- BEGIN dom-C-1000 -->
| source type | target type | events | ms together |
| --- | --- | --- | --- |
| `Array(Object)` | `ReadonlyArray(Object)` | 1 | 119 |
| `J(TypeParameter)` | `(Index)` | 2 | 43 |
| `keyof QCols & Q` | `keyof QCols` | 1 | 15 |
| `Q(TypeParameter)` | `(String)` | 1 | 11 |
| `(Conditional)` | `(String)` | 1 | 11 |
| `ScopeCol(Conditional)` | `(String)` | 1 | 11 |
| `(IndexedAccess)` | `(String)` | 1 | 11 |
| `P(TypeParameter)` | `(Index)` | 1 | 10 |
| `T(TypeParameter)` | `keyof TableUpdates` | 1 | 2 |

All `structuredTypeRelatedTo` events of that run: 10, 234 ms.
<!-- END dom-C-1000 -->

### Collapse check, planted faults and the differential check

All three finished cells per formulation pass the collapse check (table "Cells" above). Planted faults (500 tables, `scripts/plants.ts`; six let `any` or an unchecked string into the API, two are wrong without being `any`, three are generator faults; "first failing test" is the first diagnostic in `tests.ts`):

<!-- BEGIN plants -->
Unplanted control: A passes, B passes, C passes.

| fault | formulation | result | first failing test | assertions failed | negatives unused | other diagnostics | check s |
| --- | --- | --- | --- | --- | --- | --- | --- |
| rows-any | A | caught | assert 01 (TS2344) | 24 | 0 | 0 | 1.06 |
| where-value-any | A | caught | negative: where value of the wrong type (TS2578) | 0 | 7 | 0 | 1.05 |
| where-returns-any | A | caught | assert 04 (TS2344) | 11 | 0 | 0 | 1.02 |
| insert-any | A | caught | negative: insert without a required column (TS2578) | 0 | 4 | 0 | 1.06 |
| update-any | A | caught | negative: update with an unknown column (TS2578) | 0 | 2 | 0 | 1.06 |
| join-any-table | A | caught | negative: join of a table with no foreign key to the scope (TS2578) | 0 | 3 | 0 | 0.72 |
| leftjoin-not-null | A | caught | assert 16 (TS2344) | 3 | 0 | 0 | 1.07 |
| nullable-dropped | A | caught | assert 01 (TS2344) | 8 | 0 | 0 | 1.04 |
| json-any | A | caught | assert 19 (TS2344) | 5 | 0 | 0 | 1.04 |
| wide-tail-any | A | caught | assert 21 (TS2344) | 2 | 0 | 15 | 1.10 |
| tail-table-any | A | caught | assert 25 (TS2344) | 2 | 0 | 0 | 1.08 |
| rows-any | B | caught | assert 01 (TS2344) | 24 | 0 | 0 | 0.59 |
| where-value-any | B | caught | negative: where value of the wrong type (TS2578) | 0 | 7 | 0 | 0.58 |
| where-returns-any | B | caught | assert 04 (TS2344) | 11 | 0 | 0 | 0.56 |
| insert-any | B | caught | negative: insert without a required column (TS2578) | 0 | 4 | 0 | 0.56 |
| update-any | B | caught | negative: update with an unknown column (TS2578) | 0 | 2 | 0 | 0.61 |
| join-any-table | B | caught | negative: join of a table with no foreign key to the scope (TS2578) | 0 | 3 | 0 | 0.54 |
| leftjoin-not-null | B | caught | assert 16 (TS2344) | 3 | 0 | 0 | 0.63 |
| nullable-dropped | B | caught | assert 01 (TS2344) | 8 | 0 | 0 | 0.55 |
| json-any | B | caught | assert 19 (TS2344) | 5 | 0 | 0 | 0.56 |
| wide-tail-any | B | caught | assert 21 (TS2344) | 2 | 0 | 15 | 0.68 |
| tail-table-any | B | caught | assert 25 (TS2344) | 2 | 0 | 0 | 0.59 |
| rows-any | C | caught | assert 01 (TS2344) | 24 | 0 | 0 | 0.93 |
| where-value-any | C | caught | negative: where value of the wrong type (TS2578) | 0 | 4 | 0 | 0.81 |
| where-returns-any | C | caught | assert 04 (TS2344) | 11 | 0 | 0 | 0.91 |
| insert-any | C | caught | negative: insert without a required column (TS2578) | 0 | 4 | 0 | 0.93 |
| update-any | C | caught | negative: update with an unknown column (TS2578) | 0 | 2 | 0 | 0.91 |
| join-any-table | C | caught | negative: join of a table with no foreign key to the scope (TS2578) | 0 | 3 | 0 | 0.84 |
| leftjoin-not-null | C | caught | assert 16 (TS2344) | 3 | 0 | 0 | 0.95 |
| nullable-dropped | C | caught | assert 01 (TS2344) | 8 | 0 | 0 | 0.90 |
| json-any | C | caught | assert 19 (TS2344) | 5 | 0 | 0 | 0.91 |
| wide-tail-any | C | caught | assert 21 (TS2344) | 2 | 0 | 23 | 0.91 |
| tail-table-any | C | caught | assert 25 (TS2344) | 2 | 0 | 0 | 0.93 |

Instrument demonstration, not a fault of the API: with the assertions weakened to mutual assignability, the `json-any` fault on formulation A is **not caught** (0 diagnostics).
<!-- END plants -->

The differential check is not part of the rule and gates nothing. It exists because 25 negatives are thin evidence for a new operator and join encoding: one probe file, identical for every program, is checked against the baseline (whose `where` and `join` are conditional types, not metadata), and the sets of probe lines with an error must be equal.

<!-- BEGIN differential -->
Probe: 40,069 statements (25,704 `where`, 7,992 `update().where`, 6,373 `join`), 62 tables sampled, 3,598,299 bytes.

| program | statements | probe lines with an error | check s |
| --- | --- | --- | --- |
| baseline | 40,069 | 32,751 | 12.77 |
| A | 40,069 | 32,751 | 3.13 |
| B | 40,069 | 32,751 | 19.28 |
| C | 40,069 | 32,751 | 196.14 |

| formulation | lines that differ from the baseline | of which where / update / join | accepts what baseline rejects | rejects what baseline accepts |
| --- | --- | --- | --- | --- |
| A | 0 | 0 / 0 / 0 | 0 | 0 |
| B | 0 | 0 / 0 / 0 | 0 | 0 |
| C | 0 | 0 / 0 / 0 | 0 | 0 |

Instrument demonstration (a deliberately looser formulation must differ): A with like allowed on ordered columns: 258 lines differ (258 accept what the baseline rejects); B with the ON column of join() typed string: 2177 lines differ (2177 accept what the baseline rejects).
<!-- END differential -->

### Supplementary rows (not gating)

2000 tables, cold-default, 3 repeats:

<!-- BEGIN supp-2000 -->
Compiler: Version 7.0.2.

| formulation | tables | schema.ts bytes | runs | wall s (median) | peak MB | Types | Instantiations | diagnostics |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| baseline | 2000 | 11,384,743 | 3 | 8.13 | 1,315 | 874,614 | 138,986 | 0 |
| A | 2000 | 12,699,778 | 3 | 3.58 | 1,199 | 379,915 | 159,490 | 0 |
| B | 2000 | 20,855,681 | 3 | 3.11 | 1,189 | 401,231 | 36,804 | 0 |
| C | 2000 | 24,090,594 | 3 | 4.36 | 908 | 364,261 | 12,124 | 0 |
<!-- END supp-2000 -->

Steady state: the same 40 call sites checked twice in one program with `--singleThreaded`, traced once (largest `checkExpression`; "first copy" pays for the first use of every shared type):

<!-- BEGIN steady -->
| formulation | tables | first copy: largest expression ms | second copy: largest expression ms | first copy: largest sites | second copy: largest sites |
| --- | --- | --- | --- | --- | --- |
| baseline | 500 | 332.9 | 0.1 | 15 332.9, 25 144, 04 122.7, 06 116.1 | 33 0.1 |
| baseline | 1000 | 645.1 | 0 | 15 645.1, 25 301.8, 18 287.9, 05 266.9 |  |
| A | 500 | 249.2 | 0.1 | 15 249.2, 14 84.1, 20 54.2, 25 52.9 | 06 0.1 |
| A | 1000 | 398.1 | 0 | 15 398.1, 13 162.9, 14 133.6, 25 100.5 |  |
| B | 500 | 37.8 | 0.8 | 11 37.8, 19 32.6, 15 31.3, 25 19.5 | 12 0.8, 21 0.1 |
| B | 1000 | 78.8 | 4.1 | 11 78.8, 15 70.9, 34 58.5, 25 54.2 | 14 4.1, 17 2.8, 25 2.3 |
| C | 500 | 81 | 19 | 04 81, 05 54.4, 15 53.2, 11 42.8 | 15 19, 25 12.1, 21 11.4, 14 9.3 |
| C | 1000 | 169.2 | 38.5 | 04 169.2, 15 125, 05 112.4, 11 90.2 | 15 38.5, 25 25.7, 21 23.5, 14 18.4 |
<!-- END steady -->

## Order of attempts and decisions beyond the brief

In order, all before any recorded cell (none of this is in `results/` except where named):

1. Rules frozen, toy run, one amendment (above). Then the generator and the baseline layer copied; the baseline checked against the parent's number (site 15 313 ms, site 04 230 ms in a dev trace; schema bytes identical).
2. **A written once** (QOps with aliases, `where` through `OpArg`), compiled clean, collapse check 0 diagnostics at 500. Its trace: site 04 gone, site 15 308 ms.
3. **Site-15 breakdown on A** (`scripts/prefix.ts`), then three throwaway ablations of the 4-join prefix (`scripts/dev-ablate.ts`, 500 tables, one traced run each): ON column `string` (321 ms to 63 ms), `Exclude` removed (283 ms), left column `string` (1,752 ms, worse).
4. **B attempt 1:** the ON lookup with `L extends JoinCol<Tabs>` (a generated per-table union of joinable columns) and `J extends Exclude<keyof On[L] & string, Tabs>`. Every expression was under 80 ms, but one declaration-time relation, `L` to `keyof On`, cost 6.6 s of check time in `builders.ts`. Not adopted. A micro-test then showed that merely declaring a generic whose constraint is the scope's column union (`C extends QColNames[T]`) costs about 8 s at 500 tables on its own.
5. **B attempt 2 (the B measured):** `L extends keyof On` with the scope guard on the argument. Check time 0.8 s, collapse check clean at 500 and 1000.
6. **C written once** on the rule that came out of (4), compiled clean first time, collapse check clean at 500 and 1000. Then three single-call experiments with nested per-table `where` forms (template-literal inference of table and column) to see if the first `where` could drop under 100 ms: they read 119 to 151 ms against 168 to 182 ms for the flat form, so C kept the flat form. Not adopted, not recorded.
7. Faults, differential check, then every recorded run in `scripts/run-all.sh` order.

Decisions: the 11 parent faults are all required on every formulation (the parent required 8); C's `where` takes literal operators (an `Op`-typed variable is not accepted, where the baseline distributes over it; no probe or call site uses one); B and C reject re-joining a table already in scope through `Exclude<J, Tabs>` as the baseline does, which no negative covers and the differential check does (the probes join tables in and out of scope); `baseline` is measured as a control and never enters the verdict; the "excluding site 15" reading is named in the rule and never replaces a gate; the steady-state rows and the 2000-table rows are mine and gate nothing; the `Exclude` and `& string` in B and C are there because a type parameter constrained by `keyof` must be a string for `Select<…>` and a template literal.

## Reproduce

From the repository root, after `bun install`:

```bash
bash research/fs-16b/scripts/run-all.sh      # toy, calibration, cells, faults, verdict, supplementary rows, breakdown, differential, report
```

A single program can be built and checked by hand with `bun research/fs-16b/scripts/dev.ts <baseline|A|B|C> <size> [trace|measured]` (development helper, not a recorded run). `report.ts --readme` fills the marked blocks of this file from `results/`.

## Files

- `rules.json`: the frozen rule. `results/verdict.json`: its verdict. `results/toy.json`.
- `api/{baseline,a,b,c}/`: `layer.ts` and `builders.ts` of each formulation. `fixtures/`: the parent's `common.ts`, `calls.ts`, `tests.ts`.
- `scripts/`: see "What was built". `results/`: `cells/*.json`, `trace/*.json` (condensed first trace run), `plants.json`, `site15-{A,B}.json`, `dominators-*.json`, `differential.json`, `supp.json`, `calibration.json`, `compiler.json`, `tables.md`.
- `work/` (gitignored): generated programs, raw traces, logs.

## Not verified here

- **Other compilers and the language service.** TypeScript 6.x, anything Node-hosted, editor completion and hover latency (what users feel first), `tsc -b`, declaration emit, and consuming the generated `.d.ts` from a published package. No pre-release compiler was run.
- **Other formulations.** Three; B is the product of two attempts and C of one plus three experiments. A formulation that avoids the first-use cost (a different shape of `Select`, per-table `Select` types, a generator that emits the call-site types) was not found, and the cause of the first-use cost is not located: the trace shows it as self time of the first expression, not as relation events. I did not profile the compiler.
- **Why the four-checker trace reads about 4 times higher than the single-checker trace for B** (143 against 38 ms at 500 tables).
- **That the metadata is right for every column.** The differential check samples 62 tables (the first 14, four pinned ones and every 11th); the other tables rely on the generator. Operator semantics follow the baseline's (`Ordered`, `string`, null); whether those are the right semantics is not tested.
- **Error messages.** C's overloads change what a rejected `where` says; message quality and cost were not measured.
- **Other schemas and call sites.** One seeded schema family and the parent's 40 call sites; the first-use cost and which site pays it depend on the order of the sites.
- **Runtime behaviour, other machines, GC settings.** As in the parent; the memory cap was not approached (largest peak below 1.4 GB, 2000 tables).
- **The 2000-table rows** are supplementary and have no collapse check.

## Defects the instruments had

1. **Toy scenarios.** An `undefined` argument fell through to a default parameter again (the parent's defect 8), and two "fast and collapsed" scenarios carried a control that disagreed with the cell, which the rule rightly called invalid; both were scenario mistakes, fixed before any recorded run.
2. **Rule gap, found by the toy:** the "unverified" label for a formulation whose 500 cell did not finish (amended before any recorded run).
3. **Plant patches.** The parent's schema patches for `wide-tail-any` and `tail-table-any` cut an object-typed registry entry at its first `;`; fixed with a lookahead before the first run. The regex patches apply to builders that differ in text, not in meaning.
4. **The prefix programs are noisy** (a prefix is its own program, one traced run). B's prefix at 4 joins reads below its prefix at 1 join at 500 tables; the self-time lines of the full site are the reading to use.
5. **The expression gate counts a one-time cost.** The largest `checkExpression` is whichever expression first touches a shared type; moving it to another call site changes who pays and not the cost. The steady-state rows show the split; the rule does not use them.
6. **The trace is partial** (events appear only above the tracer's threshold) and its overhead is in every number of it; the gated times come from untraced runs.
7. **The worker restart** killed `run-all.sh` in its last step; only that step was run again.
8. **Memory cap, calibration, tracing cost:** as the parent (11 GB cap polled every 100 ms; calibration is five sleeps and one allocation).

## Observations on locked decisions

- **ADR 012** (executable spec generates the core artifacts): the generated metadata that helps here (`QOps`, `On`, per-operator registries) is more generated text, not different text: `schema.ts` grows 1.1x (A) to 2.1x (C) over the baseline's 2.5 MB at 500 tables.
- **ADR 026** (the compiler does not depend on the TypeScript compiler API): `gen-schema.ts` emits text from a model and uses no compiler API.
- **ADR 042** (one package): generated types per schema are generated into the user's project or shipped as a `.d.ts`; shipping cost not measured.

## Proposed decision

Nothing is decided here; the budget is the planner's and only an ADR changes it.

| question | what the evidence says | what is not known |
| --- | --- | --- |
| Does any formulation tried here pass the 100 ms gate as frozen? | No. The best is B at 143 ms (500 tables) and 344 ms (1000). | Whether another formulation does. |
| What is the gate failing on? | On A, the join (about 100 to 300 ms per join at 500 to 1000 tables). On B and C, the first use of a large registry by the first expression that needs it (about 100 to 330 ms), not a per-expression cost. | The compiler-internal cause of the first-use cost. |
| Does the 4-join chain (site 15) fit under 100 ms? | Yes on B: 29 ms at 500, 70 ms at 1000. Not on A (314 and 555 ms). | Chains of other shapes. |
| Is the gate sensitive to how it is measured? | Yes: the frozen reading (four checkers, tracing, any expression, the first-use cost included) gives B 143 and 344 ms; one traced single-checker run gives 38 and 79 ms, and the second occurrence of each expression 1 and 4 ms. | Whether users see the first-use cost (editor, incremental builds) or the steady-state cost. |
| What would an ADR on the type budget be able to say? | That time, memory and ratio are not the constraint for generated types at 500 to 2000 tables (0.76 to 4.4 s, 250 to 340 MB at 500; 3.1 to 4.4 s at 2000 for A, B, C against 8.1 s for the baseline), that the per-expression gate is the one that fails, that a formulation with generated join metadata clears it for the 4-join chain, and that the remainder is a first-use cost that a per-expression gate counts against whichever call site comes first. Whether the gate should be per expression, per first use, or per steady-state expression is the planner's question. | Which of those the planner wants. |
| What does C say? | That removing relation work altogether still leaves 184 and 385 ms at the first `where`; the floor is not under the gate for this API surface, so the gate cannot be reached by writing the existing surface more cheaply. | Whether a different public surface (not the one fixed by the 40 call sites) would. |
