# FS-24 verdict

Rule frozen at 2026-12-23T13:19:19.699Z (rules b888a7a3eed3, protocol 0e98771605bb).

**Outcome (c)**, common fence on the other targets F1. No safe server cancel: proxysql-my84, proxysql-my97, proxysql-ma114, proxysql-ma131.

## Deciding cells: late hits / kills sent (own later statement plus other client)

| target | F0 | F1 | F2 | F3 | F4 | F5 |
| --- | --- | --- | --- | --- | --- | --- |
| direct-my84 | 505 / 1728 ✗ | 0 / 2088 | 0 / 2149 | - | - | - |
| direct-my97 | 524 / 1742 ✗ | 0 / 2186 | 0 / 2118 | - | - | - |
| direct-ma114 | 518 / 1794 ✗ | 0 / 2224 | 0 / 2174 | 522 / 1763 ✗ | 0 / 1772 | 4 / 1780 ✗ |
| direct-ma131 | 472 / 1720 ✗ | 0 / 2092 | 0 / 2131 | 485 / 1767 ✗ | 0 / 1711 | 1 / 1691 ✗ |
| proxysql-my84 | 1334 / 2582 ✗ | 1518 / 3154 ✗ | 1386 / 3126 ✗ | - | - | - |
| proxysql-my97 | 1555 / 2727 ✗ | 1743 / 3287 ✗ | 1505 / 3182 ✗ | - | - | - |
| proxysql-ma114 | 1307 / 2636 ✗ | 1352 / 3043 ✗ | 1110 / 3021 ✗ | - | - | - |
| proxysql-ma131 | 1139 / 2447 ✗ | 1319 / 3053 ✗ | 1165 / 2999 ✗ | - | - | - |
| maxscale-ma114 | 1562 / 2513 ✗ | 0 / 3046 | 0 / 2978 | - | - | - |
| maxscale-ma131 | 1785 / 2692 ✗ | 0 / 3082 | 0 / 3083 | - | - | - |
| maxshared-ma114 (KILL never reaches) | 0 / 59 ✗ | 0 / 470 ✗ | 0 / 461 ✗ | - | - | - |
| maxshared-ma131 (KILL never reaches) | 0 / 64 ✗ | 0 / 67 ✗ | 0 / 78 ✗ | - | - | - |

## Sweep by cancel delay: late / sent

| target | variant | 0 ms (natural) | 5 ms | 20 ms | on target, natural |
| --- | --- | --- | --- | --- | --- |
| direct-my84 | F0 | 57 / 1280 | 223 / 223 | 225 / 225 | 961 |
| direct-my84 | F1 | 0 / 1252 | 0 / 201 | 0 / 235 | 951 |
| direct-my84 | F2 | 0 / 1300 | 0 / 225 | 0 / 224 | 954 |
| direct-my97 | F0 | 72 / 1290 | 221 / 221 | 231 / 231 | 950 |
| direct-my97 | F1 | 0 / 1315 | 0 / 231 | 0 / 240 | 993 |
| direct-my97 | F2 | 0 / 1247 | 0 / 229 | 0 / 242 | 947 |
| direct-ma114 | F0 | 58 / 1334 | 222 / 222 | 238 / 238 | 976 |
| direct-ma114 | F1 | 0 / 1300 | 0 / 242 | 0 / 282 | 931 |
| direct-ma114 | F2 | 0 / 1295 | 0 / 235 | 0 / 244 | 958 |
| direct-ma114 | F3 | 297 / 1295 | 225 / 226 | 0 / 242 | 632 |
| direct-ma114 | F4 | 0 / 1311 | 0 / 225 | 0 / 236 | 677 |
| direct-ma114 | F5 | 4 / 1310 | 0 / 234 | 0 / 236 | 721 |
| direct-ma131 | F0 | 34 / 1281 | 211 / 212 | 227 / 227 | 1009 |
| direct-ma131 | F1 | 0 / 1236 | 0 / 228 | 0 / 228 | 946 |
| direct-ma131 | F2 | 0 / 1275 | 0 / 222 | 0 / 234 | 975 |
| direct-ma131 | F3 | 257 / 1309 | 228 / 228 | 0 / 230 | 760 |
| direct-ma131 | F4 | 0 / 1266 | 0 / 214 | 0 / 231 | 765 |
| direct-ma131 | F5 | 1 / 1254 | 0 / 214 | 0 / 223 | 813 |
| proxysql-my84 | F0 | 738 / 1428 | 249 / 272 | 273 / 293 | 503 |
| proxysql-my84 | F1 | 905 / 1600 | 259 / 275 | 281 / 293 | 472 |
| proxysql-my84 | F2 | 802 / 1609 | 264 / 279 | 271 / 286 | 406 |
| proxysql-my97 | F0 | 969 / 1586 | 259 / 277 | 253 / 280 | 391 |
| proxysql-my97 | F1 | 1116 / 1718 | 275 / 281 | 280 / 292 | 409 |
| proxysql-my97 | F2 | 886 / 1638 | 266 / 283 | 289 / 298 | 409 |
| proxysql-ma114 | F0 | 708 / 1468 | 263 / 278 | 274 / 293 | 566 |
| proxysql-ma114 | F1 | 786 / 1512 | 225 / 258 | 258 / 281 | 518 |
| proxysql-ma114 | F2 | 507 / 1456 | 263 / 278 | 279 / 297 | 533 |
| proxysql-ma131 | F0 | 608 / 1359 | 229 / 244 | 239 / 252 | 591 |
| proxysql-ma131 | F1 | 750 / 1506 | 267 / 278 | 254 / 274 | 557 |
| proxysql-ma131 | F2 | 588 / 1453 | 247 / 271 | 262 / 285 | 519 |
| maxscale-ma114 | F0 | 711 / 1422 | 282 / 282 | 272 / 272 | 626 |
| maxscale-ma114 | F1 | 0 / 1563 | 0 / 274 | 0 / 285 | 589 |
| maxscale-ma114 | F2 | 0 / 1491 | 0 / 263 | 0 / 274 | 627 |
| maxscale-ma131 | F0 | 916 / 1586 | 279 / 279 | 281 / 281 | 583 |
| maxscale-ma131 | F1 | 0 / 1589 | 0 / 278 | 0 / 292 | 526 |
| maxscale-ma131 | F2 | 0 / 1579 | 0 / 281 | 0 / 293 | 547 |

