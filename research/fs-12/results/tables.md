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

<!-- table:equality -->
| runtime | cells | cases compared (sum over cells) | candidate x cell pairs | equal, timed | unequal, not timed | unavailable | refused on this input | reference vs independent expectation | planted pairs (never timed) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Node 22 | 38 | 747 | 167 | 165 | 0 | 0 | 2 | 66 checked, 0 failed | 6 |
| Node 24 | 38 | 747 | 167 | 165 | 0 | 0 | 2 | 66 checked, 0 failed | 6 |
| Node 26 | 38 | 747 | 167 | 165 | 0 | 0 | 2 | 66 checked, 0 failed | 6 |
| Bun 1.4.5 | 38 | 747 | 167 | 165 | 0 | 0 | 2 | 66 checked, 0 failed | 6 |
| workerd | 38 | 747 | 167 | 157 | 0 | 8 | 2 | 66 checked, 0 failed | 6 |
<!-- /table:equality -->

<!-- table:not-timed -->
| runtime | cell | candidate | status | detail |
| --- | --- | --- | --- | --- |
| Node 22 | W3-parse-l | number-only | refused | equal on every case; refuses this cell input: unsafe |
| Node 22 | W3-bytes-l | number-only | refused | equal on every case; refuses this cell input: unsafe |
| Node 24 | W3-parse-l | number-only | refused | equal on every case; refuses this cell input: unsafe |
| Node 24 | W3-bytes-l | number-only | refused | equal on every case; refuses this cell input: unsafe |
| Node 26 | W3-parse-l | number-only | refused | equal on every case; refuses this cell input: unsafe |
| Node 26 | W3-bytes-l | number-only | refused | equal on every case; refuses this cell input: unsafe |
| Bun 1.4.5 | W3-parse-l | number-only | refused | equal on every case; refuses this cell input: unsafe |
| Bun 1.4.5 | W3-bytes-l | number-only | refused | equal on every case; refuses this cell input: unsafe |
| workerd | W1-n10-m4 | js-gen | unavailable | Function is refused on this runtime |
| workerd | W1-n10-m8 | js-gen | unavailable | Function is refused on this runtime |
| workerd | W1-n1000-m4 | js-gen | unavailable | Function is refused on this runtime |
| workerd | W1-n1000-m8 | js-gen | unavailable | Function is refused on this runtime |
| workerd | W1-n20000-m4 | js-gen | unavailable | Function is refused on this runtime |
| workerd | W1-n20000-m8 | js-gen | unavailable | Function is refused on this runtime |
| workerd | W3-parse-l | number-only | refused | equal on every case; refuses this cell input: unsafe |
| workerd | W3-bytes-l | number-only | refused | equal on every case; refuses this cell input: unsafe |
| workerd | W4-m4 | generated | unavailable | Function is refused on this runtime |
| workerd | W4-m8 | generated | unavailable | Function is refused on this runtime |
<!-- /table:not-timed -->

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

<!-- table:w1-gain-range -->
| runtime | gain of the best accelerator over the best JS, six cells, main run | repeat run |
| --- | --- | --- |
| Node 22 | 10.9% to 35.7%, median 22.8% | 6.2% to 40.3%, median 24.7% |
| Node 24 | -21.7% to 59.8%, median 29.4% | 13.8% to 42.7%, median 24.5% |
| Node 26 | 1.5% to 31.5%, median 16.6% | -10.8% to 25.1%, median 20.8% |
| Bun 1.4.5 | -10.1% to 17.4%, median 6.1% | -8.3% to 16.8%, median 7.0% |
| workerd | 9.5% to 20.5%, median 13.4% | -15.0% to 31.9%, median 8.0% |
<!-- /table:w1-gain-range -->

<!-- table:w1-repeat-spread -->
| difference in gain between the main run and the repeat, same cell and runtime | value |
| --- | --- |
| median | 7.3% |
| 95th percentile | 30.5% |
| largest | 35.5% |
| pairs | 30 |
<!-- /table:w1-repeat-spread -->

