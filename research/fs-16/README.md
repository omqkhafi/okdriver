# FS-16: do the public API types scale to a generated schema of 500 tables?

Research only. This folder holds a query-builder-style API in two variants, a schema generator, 40 call sites, type-level tests, planted faults, the frozen rule `rules.json`, scripts, small result files and the rule's verdicts. It changes no OKDriver source, test, doc, ADR, `AGENTS.md`, `package.json`, `bun.lock` or root file. Spec area: none yet. Feature record: none (research). The study gives evidence for the FS-16 row of the roadmap. It decides nothing: no ADR number is reserved.

Row of the roadmap (FS-16), verbatim:

- Prototype: public API types over a generated schema of 500 tables
- Measurement: type-check time and memory with the current TypeScript compiler
- Decision rule: if over budget, generated types replace inference for large schemas

Base: `origin/main` at `86982c0df6c003ae4d21d512c0a1d54d6ae268ca`. Run date 2026-12-02. Compiler: the repo's TypeScript 7.0.2 (`^7.0.2` in `package.json`), which is also the newest release (npm `latest`, published 2026-07-08); `results/compiler.json`.

## Findings in short

1. **The frozen rule returns "invalid", not a decision.** The inferred variant does not compile at 1000 tables (11 × `TS2859`, "Excessive complexity comparing types 'J' and 'TableName'"), its collapse check at 1000 tables did not finish in 600 s, and its trace runs were killed at the 11 GB cap. The rule makes such a cell invalid. The rule had no case for "the compiler rejects the program", which is a gap in the rule, not in the runs (see "Defects the instruments had").
2. **Reading with only the 500-table gates (not the frozen rule): both variants are over budget, so the roadmap rule's remedy does not fit.** Inferred: 30.0 s median (budget 10 s), 3,634 MB highest peak (budget 2,000 MB), largest single expression 8,435 ms (budget 100 ms). Generated: 2.56 s and 379 MB, inside both, but the largest single expression is 374 ms.
3. **Inferred types are over budget on every 500-table gate in all four configs** (cold and warm, default and `--singleThreaded`): 29.6 to 31.2 s and 3,340 to 3,634 MB (highest peak per config). Warm is as slow as cold because the whole cost is in checking `calls.ts`, which warm re-checks; the schema and the API cost under 1.6 s together.
4. **Inference breaks before it gets slower than anything else: 1000 tables does not compile.** At 500 tables it compiles clean and the 40 assertions and 25 negatives pass. At 750 tables (the sweep, all 40 call sites) it reports `TS2859` once, after 65 s. At 1000 it takes 98 s and 8,994 MB for a program with 11 errors; at 2000 the run was killed at the memory cap. This is a compiler error, not a silent `any`.
5. **Generated types scale about linearly in time and memory.** 500 to 1000 tables: 1.90x (cold-default), 2.10x (cold-single), 2.05x and 1.94x (warm); 704 MB at 1000; 10.9 s and 1,367 MB at 2000 tables (supplementary). Every ratio is under the 3x rule.
6. **Generated types pass time, memory and ratio but fail the expression gate, and the cause is in the shared API, not in the schema.** The 12 largest `structuredTypeRelatedTo` events at 500 tables all relate `NonNullable<ColValue<C>>` (or `QCols[C] & ColValue<C> & {}`) to `Ordered`, the operator check of `where()`. Call site 04 (one `where`) takes 374 ms at 500 tables and 829 ms at 1000, so the cost grows with the schema even though the generated layer is plain lookups. The ablation below says how much of it that check is.
7. **Where the inferred time goes.** Joins: 36,747 of 36,752 ms of per-site time is in the 13 call sites with joins; plain selects, inserts, updates and the generic helpers together are 5 ms. The largest `structuredTypeRelatedTo` events relate `JoinTargets<TableOf<L>> & J` to `TableName`: the join's table constraint is evaluated through the generic column `L`, which expands over every table. 520k of 761k types are intersections.
8. **The type-level tests catch collapse.** 40 equality assertions and 25 negatives pass in every cell that finished. All 11 planted faults are caught by name on both variants at 500 tables (22 of 22), and the unplanted controls pass. Weakening the assertions to mutual assignability misses the `json-any` fault, as expected; one fault (`join-any-table`) makes the inferred variant 5x faster (6.2 s against 33 to 35 s), which is the fast and wrong case the check exists for.
9. **How the inferred layer is written matters more than the schema size.** Three formulations of the same inference: the one measured (join target test wrapped in a tuple) compiles at 500 tables in 30 s; the first natural one (`T extends FkTargets<K>` distributing over `T`) was killed at the 11 GB cap at 100 tables with 35 call sites; a key-remapped inverse map took 69 to 72 s at 100 tables and passed 180 s at 200. These are supplementary rows.