## Another client on the same proxy: its statements interrupted / its statements (A kills sent)

| target | variant | 0 ms | 5 ms | 20 ms | server threads of the two clients |
| --- | --- | --- | --- | --- | --- |
| proxysql-my84 | F0 | 5 / 5796 (390) | 6 / 1532 (100) | 3 / 2226 (99) | 1 |
| proxysql-my84 | F1 | 5 / 5771 (386) | 6 / 1583 (100) | 8 / 2021 (100) | 1 |
| proxysql-my84 | F2 | 8 / 5119 (352) | 1 / 1656 (100) | 1 / 2261 (100) | 1 |
| proxysql-my97 | F0 | 3 / 5522 (392) | 4 / 1502 (93) | 2 / 2044 (99) | 1 |
| proxysql-my97 | F1 | 5 / 5314 (396) | 3 / 1530 (100) | 9 / 2069 (100) | 1 |
| proxysql-my97 | F2 | 13 / 5457 (364) | 5 / 1617 (99) | 4 / 1922 (100) | 1 |
| proxysql-ma114 | F0 | 5 / 5082 (397) | 4 / 1738 (100) | 4 / 2013 (100) | 1 |
| proxysql-ma114 | F1 | 8 / 4760 (392) | 2 / 1269 (100) | 4 / 1885 (100) | 9 |
| proxysql-ma114 | F2 | 13 / 5713 (391) | 3 / 1825 (99) | 4 / 2183 (100) | 1 |
| proxysql-ma131 | F0 | 6 / 5797 (395) | 1 / 1881 (98) | 5 / 2206 (99) | 1 |
| proxysql-ma131 | F1 | 6 / 5056 (395) | 0 / 1398 (100) | 4 / 2179 (100) | 1 |
| proxysql-ma131 | F2 | 6 / 5876 (390) | 6 / 1706 (100) | 3 / 2097 (100) | 1 |
| maxscale-ma114 | F0 | 0 / 8855 (357) | 0 / 1880 (86) | 0 / 2986 (94) | 4 |
| maxscale-ma114 | F1 | 0 / 9691 (343) | 0 / 2874 (89) | 0 / 4018 (92) | 4 |
| maxscale-ma114 | F2 | 0 / 10079 (369) | 0 / 2802 (87) | 0 / 3878 (94) | 4 |
| maxscale-ma131 | F0 | 0 / 8754 (365) | 0 / 1882 (87) | 0 / 2951 (94) | 4 |
| maxscale-ma131 | F1 | 0 / 9488 (348) | 0 / 2673 (83) | 0 / 3914 (92) | 4 |
| maxscale-ma131 | F2 | 0 / 9816 (349) | 0 / 2836 (87) | 0 / 3995 (94) | 4 |
| maxshared-ma114 | F0 | 0 / 253 (36) | 0 / 115 (12) | 0 / 160 (11) | 1 |
| maxshared-ma114 | F1 | 0 / 304 (43) | 0 / 149 (17) | 0 / 164 (10) | 1 |
| maxshared-ma114 | F2 | 0 / 324 (38) | 0 / 123 (10) | 0 / 212 (13) | 1 |
| maxshared-ma131 | F0 | 0 / 254 (38) | 0 / 120 (13) | 0 / 189 (13) | 1 |
| maxshared-ma131 | F1 | 0 / 302 (42) | 0 / 125 (12) | 0 / 206 (13) | 1 |
| maxshared-ma131 | F2 | 0 / 422 (55) | 0 / 140 (13) | 0 / 182 (10) | 1 |

## Pipelined: the statement behind the target interrupted / kills sent

| target | variant | 0 ms | 5 ms | 20 ms |
| --- | --- | --- | --- | --- |
| direct-my84 | F1 | 29 / 257 | 261 / 261 | 260 / 260 |
| direct-my97 | F1 | 28 / 253 | 259 / 260 | 258 / 258 |
| direct-ma114 | F1 | 36 / 253 | 244 / 254 | 269 / 269 |
| direct-ma114 | F5 | 0 / 264 | 0 / 260 | 0 / 258 |
| direct-ma131 | F1 | 30 / 253 | 251 / 256 | 270 / 270 |
| direct-ma131 | F5 | 0 / 263 | 0 / 265 | 0 / 269 |
| proxysql-my84 | F1 | 130 / 271 | 274 / 274 | 279 / 279 |
| proxysql-my97 | F1 | 164 / 273 | 268 / 268 | 273 / 273 |
| proxysql-ma114 | F1 | 128 / 266 | 270 / 270 | 276 / 276 |
| proxysql-ma131 | F1 | 129 / 272 | 260 / 263 | 263 / 269 |
| maxscale-ma114 | F1 | 122 / 260 | 266 / 267 | 277 / 277 |
| maxscale-ma131 | F1 | 134 / 272 | 276 / 276 | 271 / 271 |