<!-- table:w1-repeat -->
| cell | runtime | main run: best JS / best accelerator | gain | qualifies | repeat run: best JS / best accelerator | gain | qualifies |
| --- | --- | --- | --- | --- | --- | --- | --- |
| W1-n10-m4 | Node 22 | js-lit / wasm-lit | 24.1% | no | js-lit / wasm-lit | 20.9% | no |
| W1-n10-m4 | Node 24 | js-lit / wasm-lit | 22.4% | no | js-lit / wasm-lit | 23.5% | no |
| W1-n10-m4 | Node 26 | js-lit / wasm-lit | 21.7% | no | js-lit / wasm-lit | 23.8% | no |
| W1-n10-m4 | Bun 1.4.5 | js-lit / wasm-lit | -10.1% | no | js-lit / wasm-lit | -8.3% | no |
| W1-n10-m4 | workerd | js-lit / wasm-lit | 20.5% | no | js-lit / wasm-lit | 5.9% | no |
| W1-n10-m8 | Node 22 | js-lit / wasm-lit | 35.7% | yes | js-lit / wasm-lit | 31.7% | yes |
| W1-n10-m8 | Node 24 | js-ref / wasm-lit | 59.8% | no | js-lit / wasm-lit | 31.4% | no |
| W1-n10-m8 | Node 26 | js-lit / wasm-lit | 31.5% | yes | js-lit / wasm-lit | 17.5% | no |
| W1-n10-m8 | Bun 1.4.5 | js-gen / wasm | 1.9% | no | js-lit / wasm-lit | 4.0% | no |
| W1-n10-m8 | workerd | js-lit / wasm-lit | 14.2% | no | js-lit / wasm-lit | 31.9% | no |
| W1-n1000-m4 | Node 22 | js-gen / wasm | 21.4% | no | js-lit / wasm-lit | 40.3% | yes |
| W1-n1000-m4 | Node 24 | js-gen / wasm-lit | 36.5% | no | js-gen / wasm-lit | 42.7% | no |
| W1-n1000-m4 | Node 26 | js-lit / wasm-lit | 16.4% | no | js-gen / wasm-lit | 20.3% | no |
| W1-n1000-m4 | Bun 1.4.5 | js-gen / wasm-lit | 17.4% | no | js-gen / wasm-lit | 16.8% | no |
| W1-n1000-m4 | workerd | js-lit / wasm-lit | 9.5% | no | js-lit / wasm-lit | 18.7% | no |
| W1-n1000-m8 | Node 22 | js-lit / wasm-lit | 33.1% | yes | js-lit / wasm-lit | 28.6% | no |
| W1-n1000-m8 | Node 24 | js-gen / wasm-lit | 43.5% | yes | js-lit / wasm-lit | 25.4% | no |
| W1-n1000-m8 | Node 26 | js-gen / wasm-lit | 16.8% | no | js-lit / wasm-lit | 25.1% | no |
| W1-n1000-m8 | Bun 1.4.5 | js-lit / wasm-lit | 10.7% | no | js-lit / wasm-lit | 5.3% | no |
| W1-n1000-m8 | workerd | js-lit / wasm-lit | 11.1% | no | js-lit / wasm-lit | 10.2% | no |
| W1-n20000-m4 | Node 22 | js-lit / wasm-lit | 10.9% | no | js-gen / wasm | 7.2% | no |
| W1-n20000-m4 | Node 24 | js-gen / wasm-lit | -21.7% | no | js-lit / wasm-lit | 13.8% | no |
| W1-n20000-m4 | Node 26 | js-lit / wasm-lit | 16.0% | no | js-gen / wasm-lit | -10.8% | no |
| W1-n20000-m4 | Bun 1.4.5 | js-gen / wasm | 5.1% | no | js-lit / wasm | 8.6% | no |
| W1-n20000-m4 | workerd | js-lit / wasm | 12.5% | no | js-lit / wasm-lit | -11.6% | no |
| W1-n20000-m8 | Node 22 | js-gen / wasm-lit | 16.9% | no | js-lit / wasm-lit | 6.2% | no |
| W1-n20000-m8 | Node 24 | js-lit / wasm-lit | 8.4% | no | js-lit / wasm-lit | 22.4% | no |
| W1-n20000-m8 | Node 26 | js-lit / wasm-lit | 1.5% | no | js-gen / wasm-lit | 21.2% | no |
| W1-n20000-m8 | Bun 1.4.5 | js-gen / wasm | 7.1% | no | js-lit / wasm-lit | 12.1% | no |
| W1-n20000-m8 | workerd | js-lit / wasm | 15.5% | no | js-lit / wasm-lit | -15.0% | no |
<!-- /table:w1-repeat -->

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

<!-- table:w1-compact -->
| cell | reference | Node 22: ref → best ns/row | Node 24: ref → best ns/row | Node 26: ref → best ns/row | Bun 1.4.5: ref → best ns/row | workerd: ref → best ns/row |
| --- | --- | --- | --- | --- | --- | --- |
| W1-n10-m4 | js-ref | 505 → **wasm-lit** 281 (0.56x) | 658 → **wasm-lit** 312 (0.47x) | 695 → **wasm-lit** 384 (0.55x) | 521 → **js-lit** 373 (0.72x) ≈ wasm-lit | 747 → **wasm-lit** 359 (0.48x) |
| W1-n10-m8 | js-ref | 1587 → **wasm-lit** 542 (0.34x) | 1252 → **wasm-lit** 504 (0.40x) | 1391 → **wasm-lit** 685 (0.49x) | 1349 → **wasm** 838 (0.62x) ≈ js-gen | 1425 → **wasm-lit** 840 (0.59x) ≈ wasm |
| W1-n1000-m4 | js-ref | 771 → **wasm** 337 (0.44x) ≈ wasm-lit | 737 → **wasm-lit** 326 (0.44x) ≈ wasm | 966 → **wasm-lit** 624 (0.65x) | 726 → **wasm-lit** 405 (0.56x) | 1027 → **wasm-lit** 637 (0.62x) ≈ wasm |
| W1-n1000-m8 | js-ref | 1602 → **wasm-lit** 700 (0.44x) ≈ wasm | 1623 → **wasm-lit** 619 (0.38x) | 2032 → **wasm-lit** 1259 (0.62x) | 1573 → **wasm-lit** 927 (0.59x) ≈ wasm | 2292 → **wasm-lit** 1359 (0.59x) |
| W1-n20000-m4 | js-ref | 809 → **wasm-lit** 548 (0.68x) ≈ wasm | 979 → **js-gen** 427 (0.44x) ≈ wasm-lit | 1114 → **wasm-lit** 765 (0.69x) ≈ wasm | 726 → **wasm** 506 (0.70x) ≈ js-gen | 1283 → **wasm** 788 (0.61x) ≈ wasm-lit |
| W1-n20000-m8 | js-ref | 2131 → **wasm-lit** 1144 (0.54x) | 1793 → **wasm-lit** 1051 (0.59x) ≈ js-lit | 2070 → **wasm-lit** 1513 (0.73x) ≈ js-lit | 1295 → **wasm** 862 (0.67x) ≈ wasm-lit | 2850 → **wasm** 1500 (0.53x) ≈ js-lit |
<!-- /table:w1-compact -->