## The rule, frozen first

`rules.json` was written before the prototype, the generator or any recorded run existed (`firstFrozenAt` 2026-12-02T14:51:20Z). One amendment was made after development compiles and before any recorded run (`frozenAt` 2026-12-02T15:09:35Z; the `amendments` field): a memory safety cap of 11,000,000,000 bytes, and a case for a cell that does not finish. `scripts/apply-rules.ts` refuses a cell that carries another rules hash or started before `frozenAt`.

**The budget is the planner's, not the roadmap's.** The roadmap gives no number for "over budget". The planner froze one, put in `rules.json` as written, and it is changeable only by an ADR:

- 500 tables with 40 call sites: type-check at most 10 s and at most 2 GB peak memory (read as 2,000,000,000 bytes);
- 1000 tables: at most 3x the 500-table time;
- no single expression over 100 ms, from the compiler's own trace.

How the rule was made measurable (these readings are mine, listed under "Decisions beyond the brief"): time is the wall time of the native compiler process; peak memory is its `ru_maxrss`; time is the median of 7 repeats (3 if the first run exceeds 60 s) and memory the highest; all four configs gate (cold and warm, default checkers and `--singleThreaded`); "a single expression" is any `checkExpression` event of the trace, the median over 3 trace runs of the largest, at both sizes; a cell counts only if its collapse check passed with at least 40 equality assertions and 20 negatives; at least 8 planted faults must each be caught by name. Verdict outcomes: invalid; inference stays; generated types replace inference; rule triggered, remedy does not fit (both over budget).

The rule was tried on a toy before any real result existed (`scripts/toy.ts`, `results/toy.json`): synthetic cells in the real result schema through the real verdict function. All 30 scenarios got the verdict they had to get (the scenarios about a compiler-rejected cell and about trace runs were added after the first inferred-1000 attempt, no rule changed):

<!-- BEGIN toy -->
<!-- END toy -->

## What was built

- `api/builders.ts`: the public API surface, shared by both variants. `db.select(t)` with `columns`, `join`, `leftJoin`, `where` (operators `= <> > < >= <= in like is`, the value type follows the column), `orderBy`, `limit`, `rows`, `first`; `db.insert(t).values(row)` with required and optional columns by default, nullability and generation, `returning`, `exec`; `db.update(t).set(row).where(...)`. Result rows are keyed by qualified column (`"users.id"`), a left-joined table's columns gain `| null`, ids are branded per table (`Id<"users">`), json is a recursive `JsonValue`. A join is legal only between tables joined by a foreign key, on columns of the same value type (null removed).
- `api/layer-inferred.ts`: **inferred**. `schema.ts` is one `Schema` interface with a descriptor per table (`Column<T, flags>` per column, `fks`); row, insert, update, qualified columns, join targets and legal ON columns are computed from it at the point of use.
- `api/layer-generated.ts`: **generated**. `schema.ts` carries per-table `Row`, `Insert` and `Update` interfaces and registries (`TableRows`, `ColNames`, `QColNames`, `QCols` with one entry per qualified column, `Adj` for joinable tables, `Pairs` for legal ON columns); the layer only looks them up. `scripts/gen-schema.ts` writes both.
- `scripts/model.ts`: the schema model. 13 hand-written tables (orgs, users, products, orders, ...), 4 pinned tables at positions 60 (a 36-column table), 120, 250 and 499, the rest generated from seed 16. Table *i* depends only on the seed and the tables before it, so the 1000-table schema starts with the 500-table one. 500 tables have 6,287 columns and 1,211 foreign keys (4 to 39 columns per table, 12.6 on average, 70% of the tables with 6 to 18); 1000 tables have 12,761 columns and 2,473 foreign keys. Kinds: int, bigint, text, boolean, timestamp, numeric (string), uuid, json, enum, arrays, nullable, default, generated, branded primary and foreign keys.
- `fixtures/calls.ts`: 40 call sites, the same bytes for both variants and both sizes (`// @call NN`). Single-table selects (10 shapes), joins of 1 to 4 tables in both directions, left joins, a junction table, where on joined columns, the 36-column table, tables 120, 250 and 499, inserts, updates and two generic helpers over any table name.
- `fixtures/tests.ts`: 40 `Expect<Equal<...>>` assertions, one per call site, and 25 `@ts-expect-error` negatives (unknown table or column, join without a foreign key, join on mismatched columns, wrong value type, wrong operator for the type, like on a number, `is null` on a non-null column, enum outside the enum, brand of another table, missing required column, generated column on insert, primary key on update, a column that was not selected, nullability, `first()` possibly undefined). `Equal` is identity, so an `any`, `unknown` or `never` result fails. Expected types are written by hand from `scripts/model.ts`, not read from the schema the API reads (except that the 36-column row of call site 22 was printed from the stated pattern once and pasted).
- The measured program is `schema + layer + builders + common + calls`. The collapse check type-checks the same program plus `tests.ts`.

