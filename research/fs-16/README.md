# FS-16: do the public API types scale to a generated schema of 500 tables?

Research only. This folder holds a query-builder-style API in two variants, a schema generator, 40 call sites, type-level tests, planted faults, the frozen rule `rules.json`, scripts, small result files and the rule's verdicts. It changes no OKDriver source, test, doc, ADR, `AGENTS.md`, `package.json`, `bun.lock` or root file. Spec area: none yet. Feature record: none (research). The study gives evidence for the FS-16 row of the roadmap. It decides nothing: no ADR number is reserved.

Row of the roadmap (FS-16), verbatim:

- Prototype: public API types over a generated schema of 500 tables
- Measurement: type-check time and memory with the current TypeScript compiler
- Decision rule: if over budget, generated types replace inference for large schemas

Base: `origin/main` at `86982c0df6c003ae4d21d512c0a1d54d6ae268ca`. Run date 2026-12-02. Compiler: the repo's TypeScript 7.0.2 (`^7.0.2` in `package.json`), which is also the newest release (npm `latest`, published 2026-07-08); `results/compiler.json`.

## Findings in short

1. **The frozen rule returns "invalid", not a decision.** The inferred variant does not compile at 1000 tables (11 × `TS2859`, "Excessive complexity comparing types 'J' and 'TableName'"), its collapse check at 1000 tables did not finish (600 s limit, 11 GB cap), and its trace run was killed at the 11 GB cap. The rule makes such a cell invalid. The rule had no case for "the compiler rejects the program", which is a gap in the rule, not in the runs (see "Defects the instruments had").
2. **Reading with only the 500-table gates (not the frozen rule): both variants are over budget, so the roadmap rule's remedy does not fit.** Inferred: 30.0 s median (budget 10 s), 3,634 MB highest peak (budget 2,000 MB), largest single expression 8,435 ms (budget 100 ms). Generated: 2.56 s and 379 MB, inside both, but the largest single expression is 374 ms.
3. **Inferred types are over budget on every 500-table gate in all four configs** (cold and warm, default and `--singleThreaded`): 29.6 to 31.2 s and 3,340 to 3,634 MB (highest peak per config). Warm is as slow as cold because the whole cost is in checking `calls.ts`, which warm re-checks; the schema and the API cost under 1.6 s together.
4. **Inference breaks before it gets slower than anything else: 1000 tables does not compile.** At 500 tables it compiles clean and the 40 assertions and 25 negatives pass. At 750 tables (the sweep, all 40 call sites) it reports `TS2859` once, after 65 s. At 1000 it takes 98 s and 8,994 MB for a program with 11 errors; at 2000 the run was killed at the memory cap. This is a compiler error, not a silent `any`.
5. **Generated types scale about linearly in time and memory.** 500 to 1000 tables: 1.90x (cold-default), 2.10x (cold-single), 2.05x and 1.94x (warm); 704 MB at 1000; 10.9 s and 1,367 MB at 2000 tables (supplementary). Every ratio is under the 3x rule.
6. **Generated types pass time, memory and ratio but fail the expression gate, and most of what the trace shows sits in the shared API, not in the generated registries.** The 12 largest `structuredTypeRelatedTo` events at 500 tables all relate `NonNullable<ColValue<C>>` (or `QCols[C] & ColValue<C> & {}`) to `Ordered`, the operator check of `where()`. Call site 04 (one `where`) takes 374 ms at 500 tables and 829 ms at 1000, so its cost grows with the schema although the generated layer is plain lookups. The ablation shows that removing the operator checks takes the generated variant's check time from 2.55 s to 1.4 s, but its largest expression stays at 314 to 333 ms, now the 4-join chain (call site 15). So the operator check is about half of the generated variant's check time, and it is not the only thing over 100 ms; what remains in the join chain was not broken down.
7. **Where the inferred time goes.** Joins: 36,747 of 36,752 ms of per-site time is in the 13 call sites with joins; plain selects, inserts, updates and the generic helpers together are 5 ms. The largest `structuredTypeRelatedTo` events relate `JoinTargets<TableOf<L>> & J` to `TableName`: the join's table constraint is evaluated through the generic column `L`, which expands over every table. 520k of 761k types are intersections.
8. **The type-level tests catch collapse.** 40 equality assertions and 25 negatives pass in the three cells whose collapse check finished (generated at 500 and 1000, inferred at 500). All 11 planted faults are caught by name on both variants at 500 tables (22 of 22), and the unplanted controls pass. Weakening the assertions to mutual assignability misses the `json-any` fault, as expected; one fault (`join-any-table`) makes the inferred variant 5x faster (6.2 s against 33 to 35 s), which is the fast and wrong case the check exists for.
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
| scenario | expected | got |
| --- | --- | --- |
| both within budget | inference stays | inference stays |
| inferred exactly at 10.000 s, 2,000,000,000 bytes, ratio 3.0, expression 100 ms | inference stays | inference stays |
| inferred 10.001 s, generated within | generated types replace inference | generated types replace inference |
| inferred 2,000,000,001 bytes, generated within | generated types replace inference | generated types replace inference |
| inferred ratio 3.01 (time within), generated within | generated types replace inference | generated types replace inference |
| inferred one expression 100.001 ms, generated within | generated types replace inference | generated types replace inference |
| inferred over in warm-single only, generated within | generated types replace inference | generated types replace inference |
| inferred timeout in cold-single, generated within | generated types replace inference | generated types replace inference |
| one outlier run of 30 s among 7 runs of 4 s (median holds) | inference stays | inference stays |
| both over budget | rule triggered, remedy does not fit | rule triggered, remedy does not fit |
| inferred 1000-table cell did not finish, 500 cell over budget, generated within | generated types replace inference | generated types replace inference |
| inferred 1000-table cell did not finish, 500 cell within budget (ratio fails) | generated types replace inference | generated types replace inference |
| cell did not finish and both its 500 and 1000 cells say so, generated also over | rule triggered, remedy does not fit | rule triggered, remedy does not fit |
| cell did not finish but one config is not marked timed out | invalid | invalid |
| inferred 1000-table cell: compiler reports diagnostics in the measured program, 500 cell over budget | invalid | invalid |
| trace runs of the generated 1000 cell did not finish | invalid | invalid |
| fast and collapsed: inferred tests fail, time 0.5 s | invalid | invalid |
| collapse check passes but only 39 assertions | invalid | invalid |
| collapse check passes but only 19 negatives | invalid | invalid |
| 39 call sites | invalid | invalid |
| 1000-table cell missing | invalid | invalid |
| cell started before the rules were frozen | invalid | invalid |
| cell carries another rules hash | invalid | invalid |
| 6 repeats instead of 7 | invalid | invalid |
| planted fault not caught | invalid | invalid |
| planted fault caught but not by name | invalid | invalid |
| only 7 planted faults | invalid | invalid |
| planted fault control fails | invalid | invalid |
| calibration reads 2 s for a 1 s sleep | invalid | invalid |
| calibration missing | invalid | invalid |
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
Outcome of the frozen rule: **invalid**.