<!-- table:w1-full -->
| cell | candidate | Node 22 ns/row | Node 24 ns/row | Node 26 ns/row | Bun 1.4.5 ns/row | workerd ns/row |
| --- | --- | --- | --- | --- | --- | --- |
| W1-n10-m4 | js-ref (ref) | 505 | 658 | 695 | 521 | 747 |
| W1-n10-m4 | js-lit (js) | 370 | 402 | 490 | 373 | 452 |
| W1-n10-m4 | js-gen (js) | 426 | 425 | 525 | 420 | unavailable |
| W1-n10-m4 | wasm (accel) | 346 | 390 | 472 | 412 | 489 |
| W1-n10-m4 | wasm-lit (accel) | 281 | 312 | 384 | 411 | 359 |
| W1-n10-m4 | wasm-nocopy (report) | 278 | 307 | 371 | 370 | 376 |
| W1-n10-m8 | js-ref (ref) | 1587 | 1252 | 1391 | 1349 | 1425 |
| W1-n10-m8 | js-lit (js) | 844 | 1306 | 1000 | 873 | 979 |
| W1-n10-m8 | js-gen (js) | 889 | 1283 | 1035 | 854 | unavailable |
| W1-n10-m8 | wasm (accel) | 647 | 742 | 882 | 838 | 960 |
| W1-n10-m8 | wasm-lit (accel) | 542 | 504 | 685 | 884 | 840 |
| W1-n10-m8 | wasm-nocopy (report) | 525 | 559 | 679 | 912 | 844 |
| W1-n1000-m4 | js-ref (ref) | 771 | 737 | 966 | 726 | 1027 |
| W1-n1000-m4 | js-lit (js) | 471 | 560 | 747 | 534 | 704 |
| W1-n1000-m4 | js-gen (js) | 429 | 513 | 767 | 491 | unavailable |
| W1-n1000-m4 | wasm (accel) | 337 | 326 | 697 | 440 | 685 |
| W1-n1000-m4 | wasm-lit (accel) | 423 | 326 | 624 | 405 | 637 |
| W1-n1000-m4 | wasm-nocopy (report) | 425 | 374 | 624 | 458 | 630 |
| W1-n1000-m8 | js-ref (ref) | 1602 | 1623 | 2032 | 1573 | 2292 |
| W1-n1000-m8 | js-lit (js) | 1046 | 1240 | 1547 | 1038 | 1529 |
| W1-n1000-m8 | js-gen (js) | 1053 | 1095 | 1513 | 1042 | unavailable |
| W1-n1000-m8 | wasm (accel) | 813 | 806 | 1499 | 972 | 1515 |
| W1-n1000-m8 | wasm-lit (accel) | 700 | 619 | 1259 | 927 | 1359 |
| W1-n1000-m8 | wasm-nocopy (report) | 663 | 651 | 1273 | 886 | 1250 |
| W1-n20000-m4 | js-ref (ref) | 809 | 979 | 1114 | 726 | 1283 |
| W1-n20000-m4 | js-lit (js) | 615 | 552 | 911 | 536 | 900 |
| W1-n20000-m4 | js-gen (js) | 648 | 427 | 956 | 533 | unavailable |
| W1-n20000-m4 | wasm (accel) | 577 | 572 | 841 | 506 | 788 |
| W1-n20000-m4 | wasm-lit (accel) | 548 | 519 | 765 | 576 | 833 |
| W1-n20000-m4 | wasm-nocopy (report) | 547 | 513 | 771 | 460 | 813 |
| W1-n20000-m8 | js-ref (ref) | 2131 | 1793 | 2070 | 1295 | 2850 |
| W1-n20000-m8 | js-lit (js) | 1511 | 1147 | 1536 | 988 | 1775 |
| W1-n20000-m8 | js-gen (js) | 1376 | 1234 | 1795 | 928 | unavailable |
| W1-n20000-m8 | wasm (accel) | 1442 | 1197 | 1931 | 862 | 1500 |
| W1-n20000-m8 | wasm-lit (accel) | 1144 | 1051 | 1513 | 871 | 2025 |
| W1-n20000-m8 | wasm-nocopy (report) | 1158 | 903 | 1725 | 1019 | 1850 |
<!-- /table:w1-full -->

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