## Reach: kill 100 ms into a 300 ms statement

| target | variant | interrupted / sent | what the statement and the KILL answered | KILL seen at the hop | to interrupt ms p50/max |
| --- | --- | --- | --- | --- | --- |
| direct-my84 | F0 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 0.82 / 2.33 |
| direct-my84 | F1 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 0.71 / 1 |
| direct-my84 | F2 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 0.7 / 0.94 |
| direct-my97 | F0 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 0.88 / 2.3 |
| direct-my97 | F1 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 0.72 / 1.06 |
| direct-my97 | F2 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 0.76 / 1.27 |
| direct-ma114 | F0 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 0.71 / 2.02 |
| direct-ma114 | F1 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 0.71 / 1.54 |
| direct-ma114 | F2 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 0.65 / 0.95 |
| direct-ma114 | F3 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 1.53 / 2.87 |
| direct-ma114 | F4 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 1.39 / 1.89 |
| direct-ma114 | F5 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 1.42 / 2006.94 |
| direct-ma131 | F0 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 0.87 / 2.4 |
| direct-ma131 | F1 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 0.7 / 2005.55 |
| direct-ma131 | F2 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 0.67 / 1.08 |
| direct-ma131 | F3 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 1.33 / 1.68 |
| direct-ma131 | F4 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 1.26 / 1.96 |
| direct-ma131 | F5 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 1.21 / 2 |
| proxysql-my84 | F0 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 2.74 / 3.95 |
| proxysql-my84 | F1 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 2.63 / 3.42 |
| proxysql-my84 | F2 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 2.33 / 3.51 |
| proxysql-my97 | F0 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 2.88 / 4.18 |
| proxysql-my97 | F1 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 2.66 / 3.9 |
| proxysql-my97 | F2 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 2.53 / 4.33 |
| proxysql-ma114 | F0 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 2.43 / 3.5 |
| proxysql-ma114 | F1 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 2.12 / 3.96 |
| proxysql-ma114 | F2 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 1.98 / 2.66 |
| proxysql-ma131 | F0 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 2.46 / 2008.71 |
| proxysql-ma131 | F1 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 2.2 / 3.45 |
| proxysql-ma131 | F2 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 2.09 / 4.95 |
| maxscale-ma114 | F0 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 1.86 / 2.88 |
| maxscale-ma114 | F1 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 1.83 / 2.6 |
| maxscale-ma114 | F2 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 1.62 / 1.87 |
| maxscale-ma131 | F0 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 2.3 / 3.27 |
| maxscale-ma131 | F1 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 2.19 / 3.38 |
| maxscale-ma131 | F2 | 50 / 50 | killed 1317 / kill ok x50 | 50 | 2.15 / 4.63 |
| maxshared-ma114 | F0 | 0 / 50 | clean / kill ok x50 | 50 |  |
| maxshared-ma114 | F1 | 0 / 50 | clean / kill ok x50 | 50 |  |
| maxshared-ma114 | F2 | 0 / 50 | clean / kill ok x50 | 50 |  |
| maxshared-ma131 | F0 | 0 / 50 | clean / kill ok x50 | 50 |  |
| maxshared-ma131 | F1 | 0 / 50 | clean / kill ok x50 | 50 |  |
| maxshared-ma131 | F2 | 0 / 50 | clean / kill ok x50 | 50 |  |

## Idle: KILL answered, then the next command

| target | late / sent, all kinds and F1 and F2 | kinds | other errors |
| --- | --- | --- | --- |
| direct-my84 | 0 / 800 | query, prepare+execute, ping then query, insert in a transaction | 0 |
| direct-my97 | 0 / 800 | query, prepare+execute, ping then query, insert in a transaction | 0 |
| direct-ma114 | 0 / 800 | query, prepare+execute, ping then query, insert in a transaction | 0 |
| direct-ma131 | 0 / 800 | query, prepare+execute, ping then query, insert in a transaction | 0 |
| proxysql-my84 | 0 / 800 | query, prepare+execute, ping then query, insert in a transaction | 0 |
| proxysql-my97 | 0 / 800 | query, prepare+execute, ping then query, insert in a transaction | 0 |
| proxysql-ma114 | 0 / 800 | query, prepare+execute, ping then query, insert in a transaction | 0 |
| proxysql-ma131 | 0 / 800 | query, prepare+execute, ping then query, insert in a transaction | 0 |
| maxscale-ma114 | 0 / 800 | query, prepare+execute, ping then query, insert in a transaction | 0 |
| maxscale-ma131 | 0 / 800 | query, prepare+execute, ping then query, insert in a transaction | 0 |
| maxshared-ma114 | 0 / 800 | query, prepare+execute, ping then query, insert in a transaction | 0 |

