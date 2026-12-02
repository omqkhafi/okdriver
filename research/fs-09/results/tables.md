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

<!-- table:gate -->
| runtime | cells | candidates | equal to the server and timed | values checked | values wrong | mutated inputs compared with the interpreter | differ | crafted cases | crafted failed | plan vs server OIDs refused |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Node 24 | 15 | 90 | 90 | 58752 | 0 | 1080 | 0 | 40 | 0 | 0 |
| Bun 1.4.5 | 15 | 90 | 90 | 58752 | 0 | 1080 | 0 | 40 | 0 | 0 |
| workerd | 15 | 90 | 90 | 58752 | 0 | 1080 | 0 | 20 | 0 | 0 |
<!-- /table:gate -->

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

<!-- table:backend-losses -->
| runtime | strategy | unit | beaten by |
| --- | --- | --- | --- |
<!-- /table:backend-losses -->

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

<!-- table:backend-ratio -->
| runtime | interp / jit | interp / aot | jit / aot |
| --- | --- | --- | --- |
| Node 24 | 1.31 (1.03 to 4.21) | 1.30 (0.99 to 4.10) | 1.00 (0.87 to 1.07) |
| Bun 1.4.5 | 1.25 (0.91 to 6.02) | 1.26 (1.01 to 5.85) | 1.00 (0.78 to 1.19) |
| workerd | 1.19 (1.02 to 4.98) | 1.21 (1.04 to 5.01) | 1.00 (0.93 to 1.46) |
<!-- /table:backend-ratio -->

<!-- table:noise -->
| runtime | candidates | null gap median | null gap p95 | null gap max | main vs repeat shift of a median: median | p95 | max |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Node 24 | 90 | 3% | 12% | 16% | 7% | 36% | 41% |
| Bun 1.4.5 | 90 | 5% | 23% | 32% | 12% | 41% | 78% |
| workerd | 90 | 2% | 18% | 34% | 5% | 25% | 39% |
<!-- /table:noise -->

<!-- table:timer-ratio -->
| runtime | in-runtime time over driver wall time: median | lowest |
| --- | --- | --- |
| Node 24 | 0.96 | 0.87 |
| Bun 1.4.5 | 0.97 | 0.93 |
| workerd | 0.96 | 0.92 |
<!-- /table:timer-ratio -->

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