<!-- table:w2-full -->
| cell | candidate | Node 22 ns/string | Node 24 ns/string | Node 26 ns/string | Bun 1.4.5 ns/string | workerd ns/string |
| --- | --- | --- | --- | --- | --- | --- |
| W2-s4 | textdecoder-shared (ref) | 61.9 | 127 | 138 | 102 | 180 |
| W2-s4 | textdecoder-new (js) | 102 | 182 | 185 | 198 | 806 |
| W2-s4 | ascii-concat (js) | 37.4 | 40.6 | 42.7 | 47.6 | 46.1 |
| W2-s4 | ascii-apply (js) | 78.9 | 99.7 | 91.0 | 162 | 96.0 |
| W2-s4 | ascii-array (js) | 47.9 | 46.4 | 44.8 | 88.9 | 39.8 |
| W2-s4 | td-latin1-checked (js) | 71.8 | 193 | 197 | 107 | 220 |
| W2-s4 | buffer-utf8 (js) | 29.1 | 54.3 | 61.2 | 52.7 | 90.8 |
| W2-s4 | buffer-latin1-checked (js) | 47.1 | 56.1 | 59.8 | 45.1 | 87.9 |
| W2-s8 | textdecoder-shared (ref) | 61.5 | 129 | 140 | 102 | 199 |
| W2-s8 | textdecoder-new (js) | 96.2 | 216 | 189 | 187 | 938 |
| W2-s8 | ascii-concat (js) | 86.6 | 89.1 | 86.0 | 92.1 | 112 |
| W2-s8 | ascii-apply (js) | 95.1 | 110 | 108 | 165 | 103 |
| W2-s8 | ascii-array (js) | 59.8 | 64.3 | 56.8 | 118 | 62.1 |
| W2-s8 | td-latin1-checked (js) | 79.9 | 180 | 193 | 101 | 237 |
| W2-s8 | buffer-utf8 (js) | 29.1 | 54.8 | 58.4 | 63.6 | 94.9 |
| W2-s8 | buffer-latin1-checked (js) | 46.9 | 56.1 | 63.1 | 43.3 | 98.0 |
| W2-s16 | textdecoder-shared (ref) | 64.2 | 120 | 127 | 98.4 | 179 |
| W2-s16 | textdecoder-new (js) | 103 | 189 | 195 | 197 | 849 |
| W2-s16 | ascii-concat (js) | 199 | 157 | 153 | 191 | 236 |
| W2-s16 | ascii-apply (js) | 129 | 134 | 145 | 245 | 127 |
| W2-s16 | ascii-array (js) | 87.2 | 86.3 | 82.6 | 188 | 76.7 |
| W2-s16 | td-latin1-checked (js) | 94.1 | 194 | 200 | 117 | 228 |
| W2-s16 | buffer-utf8 (js) | 30.2 | 56.7 | 61.6 | 63.7 | 96.9 |
| W2-s16 | buffer-latin1-checked (js) | 53.9 | 64.3 | 69.7 | 62.5 | 95.5 |
| W2-s32 | textdecoder-shared (ref) | 64.7 | 124 | 123 | 120 | 179 |
| W2-s32 | textdecoder-new (js) | 102 | 205 | 194 | 218 | 801 |
| W2-s32 | ascii-concat (js) | 386 | 306 | 346 | 319 | 356 |
| W2-s32 | ascii-apply (js) | 235 | 219 | 238 | 284 | 222 |
| W2-s32 | ascii-array (js) | 199 | 175 | 159 | 292 | 134 |
| W2-s32 | td-latin1-checked (js) | 157 | 209 | 217 | 157 | 235 |
| W2-s32 | buffer-utf8 (js) | 33.4 | 59.0 | 65.4 | 65.5 | 98.4 |
| W2-s32 | buffer-latin1-checked (js) | 90.0 | 81.2 | 82.7 | 73.2 | 105 |
| W2-s16-na | textdecoder-shared (ref) | 85.5 | 162 | 172 | 147 | 233 |
| W2-s16-na | textdecoder-new (js) | 153 | 236 | 242 | 253 | 908 |
| W2-s16-na | ascii-concat (js) | 204 | 195 | 185 | 186 | 278 |
| W2-s16-na | ascii-apply (js) | 142 | 196 | 176 | 234 | 204 |
| W2-s16-na | ascii-array (js) | 139 | 144 | 137 | 216 | 159 |
| W2-s16-na | td-latin1-checked (js) | 130 | 218 | 216 | 174 | 256 |
| W2-s16-na | buffer-utf8 (js) | 45.4 | 95.0 | 94.3 | 103 | 143 |
| W2-s16-na | buffer-latin1-checked (js) | 63.7 | 104 | 95.0 | 99.3 | 144 |
| W2-l1k | textdecoder-shared (ref) | 212 | 304 | 231 | 422 | 366 |
| W2-l1k | textdecoder-new (js) | 241 | 363 | 292 | 523 | 1187 |
| W2-l1k | ascii-concat (js) | 11620 | 11080 | 9746 | 9669 | 9980 |
| W2-l1k | ascii-apply (js) | 4869 | 4414 | 4386 | 3551 | 4580 |
| W2-l1k | ascii-array (js) | 4812 | 4120 | 4018 | 9894 | 3411 |
| W2-l1k | td-latin1-checked (js) | 1886 | 1021 | 972 | 1073 | 1201 |
| W2-l1k | buffer-utf8 (js) | 209 | 295 | 256 | 433 | 383 |
| W2-l1k | buffer-latin1-checked (js) | 1105 | 867 | 789 | 753 | 856 |
| W2-l4k | textdecoder-shared (ref) | 776 | 872 | 460 | 1116 | 846 |
| W2-l4k | textdecoder-new (js) | 845 | 948 | 535 | 1211 | 1881 |
| W2-l4k | ascii-concat (js) | 119100 | 61220 | 44690 | 36470 | 63860 |
| W2-l4k | ascii-apply (js) | 22870 | 22600 | 25910 | 13640 | 20930 |
| W2-l4k | ascii-array (js) | 13510 | 12970 | 11240 | 16500 | 10420 |
| W2-l4k | td-latin1-checked (js) | 7723 | 3385 | 3344 | 3786 | 4375 |
| W2-l4k | buffer-utf8 (js) | 840 | 858 | 712 | 1541 | 1175 |
| W2-l4k | buffer-latin1-checked (js) | 4538 | 3235 | 3147 | 2922 | 2868 |
| W2-l16k | textdecoder-shared (ref) | 2567 | 2398 | 1520 | 2962 | 1463 |
| W2-l16k | textdecoder-new (js) | 2591 | 2564 | 1669 | 3054 | 2450 |
| W2-l16k | ascii-concat (js) | 514200 | 297600 | 301200 | 159600 | 235600 |
| W2-l16k | ascii-apply (js) | 93910 | 107200 | 97580 | 58520 | 83330 |
| W2-l16k | ascii-array (js) | 52290 | 46390 | 43940 | 74670 | 40560 |
| W2-l16k | td-latin1-checked (js) | 28440 | 13180 | 13760 | 14830 | 14840 |
| W2-l16k | buffer-utf8 (js) | 3001 | 2601 | 1893 | 4035 | 3063 |
| W2-l16k | buffer-latin1-checked (js) | 17570 | 13070 | 12280 | 10760 | 11020 |
| W2-l64k | textdecoder-shared (ref) | 14050 | 11220 | 7073 | 12840 | 6788 |
| W2-l64k | textdecoder-new (js) | 13610 | 12650 | 7228 | 12470 | 8190 |
| W2-l64k | ascii-concat (js) | 2746000 | 1409000 | 2279000 | 642600 | 1563000 |
| W2-l64k | ascii-apply (js) | 399500 | 571000 | 418900 | 285600 | 432300 |
| W2-l64k | ascii-array (js) | 224500 | 196400 | 185300 | 271900 | 171500 |
| W2-l64k | td-latin1-checked (js) | 119700 | 61960 | 59210 | 78280 | 64900 |
| W2-l64k | buffer-utf8 (js) | 15220 | 12150 | 8577 | 33000 | 10800 |
| W2-l64k | buffer-latin1-checked (js) | 79860 | 57240 | 52170 | 53240 | 99210 |
| W2-l16k-na | textdecoder-shared (ref) | 98780 | 8084 | 7057 | 6257 | 46090 |
| W2-l16k-na | textdecoder-new (js) | 96720 | 8119 | 7389 | 6942 | 47930 |
| W2-l16k-na | ascii-concat (js) | 246500 | 86930 | 98110 | 74370 | 122800 |
| W2-l16k-na | ascii-apply (js) | 146400 | 36650 | 40660 | 28230 | 75300 |
| W2-l16k-na | ascii-array (js) | 114200 | 26970 | 23680 | 32050 | 62500 |
| W2-l16k-na | td-latin1-checked (js) | 111800 | 12320 | 11640 | 10690 | 48250 |
| W2-l16k-na | buffer-utf8 (js) | 95070 | 8365 | 6945 | 7634 | 100900 |
| W2-l16k-na | buffer-latin1-checked (js) | 99490 | 12050 | 11280 | 11250 | 111100 |
<!-- /table:w2-full -->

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

