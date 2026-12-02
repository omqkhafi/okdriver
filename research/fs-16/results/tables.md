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

<!-- BEGIN expression -->
| variant | tables | largest checkExpression per trace run, ms | median ms (gate) | largest self time, ms (reported) | largest call site | events in the trace (first run) |
| --- | --- | --- | --- | --- | --- | --- |
| generated | 500 | 374.1, 356.3, 379.3 | 374.1 | 374.0 | 04 (374.1 ms) | checkExpression 129, checkVariableDeclaration 26, structuredTypeRelatedTo 311 |
| generated | 1000 | 828.8, 800.3, 753.6 | 800.3 | 828.5 | 04 (828.8 ms) | checkExpression 163, checkVariableDeclaration 26, structuredTypeRelatedTo 581 |
| inferred | 500 | 8570.1, 8435.4, 8347.7 | 8435.4 | 3029.3 | 15 (8570.1 ms) | checkVariableDeclaration 17, checkExpression 91, structuredTypeRelatedTo 5027 |
| inferred | 1000 | not measured (cell did not finish) | - | - | - | - |
<!-- END expression -->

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

<!-- BEGIN supp-naive -->
| variant | tables | call sites | runs | wall s (median) | peak MB | Types | Instantiations | diagnostics | first diagnostic |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| inferred-naive | 100 | 35 | 1 | killed at the memory cap | - | - | - | - |  |
| inferred-naive | 200 | 36 | 1 | killed at the memory cap | - | - | - | - |  |
| inferred-naive | 300 | 38 | 1 | killed at the memory cap | - | - | - | - |  |
| inferred-naive | 400 | 38 | 3 | 135.11 | 2,216 | 5,537,473 | 84,492,951 | 21 | calls.ts(33,26): error TS2589: Type instantiation is excessively deep and possibly infinite. |
| inferred-naive | 500 | 40 | 1 | timed out | - | - | - | - |  |
<!-- END supp-naive -->

<!-- BEGIN supp-remap -->
| variant | tables | call sites | runs | wall s (median) | peak MB | Types | Instantiations | diagnostics | first diagnostic |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| inferred-remap | 100 | 35 | 3 | 71.71 | 336 | 100,139 | 7,562,057 | 0 |  |
| inferred-remap | 200 | 36 | 1 | timed out | - | - | - | - |  |
| inferred-remap | 300 | 38 | 1 | timed out | - | - | - | - |  |
<!-- END supp-remap -->

<!-- BEGIN supp-beta -->
Compiler: Version 7.1.0-beta.

| variant | tables | call sites | runs | wall s (median) | peak MB | Types | Instantiations | diagnostics | first diagnostic |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| generated | 500 | 40 | 3 | 3.35 | 270 | 223,402 | 74,489 | 0 |  |
| inferred | 500 | 40 | 3 | 29.28 | 2,854 | 761,095 | 939,402 | 0 |  |
<!-- END supp-beta -->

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

<!-- BEGIN dom-generated-500 -->
| source type | target type | of the 12 largest events | ms together |
| --- | --- | --- | --- |
| `NonNullable<ColValue<C>>` | `Ordered` | 9 | 1007 |
| `QCols[C] & ColValue<C> & {}` | `Ordered` | 3 | 347 |
<!-- END dom-generated-500 -->

<!-- BEGIN dom-inferred-500 -->
| source type | target type | of the 12 largest events | ms together |
| --- | --- | --- | --- |
| `JoinTargets<TableOf<L>> & J` | `TableName` | 7 | 7050 |
| `(Inbound<TableName & TableOf<L>> \| FkTargets<TableName & TableOf<L>>) & JoinTargets<TableOf<L>>` | `TableName` | 5 | 5121 |
<!-- END dom-inferred-500 -->

<!-- BEGIN facts -->
| variant | tables | columns | foreign keys | schema.ts bytes | cell finished | collapse check | tests program check s |
| --- | --- | --- | --- | --- | --- | --- | --- |
| generated | 500 | 6,287 | 1,211 | 2,533,121 | yes | pass | 2.72 |
| generated | 1000 | 12,761 | 2,473 | 5,434,257 | yes | pass | 5.79 |
| inferred | 500 | 6,287 | 1,211 | 296,477 | yes | pass | 38.55 |
| inferred | 1000 | 12,761 | 2,473 | 609,672 | yes | did not finish | - |
<!-- END facts -->