## Method

Compiler: the native binary `node_modules/@typescript/typescript-linux-x64/lib/tsc` of the installed 7.0.2 (sha256 in each cell file), run directly, so that the wait4 rusage is the compiler's own. `--noEmit --extendedDiagnostics`; `--generateTrace` in separate runs. The default invocation uses 4 checkers; `--singleThreaded` is the second config. Cold: no incremental state, fresh process. Warm: `--incremental` with a `.tsbuildinfo` from an earlier run and `calls.ts` changed by one comment line, so only `calls.ts` is re-checked. Host: 4 CPUs (Intel Xeon @ 2.10 GHz), 16 GB, Linux 6.18, Bun 1.4.4; runs one at a time. Calibration before the cells (`results/calibration.json`): five 1-second sleeps read 1.002 s; a child touching 300 MiB read 310 MiB.

The cells were recorded in two sequences: the first aborted when `inferred-1000` was rejected by the compiler (the runner threw on diagnostics), the second recorded `inferred-1000`, the planted faults and the supplementary rows. The supplementary rows were then run again after a defect in the call-site subset (see Defects); `inferred-1000` was recorded twice, the second time with its trace failure labelled correctly. Only the last file of each is kept.

## Results

### What the rule says

<!-- BEGIN gates -->
<!-- END gates -->

Reading with the 500-table gates only (`verdict.json`, `reading500`; **not the frozen rule**, it leaves out the ratio and `expression1000`): inferred is over on 9 of 9 gates (time and memory in four configs, expression); generated is over on 1 of 9 (expression). Outcome of that reading: rule triggered, remedy does not fit.

### Cells

<!-- BEGIN facts -->
<!-- END facts -->

<!-- BEGIN cells -->
<!-- END cells -->

Spread of the repeats:

<!-- BEGIN spread -->
<!-- END spread -->

`inferred` at 1000 tables: three repeats (first run over 60 s), each with 11 diagnostics; the numbers are of a program the compiler rejects and gate nothing.

### Largest single expression (trace)

<!-- BEGIN expression -->
<!-- END expression -->

The trace has one `checkExpression` event per expression above the tracer's own threshold; the outermost expression of a call chain contains the inner ones. The self time (duration minus nested `checkExpression` events) is almost the whole duration for the generated variant, so its largest expression is not a chain of cheap calls. For inferred at 500 tables the largest self time of any expression is 3,029 ms, inside chains of up to 8,570 ms.

### Where the time goes

<!-- BEGIN files -->
<!-- END files -->

<!-- BEGIN groups -->
<!-- END groups -->

<!-- BEGIN families -->
<!-- END families -->

The twelve largest `structuredTypeRelatedTo` events of one traced run, grouped by the two types they relate (ids looked up in `types_N.json`; tracing overhead included; `results/dominators-*.json`):

**Generated, 500 tables**

<!-- BEGIN dom-generated-500 -->
<!-- END dom-generated-500 -->

**Inferred, 500 tables**

<!-- BEGIN dom-inferred-500 -->
<!-- END dom-inferred-500 -->

Ablation (supplementary, one traced run each, 500 tables): the operator-value checks of `where()` removed from the shared builders. The tests fail on exactly the negatives those checks guard.