| variant | gate | result | value |
| --- | --- | --- | --- |
| generated | time500 cold-default | pass | 2.556 s median (max 10) |
| generated | memory500 cold-default | pass | 379 MB highest (max 2000) |
| generated | ratio1000 cold-default | pass | 1.902x (max 3) |
| generated | time500 cold-single | pass | 3.046 s median (max 10) |
| generated | memory500 cold-single | pass | 366 MB highest (max 2000) |
| generated | ratio1000 cold-single | pass | 2.097x (max 3) |
| generated | time500 warm-default | pass | 2.105 s median (max 10) |
| generated | memory500 warm-default | pass | 205 MB highest (max 2000) |
| generated | ratio1000 warm-default | pass | 2.054x (max 3) |
| generated | time500 warm-single | pass | 2.249 s median (max 10) |
| generated | memory500 warm-single | pass | 207 MB highest (max 2000) |
| generated | ratio1000 warm-single | pass | 1.941x (max 3) |
| generated | expression500 | **over** | 374.1 ms median of largest (max 100); largest overall 379.3 ms |
| generated | expression1000 | **over** | 800.3 ms median of largest (max 100); largest overall 828.8 ms |
| inferred | invalid | - | inferred/1000: the measured program has 11 diagnostics (the compiler did not accept it) |
| inferred | invalid | - | inferred/1000: collapse check failed (-1 diagnostics) |
| inferred | invalid | - | inferred/1000: trace runs did not finish (expression gate not measured) |
<!-- END gates -->