<!-- table:w3-full -->
| cell | candidate | Node 22 ns/value | Node 24 ns/value | Node 26 ns/value | Bun 1.4.5 ns/value | workerd ns/value |
| --- | --- | --- | --- | --- | --- | --- |
| W3-parse-s | str-BigInt (ref) | 122 | 153 | 166 | 230 | 145 |
| W3-parse-s | num-BigInt (js) | 27.7 | 29.5 | 44.5 | 33.0 | 27.0 |
| W3-parse-s | halves (js) | 50.8 | 57.6 | 56.3 | 44.6 | 53.2 |
| W3-parse-s | acc-bigint (js) | 126 | 162 | 147 | 232 | 135 |
| W3-parse-s | number-only (report) | 12.9 | 12.2 | 12.5 | 7.31 | 11.0 |
| W3-parse-m | str-BigInt (ref) | 154 | 175 | 182 | 267 | 183 |
| W3-parse-m | num-BigInt (js) | 44.7 | 46.7 | 96.4 | 44.3 | 42.5 |
| W3-parse-m | halves (js) | 74.4 | 87.3 | 78.9 | 94.0 | 75.0 |
| W3-parse-m | acc-bigint (js) | 295 | 425 | 393 | 581 | 324 |
| W3-parse-m | number-only (report) | 29.5 | 27.4 | 27.4 | 15.1 | 29.9 |
| W3-parse-l | str-BigInt (ref) | 202 | 203 | 202 | 296 | 208 |
| W3-parse-l | num-BigInt (js) | 94.3 | 95.5 | 99.6 | 98.5 | 79.7 |
| W3-parse-l | halves (js) | 87.0 | 93.8 | 103 | 85.6 | 81.3 |
| W3-parse-l | acc-bigint (js) | 470 | 619 | 548 | 755 | 470 |
| W3-parse-l | number-only (report) | refused | refused | refused | refused | refused |
| W3-bytes-s | dv-getBigInt64 (ref) | 17.2 | 10.4 | 8.21 | 10.0 | 7.27 |
| W3-bytes-s | shift-halves (js) | 19.6 | 22.9 | 17.5 | 63.1 | 21.0 |
| W3-bytes-s | buf-readBigInt64BE (js) | 32.4 | 39.8 | 36.4 | 9.72 | 42.2 |
| W3-bytes-s | number-only (report) | 10.4 | 9.33 | 12.1 | 4.79 | 13.8 |
| W3-bytes-l | dv-getBigInt64 (ref) | 18.9 | 10.9 | 6.62 | 9.60 | 7.11 |
| W3-bytes-l | shift-halves (js) | 29.7 | 30.7 | 26.0 | 78.0 | 32.2 |
| W3-bytes-l | buf-readBigInt64BE (js) | 41.0 | 46.1 | 41.8 | 9.77 | 63.6 |
| W3-bytes-l | number-only (report) | refused | refused | refused | refused | refused |
| W3-sum | sum-bigint (ref) | 7.91 | 9.56 | 8.98 | 15.5 | 8.18 |
| W3-sum | sum-number (js) | 0.635 | 0.633 | 1.99 | 0.661 | 0.644 |
<!-- /table:w3-full -->