<!-- BEGIN ablation -->
<!-- END ablation -->

### Collapse check and planted faults

Both variants, 500 tables, `tests.ts` with the faults applied to the program text (`scripts/plants.ts`): six faults that let `any` or an unchecked string into the API (`rows-any`, `where-value-any`, `where-returns-any`, `insert-any`, `update-any`, `join-any-table`), two that are wrong without being `any` (`leftjoin-not-null`, `nullable-dropped`), three generator faults (`json-any`, `wide-tail-any`, `tail-table-any`). "First failing test" is the first diagnostic in `tests.ts`: an assertion by number, or a negative by its comment.

<!-- BEGIN plants -->
<!-- END plants -->

### Supplementary rows (not gating)

Size sweep, cold-default, 3 repeats, the call sites whose tables exist at that size (at 100 and 250 tables sites that need tables 120, 250 and 499 are left out). The 1000-table row is the cell above.

<!-- BEGIN supp-sweep -->
<!-- END supp-sweep -->

The first natural formulation of the inferred layer (`api/layer-inferred-naive.ts`), 3 repeats where it finished:

<!-- BEGIN supp-naive -->
<!-- END supp-naive -->

A key-remapped inverse of the foreign keys (`api/layer-inferred-remap.ts`):

<!-- BEGIN supp-remap -->
<!-- END supp-remap -->

The newest pre-release compiler (`7.1.0-beta`, npm `beta`; a pre-release is not a release and gates nothing), installed outside the repo under `work/ts-beta`:

<!-- BEGIN supp-beta -->
<!-- END supp-beta -->

## Decisions beyond the brief

1. **Reading of the budget.** "2 GB" is 2,000,000,000 bytes; time is the wall time of the whole process; all four configs gate; memory gates on the highest of the repeats, time on the median; "a single expression" is any `checkExpression` event, so the outermost expression of a chain counts; the 100 ms clause applies at both sizes. A reading by self time or by leaf call would give other numbers for the 8.4 s case (3.0 s) and the same for the generated case (374 ms of its own).
2. **The inferred variant is the first formulation that compiles with no diagnostics at 500 tables.** Earlier formulations had type errors (`TS2536`, then `TS2589` at 500 tables with no call site at all). The tuple-wrapped join test made the layer compile; it was written after I saw the timings of the earlier ones, so it is not blind to them. Two earlier ones are kept as supplementary rows. The order was: a layer with errors, the naive layer, the key-remapped layer, the tuple-wrapped layer. The generated layer was written once. Nothing was tuned after the cells were recorded.
3. **Join semantics are the same in both variants by construction:** tables joined by a foreign key and columns of equal value type with null removed; `Pairs` is computed by the generator with the same rule.
4. **Rules amendment before any recorded run** (memory cap, did-not-finish cell, 600 s limit for tests).
5. **No amendment after a recorded run.** The inferred 1000-table cell was rejected by the compiler; the frozen rule's text covers that only as "collapse check failed", so the verdict is "invalid" and the reading with 500-table gates is labelled as outside the rule.
6. **Supplementary rows:** the size sweep, the two other inferred formulations, the pre-release compiler and the ablation are mine and gate nothing. The pre-release is run because the brief said "the newest release if different" and the newest release is the repo's own.
7. **Tools:** the compiler runs without the `bin/tsc` node wrapper; scripts run on Bun; the beta compiler is installed with `bun add` in the gitignored `work/ts-beta`, which has its own `package.json`. Root `package.json` and `bun.lock` are untouched.

## Reproduce

From the repository root, after `bun install`:

```bash
mkdir -p research/fs-16/work/ts-beta && (cd research/fs-16/work/ts-beta && echo '{"name":"fs16-beta","private":true}' > package.json && bun add typescript@7.1.0-beta)
bash research/fs-16/scripts/run-all.sh
cd research/fs-16 && bun scripts/dominators.ts generated 500 && bun scripts/dominators.ts inferred 500 && bun scripts/ablate.ts
bun scripts/report.ts --readme
```

`run-all.sh` runs the toy, the calibration, the four cells, the planted faults, the rule, and the supplementary rows, one at a time. The inferred 1000-table cell takes about 35 minutes and reaches 9 to 11 GB; a machine with less than 16 GB will kill it, which the rule counts as over budget. A single program can be built and checked by hand with `bun scripts/dev.ts <inferred|generated> <size>` (development helper, not a recorded run).