Reading with the 500-table gates only (`verdict.json`, `reading500`; **not the frozen rule**, it leaves out the ratio and `expression1000`): inferred is over on 9 of 9 gates (time and memory in four configs, expression); generated is over on 1 of 9 (expression). Outcome of that reading: rule triggered, remedy does not fit.

### Cells

<!-- BEGIN facts -->
| variant | tables | columns | foreign keys | schema.ts bytes | cell finished | collapse check | tests program check s |
| --- | --- | --- | --- | --- | --- | --- | --- |
| generated | 500 | 6,287 | 1,211 | 2,533,121 | yes | pass | 2.72 |
| generated | 1000 | 12,761 | 2,473 | 5,434,257 | yes | pass | 5.79 |
| inferred | 500 | 6,287 | 1,211 | 296,477 | yes | pass | 38.55 |
| inferred | 1000 | 12,761 | 2,473 | 609,672 | yes | did not finish | - |
<!-- END facts -->

<!-- BEGIN cells -->
| variant | tables | config | wall s (median) | check s (median) | peak MB (highest) | Types | Instantiations | runs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| generated | 500 | cold-default | 2.56 | 2.31 | 379 | 223,852 | 75,083 | 7 |
| generated | 500 | cold-single | 3.05 | 2.79 | 366 | 181,687 | 70,470 | 7 |
| generated | 500 | warm-default | 2.10 | 1.93 | 205 | 161,727 | 70,642 | 7 |
| generated | 500 | warm-single | 2.25 | 2.03 | 207 | 161,472 | 70,642 | 7 |
| generated | 1000 | cold-default | 4.86 | 4.40 | 704 | 439,026 | 101,049 | 7 |
| generated | 1000 | cold-single | 6.39 | 5.96 | 679 | 354,984 | 91,936 | 7 |
| generated | 1000 | warm-default | 4.32 | 4.01 | 367 | 314,520 | 92,108 | 7 |
| generated | 1000 | warm-single | 4.37 | 4.06 | 393 | 314,265 | 92,108 | 7 |
| inferred | 500 | cold-default | 30.00 | 28.05 | 3,634 | 760,990 | 939,394 | 7 |
| inferred | 500 | cold-single | 31.21 | 29.32 | 3,340 | 733,459 | 855,289 | 7 |
| inferred | 500 | warm-default | 30.19 | 28.37 | 3,568 | 718,230 | 834,665 | 7 |
| inferred | 500 | warm-single | 29.56 | 27.80 | 3,532 | 717,975 | 834,665 | 7 |
| inferred | 1000 | cold-default | 98.15 | 93.47 | 8,994 | 1,672,167 | 1,637,680 | 3 |
| inferred | 1000 | cold-single | 102.31 | 97.54 | 8,425 | 1,613,857 | 1,470,911 | 3 |
| inferred | 1000 | warm-default | 101.24 | 96.55 | 8,652 | 1,587,894 | 1,428,878 | 3 |
| inferred | 1000 | warm-single | 107.17 | 101.62 | 8,871 | 1,587,639 | 1,428,878 | 3 |
<!-- END cells -->