<!-- table:w4-compact -->
| cell | reference | Node 22: ref → best ns/object | Node 24: ref → best ns/object | Node 26: ref → best ns/object | Bun 1.4.5: ref → best ns/object | workerd: ref → best ns/object |
| --- | --- | --- | --- | --- | --- | --- |
| W4-m4 | literal | 8.14 → **literal** 8.14 ≈ generated | 13.7 → **literal** 13.7 ≈ generated | 7.24 → **literal** 7.24 | 14.9 → **literal** 14.9 ≈ generated | 8.30 → **literal** 8.30 |
| W4-m8 | literal | 13.0 → **literal** 13.0 ≈ generated | 21.6 → **generated** 21.2 (0.98x) ≈ literal | 18.9 → **literal** 18.9 | 23.4 → **literal** 23.4 ≈ generated | 12.3 → **literal** 12.3 |
<!-- /table:w4-compact -->

<!-- table:w4-full -->
| cell | candidate | Node 22 ns/object | Node 24 ns/object | Node 26 ns/object | Bun 1.4.5 ns/object | workerd ns/object |
| --- | --- | --- | --- | --- | --- | --- |
| W4-m4 | literal (ref) | 8.14 | 13.7 | 7.24 | 14.9 | 8.30 |
| W4-m4 | class (report) | 8.34 | 14.2 | 7.12 | 14.7 | 9.06 |
| W4-m4 | fromEntries (js) | 252 | 212 | 191 | 64.3 | 225 |
| W4-m4 | assign-loop (js) | 63.0 | 59.3 | 61.1 | 30.9 | 55.4 |
| W4-m4 | generated (js) | 10.0 | 14.3 | 13.4 | 15.1 | unavailable |
| W4-m8 | literal (ref) | 13.0 | 21.6 | 18.9 | 23.4 | 12.3 |
| W4-m8 | class (report) | 13.6 | 20.9 | 16.2 | 25.2 | 12.7 |
| W4-m8 | fromEntries (js) | 545 | 433 | 439 | 134 | 422 |
| W4-m8 | assign-loop (js) | 127 | 120 | 135 | 70.3 | 119 |
| W4-m8 | generated (js) | 16.4 | 21.2 | 22.7 | 23.8 | unavailable |
<!-- /table:w4-full -->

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