## Files

- `rules.json`: the frozen rule. `results/verdict.json`: its verdict and the 500-table reading.
- `api/`: `builders.ts`, the two layers, and the two supplementary inferred layers. `fixtures/`: `common.ts`, `calls.ts`, `tests.ts`.
- `scripts/`: `model.ts`, `gen-schema.ts`, `lib.ts`, `run-cell.ts`, `run-plants.ts`, `plants.ts`, `run-supp.ts`, `ablate.ts`, `dominators.ts`, `analyze-trace.ts`, `apply-rules.ts`, `toy.ts`, `calibrate.ts`, `record-compiler.ts`, `report.ts`, `run-all.sh`, `dev.ts`, `dev-bisect.ts`.
- `results/`: `cells/*.json` (one per variant and size), `trace/*.json` (condensed trace of the first run), `plants.json`, `toy.json`, `calibration.json`, `compiler.json`, `supp-*.json`, `ablation.json`, `dominators-*.json`, `tables.md`.
- `work/` (gitignored): generated programs, raw traces, the beta compiler, logs.

## Not verified here

- **Other compilers.** TypeScript 6.x (the JavaScript compiler) and anything under Node-hosted `tsc`; the language service (editor completion, hover and error latency on these types), which is what users feel first; `tsc -b` with project references; `isolatedDeclarations`, declaration emit and the cost of consuming the generated `.d.ts` from a published package.
- **Other formulations.** One API surface and one formulation per variant (three for inferred, two of them supplementary). The tuple-wrapped join test is not known to be the best possible; the `where` operator check dominates the generated variant, and a different formulation may remove it (the ablation only removes it).
- **Other schemas and call sites.** One seeded schema family; the 40 call sites are mine, not a corpus. Very wide tables (over 40 columns), views, many-to-many heavy schemas, split schemas, composite keys, multiple schemas and schemas whose generated file is not one module were not tried.
- **Other machines.** One container with 4 CPUs and 16 GB; Go garbage-collector settings (`GOGC`, `GOMEMLIMIT`) were not varied and shape the peak memory; the OS file cache could not be dropped, so "cold" means no incremental state, not cold disk; CI with fewer cores, slower disks or contention.
- **Runtime behaviour.** The API is declarations only; nothing executes. Error-message cost and quality: negatives are outside the measured program, and generated types change the messages.
- **Collapse beyond the tests.** The tests prove the 40 call sites and the negatives; they do not prove every use of the API. For tables other than the hand-written ones the expected types are not independent of the model, only of the API.
- **The cell at 1000 tables for the inferred variant** has no valid gate values: the compiler rejects it.
- **Why `TS2859` appears between 500 and 750 tables** was not traced further than the `JoinTargets<TableOf<L>> & J` relation.

## Defects the instruments had

1. **First inferred layer** indexed an unconstrained descriptor (`TS2536`) and, once fixed, reached `TS2589` at 500 tables with zero call sites (15 s, 8.5 M instantiations at declaration time). Development compiles; the numbers are not in `results/`. Reproduced by the naive supplementary rows.
2. **A key-remapped inverse map** looked like the fix and was slower (5.4 s at 100 tables with no call sites, then over 100 s at 500). Kept as a supplementary layer.
3. **`Pick<RowOf<T>, C>`** in the builders did not satisfy `keyof` for a generic `T`; replaced by a mapped type before any recorded run.
4. **Frozen text vs the schema.** "4 to 40 columns" was frozen, and the hand-written `tags` and `product_tags` tables had 2 and 3; columns were added before any recorded run. "Every table after the first has 1 to 4 foreign keys" was frozen too, and the hand-written `categories` and `tags` have none; this was not changed, so the schema differs from the frozen text in those two tables (497 of the 499 tables after the first have 1 to 4). A singularising bug (`addres_id`) in foreign key names was fixed in the model before the runs.
5. **Rule gap.** A cell that the compiler rejects had no case in the frozen text; the verdict is "invalid" and the 500-table reading is outside the rule.
6. **Runner aborted on compile diagnostics** in the first sequence; the runner now records them (`measuredDiagnostics`) and the rule checks them. The second sequence recorded `inferred-1000`; its trace failure was first stored as "cell did not finish", which made the verdict's reason read "config not marked timed out"; the cell was recorded again with a separate `traceFinished` field.
7. **Call-site subset duplicated the generic helpers** for sizes 400 and above (`TS2393`), so the first sweep and naive rows at 750, 2000 and 400 were not valid programs; the subset builder was fixed and all three supplementary modes were run again. The beta row failed once on a relative compiler path and was run again.
8. **Toy.** An `undefined` argument fell through to a default parameter, so the "calibration missing" scenario got a calibration; fixed before the cells.
9. **The trace is partial.** `checkExpression` events appear only above the tracer's own threshold, and the `checkVariableDeclaration` count (26 of 40 sites) shows it; the largest-expression gate cannot be fooled by that, per-site sums can be low.
10. **Memory cap.** The 11 GB cap is polled every 100 ms; runs killed by it have a recorded peak slightly above 11,000 MB.
11. **Calibration** is coarse: five sleeps and one allocation.
12. **Tracing cost.** Dominator and ablation numbers come from traced runs and include tracing overhead; the gated numbers come from untraced runs.