Spread of the repeats:

<!-- BEGIN spread -->
| variant | tables | config | wall s of each run | peak MB, lowest to highest |
| --- | --- | --- | --- | --- |
| generated | 500 | cold-default | 2.43 2.72 2.53 2.42 2.65 2.56 2.60 | 352 to 379 |
| generated | 500 | cold-single | 2.95 3.12 2.75 3.05 3.16 2.80 3.07 | 327 to 366 |
| generated | 500 | warm-default | 2.16 2.30 2.10 2.07 2.24 1.96 2.07 | 199 to 205 |
| generated | 500 | warm-single | 2.02 2.05 2.37 2.45 2.32 2.25 2.03 | 200 to 207 |
| generated | 1000 | cold-default | 4.77 4.86 4.98 4.95 5.07 4.43 4.66 | 659 to 704 |
| generated | 1000 | cold-single | 6.43 6.52 6.48 6.39 6.02 6.09 5.89 | 628 to 679 |
| generated | 1000 | warm-default | 4.16 4.49 4.89 4.41 4.01 4.01 4.32 | 356 to 367 |
| generated | 1000 | warm-single | 4.50 4.51 4.60 4.25 4.00 4.37 4.31 | 353 to 393 |
| inferred | 500 | cold-default | 30.93 31.31 28.30 28.68 29.89 30.00 30.04 | 3,199 to 3,634 |
| inferred | 500 | cold-single | 33.17 30.42 33.23 30.77 30.12 32.53 31.21 | 3,231 to 3,340 |
| inferred | 500 | warm-default | 28.87 28.78 29.89 30.30 30.19 31.02 30.48 | 3,140 to 3,568 |
| inferred | 500 | warm-single | 30.05 28.12 28.07 31.30 30.64 29.49 29.56 | 3,120 to 3,532 |
| inferred | 1000 | cold-default | 97.31 101.36 98.15 | 8,625 to 8,994 |
| inferred | 1000 | cold-single | 100.96 106.18 102.31 | 8,364 to 8,425 |
| inferred | 1000 | warm-default | 101.24 104.14 101.08 | 8,319 to 8,652 |
| inferred | 1000 | warm-single | 102.39 107.17 111.86 | 8,070 to 8,871 |
<!-- END spread -->

`inferred` at 1000 tables: three repeats (first run over 60 s), each with 11 diagnostics; the numbers are of a program the compiler rejects and gate nothing.

### Largest single expression (trace)

<!-- BEGIN expression -->
| variant | tables | largest checkExpression per trace run, ms | median ms (gate) | largest self time, ms (reported) | largest call site | events in the trace (first run) |
| --- | --- | --- | --- | --- | --- | --- |
| generated | 500 | 374.1, 356.3, 379.3 | 374.1 | 374.0 | 04 (374.1 ms) | checkExpression 129, checkVariableDeclaration 26, structuredTypeRelatedTo 311 |
| generated | 1000 | 828.8, 800.3, 753.6 | 800.3 | 828.5 | 04 (828.8 ms) | checkExpression 163, checkVariableDeclaration 26, structuredTypeRelatedTo 581 |
| inferred | 500 | 8570.1, 8435.4, 8347.7 | 8435.4 | 3029.3 | 15 (8570.1 ms) | checkVariableDeclaration 17, checkExpression 91, structuredTypeRelatedTo 5027 |
| inferred | 1000 | not measured (cell did not finish) | - | - | - | - |
<!-- END expression -->

The trace has one `checkExpression` event per expression above the tracer's own threshold; the outermost expression of a call chain contains the inner ones. The self time (duration minus nested `checkExpression` events) is almost the whole duration for the generated variant, so its largest expression is not a chain of cheap calls. For inferred at 500 tables the largest self time of any expression is 3,029 ms, inside chains of up to 8,570 ms.