## How long the KILL took to answer, natural timing (sweep, per statement duration)

| target | variant | p50 ms | worst p99 ms | max ms |
| --- | --- | --- | --- | --- |
| direct-my84 | F0 | 0.29, 0.29, 0.37 | 1.67 | 3.78 |
| direct-my84 | F1 | 0.24, 0.29, 0.35 | 2.94 | 3.01 |
| direct-my84 | F2 | 0.26, 0.34, 0.35 | 1.66 | 2.83 |
| direct-my97 | F0 | 0.3, 0.37, 0.38 | 1.24 | 2.84 |
| direct-my97 | F1 | 0.28, 0.33, 0.38 | 1.87 | 2.84 |
| direct-my97 | F2 | 0.26, 0.31, 0.36 | 1.39 | 2.4 |
| direct-ma114 | F0 | 0.31, 0.39, 0.43 | 2006.04 | 2006.75 |
| direct-ma114 | F1 | 0.3, 0.37, 0.4 | 3.59 | 2006.91 |
| direct-ma114 | F2 | 0.28, 0.38, 0.4 | 2006.26 | 2008.11 |
| direct-ma114 | F3 | 0.97, 1.09, 1.15 | 2007.09 | 2009.58 |
| direct-ma114 | F4 | 0.74, 0.96, 0.95 | 2005.77 | 2007.4 |
| direct-ma114 | F5 | 0.71, 0.87, 0.9 | 2006.3 | 2006.92 |
| direct-ma131 | F0 | 0.28, 0.26, 0.32 | 1.39 | 2005.16 |
| direct-ma131 | F1 | 0.25, 0.33, 0.36 | 1.57 | 2006.7 |
| direct-ma131 | F2 | 0.25, 0.32, 0.36 | 4.07 | 2006.71 |
| direct-ma131 | F3 | 0.68, 0.84, 0.9 | 2006.76 | 2008.3 |
| direct-ma131 | F4 | 0.52, 0.72, 0.76 | 3.82 | 2006.54 |
| direct-ma131 | F5 | 0.51, 0.67, 0.72 | 2005.38 | 2005.97 |
| proxysql-my84 | F0 | 0.23, 0.24, 0.31 | 0.98 | 1.54 |
| proxysql-my84 | F1 | 0.27, 0.27, 0.35 | 1.15 | 1.81 |
| proxysql-my84 | F2 | 0.33, 0.32, 0.41 | 1.21 | 2.17 |
| proxysql-my97 | F0 | 0.31, 0.32, 0.4 | 1.15 | 2.58 |
| proxysql-my97 | F1 | 0.31, 0.32, 0.43 | 1.06 | 3.19 |
| proxysql-my97 | F2 | 0.32, 0.31, 0.36 | 1.21 | 2.4 |
| proxysql-ma114 | F0 | 0.22, 0.26, 0.33 | 0.92 | 3.06 |
| proxysql-ma114 | F1 | 0.25, 0.28, 0.36 | 1.01 | 1.32 |
| proxysql-ma114 | F2 | 0.27, 0.27, 0.34 | 1.08 | 1.5 |
| proxysql-ma131 | F0 | 0.23, 0.23, 0.28 | 0.92 | 3.35 |
| proxysql-ma131 | F1 | 0.25, 0.25, 0.31 | 1.04 | 1.3 |
| proxysql-ma131 | F2 | 0.24, 0.28, 0.31 | 0.96 | 1.82 |
| maxscale-ma114 | F0 | 1.36, 1.47, 1.44 | 3.69 | 2006.9 |
| maxscale-ma114 | F1 | 1.53, 1.47, 1.49 | 2.72 | 5.12 |
| maxscale-ma114 | F2 | 1.37, 1.45, 1.41 | 2.3 | 52.14 |
| maxscale-ma131 | F0 | 1.58, 1.51, 1.64 | 2.95 | 2007.06 |
| maxscale-ma131 | F1 | 1.65, 1.7, 1.79 | 3.22 | 2007.68 |
| maxscale-ma131 | F2 | 1.62, 1.61, 1.73 | 2.97 | 2007.29 |

## Lost connections and unanswered KILLs

| target | connections lost | KILL not answered with OK |
| --- | --- | --- |
| direct-my84 | 0 | 0 |
| direct-my97 | 0 | 0 |
| direct-ma114 | 0 | 0 |
| direct-ma131 | 0 | 0 |
| proxysql-my84 | 0 | 0 |
| proxysql-my97 | 0 | 0 |
| proxysql-ma114 | 0 | 0 |
| proxysql-ma131 | 0 | 0 |
| maxscale-ma114 | 0 | 0 |
| maxscale-ma131 | 0 | 0 |
| maxshared-ma114 | 0 | 0 |
| maxshared-ma131 | 0 | 0 |

## Behind a proxy: the two ids

| target | CONNECTION_ID() equals greeting id | KILL QUERY <CONNECTION_ID()> |
| --- | --- | --- |
| proxysql-my84 | 30 / 30 | own killed, kill ok x20 |
| proxysql-my97 | 30 / 30 | own killed, kill ok x20 |
| proxysql-ma114 | 30 / 30 | own killed, kill ok x20 |
| proxysql-ma131 | 30 / 30 | own killed, kill ok x20 |
| maxscale-ma114 | 0 / 30 | own clean, other client killed, kill ok x20 |
| maxscale-ma131 | 0 / 30 | own clean, other client killed, kill ok x20 |
| maxshared-ma114 | 0 / 30 | own clean, kill ok x20 |
| maxshared-ma131 | 0 / 30 | own clean, kill ok x20 |