## Observations on locked decisions

- **ADR 012** (executable spec generates the core artifacts): generating per-table types fits that direction; this folder only shows what the generated text costs the compiler (2.5 MB of `schema.ts` at 500 tables, 5.4 MB at 1000, against 0.3 and 0.6 MB for the descriptor).
- **ADR 017** (default row is a plain object): both variants return plain keyed objects; the row key here is the qualified column name, which is this study's choice and not a proposal.
- **ADR 026** (the compiler does not depend on the TypeScript compiler API): `scripts/gen-schema.ts` emits text from a model and uses no compiler API, so a generator of this kind is consistent with it. Nothing here says how the real compiler would read a database or a spec.
- **ADR 042** (repository layout, one package): generated types per schema would be generated into the user's project or shipped as a `.d.ts`; the cost of shipping them was not measured.

## Proposed decision

Nothing is decided here. A later ADR decides; these tables say what the evidence in this folder would allow. The budget is the planner's and an ADR may change it.

| question | what the evidence says | what is not known |
| --- | --- | --- |
| Is the inferred variant within the planner's budget at 500 tables? | No on every gate that applies: 30.0 s (budget 10 s), 3,634 MB (2,000 MB), largest expression 8,435 ms (100 ms), in all four configs. | Whether another formulation of the layer fits; three were tried, the best of them is the one measured. |
| Does inference stop at some size? | The compiler rejects the 1000-table cell and the 750-table sweep row with `TS2859`; 500 tables compiles. A size between 500 and 750 is not located. | The exact limit, and whether it depends on the call site or on the schema. |
| Is the generated variant within budget at 500 tables? | Time 2.56 s, memory 379 MB, ratio to 1000 tables 1.90x to 2.10x: yes. The largest expression is 374 ms (800 ms at 1000): no. | Whether the largest-expression budget is meant per chain or per call; whether a different `where` typing meets it (the ablation shows the part that the operator check is). |
| What would generated types replace? | The descriptor computation of row, insert, update, qualified columns, column value, join targets and legal ON pairs: in the inferred variant these are where the 30 s and 3.6 GB are (joins, 36.7 s of 36.8 s of per-site time). | Whether the join check could be made cheap while still inferred. |
| What would generated types not replace? | The shared builders: the `where` operator check (`Ordered`, `string`) is what the generated variant's largest expressions relate, and it grows with the schema. | A formulation of the operators as generated per-column metadata was not tried. |
| Does the roadmap rule apply? | Under the frozen rule the outcome is invalid, because the rule has no case for a compiler-rejected cell. Under the 500-table reading both variants are over budget, which the roadmap rule does not cover. | What the planner wants in those cases: a rule amendment is for an ADR. |
| Does the evidence cover a table count for "large schemas"? | The sweep: generated 0.45 s at 100 tables, 1.05 s at 250, 2.56 s at 500, 3.4 s at 750, 4.9 s at 1000 and 10.9 s at 2000; inferred 2.2 s at 100, 8.6 s at 250 (inside 10 s), 30 s at 500. For this API and schema family the planner's 10 s is crossed between 250 and 500 tables. | Other schema shapes. |