### Where the time goes

<!-- BEGIN files -->
| variant | tables | common.ts | schema.ts | layer.ts | builders.ts | calls.ts | structuredTypeRelatedTo, summed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| generated | 500 | 1 | 432 | 663 | 248 | 2,558 | 4,209 |
| generated | 1000 | 1 | 967 | 1,652 | 540 | 5,739 | 13,060 |
| inferred | 500 | 0 | 131 | 1,226 | 198 | 36,805 | 63,461 |

Milliseconds of `checkSourceFile` per file in the first trace run (a file is checked by one checker; the checkers run in parallel); the last column sums the `structuredTypeRelatedTo` events, which nest inside the others.
<!-- END files -->

<!-- BEGIN groups -->
| variant | tables | select, one table (01-10, 21, 22) | select with joins (11-20, 23-25) | insert (26-33) | update (34-38) | generic helpers (39, 40) |
| --- | --- | --- | --- | --- | --- | --- |
| generated | 500 | 1,037 | 1,138 | 14 | 302 | 0 |
| generated | 1000 | 2,562 | 2,360 | 39 | 623 | 0 |
| inferred | 500 | 2 | 36,747 | 2 | 1 | 0 |

Milliseconds, each call site counted by its largest `checkExpression` event, summed per group (first trace run).
<!-- END groups -->

<!-- BEGIN families -->
| variant | tables | types per checker (first trace run) | largest type families (count) |
| --- | --- | --- | --- |
| generated | 500 | 20,923 + 21,795 + 19,688 + 161,442 | (Intersection) 127,247; (StringLiteral) 50,036; (IndexedAccess) 25,363; (Union) 8,258; Extract (lib.es5.d.ts:1623) 5,660; Exclude (lib.es5.d.ts:1618) 1,004 |
| generated | 1000 | 41,830 + 43,895 + 39,062 + 314,235 | (Intersection) 252,622; (StringLiteral) 100,288; (IndexedAccess) 51,259; (Union) 15,293; Extract (lib.es5.d.ts:1623) 7,276; Exclude (lib.es5.d.ts:1618) 2,004 |
| inferred | 500 | 4,691 + 24,968 + 13,388 + 717,939 | (Intersection) 519,938; (IndexedAccess) 87,165; (Object) 56,179; (Conditional) 45,648; (TemplateLiteral) 10,363; (StringLiteral) 8,627 |
<!-- END families -->

The twelve largest `structuredTypeRelatedTo` events of one traced run, grouped by the two types they relate (ids looked up in `types_N.json`; tracing overhead included; `results/dominators-*.json`):

**Generated, 500 tables**

<!-- BEGIN dom-generated-500 -->
| source type | target type | of the 12 largest events | ms together |
| --- | --- | --- | --- |
| `NonNullable<ColValue<C>>` | `Ordered` | 9 | 1007 |
| `QCols[C] & ColValue<C> & {}` | `Ordered` | 3 | 347 |
<!-- END dom-generated-500 -->

**Inferred, 500 tables**

<!-- BEGIN dom-inferred-500 -->
| source type | target type | of the 12 largest events | ms together |
| --- | --- | --- | --- |
| `JoinTargets<TableOf<L>> & J` | `TableName` | 7 | 7050 |
| `(Inbound<TableName & TableOf<L>> \| FkTargets<TableName & TableOf<L>>) & JoinTargets<TableOf<L>>` | `TableName` | 5 | 5121 |
<!-- END dom-inferred-500 -->

Ablation (supplementary, one traced run each, 500 tables): the operator-value checks of `where()` removed from the shared builders. The tests fail on exactly the negatives those checks guard.