<!-- table:w5-full -->
| cell | candidate | Node 22 ns/op | Node 24 ns/op | Node 26 ns/op | Bun 1.4.5 ns/op | workerd ns/op |
| --- | --- | --- | --- | --- | --- | --- |
| W5-slice-16 | subarray (ref) | 27.7 | 39.0 | 37.8 | 43.1 | 37.1 |
| W5-slice-16 | slice (js) | 48.0 | 64.3 | 64.7 | 41.2 | 63.1 |
| W5-slice-16 | alloc-set (js) | 60.0 | 88.1 | 87.5 | 64.4 | 84.9 |
| W5-slice-16 | buffer-view (js) | 44.3 | 53.4 | 52.6 | 47.6 | 255 |
| W5-slice-16 | buffer-copy (js) | 56.8 | 82.5 | 68.7 | 41.4 | 516 |
| W5-slice-256 | subarray (ref) | 36.0 | 43.5 | 37.9 | 45.3 | 35.4 |
| W5-slice-256 | slice (js) | 277 | 306 | 259 | 75.5 | 374 |
| W5-slice-256 | alloc-set (js) | 466 | 283 | 275 | 114 | 502 |
| W5-slice-256 | buffer-view (js) | 59.9 | 64.2 | 65.6 | 52.8 | 281 |
| W5-slice-256 | buffer-copy (js) | 165 | 108 | 97.7 | 80.5 | 969 |
| W5-slice-4k | subarray (ref) | 40.5 | 40.6 | 65.2 | 48.5 | 34.9 |
| W5-slice-4k | slice (js) | 1936 | 1346 | 1299 | 897 | 1276 |
| W5-slice-4k | alloc-set (js) | 2689 | 1187 | 6854 | 1667 | 1257 |
| W5-slice-4k | buffer-view (js) | 79.6 | 53.0 | 183 | 59.9 | 249 |
| W5-slice-4k | buffer-copy (js) | 2479 | 792 | 2653 | 853 | 1697 |
| W5-slice-64k | subarray (ref) | 35.5 | 38.5 | 38.7 | 44.1 | 35.0 |
| W5-slice-64k | slice (js) | 16500 | 36600 | 11600 | 18710 | 15630 |
| W5-slice-64k | alloc-set (js) | 44630 | 124200 | 61750 | 11840 | 296900 |
| W5-slice-64k | buffer-view (js) | 135 | 183 | 87.6 | 56.5 | 336 |
| W5-slice-64k | buffer-copy (js) | 64460 | 19010 | 9746 | 26380 | 15630 |
| W5-int32 | dv-shared (ref) | 2.34 | 2.50 | 2.35 | 22.4 | 3.43 |
| W5-int32 | dv-new (js) | 53.8 | 69.2 | 72.6 | 49.9 | 87.8 |
| W5-int32 | shifts (js) | 4.51 | 4.09 | 3.97 | 8.49 | 4.20 |
| W5-int32 | buffer-readInt (js) | 5.20 | 4.60 | 4.69 | 5.98 | 5.57 |
| W5-int16 | dv-shared (ref) | 2.96 | 3.28 | 2.97 | 23.1 | 2.52 |
| W5-int16 | dv-new (js) | 58.0 | 72.2 | 75.8 | 40.6 | 80.6 |
| W5-int16 | shifts (js) | 8.36 | 8.53 | 8.47 | 6.39 | 8.07 |
| W5-int16 | buffer-readInt (js) | 4.33 | 3.83 | 3.56 | 3.41 | 5.59 |
| W5-concat-64 | concat-set (ref) | 314 | 318 | 313 | 60.6 | 391 |
| W5-concat-64 | buffer-concat (js) | 225 | 218 | 133 | 60.6 | 913 |
| W5-concat-8k | concat-set (ref) | 4861 | 30170 | 4740 | 2555 | 3289 |
| W5-concat-8k | buffer-concat (js) | 4391 | 3387 | 16780 | 2485 | 3472 |
<!-- /table:w5-full -->

<!-- table:b-compact -->
| cell | reference | Node 22: ref → best ns/op | Node 24: ref → best ns/op | Node 26: ref → best ns/op | Bun 1.4.5: ref → best ns/op | workerd: ref → best ns/op |
| --- | --- | --- | --- | --- | --- | --- |
| B-call | js-id | 4.00 → **js-id** 4.00 | 4.72 → **js-id** 4.72 | 4.39 → **js-id** 4.39 | 3.82 → **js-id** 3.82 | 4.59 → **js-id** 4.59 |
| B-copy-16 | js-slice | 48.0 → **js-slice** 48.0 | 65.9 → **js-slice** 65.9 | 75.3 → **js-slice** 75.3 | 38.9 → **js-slice** 38.9 | 62.0 → **js-slice** 62.0 |
| B-copy-256 | js-slice | 234 → **js-slice** 234 | 515 → **js-slice** 515 | 2222 → **js-slice** 2222 | 74.4 → **js-slice** 74.4 | 387 → **js-slice** 387 |
| B-copy-4k | js-slice | 2280 → **js-slice** 2280 | 1803 → **js-slice** 1803 | 3340 → **js-slice** 3340 | 920 → **js-slice** 920 | 2058 → **js-slice** 2058 |
| B-copy-64k | js-slice | 8822 → **js-slice** 8822 | 19870 → **js-slice** 19870 | 18940 → **js-slice** 18940 | 5029 → **js-slice** 5029 | 25120 → **js-slice** 25120 |
| B-copy-1m | js-slice | 153800 → **js-slice** 153800 | 211600 → **js-slice** 211600 | 254000 → **js-slice** 254000 | 147900 → **js-slice** 147900 | 181500 → **js-slice** 181500 |
<!-- /table:b-compact -->