## Behaviour (direct)

| target | case | KILL | statement | next |
| --- | --- | --- | --- | --- |
| direct-my84 | one-row SLEEP | KILL QUERY | ok, 1 row(s): 1 | ok, 1 row(s): 1 |
| direct-my84 | SLEEP over 3 rows | KILL QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-my84 | rows streaming | KILL QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-my84 | UPDATE | KILL QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-my84 | rows changed by the killed UPDATE (autocommit) |  | ok, 1 row(s): 0 |  |
| direct-my84 | row lock wait | KILL QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-my84 | statement inside a transaction | KILL QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-my84 | after it |  | in a transaction | ok, 1 affected |
| direct-my84 | committed rows of that transaction |  | ok, 1 row(s): 1,2 |  |
| direct-my84 | prepared execute, then the same handle |  | error 1317 | ok 0 |
| direct-my84 | KILL QUERY of an unknown id |  | error 1094 HY000 "Unknown thread id: 999999999" |  |
| direct-my84 | KILL QUERY of another user's connection |  | error 1095 HY000 "You are not owner of thread 175" |  |
| direct-my84 | timeout: SELECT |  | error 3024 HY000 "Query execution was interrupted, maximum statement execution time exceeded" | ok, 1 row(s): 1 |
| direct-my84 | timeout: one-row SLEEP |  | ok, 1 row(s): 1 | ok, 1 row(s): 1 |
| direct-my84 | timeout: UPDATE |  | ok, 0 affected | ok, 1 row(s): 1 |
| direct-my84 | timeout: INSERT ... SELECT |  | ok, 3 affected | ok, 1 row(s): 1 |
| direct-my97 | one-row SLEEP | KILL QUERY | ok, 1 row(s): 1 | ok, 1 row(s): 1 |
| direct-my97 | SLEEP over 3 rows | KILL QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-my97 | rows streaming | KILL QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-my97 | UPDATE | KILL QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-my97 | rows changed by the killed UPDATE (autocommit) |  | ok, 1 row(s): 0 |  |
| direct-my97 | row lock wait | KILL QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-my97 | statement inside a transaction | KILL QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-my97 | after it |  | in a transaction | ok, 1 affected |
| direct-my97 | committed rows of that transaction |  | ok, 1 row(s): 1,2 |  |
| direct-my97 | prepared execute, then the same handle |  | error 1317 | ok 0 |
| direct-my97 | KILL QUERY of an unknown id |  | error 1094 HY000 "Unknown thread id: 999999999" |  |
| direct-my97 | KILL QUERY of another user's connection |  | error 1095 HY000 "You are not owner of thread 31" |  |
| direct-my97 | timeout: SELECT |  | error 3024 HY000 "Query execution was interrupted, maximum statement execution time exceeded" | ok, 1 row(s): 1 |
| direct-my97 | timeout: one-row SLEEP |  | ok, 1 row(s): 1 | ok, 1 row(s): 1 |
| direct-my97 | timeout: UPDATE |  | ok, 0 affected | ok, 1 row(s): 1 |
| direct-my97 | timeout: INSERT ... SELECT |  | ok, 3 affected | ok, 1 row(s): 1 |
| direct-ma114 | one-row SLEEP | KILL QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-ma114 | SLEEP over 3 rows | KILL QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-ma114 | rows streaming | KILL QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-ma114 | UPDATE | KILL QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-ma114 | rows changed by the killed UPDATE (autocommit) |  | ok, 1 row(s): 0 |  |
| direct-ma114 | row lock wait | KILL QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-ma114 | SOFT | KILL SOFT QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-ma114 | HARD | KILL HARD QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-ma114 | statement inside a transaction | KILL QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-ma114 | after it |  | in a transaction | ok, 1 affected |
| direct-ma114 | committed rows of that transaction |  | ok, 1 row(s): 1,2 |  |
| direct-ma114 | prepared execute, then the same handle |  | error 1317 | ok 0 |
| direct-ma114 | KILL QUERY of an unknown id |  | error 1094 HY000 "Unknown thread id: 999999999" |  |
| direct-ma114 | KILL QUERY of another user's connection |  | error 1095 HY000 "You are not owner of thread 5042" |  |
| direct-ma114 | KILL QUERY ID of an unknown query id |  | error 1957 HY000 "Unknown query id: 999999999" |  |
| direct-ma114 | another user's processlist lookup |  | ok, 0 row(s) |  |
| direct-ma114 | timeout: SELECT |  | error 1969 70100 "Query execution was interrupted (max_statement_time exceeded)" | ok, 1 row(s): 1 |
| direct-ma114 | timeout: one-row SLEEP |  | error 1969 70100 "Query execution was interrupted (max_statement_time exceeded)" | ok, 1 row(s): 1 |
| direct-ma114 | timeout: UPDATE |  | error 1969 70100 "Query execution was interrupted (max_statement_time exceeded)" | ok, 1 row(s): 1 |
| direct-ma114 | timeout: INSERT ... SELECT |  | error 1969 70100 "Query execution was interrupted (max_statement_time exceeded)" | ok, 1 row(s): 1 |
| direct-ma131 | one-row SLEEP | KILL QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-ma131 | SLEEP over 3 rows | KILL QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-ma131 | rows streaming | KILL QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-ma131 | UPDATE | KILL QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-ma131 | rows changed by the killed UPDATE (autocommit) |  | ok, 1 row(s): 0 |  |
| direct-ma131 | row lock wait | KILL QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-ma131 | SOFT | KILL SOFT QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-ma131 | HARD | KILL HARD QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-ma131 | statement inside a transaction | KILL QUERY | error 1317 70100 "Query execution was interrupted" | ok, 1 row(s): 1 |
| direct-ma131 | after it |  | in a transaction | ok, 1 affected |
| direct-ma131 | committed rows of that transaction |  | ok, 1 row(s): 1,2 |  |
| direct-ma131 | prepared execute, then the same handle |  | error 1317 | ok 0 |
| direct-ma131 | KILL QUERY of an unknown id |  | error 1094 HY000 "Unknown thread id: 999999999" |  |
| direct-ma131 | KILL QUERY of another user's connection |  | error 1095 HY000 "You are not owner of thread 103" |  |
| direct-ma131 | KILL QUERY ID of an unknown query id |  | error 1957 HY000 "Unknown query id: 999999999" |  |
| direct-ma131 | another user's processlist lookup |  | ok, 0 row(s) |  |
| direct-ma131 | timeout: SELECT |  | error 1969 70100 "Query was interrupted: execution time limit 0.2 sec exceeded" | ok, 1 row(s): 1 |
| direct-ma131 | timeout: one-row SLEEP |  | error 1969 70100 "Query was interrupted: execution time limit 0.2 sec exceeded" | ok, 1 row(s): 1 |
| direct-ma131 | timeout: UPDATE |  | error 1969 70100 "Query was interrupted: execution time limit 0.2 sec exceeded" | ok, 1 row(s): 1 |
| direct-ma131 | timeout: INSERT ... SELECT |  | error 1969 70100 "Query was interrupted: execution time limit 0.2 sec exceeded" | ok, 1 row(s): 1 |