<!-- BEGIN ablation -->
| variant | ablation | largest checkExpression, ms (one traced run) | largest call sites | tests diagnostics | unused negatives |
| --- | --- | --- | --- | --- | --- |
| generated | control | 340.2 | 15 340.2, 04 256, 05 199.4 | 0 | 0 |
| generated | no-ordered-check | 314.2 | 15 314.2, 14 152.4, 13 108.8 | 1 | 1 |
| generated | no-ordered-no-like-check | 332.9 | 15 332.9, 14 119.7, 12 84.2 | 2 | 2 |
| inferred | control | 9429.2 | 15 9429.2, 20 4076.2, 13 4006.5 | 0 | 0 |
| inferred | no-ordered-check | 8224.7 | 15 8224.7, 25 3811.6, 20 3722.1 | 1 | 1 |
| inferred | no-ordered-no-like-check | 7966.3 | 15 7966.3, 20 3902.6, 25 3667.8 | 2 | 2 |
<!-- END ablation -->

### Collapse check and planted faults

Both variants, 500 tables, `tests.ts` with the faults applied to the program text (`scripts/plants.ts`): six faults that let `any` or an unchecked string into the API (`rows-any`, `where-value-any`, `where-returns-any`, `insert-any`, `update-any`, `join-any-table`), two that are wrong without being `any` (`leftjoin-not-null`, `nullable-dropped`), three generator faults (`json-any`, `wide-tail-any`, `tail-table-any`). "First failing test" is the first diagnostic in `tests.ts`: an assertion by number, or a negative by its comment.

<!-- BEGIN plants -->
Unplanted control: generated passes, inferred passes.

| fault | variant | result | first failing test | assertions failed | negatives unused | other diagnostics | check s |
| --- | --- | --- | --- | --- | --- | --- | --- |
| rows-any | generated | caught | assert 01 (TS2344) | 24 | 0 | 0 | 2.64 |
| where-value-any | generated | caught | negative: where value of the wrong type (TS2578) | 0 | 7 | 0 | 1.24 |
| where-returns-any | generated | caught | assert 04 (TS2344) | 11 | 0 | 0 | 2.00 |
| insert-any | generated | caught | negative: insert without a required column (TS2578) | 0 | 4 | 0 | 2.53 |
| update-any | generated | caught | negative: update with an unknown column (TS2578) | 0 | 2 | 0 | 2.67 |
| join-any-table | generated | caught | negative: join of a table with no foreign key to the scope (TS2578) | 0 | 3 | 0 | 2.14 |
| leftjoin-not-null | generated | caught | assert 16 (TS2344) | 3 | 0 | 0 | 2.53 |
| nullable-dropped | generated | caught | assert 01 (TS2344) | 8 | 0 | 0 | 2.58 |
| json-any | generated | caught | assert 19 (TS2344) | 5 | 0 | 0 | 1.49 |
| wide-tail-any | generated | caught | assert 21 (TS2344) | 2 | 0 | 0 | 1.38 |
| tail-table-any | generated | caught | assert 25 (TS2344) | 2 | 0 | 0 | 1.41 |
| rows-any | inferred | caught | assert 01 (TS2344) | 24 | 0 | 0 | 34.82 |
| where-value-any | inferred | caught | negative: where value of the wrong type (TS2578) | 0 | 7 | 0 | 32.71 |
| where-returns-any | inferred | caught | assert 04 (TS2344) | 11 | 0 | 0 | 34.22 |
| insert-any | inferred | caught | negative: insert without a required column (TS2578) | 0 | 4 | 0 | 34.52 |
| update-any | inferred | caught | negative: update with an unknown column (TS2578) | 0 | 2 | 0 | 34.44 |
| join-any-table | inferred | caught | negative: join of a table with no foreign key to the scope (TS2578) | 0 | 3 | 0 | 6.17 |
| leftjoin-not-null | inferred | caught | assert 16 (TS2344) | 3 | 0 | 0 | 34.30 |
| nullable-dropped | inferred | caught | assert 01 (TS2344) | 8 | 0 | 0 | 33.45 |
| json-any | inferred | caught | assert 19 (TS2344) | 5 | 0 | 0 | 33.92 |
| wide-tail-any | inferred | caught | assert 21 (TS2344) | 2 | 0 | 0 | 33.39 |
| tail-table-any | inferred | caught | assert 25 (TS2344) | 2 | 0 | 0 | 33.01 |