<!-- table:b-full -->
| cell | candidate | Node 22 ns/op | Node 24 ns/op | Node 26 ns/op | Bun 1.4.5 ns/op | workerd ns/op |
| --- | --- | --- | --- | --- | --- | --- |
| B-call | js-id (ref) | 4.00 | 4.72 | 4.39 | 3.82 | 4.59 |
| B-call | wasm-id (report) | 6.18 | 6.38 | 5.62 | 5.06 | 6.30 |
| B-copy-16 | js-slice (ref) | 48.0 | 65.9 | 75.3 | 38.9 | 62.0 |
| B-copy-16 | wasm-in (report) | 99.8 | 123 | 125 | 90.1 | 136 |
| B-copy-16 | wasm-in-out (report) | 110 | 123 | 116 | 91.4 | 166 |
| B-copy-16 | wasm-kcopy (report) | 87.5 | 90.3 | 81.5 | 71.2 | 106 |
| B-copy-256 | js-slice (ref) | 234 | 515 | 2222 | 74.4 | 387 |
| B-copy-256 | wasm-in (report) | 132 | 120 | 108 | 93.3 | 130 |
| B-copy-256 | wasm-in-out (report) | 337 | 611 | 560 | 123 | 518 |
| B-copy-256 | wasm-kcopy (report) | 98.4 | 96.7 | 86.1 | 68.8 | 106 |
| B-copy-4k | js-slice (ref) | 2280 | 1803 | 3340 | 920 | 2058 |
| B-copy-4k | wasm-in (report) | 158 | 231 | 169 | 217 | 168 |
| B-copy-4k | wasm-in-out (report) | 2388 | 1458 | 2444 | 1159 | 2065 |
| B-copy-4k | wasm-kcopy (report) | 134 | 139 | 138 | 110 | 129 |
| B-copy-64k | js-slice (ref) | 8822 | 19870 | 18940 | 5029 | 25120 |
| B-copy-64k | wasm-in (report) | 1701 | 1722 | 1917 | 1747 | 1653 |
| B-copy-64k | wasm-in-out (report) | 11500 | 20830 | 19770 | 14300 | 22860 |
| B-copy-64k | wasm-kcopy (report) | 1652 | 1670 | 1706 | 1649 | 1673 |
| B-copy-1m | js-slice (ref) | 153800 | 211600 | 254000 | 147900 | 181500 |
| B-copy-1m | wasm-in (report) | 48460 | 49510 | 46750 | 45390 | 46080 |
| B-copy-1m | wasm-in-out (report) | 234100 | 280300 | 272500 | 242900 | 335100 |
| B-copy-1m | wasm-kcopy (report) | 56470 | 46590 | 43440 | 58890 | 42470 |
<!-- /table:b-full -->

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

<!-- table:one-time -->
| one-time cost (ms) | Node 22: median of 15 single shots / batch mean | Node 24: median of 15 single shots / batch mean | Node 26: median of 15 single shots / batch mean | Bun 1.4.5: median of 15 single shots / batch mean | workerd: median of 15 single shots / batch mean |
| --- | --- | --- | --- | --- | --- |
| compile(bytes) | 0.003 / 0.00313 | 0.041 / 0.00308 | 0.006 / 0.00433 | 0.09 / 0.0996 | not applicable: no bytes on this runtime (the module is boun |
| instantiate(module) | 0.041 / 0.313 | 0.022 / 0.283 | 0.025 / 0.256 | 0.055 / 12.6 | < 0.001 / 8.75 |
| instantiate + first decode of 1000 rows | 0.275 / 0.577 | 0.397 / 0.432 | 0.422 / 0.484 | 1.237 / 6.26 | < 0.001 / 1.06 |
| Function source generation (W4 shape, m=4) | 0.001 / 0.000493 | 0.001 / 0.000565 | 0.001 / 0.000313 | 0.001 / 0.000225 | refused |
<!-- /table:one-time -->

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

<!-- table:timer-check -->
| runtime | min (in-runtime ms / driver wall ms) | median | max |
| --- | --- | --- | --- |
| Node 22 | 0.734 | 0.966 | 0.988 |
| Node 24 | 0.647 | 0.965 | 0.984 |
| Node 26 | 0.721 | 0.967 | 0.987 |
| Bun 1.4.5 | 0.816 | 0.954 | 0.988 |
| workerd | 0.271 | 0.956 | 0.980 |
<!-- /table:timer-check -->

<!-- table:null-gaps -->
| runtime | candidate x cell series pairs | median null gap | 95th percentile | largest |
| --- | --- | --- | --- | --- |
| Node 22 | 203 | 4.2% | 34.8% | 99.8% |
| Node 24 | 203 | 4.0% | 36.2% | 165.5% |
| Node 26 | 203 | 3.8% | 55.5% | 138.4% |
| Bun 1.4.5 | 203 | 5.3% | 42.1% | 100.2% |
| workerd | 195 | 4.3% | 40.0% | 183.2% |
<!-- /table:null-gaps -->

<!-- table:w1-ceiling -->
| cell | Node 22: 1 - read-back / js-lit | Node 24: 1 - read-back / js-lit | Node 26: 1 - read-back / js-lit | Bun 1.4.5: 1 - read-back / js-lit | workerd: 1 - read-back / js-lit |
| --- | --- | --- | --- | --- | --- |
| W1X-n10-m4 | 48.7% (kernel stages 25% of full) | 43.6% (kernel stages 22% of full) | 48.6% (kernel stages 14% of full) | 18.0% (kernel stages 25% of full) | 37.9% (kernel stages 20% of full) |
| W1X-n1000-m4 | 52.1% (kernel stages 26% of full) | 36.7% (kernel stages 22% of full) | 32.1% (kernel stages 9% of full) | 38.9% (kernel stages 21% of full) | 36.7% (kernel stages 12% of full) |
| W1X-n1000-m8 | 53.1% (kernel stages 28% of full) | 51.1% (kernel stages 28% of full) | 36.4% (kernel stages 11% of full) | 35.5% (kernel stages 26% of full) | 28.4% (kernel stages 15% of full) |
| W1X-n20000-m8 | 32.2% (kernel stages 23% of full) | 26.8% (kernel stages 24% of full) | 36.6% (kernel stages 14% of full) | 36.1% (kernel stages 31% of full) | 7.6% (kernel stages 19% of full) |
<!-- /table:w1-ceiling -->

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