## Steps

| target | cell | variants | server | started | finished |
| --- | --- | --- | --- | --- | --- |
| direct-ma114 | behaviour | - | 11.4.14-MariaDB-ubu2404 | 13:25:09 | 13:25:12 |
| direct-ma114 | idle | F1 F2 | 11.4.14-MariaDB-ubu2404 | 13:25:12 | 13:25:32 |
| direct-ma114 | pipeline | F1 F5 | 11.4.14-MariaDB-ubu2404 | 13:31:28 | 13:32:52 |
| direct-ma114 | reach | F0 F1 F2 F3 F4 F5 | 11.4.14-MariaDB-ubu2404 | 13:24:27 | 13:25:09 |
| direct-ma114 | sweep | F0 | 11.4.14-MariaDB-ubu2404 | 13:25:32 | 13:26:44 |
| direct-ma114 | sweep | F1 | 11.4.14-MariaDB-ubu2404 | 13:26:44 | 13:27:34 |
| direct-ma114 | sweep | F2 | 11.4.14-MariaDB-ubu2404 | 13:27:34 | 13:28:35 |
| direct-ma114 | sweep | F3 | 11.4.14-MariaDB-ubu2404 | 13:28:35 | 13:29:45 |
| direct-ma114 | sweep | F4 | 11.4.14-MariaDB-ubu2404 | 13:29:45 | 13:30:34 |
| direct-ma114 | sweep | F5 | 11.4.14-MariaDB-ubu2404 | 13:30:34 | 13:31:28 |
| direct-ma131 | behaviour | - | 13.1.2-MariaDB-ubu2604 | 13:33:34 | 13:33:37 |
| direct-ma131 | idle | F1 F2 | 13.1.2-MariaDB-ubu2604 | 13:33:37 | 13:33:57 |
| direct-ma131 | pipeline | F1 F5 | 13.1.2-MariaDB-ubu2604 | 13:39:04 | 13:40:28 |
| direct-ma131 | reach | F0 F1 F2 F3 F4 F5 | 13.1.2-MariaDB-ubu2604 | 13:32:52 | 13:33:34 |
| direct-ma131 | sweep | F0 | 13.1.2-MariaDB-ubu2604 | 13:33:57 | 13:34:51 |
| direct-ma131 | sweep | F1 | 13.1.2-MariaDB-ubu2604 | 13:34:51 | 13:35:34 |
| direct-ma131 | sweep | F2 | 13.1.2-MariaDB-ubu2604 | 13:35:35 | 13:36:18 |
| direct-ma131 | sweep | F3 | 13.1.2-MariaDB-ubu2604 | 13:36:18 | 13:37:27 |
| direct-ma131 | sweep | F4 | 13.1.2-MariaDB-ubu2604 | 13:37:27 | 13:38:16 |
| direct-ma131 | sweep | F5 | 13.1.2-MariaDB-ubu2604 | 13:38:16 | 13:39:04 |
| direct-my84 | behaviour | - | 8.4.13 | 13:19:45 | 13:19:48 |
| direct-my84 | idle | F1 F2 | 8.4.13 | 13:19:48 | 13:20:09 |
| direct-my84 | pipeline | F1 | 8.4.13 | 13:21:46 | 13:21:55 |
| direct-my84 | reach | F0 F1 F2 | 8.4.13 | 13:19:25 | 13:19:45 |
| direct-my84 | sweep | F0 | 8.4.13 | 13:20:09 | 13:20:39 |
| direct-my84 | sweep | F1 | 8.4.13 | 13:20:39 | 13:21:12 |
| direct-my84 | sweep | F2 | 8.4.13 | 13:21:12 | 13:21:46 |
| direct-my97 | behaviour | - | 9.7.4 | 13:22:15 | 13:22:18 |
| direct-my97 | idle | F1 F2 | 9.7.4 | 13:22:18 | 13:22:39 |
| direct-my97 | pipeline | F1 | 9.7.4 | 13:24:18 | 13:24:27 |
| direct-my97 | reach | F0 F1 F2 | 9.7.4 | 13:21:55 | 13:22:15 |
| direct-my97 | sweep | F0 | 9.7.4 | 13:22:39 | 13:23:09 |
| direct-my97 | sweep | F1 | 9.7.4 | 13:23:09 | 13:23:44 |
| direct-my97 | sweep | F2 | 9.7.4 | 13:23:44 | 13:24:18 |
| maxscale-ma114 | cross | F0 | 11.4.14-MariaDB-ubu2404 | 13:44:17 | 13:45:01 |
| maxscale-ma114 | cross | F1 | 11.4.14-MariaDB-ubu2404 | 13:47:57 | 13:48:47 |
| maxscale-ma114 | cross | F2 | 11.4.14-MariaDB-ubu2404 | 13:51:36 | 13:52:26 |
| maxscale-ma114 | idle | F1 F2 | 11.4.14-MariaDB-ubu2404 | 13:40:51 | 13:41:18 |
| maxscale-ma114 | ids | - | 11.4.14-MariaDB-ubu2404 | 13:41:19 | 13:41:31 |
| maxscale-ma114 | pipeline | F1 | 11.4.14-MariaDB-ubu2404 | 13:41:32 | 13:42:05 |
| maxscale-ma114 | reach | F0 F1 F2 | 11.4.14-MariaDB-ubu2404 | 13:40:29 | 13:40:50 |
| maxscale-ma114 | sweep | F0 | 11.4.14-MariaDB-ubu2404 | 13:42:07 | 13:44:15 |
| maxscale-ma114 | sweep | F1 | 11.4.14-MariaDB-ubu2404 | 13:45:02 | 13:47:56 |
| maxscale-ma114 | sweep | F2 | 11.4.14-MariaDB-ubu2404 | 13:48:49 | 13:51:35 |
| maxscale-ma131 | cross | F0 | 13.1.2-MariaDB-ubu2604 | 13:56:21 | 13:57:04 |
| maxscale-ma131 | cross | F1 | 13.1.2-MariaDB-ubu2604 | 14:00:15 | 14:01:05 |
| maxscale-ma131 | cross | F2 | 13.1.2-MariaDB-ubu2604 | 14:04:12 | 14:05:01 |
| maxscale-ma131 | idle | F1 F2 | 13.1.2-MariaDB-ubu2604 | 13:52:50 | 13:53:17 |
| maxscale-ma131 | ids | - | 13.1.2-MariaDB-ubu2604 | 13:53:18 | 13:53:29 |
| maxscale-ma131 | pipeline | F1 | 13.1.2-MariaDB-ubu2604 | 13:53:30 | 13:54:05 |
| maxscale-ma131 | reach | F0 F1 F2 | 13.1.2-MariaDB-ubu2604 | 13:52:28 | 13:52:49 |
| maxscale-ma131 | sweep | F0 | 13.1.2-MariaDB-ubu2604 | 13:54:07 | 13:56:20 |
| maxscale-ma131 | sweep | F1 | 13.1.2-MariaDB-ubu2604 | 13:57:05 | 14:00:13 |
| maxscale-ma131 | sweep | F2 | 13.1.2-MariaDB-ubu2604 | 14:01:07 | 14:04:11 |
| maxshared-ma114 | cross | F0 | 11.4.14-MariaDB-ubu2404 | 14:22:39 | 14:22:54 |
| maxshared-ma114 | cross | F1 | 11.4.14-MariaDB-ubu2404 | 14:22:18 | 14:22:33 |
| maxshared-ma114 | cross | F2 | 11.4.14-MariaDB-ubu2404 | 14:22:55 | 14:23:11 |
| maxshared-ma114 | idle | F1 F2 | 11.4.14-MariaDB-ubu2404 | 14:05:56 | 14:19:17 |
| maxshared-ma114 | ids | - | 11.4.14-MariaDB-ubu2404 | 14:19:18 | 14:19:28 |
| maxshared-ma114 | reach | F0 F1 F2 | 11.4.14-MariaDB-ubu2404 | 14:05:03 | 14:05:54 |
| maxshared-ma131 | cross | F0 | 13.1.2-MariaDB-ubu2604 | 14:23:12 | 14:23:28 |
| maxshared-ma131 | cross | F1 | 13.1.2-MariaDB-ubu2604 | 14:23:29 | 14:23:45 |
| maxshared-ma131 | cross | F2 | 13.1.2-MariaDB-ubu2604 | 14:23:46 | 14:24:02 |
| maxshared-ma131 | ids | - | 13.1.2-MariaDB-ubu2604 | 14:22:06 | 14:22:16 |
| maxshared-ma131 | reach | F0 F1 F2 | 13.1.2-MariaDB-ubu2604 | 14:21:13 | 14:22:05 |
| proxysql-ma114 | cross | F0 | 11.4.14-MariaDB-ubu2404 | 13:23:14 | 13:24:27 |
| proxysql-ma114 | cross | F1 | 11.4.14-MariaDB-ubu2404 | 13:27:34 | 13:29:48 |
| proxysql-ma114 | cross | F2 | 11.4.14-MariaDB-ubu2404 | 13:33:46 | 13:35:00 |
| proxysql-ma114 | idle | F1 F2 | 11.4.14-MariaDB-ubu2404 | 13:19:49 | 13:20:15 |
| proxysql-ma114 | ids | - | 11.4.14-MariaDB-ubu2404 | 13:20:16 | 13:20:18 |
| proxysql-ma114 | pipeline | F1 | 11.4.14-MariaDB-ubu2404 | 13:20:19 | 13:20:59 |
| proxysql-ma114 | reach | F0 F1 F2 | 11.4.14-MariaDB-ubu2404 | 13:19:27 | 13:19:48 |
| proxysql-ma114 | sweep | F0 | 11.4.14-MariaDB-ubu2404 | 13:21:00 | 13:23:13 |
| proxysql-ma114 | sweep | F1 | 11.4.14-MariaDB-ubu2404 | 13:24:28 | 13:27:33 |
| proxysql-ma114 | sweep | F2 | 11.4.14-MariaDB-ubu2404 | 13:29:50 | 13:33:44 |
| proxysql-ma131 | cross | F0 | 13.1.2-MariaDB-ubu2604 | 13:41:02 | 13:42:18 |
| proxysql-ma131 | cross | F1 | 13.1.2-MariaDB-ubu2604 | 13:44:35 | 13:45:45 |
| proxysql-ma131 | cross | F2 | 13.1.2-MariaDB-ubu2604 | 13:48:04 | 13:49:18 |
| proxysql-ma131 | idle | F1 F2 | 13.1.2-MariaDB-ubu2604 | 13:35:34 | 13:36:09 |
| proxysql-ma131 | ids | - | 13.1.2-MariaDB-ubu2604 | 13:36:10 | 13:36:13 |
| proxysql-ma131 | pipeline | F1 | 13.1.2-MariaDB-ubu2604 | 13:36:14 | 13:37:25 |
| proxysql-ma131 | reach | F0 F1 F2 | 13.1.2-MariaDB-ubu2604 | 13:35:01 | 13:35:32 |
| proxysql-ma131 | sweep | F0 | 13.1.2-MariaDB-ubu2604 | 13:37:27 | 13:41:01 |
| proxysql-ma131 | sweep | F1 | 13.1.2-MariaDB-ubu2604 | 13:42:19 | 13:44:34 |
| proxysql-ma131 | sweep | F2 | 13.1.2-MariaDB-ubu2604 | 13:45:46 | 13:48:03 |
| proxysql-my84 | cross | F0 | 8.4.13 | 13:52:54 | 13:54:05 |
| proxysql-my84 | cross | F1 | 8.4.13 | 13:56:20 | 13:57:33 |
| proxysql-my84 | cross | F2 | 8.4.13 | 13:59:53 | 14:01:03 |
| proxysql-my84 | idle | F1 F2 | 8.4.13 | 13:49:42 | 13:50:08 |
| proxysql-my84 | ids | - | 8.4.13 | 13:50:09 | 13:50:11 |
| proxysql-my84 | pipeline | F1 | 8.4.13 | 13:50:12 | 13:50:46 |
| proxysql-my84 | reach | F0 F1 F2 | 8.4.13 | 13:49:20 | 13:49:41 |
| proxysql-my84 | sweep | F0 | 8.4.13 | 13:50:47 | 13:52:52 |
| proxysql-my84 | sweep | F1 | 8.4.13 | 13:54:06 | 13:56:19 |
| proxysql-my84 | sweep | F2 | 8.4.13 | 13:57:34 | 13:59:52 |
| proxysql-my97 | cross | F0 | 9.7.4 | 14:04:43 | 14:05:54 |
| proxysql-my97 | cross | F1 | 9.7.4 | 14:08:13 | 14:09:26 |
| proxysql-my97 | cross | F2 | 9.7.4 | 14:11:46 | 14:12:58 |
| proxysql-my97 | idle | F1 F2 | 9.7.4 | 14:01:26 | 14:01:53 |
| proxysql-my97 | ids | - | 9.7.4 | 14:01:54 | 14:01:56 |
| proxysql-my97 | pipeline | F1 | 9.7.4 | 14:01:57 | 14:02:31 |
| proxysql-my97 | reach | F0 F1 F2 | 9.7.4 | 14:01:04 | 14:01:25 |
| proxysql-my97 | sweep | F0 | 9.7.4 | 14:02:32 | 14:04:42 |
| proxysql-my97 | sweep | F1 | 9.7.4 | 14:05:56 | 14:08:12 |
| proxysql-my97 | sweep | F2 | 9.7.4 | 14:09:27 | 14:11:45 |