Instrument demonstration, not a fault of the API: with the assertions weakened to mutual assignability, the `json-any` fault on the generated variant is **not caught** (0 diagnostics).
<!-- END plants -->

### Supplementary rows (not gating)

Size sweep, cold-default, 3 repeats, the call sites whose tables exist at that size (at 100 and 250 tables sites that need tables 120, 250 and 499 are left out). The 1000-table row is the cell above.

<!-- BEGIN supp-sweep -->
| variant | tables | call sites | runs | wall s (median) | peak MB | Types | Instantiations | diagnostics | first diagnostic |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| generated | 100 | 35 | 3 | 0.45 | 100 | 47,410 | 31,690 | 0 |  |
| inferred | 100 | 35 | 3 | 2.16 | 351 | 106,699 | 228,193 | 0 |  |
| generated | 250 | 36 | 3 | 1.05 | 192 | 105,579 | 49,666 | 0 |  |
| inferred | 250 | 36 | 3 | 8.62 | 1,182 | 296,647 | 468,769 | 0 |  |
| generated | 750 | 40 | 3 | 3.42 | 528 | 330,366 | 90,331 | 0 |  |
| inferred | 750 | 40 | 3 | 65.44 | 5,732 | 1,232,429 | 1,300,682 | 1 | calls.ts(61,26): error TS2859: Excessive complexity comparing types 'J' and 'TableName'. |
| generated | 2000 | 40 | 3 | 10.93 | 1,367 | 874,614 | 138,986 | 0 |  |
| inferred | 2000 | 40 | 1 | killed at the memory cap | - | - | - | - |  |
<!-- END supp-sweep -->

The first natural formulation of the inferred layer (`api/layer-inferred-naive.ts`), 3 repeats where it finished:

<!-- BEGIN supp-naive -->
| variant | tables | call sites | runs | wall s (median) | peak MB | Types | Instantiations | diagnostics | first diagnostic |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| inferred-naive | 100 | 35 | 1 | killed at the memory cap | - | - | - | - |  |
| inferred-naive | 200 | 36 | 1 | killed at the memory cap | - | - | - | - |  |
| inferred-naive | 300 | 38 | 1 | killed at the memory cap | - | - | - | - |  |
| inferred-naive | 400 | 38 | 3 | 135.11 | 2,216 | 5,537,473 | 84,492,951 | 21 | calls.ts(33,26): error TS2589: Type instantiation is excessively deep and possibly infinite. |
| inferred-naive | 500 | 40 | 1 | timed out | - | - | - | - |  |
<!-- END supp-naive -->

A key-remapped inverse of the foreign keys (`api/layer-inferred-remap.ts`):

<!-- BEGIN supp-remap -->
| variant | tables | call sites | runs | wall s (median) | peak MB | Types | Instantiations | diagnostics | first diagnostic |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| inferred-remap | 100 | 35 | 3 | 71.71 | 336 | 100,139 | 7,562,057 | 0 |  |
| inferred-remap | 200 | 36 | 1 | timed out | - | - | - | - |  |
| inferred-remap | 300 | 38 | 1 | timed out | - | - | - | - |  |
<!-- END supp-remap -->

The newest pre-release compiler (`7.1.0-beta`, npm `beta`; a pre-release is not a release and gates nothing), installed outside the repo under `work/ts-beta`:

<!-- BEGIN supp-beta -->
Compiler: Version 7.1.0-beta.

| variant | tables | call sites | runs | wall s (median) | peak MB | Types | Instantiations | diagnostics | first diagnostic |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| generated | 500 | 40 | 3 | 3.35 | 270 | 223,402 | 74,489 | 0 |  |
| inferred | 500 | 40 | 3 | 29.28 | 2,854 | 761,095 | 939,402 | 0 |  |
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

`run-all.sh` runs the toy, the calibration, the four cells, the planted faults, the rule, and the supplementary rows, one at a time. The inferred 1000-table cell reaches 9 to 11 GB; a machine with less than 16 GB will kill it, which the rule counts as over budget. A single program can be built and checked by hand with `bun scripts/dev.ts <inferred|generated> <size>` (development helper, not a recorded run).

## Files

- `rules.json`: the frozen rule. `results/verdict.json`: its verdict and the 500-table reading.
- `api/`: `builders.ts`, the two layers, and the two supplementary inferred layers. `fixtures/`: `common.ts`, `calls.ts`, `tests.ts`.
- `scripts/`: `model.ts`, `gen-schema.ts`, `lib.ts`, `run-cell.ts`, `run-plants.ts`, `plants.ts`, `run-supp.ts`, `ablate.ts`, `dominators.ts`, `analyze-trace.ts`, `apply-rules.ts`, `toy.ts`, `calibrate.ts`, `record-compiler.ts`, `report.ts`, `run-all.sh`, `dev.ts`, `dev-bisect.ts`.
- `results/`: `cells/*.json` (one per variant and size), `trace/*.json` (condensed trace of the first run), `plants.json`, `toy.json`, `calibration.json`, `compiler.json`, `supp-*.json`, `ablation.json`, `dominators-*.json`, `tables.md`.
- `work/` (gitignored): generated programs, raw traces, the beta compiler, logs.

## Not verified here

- **Other compilers.** TypeScript 6.x (the JavaScript compiler) and anything under Node-hosted `tsc`; the language service (editor completion, hover and error latency on these types), which is what users feel first; `tsc -b` with project references; `isolatedDeclarations`, declaration emit and the cost of consuming the generated `.d.ts` from a published package.
- **Other formulations.** One API surface and one formulation per variant (three for inferred, two of them supplementary). The tuple-wrapped join test is not known to be the best possible; the `where` operator check dominates the generated variant, and a different formulation may remove it (the ablation only removes the check, and the join chain stays over 100 ms).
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
| Is the generated variant within budget at 500 tables? | Time 2.56 s, memory 379 MB, ratio to 1000 tables 1.90x to 2.10x: yes. The largest expression is 374 ms (800 ms at 1000): no. Without the operator checks it is still 314 to 333 ms (ablation, one run). | Whether the 100 ms budget is meant per chain or per call (a 4-join chain is one expression); whether any formulation of the shared builders gets under it. |
| What would generated types replace? | The descriptor computation of row, insert, update, qualified columns, column value, join targets and legal ON pairs: in the inferred variant these are where the 30 s and 3.6 GB are (joins, 36.7 s of 36.8 s of per-site time). | Whether the join check could be made cheap while still inferred. |
| What would generated types not replace? | The shared builders: the `where` operator check (`Ordered`, `string`) is what the generated variant's largest relations are, about half of its check time, and it grows with the schema; the 4-join chain stays over 300 ms without it. | A formulation of the operators as generated per-column metadata was not tried. |
| Does the roadmap rule apply? | Under the frozen rule the outcome is invalid, because the rule has no case for a compiler-rejected cell. Under the 500-table reading both variants are over budget, which the roadmap rule does not cover. | What the planner wants in those cases: a rule amendment is for an ADR. |
| Does the evidence cover a table count for "large schemas"? | The sweep: generated 0.45 s at 100 tables, 1.05 s at 250, 2.56 s at 500, 3.4 s at 750, 4.9 s at 1000 and 10.9 s at 2000; inferred 2.2 s at 100, 8.6 s at 250 (inside 10 s), 30 s at 500. For this API and schema family the planner's 10 s is crossed between 250 and 500 tables. | Other schema shapes. |
