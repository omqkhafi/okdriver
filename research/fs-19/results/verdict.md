# FS-19 verdict

Rule frozen at 2026-12-22T20:31:06.006Z (rules d7140d3f34a1, protocol 2e84d904d0a8).

**Outcome (b)**, variant F1.

## Late hits in the deciding cells

Late hits / cancels sent (fence-absorbed 57014 in brackets). F0 is the baseline.

| target | server | F0 | F1 | F2 | F3 |
| --- | --- | --- | --- | --- | --- |
| direct-pg14 | 14.25 (Debian 14.25-1.pgdg13+1) | 1505 / 2557 | 0 / 2647 | 0 / 2680 | 0 / 2617 |
| direct-pg19 | 19.0 (Debian 19.0-1.pgdg13+1) | 1688 / 2678 | 0 / 2729 | 0 / 2728 | 0 / 2730 |
| pgbouncer | 19.0 (Debian 19.0-1.pgdg13+1) | 897 / 3112 | 0 / 3122 | 0 / 3077 | 0 / 3123 |
| supavisor | 19.0 (Debian 19.0-1.pgdg13+1) | 2158 / 3603 | 1744 / 3742 | 1550 / 3629 | 1331 / 3852 |
| pgdog | 19.0 (Debian 19.0-1.pgdg13+1) | 914 / 3188 | 0 / 3203 | 0 / 3081 | 0 / 3164 |
| odyssey | 19.0 (Debian 19.0-1.pgdg13+1) | 731 / 3071 | 0 / 3124 | 0 / 3195 | 0 / 3075 |

## Reach: cancel 100 ms into pg_sleep(0.5)

| target | sent | on target | late | absorbed | no effect | conn lost | not closed | cancel to 57014 ms p50/p99 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| direct-pg14 | 50 | 50 | 0 | 0 | 0 | 0 | 0 | 2.18 / 3.8 |
| direct-pg19 | 50 | 50 | 0 | 0 | 0 | 0 | 0 | 2.3 / 4.76 |
| pgbouncer | 50 | 50 | 0 | 0 | 0 | 0 | 0 | 2.74 / 4.03 |
| supavisor | 50 | 50 | 0 | 0 | 0 | 0 | 0 | 3.11 / 3.77 |
| pgdog | 50 | 50 | 0 | 0 | 0 | 0 | 0 | 2.64 / 4.42 |
| odyssey | 50 | 50 | 0 | 0 | 0 | 0 | 0 | 2.8 / 4.9 |

## Sweep

| target | variant | cancel delay ms | statement ms | sent | on target | late | absorbed | no effect | conn lost | not closed | added ms p50/p99 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| direct-pg14 | F0 | 0 | 0 | 261 | 0 | 244 | 0 | 17 | 0 | 0 | 0.01 / 0.06 |
| direct-pg14 | F1 | 0 | 0 | 284 | 0 | 0 | 0 | 284 | 0 | 0 | 2.2 / 3.6 |
| direct-pg14 | F2 | 0 | 0 | 291 | 0 | 0 | 0 | 291 | 0 | 0 | 2.42 / 4.23 |
| direct-pg14 | F3 | 0 | 0 | 265 | 0 | 0 | 0 | 265 | 0 | 0 | 2.33 / 3.76 |
| direct-pg14 | F0 | 0 | 2 | 577 | 281 | 196 | 0 | 100 | 0 | 0 | 0.02 / 0.07 |
| direct-pg14 | F1 | 0 | 2 | 584 | 285 | 0 | 0 | 299 | 0 | 0 | 1.35 / 3.15 |
| direct-pg14 | F2 | 0 | 2 | 610 | 297 | 0 | 0 | 313 | 0 | 0 | 1.61 / 3.32 |
| direct-pg14 | F3 | 0 | 2 | 585 | 293 | 0 | 0 | 292 | 0 | 0 | 1.58 / 3.16 |
| direct-pg14 | F0 | 0 | 10 | 599 | 394 | 140 | 0 | 65 | 0 | 0 | 0.01 / 0.05 |
| direct-pg14 | F1 | 0 | 10 | 598 | 393 | 0 | 0 | 205 | 0 | 0 | 1.23 / 2.77 |
| direct-pg14 | F2 | 0 | 10 | 593 | 383 | 0 | 0 | 210 | 0 | 0 | 1.63 / 3.18 |
| direct-pg14 | F3 | 0 | 10 | 606 | 374 | 0 | 0 | 232 | 0 | 0 | 1.71 / 3.44 |
| direct-pg14 | F0 | 5 | 0 | 52 | 0 | 52 | 0 | 0 | 0 | 0 | 0.01 / 0.02 |
| direct-pg14 | F1 | 5 | 0 | 68 | 0 | 0 | 0 | 68 | 0 | 0 | 7.05 / 8.32 |
| direct-pg14 | F2 | 5 | 0 | 69 | 0 | 0 | 0 | 69 | 0 | 0 | 7.31 / 8.37 |
| direct-pg14 | F3 | 5 | 0 | 52 | 0 | 0 | 0 | 52 | 0 | 0 | 7.3 / 9.65 |
| direct-pg14 | F0 | 5 | 2 | 83 | 0 | 83 | 0 | 0 | 0 | 0 | 0.01 / 0.03 |
| direct-pg14 | F1 | 5 | 2 | 85 | 0 | 0 | 0 | 85 | 0 | 0 | 5.83 / 7.38 |
| direct-pg14 | F2 | 5 | 2 | 87 | 0 | 0 | 0 | 87 | 0 | 0 | 5.93 / 7.71 |
| direct-pg14 | F3 | 5 | 2 | 88 | 0 | 0 | 0 | 88 | 0 | 0 | 6.09 / 7.98 |
| direct-pg14 | F0 | 5 | 10 | 88 | 0 | 88 | 0 | 0 | 0 | 0 | 0.01 / 0.04 |
| direct-pg14 | F1 | 5 | 10 | 82 | 0 | 0 | 0 | 82 | 0 | 0 | 5.26 / 7.67 |
| direct-pg14 | F2 | 5 | 10 | 77 | 0 | 0 | 0 | 77 | 0 | 0 | 6.31 / 7.62 |
| direct-pg14 | F3 | 5 | 10 | 85 | 0 | 0 | 0 | 85 | 0 | 0 | 5.9 / 7.79 |
| direct-pg14 | F0 | 20 | 0 | 68 | 0 | 68 | 0 | 0 | 0 | 0 | 0.01 / 0.03 |
| direct-pg14 | F1 | 20 | 0 | 71 | 0 | 0 | 0 | 71 | 0 | 0 | 22.09 / 22.88 |
| direct-pg14 | F2 | 20 | 0 | 85 | 0 | 0 | 0 | 85 | 0 | 0 | 22.6 / 24.1 |
| direct-pg14 | F3 | 20 | 0 | 57 | 0 | 0 | 0 | 57 | 0 | 0 | 22.51 / 23.53 |
| direct-pg14 | F0 | 20 | 2 | 79 | 0 | 79 | 0 | 0 | 0 | 0 | 0.01 / 0.04 |
| direct-pg14 | F1 | 20 | 2 | 83 | 0 | 0 | 0 | 83 | 0 | 0 | 21.23 / 23.39 |
| direct-pg14 | F2 | 20 | 2 | 82 | 0 | 0 | 0 | 82 | 0 | 0 | 21.5 / 22.9 |
| direct-pg14 | F3 | 20 | 2 | 81 | 0 | 0 | 0 | 81 | 0 | 0 | 21.63 / 24.36 |
| direct-pg14 | F0 | 20 | 10 | 87 | 0 | 87 | 0 | 0 | 0 | 0 | 0.01 / 0.03 |
| direct-pg14 | F1 | 20 | 10 | 87 | 0 | 0 | 0 | 87 | 0 | 0 | 20.59 / 22.71 |
| direct-pg14 | F2 | 20 | 10 | 86 | 0 | 0 | 0 | 86 | 0 | 0 | 20.85 / 23.22 |
| direct-pg14 | F3 | 20 | 10 | 86 | 0 | 0 | 0 | 86 | 0 | 0 | 20.87 / 22.73 |
| direct-pg19 | F0 | 0 | 0 | 377 | 0 | 366 | 0 | 11 | 0 | 0 | 0.01 / 0.05 |
| direct-pg19 | F1 | 0 | 0 | 371 | 0 | 0 | 0 | 371 | 0 | 0 | 2.53 / 3.64 |
| direct-pg19 | F2 | 0 | 0 | 366 | 0 | 0 | 0 | 366 | 0 | 0 | 2.9 / 4.36 |
| direct-pg19 | F3 | 0 | 0 | 375 | 0 | 0 | 0 | 375 | 0 | 0 | 2.92 / 4.19 |
| direct-pg19 | F0 | 0 | 2 | 580 | 258 | 230 | 0 | 92 | 0 | 0 | 0.02 / 0.07 |
| direct-pg19 | F1 | 0 | 2 | 586 | 260 | 0 | 0 | 326 | 0 | 0 | 1.59 / 3.05 |
| direct-pg19 | F2 | 0 | 2 | 615 | 270 | 0 | 0 | 345 | 0 | 0 | 1.92 / 3.59 |
| direct-pg19 | F3 | 0 | 2 | 585 | 260 | 0 | 0 | 325 | 0 | 0 | 1.86 / 3.51 |
| direct-pg19 | F0 | 0 | 10 | 595 | 366 | 168 | 0 | 61 | 0 | 0 | 0.02 / 0.07 |
| direct-pg19 | F1 | 0 | 10 | 591 | 362 | 0 | 0 | 229 | 0 | 0 | 1.38 / 3.3 |
| direct-pg19 | F2 | 0 | 10 | 573 | 375 | 0 | 0 | 198 | 0 | 0 | 1.45 / 3.14 |
| direct-pg19 | F3 | 0 | 10 | 583 | 368 | 0 | 0 | 215 | 0 | 0 | 1.67 / 3.39 |
| direct-pg19 | F0 | 5 | 0 | 45 | 0 | 45 | 0 | 0 | 0 | 0 | 0.01 / 0.03 |
| direct-pg19 | F1 | 5 | 0 | 60 | 0 | 0 | 0 | 60 | 0 | 0 | 7.09 / 8.25 |
| direct-pg19 | F2 | 5 | 0 | 82 | 0 | 0 | 0 | 82 | 0 | 0 | 7.41 / 8.78 |
| direct-pg19 | F3 | 5 | 0 | 61 | 0 | 0 | 0 | 61 | 0 | 0 | 7.39 / 8.63 |
| direct-pg19 | F0 | 5 | 2 | 86 | 0 | 86 | 0 | 0 | 0 | 0 | 0.01 / 0.04 |
| direct-pg19 | F1 | 5 | 2 | 84 | 0 | 0 | 0 | 84 | 0 | 0 | 6.04 / 8.2 |
| direct-pg19 | F2 | 5 | 2 | 89 | 0 | 0 | 0 | 89 | 0 | 0 | 6.33 / 8.02 |
| direct-pg19 | F3 | 5 | 2 | 86 | 0 | 0 | 0 | 86 | 0 | 0 | 6.19 / 8.11 |
| direct-pg19 | F0 | 5 | 10 | 88 | 0 | 88 | 0 | 0 | 0 | 0 | 0.01 / 0.06 |
| direct-pg19 | F1 | 5 | 10 | 85 | 0 | 0 | 0 | 85 | 0 | 0 | 5.46 / 7.95 |
| direct-pg19 | F2 | 5 | 10 | 79 | 0 | 0 | 0 | 79 | 0 | 0 | 6.18 / 7.92 |
| direct-pg19 | F3 | 5 | 10 | 89 | 0 | 0 | 0 | 89 | 0 | 0 | 5.92 / 11.5 |
| direct-pg19 | F0 | 20 | 0 | 68 | 0 | 68 | 0 | 0 | 0 | 0 | 0.01 / 0.03 |
| direct-pg19 | F1 | 20 | 0 | 67 | 0 | 0 | 0 | 67 | 0 | 0 | 22.41 / 25.24 |
| direct-pg19 | F2 | 20 | 0 | 57 | 0 | 0 | 0 | 57 | 0 | 0 | 22.68 / 24.29 |
| direct-pg19 | F3 | 20 | 0 | 65 | 0 | 0 | 0 | 65 | 0 | 0 | 22.8 / 24.78 |
| direct-pg19 | F0 | 20 | 2 | 86 | 0 | 86 | 0 | 0 | 0 | 0 | 0.01 / 0.02 |
| direct-pg19 | F1 | 20 | 2 | 88 | 0 | 0 | 0 | 88 | 0 | 0 | 21.31 / 23.5 |
| direct-pg19 | F2 | 20 | 2 | 83 | 0 | 0 | 0 | 83 | 0 | 0 | 21.39 / 23.45 |
| direct-pg19 | F3 | 20 | 2 | 88 | 0 | 0 | 0 | 88 | 0 | 0 | 21.91 / 23.73 |
| direct-pg19 | F0 | 20 | 10 | 85 | 0 | 85 | 0 | 0 | 0 | 0 | 0.01 / 0.05 |
| direct-pg19 | F1 | 20 | 10 | 86 | 0 | 0 | 0 | 86 | 0 | 0 | 20.67 / 22.6 |
| direct-pg19 | F2 | 20 | 10 | 89 | 0 | 0 | 0 | 89 | 0 | 0 | 21.15 / 23.45 |
| direct-pg19 | F3 | 20 | 10 | 85 | 0 | 0 | 0 | 85 | 0 | 0 | 21.05 / 23.04 |
| pgbouncer | F1 | 0 | 0 | 469 | 0 | 0 | 0 | 469 | 0 | 0 | 0.4 / 2.77 |
| pgbouncer | F1 | 0 | 2 | 656 | 215 | 0 | 0 | 441 | 0 | 0 | 1.16 / 2.45 |
| pgbouncer | F1 | 0 | 10 | 634 | 321 | 0 | 0 | 313 | 0 | 0 | 1.14 / 2.54 |
| pgbouncer | F1 | 5 | 0 | 69 | 0 | 0 | 0 | 69 | 0 | 0 | 0.34 / 6.74 |
| pgbouncer | F1 | 5 | 2 | 92 | 0 | 0 | 0 | 92 | 0 | 0 | 5.3 / 7.15 |
| pgbouncer | F1 | 5 | 10 | 88 | 0 | 0 | 0 | 88 | 0 | 0 | 4.82 / 6.97 |
| pgbouncer | F1 | 20 | 0 | 67 | 0 | 0 | 0 | 67 | 0 | 0 | 0.3 / 21.98 |
| pgbouncer | F1 | 20 | 2 | 88 | 0 | 0 | 0 | 88 | 0 | 0 | 20.52 / 22.46 |
| pgbouncer | F1 | 20 | 10 | 93 | 0 | 0 | 0 | 93 | 0 | 0 | 20.17 / 22.87 |
| pgbouncer | F2 | 0 | 0 | 413 | 0 | 0 | 0 | 413 | 0 | 0 | 0.78 / 3.36 |
| pgbouncer | F2 | 0 | 2 | 639 | 209 | 0 | 0 | 430 | 0 | 0 | 1.55 / 3.11 |
| pgbouncer | F2 | 0 | 10 | 635 | 312 | 0 | 0 | 323 | 0 | 0 | 1.57 / 2.95 |
| pgbouncer | F2 | 5 | 0 | 85 | 0 | 0 | 0 | 85 | 0 | 0 | 0.77 / 7.93 |
| pgbouncer | F2 | 5 | 2 | 96 | 0 | 0 | 0 | 96 | 0 | 0 | 5.96 / 7.82 |
| pgbouncer | F2 | 5 | 10 | 87 | 0 | 0 | 0 | 87 | 0 | 0 | 5.46 / 9.31 |
| pgbouncer | F2 | 20 | 0 | 69 | 0 | 0 | 0 | 69 | 0 | 0 | 0.71 / 23.45 |
| pgbouncer | F2 | 20 | 2 | 90 | 0 | 0 | 0 | 90 | 0 | 0 | 21.2 / 23.27 |
| pgbouncer | F2 | 20 | 10 | 89 | 0 | 0 | 0 | 89 | 0 | 0 | 20.56 / 22.57 |
| pgbouncer | F0 | 0 | 0 | 434 | 0 | 193 | 0 | 241 | 0 | 0 | 0.01 / 0.05 |
| pgbouncer | F0 | 0 | 2 | 659 | 207 | 73 | 0 | 379 | 0 | 0 | 0.01 / 0.05 |
| pgbouncer | F0 | 0 | 10 | 652 | 331 | 47 | 0 | 274 | 0 | 0 | 0.02 / 0.05 |
| pgbouncer | F0 | 5 | 0 | 67 | 0 | 27 | 0 | 40 | 0 | 0 | 0.01 / 0.05 |
| pgbouncer | F0 | 5 | 2 | 97 | 0 | 10 | 0 | 87 | 0 | 0 | 0.01 / 0.03 |
| pgbouncer | F0 | 5 | 10 | 90 | 0 | 9 | 0 | 81 | 0 | 0 | 0.01 / 0.02 |
| pgbouncer | F0 | 20 | 0 | 90 | 0 | 32 | 0 | 58 | 0 | 0 | 0.01 / 0.04 |
| pgbouncer | F0 | 20 | 2 | 92 | 0 | 13 | 0 | 79 | 0 | 0 | 0.01 / 0.02 |
| pgbouncer | F0 | 20 | 10 | 88 | 0 | 9 | 0 | 79 | 0 | 0 | 0.01 / 0.06 |
| pgbouncer | F3 | 0 | 0 | 417 | 0 | 0 | 0 | 417 | 0 | 0 | 0.81 / 3.2 |
| pgbouncer | F3 | 0 | 2 | 639 | 214 | 0 | 0 | 425 | 0 | 0 | 1.61 / 3.12 |
| pgbouncer | F3 | 0 | 10 | 656 | 346 | 0 | 0 | 310 | 0 | 0 | 1.52 / 3.32 |
| pgbouncer | F3 | 5 | 0 | 85 | 0 | 0 | 0 | 85 | 0 | 0 | 0.75 / 7.79 |
| pgbouncer | F3 | 5 | 2 | 89 | 0 | 0 | 0 | 89 | 0 | 0 | 5.92 / 9.1 |
| pgbouncer | F3 | 5 | 10 | 98 | 0 | 0 | 0 | 98 | 0 | 0 | 5.08 / 7.92 |
| pgbouncer | F3 | 20 | 0 | 80 | 0 | 0 | 0 | 80 | 0 | 0 | 0.74 / 23.8 |
| pgbouncer | F3 | 20 | 2 | 92 | 0 | 0 | 0 | 92 | 0 | 0 | 20.95 / 23.37 |
| pgbouncer | F3 | 20 | 10 | 89 | 0 | 0 | 0 | 89 | 0 | 0 | 20.56 / 22.38 |
| supavisor | F0 | 0 | 0 | 515 | 0 | 332 | 0 | 183 | 0 | 0 | 0.01 / 0.04 |
| supavisor | F0 | 0 | 2 | 641 | 156 | 294 | 0 | 191 | 0 | 0 | 0.01 / 0.06 |
| supavisor | F0 | 0 | 10 | 642 | 247 | 211 | 0 | 184 | 0 | 0 | 0.01 / 0.04 |
| supavisor | F0 | 5 | 0 | 61 | 0 | 44 | 0 | 17 | 0 | 0 | 0.01 / 0.03 |
| supavisor | F0 | 5 | 2 | 96 | 0 | 81 | 0 | 15 | 0 | 0 | 0.01 / 0.04 |
| supavisor | F0 | 5 | 10 | 91 | 0 | 78 | 0 | 13 | 0 | 0 | 0.01 / 0.05 |
| supavisor | F0 | 20 | 0 | 86 | 0 | 52 | 0 | 34 | 0 | 0 | 0.01 / 0.04 |
| supavisor | F0 | 20 | 2 | 90 | 0 | 83 | 0 | 7 | 0 | 0 | 0.01 / 0.05 |
| supavisor | F0 | 20 | 10 | 94 | 0 | 82 | 0 | 12 | 0 | 0 | 0.01 / 0.04 |
| supavisor | F3 | 0 | 0 | 630 | 0 | 85 | 0 | 545 | 0 | 0 | 1.11 / 2.06 |
| supavisor | F3 | 0 | 2 | 698 | 100 | 100 | 0 | 498 | 0 | 0 | 0.7 / 2.09 |
| supavisor | F3 | 0 | 10 | 664 | 197 | 68 | 0 | 399 | 0 | 0 | 0.62 / 1.83 |
| supavisor | F3 | 5 | 0 | 88 | 0 | 36 | 0 | 52 | 0 | 0 | 0.97 / 1.84 |
| supavisor | F3 | 5 | 2 | 92 | 0 | 74 | 0 | 18 | 0 | 0 | 0.58 / 1.79 |
| supavisor | F3 | 5 | 10 | 97 | 0 | 74 | 0 | 23 | 0 | 0 | 0.62 / 1.61 |
| supavisor | F3 | 20 | 0 | 100 | 0 | 53 | 0 | 47 | 0 | 0 | 0.95 / 2.09 |
| supavisor | F3 | 20 | 2 | 94 | 0 | 70 | 0 | 24 | 0 | 0 | 0.78 / 1.75 |
| supavisor | F3 | 20 | 10 | 93 | 0 | 78 | 0 | 15 | 0 | 0 | 0.73 / 1.78 |
| supavisor | F2 | 0 | 0 | 447 | 0 | 108 | 0 | 339 | 0 | 0 | 0.66 / 1.47 |
| supavisor | F2 | 0 | 2 | 646 | 140 | 185 | 0 | 321 | 0 | 0 | 0.24 / 1.05 |
| supavisor | F2 | 0 | 10 | 651 | 229 | 153 | 0 | 269 | 0 | 0 | 0.28 / 1.11 |
| supavisor | F2 | 5 | 0 | 98 | 0 | 44 | 0 | 54 | 0 | 0 | 0.62 / 1.54 |
| supavisor | F2 | 5 | 2 | 95 | 0 | 73 | 0 | 22 | 0 | 0 | 0.27 / 1.2 |
| supavisor | F2 | 5 | 10 | 91 | 0 | 76 | 0 | 15 | 0 | 0 | 0.25 / 1.06 |
| supavisor | F2 | 20 | 0 | 99 | 0 | 38 | 0 | 61 | 0 | 0 | 0.59 / 1.54 |
| supavisor | F2 | 20 | 2 | 91 | 0 | 67 | 0 | 24 | 0 | 0 | 0.23 / 1.64 |
| supavisor | F2 | 20 | 10 | 89 | 0 | 69 | 0 | 20 | 0 | 0 | 0.24 / 1.24 |
| supavisor | F1 | 0 | 0 | 556 | 0 | 149 | 0 | 407 | 0 | 0 | 0.39 / 1.03 |
| supavisor | F1 | 0 | 2 | 681 | 116 | 255 | 0 | 310 | 0 | 0 | 0.02 / 0.9 |
| supavisor | F1 | 0 | 10 | 634 | 206 | 182 | 0 | 246 | 0 | 0 | 0.02 / 0.83 |
| supavisor | F1 | 5 | 0 | 95 | 0 | 36 | 0 | 59 | 0 | 0 | 0.25 / 0.84 |
| supavisor | F1 | 5 | 2 | 97 | 0 | 79 | 0 | 18 | 0 | 0 | 0.01 / 0.82 |
| supavisor | F1 | 5 | 10 | 90 | 0 | 77 | 0 | 13 | 0 | 0 | 0.02 / 0.82 |
| supavisor | F1 | 20 | 0 | 75 | 0 | 26 | 0 | 49 | 0 | 0 | 0.27 / 0.66 |
| supavisor | F1 | 20 | 2 | 95 | 0 | 72 | 0 | 23 | 0 | 0 | 0.01 / 0.7 |
| supavisor | F1 | 20 | 10 | 94 | 0 | 74 | 0 | 20 | 0 | 0 | 0.01 / 0.85 |
| pgdog | F0 | 0 | 0 | 478 | 0 | 191 | 0 | 287 | 0 | 0 | 0.01 / 0.05 |
| pgdog | F0 | 0 | 2 | 679 | 189 | 80 | 0 | 410 | 0 | 0 | 0.01 / 0.06 |
| pgdog | F0 | 0 | 10 | 644 | 304 | 51 | 0 | 289 | 0 | 0 | 0.02 / 0.05 |
| pgdog | F0 | 5 | 0 | 90 | 0 | 31 | 0 | 59 | 0 | 0 | 0.01 / 0.05 |
| pgdog | F0 | 5 | 2 | 97 | 0 | 8 | 0 | 89 | 0 | 0 | 0.01 / 0.04 |
| pgdog | F0 | 5 | 10 | 91 | 0 | 11 | 0 | 80 | 0 | 0 | 0.01 / 0.04 |
| pgdog | F0 | 20 | 0 | 81 | 0 | 34 | 0 | 47 | 0 | 0 | 0.01 / 0.07 |
| pgdog | F0 | 20 | 2 | 90 | 0 | 11 | 0 | 79 | 0 | 0 | 0.01 / 0.03 |
| pgdog | F0 | 20 | 10 | 92 | 0 | 9 | 0 | 83 | 0 | 0 | 0.01 / 0.03 |
| pgdog | F2 | 0 | 0 | 382 | 0 | 0 | 0 | 382 | 0 | 0 | 0.58 / 2.97 |
| pgdog | F2 | 0 | 2 | 647 | 211 | 0 | 0 | 436 | 0 | 0 | 1.37 / 2.87 |
| pgdog | F2 | 0 | 10 | 644 | 293 | 0 | 0 | 351 | 0 | 0 | 1.38 / 3.31 |
| pgdog | F2 | 5 | 0 | 86 | 0 | 0 | 0 | 86 | 0 | 0 | 0.57 / 8.01 |
| pgdog | F2 | 5 | 2 | 100 | 0 | 0 | 0 | 100 | 0 | 0 | 5.86 / 8.11 |
| pgdog | F2 | 5 | 10 | 91 | 0 | 0 | 0 | 91 | 0 | 0 | 5.44 / 7.86 |
| pgdog | F2 | 20 | 0 | 89 | 0 | 0 | 0 | 89 | 0 | 0 | 0.58 / 23.25 |
| pgdog | F2 | 20 | 2 | 91 | 0 | 0 | 0 | 91 | 0 | 0 | 21.01 / 23.53 |
| pgdog | F2 | 20 | 10 | 89 | 0 | 0 | 0 | 89 | 0 | 0 | 21.04 / 23.06 |
| pgdog | F1 | 0 | 0 | 480 | 0 | 0 | 0 | 480 | 0 | 0 | 0.41 / 3.06 |
| pgdog | F1 | 0 | 2 | 663 | 220 | 0 | 0 | 443 | 0 | 0 | 1.13 / 2.51 |
| pgdog | F1 | 0 | 10 | 646 | 322 | 0 | 0 | 324 | 0 | 0 | 1.09 / 2.58 |
| pgdog | F1 | 5 | 0 | 73 | 0 | 0 | 0 | 73 | 0 | 0 | 0.36 / 7.8 |
| pgdog | F1 | 5 | 2 | 94 | 0 | 0 | 0 | 94 | 0 | 0 | 5.75 / 7.15 |
| pgdog | F1 | 5 | 10 | 89 | 0 | 0 | 0 | 89 | 0 | 0 | 5.2 / 7.39 |
| pgdog | F1 | 20 | 0 | 86 | 0 | 0 | 0 | 86 | 0 | 0 | 0.37 / 22.53 |
| pgdog | F1 | 20 | 2 | 90 | 0 | 0 | 0 | 90 | 0 | 0 | 20.67 / 22 |
| pgdog | F1 | 20 | 10 | 92 | 0 | 0 | 0 | 92 | 0 | 0 | 20.44 / 22.58 |
| pgdog | F3 | 0 | 0 | 425 | 0 | 0 | 0 | 425 | 0 | 0 | 0.79 / 3.99 |
| pgdog | F3 | 0 | 2 | 638 | 216 | 0 | 0 | 422 | 0 | 0 | 1.51 / 3.03 |
| pgdog | F3 | 0 | 10 | 663 | 333 | 0 | 0 | 330 | 0 | 0 | 1.55 / 3.43 |
| pgdog | F3 | 5 | 0 | 95 | 0 | 0 | 0 | 95 | 0 | 0 | 0.89 / 8.56 |
| pgdog | F3 | 5 | 2 | 98 | 0 | 0 | 0 | 98 | 0 | 0 | 6.15 / 8.46 |
| pgdog | F3 | 5 | 10 | 88 | 0 | 0 | 0 | 88 | 0 | 0 | 5.75 / 7.85 |
| pgdog | F3 | 20 | 0 | 93 | 0 | 0 | 0 | 93 | 0 | 0 | 0.79 / 23.31 |
| pgdog | F3 | 20 | 2 | 90 | 0 | 0 | 0 | 90 | 0 | 0 | 21.52 / 23.05 |
| pgdog | F3 | 20 | 10 | 90 | 0 | 0 | 0 | 90 | 0 | 0 | 21.08 / 23.29 |
| odyssey | F0 | 0 | 0 | 417 | 0 | 110 | 0 | 307 | 0 | 0 | 0.01 / 0.06 |
| odyssey | F0 | 0 | 2 | 615 | 171 | 42 | 0 | 402 | 0 | 0 | 0.01 / 0.06 |
| odyssey | F0 | 0 | 10 | 661 | 245 | 28 | 0 | 388 | 0 | 0 | 0.02 / 0.08 |
| odyssey | F0 | 5 | 0 | 86 | 0 | 15 | 0 | 71 | 0 | 0 | 0.01 / 0.09 |
| odyssey | F0 | 5 | 2 | 87 | 0 | 4 | 0 | 83 | 0 | 0 | 0.01 / 0.03 |
| odyssey | F0 | 5 | 10 | 89 | 0 | 5 | 0 | 84 | 0 | 0 | 0.03 / 0.14 |
| odyssey | F0 | 20 | 0 | 87 | 0 | 25 | 0 | 62 | 0 | 0 | 0.02 / 0.08 |
| odyssey | F0 | 20 | 2 | 89 | 0 | 7 | 0 | 82 | 0 | 0 | 0.01 / 0.04 |
| odyssey | F0 | 20 | 10 | 91 | 0 | 5 | 0 | 86 | 0 | 0 | 0.01 / 0.19 |
| odyssey | F2 | 0 | 0 | 484 | 0 | 0 | 0 | 484 | 0 | 0 | 3.17 / 4.76 |
| odyssey | F2 | 0 | 2 | 659 | 158 | 0 | 0 | 501 | 0 | 0 | 2.5 / 9.72 |
| odyssey | F2 | 0 | 10 | 648 | 263 | 0 | 0 | 385 | 0 | 0 | 2.12 / 9.4 |
| odyssey | F2 | 5 | 0 | 78 | 0 | 0 | 0 | 78 | 0 | 0 | 7.94 / 10.66 |
| odyssey | F2 | 5 | 2 | 89 | 0 | 0 | 0 | 89 | 0 | 0 | 6.79 / 8.24 |
| odyssey | F2 | 5 | 10 | 88 | 0 | 0 | 0 | 88 | 0 | 0 | 6.54 / 8.82 |
| odyssey | F2 | 20 | 0 | 79 | 0 | 0 | 0 | 79 | 0 | 0 | 23.26 / 24.82 |
| odyssey | F2 | 20 | 2 | 88 | 0 | 0 | 0 | 88 | 0 | 0 | 22.35 / 24.41 |
| odyssey | F2 | 20 | 10 | 89 | 0 | 0 | 0 | 89 | 0 | 0 | 21.9 / 24.2 |
| odyssey | F3 | 0 | 0 | 402 | 0 | 0 | 0 | 402 | 0 | 0 | 3.13 / 4.94 |
| odyssey | F3 | 0 | 2 | 640 | 183 | 0 | 0 | 457 | 0 | 0 | 2.39 / 10.15 |
| odyssey | F3 | 0 | 10 | 637 | 263 | 0 | 0 | 374 | 0 | 0 | 2.02 / 8.61 |
| odyssey | F3 | 5 | 0 | 89 | 0 | 0 | 0 | 89 | 0 | 0 | 7.91 / 9.12 |
| odyssey | F3 | 5 | 2 | 91 | 0 | 0 | 0 | 91 | 0 | 0 | 6.99 / 8.85 |
| odyssey | F3 | 5 | 10 | 85 | 0 | 0 | 0 | 85 | 0 | 0 | 6.59 / 8.68 |
| odyssey | F3 | 20 | 0 | 67 | 0 | 0 | 0 | 67 | 0 | 0 | 23.21 / 24.89 |
| odyssey | F3 | 20 | 2 | 91 | 0 | 0 | 0 | 91 | 0 | 0 | 21.88 / 23.69 |
| odyssey | F3 | 20 | 10 | 90 | 0 | 0 | 0 | 90 | 0 | 0 | 22.03 / 24.23 |
| odyssey | F1 | 0 | 0 | 470 | 0 | 0 | 0 | 470 | 0 | 0 | 3.19 / 4.49 |
| odyssey | F1 | 0 | 2 | 630 | 155 | 0 | 0 | 475 | 0 | 0 | 1.97 / 3.67 |
| odyssey | F1 | 0 | 10 | 632 | 231 | 0 | 0 | 401 | 0 | 0 | 1.7 / 4.03 |
| odyssey | F1 | 5 | 0 | 84 | 0 | 0 | 0 | 84 | 0 | 0 | 7.18 / 8.15 |
| odyssey | F1 | 5 | 2 | 89 | 0 | 0 | 0 | 89 | 0 | 0 | 6.22 / 7.91 |
| odyssey | F1 | 5 | 10 | 89 | 0 | 0 | 0 | 89 | 0 | 0 | 5.79 / 8.8 |
| odyssey | F1 | 20 | 0 | 80 | 0 | 0 | 0 | 80 | 0 | 0 | 22.64 / 23.67 |
| odyssey | F1 | 20 | 2 | 87 | 0 | 0 | 0 | 87 | 0 | 0 | 21.55 / 23.96 |
| odyssey | F1 | 20 | 10 | 86 | 0 | 0 | 0 | 86 | 0 | 0 | 21.4 / 23.36 |

## Another client on the same pooled backend (pool size 1)

| target | variant | cancel delay ms | sent | on target | late | absorbed | no effect | conn lost | not closed | other client statements | other client hit |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pgbouncer | F0 | 0 | 115 | 17 | 0 | 0 | 98 | 0 | 0 | 761 | 0 |
| pgbouncer | F1 | 0 | 132 | 34 | 0 | 0 | 98 | 0 | 0 | 795 | 0 |
| pgbouncer | F2 | 0 | 148 | 28 | 0 | 0 | 120 | 0 | 0 | 974 | 0 |
| pgbouncer | F3 | 0 | 139 | 26 | 0 | 0 | 113 | 0 | 0 | 946 | 0 |
| pgbouncer | F0 | 5 | 27 | 0 | 0 | 0 | 27 | 0 | 0 | 184 | 0 |
| pgbouncer | F1 | 5 | 29 | 0 | 0 | 0 | 29 | 0 | 0 | 188 | 0 |
| pgbouncer | F2 | 5 | 30 | 0 | 0 | 0 | 30 | 0 | 0 | 220 | 0 |
| pgbouncer | F3 | 5 | 27 | 0 | 0 | 0 | 27 | 0 | 0 | 211 | 0 |
| pgbouncer | F0 | 20 | 26 | 0 | 0 | 0 | 26 | 0 | 0 | 182 | 0 |
| pgbouncer | F1 | 20 | 26 | 0 | 0 | 0 | 26 | 0 | 0 | 182 | 0 |
| pgbouncer | F2 | 20 | 25 | 0 | 0 | 0 | 25 | 0 | 0 | 205 | 0 |
| pgbouncer | F3 | 20 | 26 | 0 | 0 | 0 | 26 | 0 | 0 | 208 | 0 |
| supavisor | F0 | 0 | 425 | 58 | 217 | 0 | 150 | 0 | 0 | 1138 | 3 |
| supavisor | F1 | 0 | 467 | 76 | 152 | 0 | 239 | 0 | 0 | 1360 | 1 |
| supavisor | F2 | 0 | 473 | 52 | 123 | 0 | 298 | 0 | 0 | 1427 | 4 |
| supavisor | F3 | 0 | 435 | 77 | 69 | 0 | 289 | 0 | 0 | 1386 | 3 |
| supavisor | F0 | 5 | 90 | 0 | 78 | 0 | 12 | 0 | 0 | 215 | 3 |
| supavisor | F1 | 5 | 92 | 0 | 64 | 0 | 28 | 0 | 0 | 236 | 0 |
| supavisor | F2 | 5 | 95 | 0 | 73 | 0 | 22 | 0 | 0 | 235 | 2 |
| supavisor | F3 | 5 | 89 | 0 | 72 | 0 | 17 | 0 | 0 | 217 | 2 |
| supavisor | F0 | 20 | 93 | 0 | 84 | 0 | 9 | 0 | 0 | 275 | 1 |
| supavisor | F1 | 20 | 90 | 0 | 66 | 0 | 24 | 0 | 0 | 274 | 0 |
| supavisor | F2 | 20 | 89 | 0 | 62 | 0 | 27 | 0 | 0 | 273 | 1 |
| supavisor | F3 | 20 | 93 | 0 | 70 | 0 | 23 | 0 | 0 | 282 | 0 |
| pgdog | F0 | 0 | 116 | 15 | 0 | 0 | 101 | 0 | 0 | 762 | 0 |
| pgdog | F1 | 0 | 146 | 32 | 0 | 0 | 114 | 0 | 0 | 823 | 0 |
| pgdog | F2 | 0 | 127 | 18 | 0 | 0 | 109 | 0 | 0 | 785 | 0 |
| pgdog | F3 | 0 | 134 | 32 | 0 | 0 | 102 | 0 | 0 | 933 | 0 |
| pgdog | F0 | 5 | 25 | 0 | 0 | 0 | 25 | 0 | 0 | 180 | 0 |
| pgdog | F1 | 5 | 26 | 0 | 0 | 0 | 26 | 0 | 0 | 183 | 0 |
| pgdog | F2 | 5 | 28 | 0 | 0 | 0 | 28 | 0 | 0 | 187 | 0 |
| pgdog | F3 | 5 | 29 | 0 | 0 | 0 | 29 | 0 | 0 | 218 | 0 |
| pgdog | F0 | 20 | 27 | 0 | 0 | 0 | 27 | 0 | 0 | 184 | 0 |
| pgdog | F1 | 20 | 26 | 0 | 0 | 0 | 26 | 0 | 0 | 183 | 0 |
| pgdog | F2 | 20 | 24 | 0 | 0 | 0 | 24 | 0 | 0 | 178 | 0 |
| pgdog | F3 | 20 | 27 | 0 | 0 | 0 | 27 | 0 | 0 | 211 | 0 |
| odyssey | F0 | 0 | 113 | 12 | 0 | 0 | 101 | 0 | 0 | 684 | 0 |
| odyssey | F1 | 0 | 130 | 17 | 0 | 0 | 113 | 0 | 0 | 791 | 0 |
| odyssey | F2 | 0 | 137 | 27 | 0 | 0 | 110 | 0 | 0 | 941 | 0 |
| odyssey | F3 | 0 | 122 | 27 | 0 | 0 | 95 | 0 | 0 | 897 | 0 |
| odyssey | F0 | 5 | 28 | 0 | 0 | 0 | 28 | 0 | 0 | 166 | 0 |
| odyssey | F1 | 5 | 26 | 0 | 0 | 0 | 26 | 0 | 0 | 183 | 0 |
| odyssey | F2 | 5 | 28 | 0 | 0 | 0 | 28 | 0 | 0 | 214 | 0 |
| odyssey | F3 | 5 | 26 | 0 | 0 | 0 | 26 | 0 | 0 | 209 | 0 |
| odyssey | F0 | 20 | 30 | 0 | 0 | 0 | 30 | 0 | 0 | 168 | 0 |
| odyssey | F1 | 20 | 26 | 0 | 0 | 0 | 26 | 0 | 0 | 182 | 0 |
| odyssey | F2 | 20 | 32 | 0 | 0 | 0 | 32 | 0 | 0 | 226 | 0 |
| odyssey | F3 | 20 | 29 | 0 | 0 | 0 | 29 | 0 | 0 | 218 | 0 |

## POST HOC (outside the frozen rule): another client with 2 ms statements, canceled statement 10 ms

| target | variant | cancel delay ms | sent | on target | late | absorbed | no effect | conn lost | not closed | other client statements | other client hit |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pgbouncer | F0 | 0 | 233 | 10 | 0 | 0 | 223 | 0 | 0 | 1241 | 0 |
| pgbouncer | F1 | 0 | 253 | 21 | 0 | 0 | 232 | 0 | 0 | 1293 | 0 |
| pgbouncer | F2 | 0 | 248 | 35 | 0 | 0 | 213 | 0 | 0 | 1535 | 0 |
| pgbouncer | F3 | 0 | 272 | 27 | 0 | 0 | 245 | 0 | 0 | 1621 | 0 |
| pgbouncer | F0 | 5 | 67 | 0 | 0 | 0 | 67 | 0 | 0 | 383 | 0 |
| pgbouncer | F1 | 5 | 85 | 0 | 0 | 0 | 85 | 0 | 0 | 437 | 0 |
| pgbouncer | F2 | 5 | 79 | 0 | 0 | 0 | 79 | 0 | 0 | 504 | 0 |
| pgbouncer | F3 | 5 | 79 | 0 | 0 | 0 | 79 | 0 | 0 | 496 | 0 |
| pgbouncer | F0 | 20 | 75 | 0 | 0 | 0 | 75 | 0 | 0 | 417 | 0 |
| pgbouncer | F1 | 20 | 74 | 0 | 0 | 0 | 74 | 0 | 0 | 406 | 0 |
| pgbouncer | F2 | 20 | 76 | 0 | 0 | 0 | 76 | 0 | 0 | 488 | 0 |
| pgbouncer | F3 | 20 | 68 | 0 | 0 | 0 | 68 | 0 | 0 | 458 | 0 |
| supavisor | F0 | 0 | 448 | 101 | 181 | 0 | 166 | 0 | 0 | 10033 | 13 |
| supavisor | F1 | 0 | 442 | 147 | 123 | 0 | 172 | 0 | 0 | 10940 | 10 |
| supavisor | F2 | 0 | 474 | 153 | 112 | 0 | 209 | 0 | 0 | 11328 | 14 |
| supavisor | F3 | 0 | 438 | 135 | 50 | 0 | 253 | 0 | 0 | 11744 | 15 |
| supavisor | F0 | 5 | 134 | 0 | 103 | 0 | 31 | 0 | 0 | 2929 | 15 |
| supavisor | F1 | 5 | 140 | 0 | 104 | 0 | 36 | 0 | 0 | 3085 | 13 |
| supavisor | F2 | 5 | 130 | 0 | 93 | 0 | 37 | 0 | 0 | 2943 | 16 |
| supavisor | F3 | 5 | 131 | 0 | 88 | 0 | 43 | 0 | 0 | 3034 | 18 |
| supavisor | F0 | 20 | 132 | 0 | 103 | 0 | 29 | 0 | 0 | 3458 | 16 |
| supavisor | F1 | 20 | 136 | 0 | 102 | 0 | 34 | 0 | 0 | 3588 | 16 |
| supavisor | F2 | 20 | 133 | 0 | 90 | 0 | 43 | 0 | 0 | 3634 | 19 |
| supavisor | F3 | 20 | 138 | 0 | 75 | 0 | 63 | 0 | 0 | 3713 | 27 |
| pgdog | F0 | 0 | 250 | 42 | 0 | 0 | 208 | 0 | 0 | 1313 | 0 |
| pgdog | F1 | 0 | 245 | 53 | 0 | 0 | 192 | 0 | 0 | 1299 | 0 |
| pgdog | F2 | 0 | 274 | 43 | 0 | 0 | 231 | 0 | 0 | 1376 | 0 |
| pgdog | F3 | 0 | 267 | 46 | 0 | 0 | 221 | 0 | 0 | 1633 | 0 |
| pgdog | F0 | 5 | 74 | 0 | 0 | 0 | 74 | 0 | 0 | 415 | 0 |
| pgdog | F1 | 5 | 77 | 0 | 0 | 0 | 77 | 0 | 0 | 419 | 0 |
| pgdog | F2 | 5 | 78 | 0 | 0 | 0 | 78 | 0 | 0 | 435 | 0 |
| pgdog | F3 | 5 | 83 | 0 | 0 | 0 | 83 | 0 | 0 | 524 | 0 |
| pgdog | F0 | 20 | 68 | 0 | 0 | 0 | 68 | 0 | 0 | 395 | 0 |
| pgdog | F1 | 20 | 86 | 0 | 0 | 0 | 86 | 0 | 0 | 456 | 0 |
| pgdog | F2 | 20 | 81 | 0 | 0 | 0 | 81 | 0 | 0 | 438 | 0 |
| pgdog | F3 | 20 | 77 | 0 | 0 | 0 | 77 | 0 | 0 | 503 | 0 |
| odyssey | F0 | 0 | 231 | 32 | 0 | 0 | 199 | 0 | 0 | 1088 | 0 |
| odyssey | F1 | 0 | 243 | 45 | 0 | 0 | 198 | 0 | 0 | 1274 | 0 |
| odyssey | F2 | 0 | 269 | 54 | 0 | 0 | 215 | 0 | 0 | 1621 | 0 |
| odyssey | F3 | 0 | 259 | 45 | 0 | 0 | 214 | 0 | 0 | 1578 | 0 |
| odyssey | F0 | 5 | 68 | 0 | 0 | 0 | 68 | 0 | 0 | 341 | 0 |
| odyssey | F1 | 5 | 73 | 0 | 0 | 0 | 73 | 0 | 0 | 402 | 0 |
| odyssey | F2 | 5 | 76 | 0 | 0 | 0 | 76 | 0 | 0 | 489 | 0 |
| odyssey | F3 | 5 | 80 | 0 | 0 | 0 | 80 | 0 | 0 | 502 | 0 |
| odyssey | F0 | 20 | 64 | 0 | 0 | 0 | 64 | 0 | 0 | 328 | 0 |
| odyssey | F1 | 20 | 81 | 0 | 0 | 0 | 81 | 0 | 0 | 427 | 0 |
| odyssey | F2 | 20 | 74 | 0 | 0 | 0 | 74 | 0 | 0 | 480 | 0 |
| odyssey | F3 | 20 | 74 | 0 | 0 | 0 | 74 | 0 | 0 | 477 | 0 |

## Inside a transaction (BEGIN + insert in one flight)

| target | shape | variant | cancel delay ms | statement ms | sent | on target | late | absorbed | no effect | conn lost | not closed | rows persisted after ROLLBACK | ReadyForQuery status: target>fence>next>sentinel>ROLLBACK |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| direct-pg14 | one-sync | F0 | 0 | 2 | 57 | 21 | 20 | 0 | 16 | 0 | 0 | 0 | target ok: T>E>E>I x20; target 57014: E>E>E>I x21; target ok: T>T>T>I x16 |
| direct-pg14 | one-sync | F0 | 0 | 10 | 56 | 44 | 9 | 0 | 3 | 0 | 0 | 0 | target 57014: E>E>E>I x44; target ok: T>E>E>I x9; target ok: T>T>T>I x3 |
| direct-pg14 | one-sync | F1 | 0 | 2 | 52 | 24 | 0 | 0 | 28 | 0 | 0 | 0 | target 57014: E>E>E>I x24; target ok: T>T>T>I x28 |
| direct-pg14 | one-sync | F1 | 0 | 10 | 55 | 42 | 0 | 0 | 13 | 0 | 0 | 0 | target 57014: E>E>E>I x42; target ok: T>T>T>I x13 |
| direct-pg14 | one-sync | F2 | 0 | 2 | 53 | 27 | 0 | 0 | 26 | 0 | 0 | 0 | target ok: T>T>T>T>I x26; target 57014: E>E>E>E>I x27 |
| direct-pg14 | one-sync | F2 | 0 | 10 | 50 | 35 | 0 | 0 | 15 | 0 | 0 | 0 | target ok: T>T>T>T>I x15; target 57014: E>E>E>E>I x35 |
| direct-pg14 | one-sync | F3 | 0 | 2 | 56 | 22 | 0 | 0 | 34 | 0 | 0 | 0 | target 57014: E>E>E>E>I x22; target ok: T>T>T>T>I x34 |
| direct-pg14 | one-sync | F3 | 0 | 10 | 56 | 43 | 0 | 0 | 13 | 0 | 0 | 0 | target 57014: E>E>E>E>I x43; target ok: T>T>T>T>I x13 |
| direct-pg14 | one-sync | F0 | 5 | 2 | 56 | 0 | 56 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x56 |
| direct-pg14 | one-sync | F0 | 5 | 10 | 56 | 12 | 44 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x44; target 57014: E>E>E>I x12 |
| direct-pg14 | one-sync | F1 | 5 | 2 | 54 | 0 | 0 | 0 | 54 | 0 | 0 | 0 | target ok: T>T>T>I x54 |
| direct-pg14 | one-sync | F1 | 5 | 10 | 56 | 18 | 0 | 0 | 38 | 0 | 0 | 0 | target 57014: E>E>E>I x18; target ok: T>T>T>I x38 |
| direct-pg14 | one-sync | F2 | 5 | 2 | 52 | 0 | 0 | 0 | 52 | 0 | 0 | 0 | target ok: T>T>T>T>I x52 |
| direct-pg14 | one-sync | F2 | 5 | 10 | 56 | 15 | 0 | 0 | 41 | 0 | 0 | 0 | target 57014: E>E>E>E>I x15; target ok: T>T>T>T>I x41 |
| direct-pg14 | one-sync | F3 | 5 | 2 | 55 | 0 | 0 | 0 | 55 | 0 | 0 | 0 | target ok: T>T>T>T>I x55 |
| direct-pg14 | one-sync | F3 | 5 | 10 | 51 | 15 | 0 | 0 | 36 | 0 | 0 | 0 | target 57014: E>E>E>E>I x15; target ok: T>T>T>T>I x36 |
| direct-pg14 | one-sync | F0 | 20 | 2 | 53 | 0 | 53 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x53 |
| direct-pg14 | one-sync | F0 | 20 | 10 | 60 | 0 | 60 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x60 |
| direct-pg14 | one-sync | F1 | 20 | 2 | 60 | 0 | 0 | 0 | 60 | 0 | 0 | 0 | target ok: T>T>T>I x60 |
| direct-pg14 | one-sync | F1 | 20 | 10 | 56 | 0 | 0 | 0 | 56 | 0 | 0 | 0 | target ok: T>T>T>I x56 |
| direct-pg14 | one-sync | F2 | 20 | 2 | 53 | 0 | 0 | 0 | 53 | 0 | 0 | 0 | target ok: T>T>T>T>I x53 |
| direct-pg14 | one-sync | F2 | 20 | 10 | 58 | 0 | 0 | 0 | 58 | 0 | 0 | 0 | target ok: T>T>T>T>I x58 |
| direct-pg14 | one-sync | F3 | 20 | 2 | 54 | 0 | 0 | 0 | 54 | 0 | 0 | 0 | target ok: T>T>T>T>I x54 |
| direct-pg14 | one-sync | F3 | 20 | 10 | 58 | 0 | 0 | 0 | 58 | 0 | 0 | 0 | target ok: T>T>T>T>I x58 |
| direct-pg14 | two-syncs | F0 | 0 | 2 | 51 | 30 | 14 | 0 | 7 | 0 | 0 | 0 | target 57014: E>E>E>I x30; target ok: T>E>E>I x14; target ok: T>T>T>I x7 |
| direct-pg14 | two-syncs | F0 | 0 | 10 | 59 | 47 | 9 | 0 | 3 | 0 | 0 | 0 | target ok: T>E>E>I x9; target 57014: E>E>E>I x47; target ok: T>T>T>I x3 |
| direct-pg14 | two-syncs | F1 | 0 | 2 | 59 | 28 | 0 | 0 | 31 | 0 | 0 | 0 | target 57014: E>E>E>I x28; target ok: T>T>T>I x31 |
| direct-pg14 | two-syncs | F1 | 0 | 10 | 54 | 37 | 0 | 0 | 17 | 0 | 0 | 0 | target 57014: E>E>E>I x37; target ok: T>T>T>I x17 |
| direct-pg14 | two-syncs | F2 | 0 | 2 | 57 | 28 | 0 | 0 | 29 | 0 | 0 | 0 | target 57014: E>E>E>E>I x28; target ok: T>T>T>T>I x29 |
| direct-pg14 | two-syncs | F2 | 0 | 10 | 55 | 37 | 0 | 0 | 18 | 0 | 0 | 0 | target 57014: E>E>E>E>I x37; target ok: T>T>T>T>I x18 |
| direct-pg14 | two-syncs | F3 | 0 | 2 | 58 | 24 | 0 | 0 | 34 | 0 | 0 | 0 | target ok: T>T>T>T>I x34; target 57014: E>E>E>E>I x24 |
| direct-pg14 | two-syncs | F3 | 0 | 10 | 58 | 46 | 0 | 0 | 12 | 0 | 0 | 0 | target 57014: E>E>E>E>I x46; target ok: T>T>T>T>I x12 |
| direct-pg14 | two-syncs | F0 | 5 | 2 | 55 | 0 | 55 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x55 |
| direct-pg14 | two-syncs | F0 | 5 | 10 | 53 | 11 | 41 | 0 | 1 | 0 | 0 | 0 | target ok: T>E>E>I x41; target 57014: E>E>E>I x11; target ok: T>T>T>I x1 |
| direct-pg14 | two-syncs | F1 | 5 | 2 | 52 | 0 | 0 | 0 | 52 | 0 | 0 | 0 | target ok: T>T>T>I x52 |
| direct-pg14 | two-syncs | F1 | 5 | 10 | 56 | 13 | 0 | 0 | 43 | 0 | 0 | 0 | target 57014: E>E>E>I x13; target ok: T>T>T>I x43 |
| direct-pg14 | two-syncs | F2 | 5 | 2 | 57 | 0 | 0 | 0 | 57 | 0 | 0 | 0 | target ok: T>T>T>T>I x57 |
| direct-pg14 | two-syncs | F2 | 5 | 10 | 57 | 14 | 0 | 0 | 43 | 0 | 0 | 0 | target ok: T>T>T>T>I x43; target 57014: E>E>E>E>I x14 |
| direct-pg14 | two-syncs | F3 | 5 | 2 | 56 | 0 | 0 | 0 | 56 | 0 | 0 | 0 | target ok: T>T>T>T>I x56 |
| direct-pg14 | two-syncs | F3 | 5 | 10 | 56 | 12 | 0 | 0 | 44 | 0 | 0 | 0 | target ok: T>T>T>T>I x44; target 57014: E>E>E>E>I x12 |
| direct-pg14 | two-syncs | F0 | 20 | 2 | 52 | 0 | 52 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x52 |
| direct-pg14 | two-syncs | F0 | 20 | 10 | 55 | 0 | 55 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x55 |
| direct-pg14 | two-syncs | F1 | 20 | 2 | 57 | 0 | 0 | 0 | 57 | 0 | 0 | 0 | target ok: T>T>T>I x57 |
| direct-pg14 | two-syncs | F1 | 20 | 10 | 54 | 0 | 0 | 0 | 54 | 0 | 0 | 0 | target ok: T>T>T>I x54 |
| direct-pg14 | two-syncs | F2 | 20 | 2 | 55 | 0 | 0 | 0 | 55 | 0 | 0 | 0 | target ok: T>T>T>T>I x55 |
| direct-pg14 | two-syncs | F2 | 20 | 10 | 57 | 0 | 0 | 0 | 57 | 0 | 0 | 0 | target ok: T>T>T>T>I x57 |
| direct-pg14 | two-syncs | F3 | 20 | 2 | 56 | 0 | 0 | 0 | 56 | 0 | 0 | 0 | target ok: T>T>T>T>I x56 |
| direct-pg14 | two-syncs | F3 | 20 | 10 | 58 | 0 | 0 | 0 | 58 | 0 | 0 | 0 | target ok: T>T>T>T>I x58 |
| direct-pg19 | one-sync | F0 | 0 | 2 | 52 | 25 | 16 | 0 | 11 | 0 | 0 | 0 | target 57014: E>E>E>I x25; target ok: T>E>E>I x16; target ok: T>T>T>I x11 |
| direct-pg19 | one-sync | F0 | 0 | 10 | 56 | 41 | 9 | 0 | 6 | 0 | 0 | 0 | target 57014: E>E>E>I x41; target ok: T>E>E>I x9; target ok: T>T>T>I x6 |
| direct-pg19 | one-sync | F1 | 0 | 2 | 56 | 29 | 0 | 0 | 27 | 0 | 0 | 0 | target 57014: E>E>E>I x29; target ok: T>T>T>I x27 |
| direct-pg19 | one-sync | F1 | 0 | 10 | 55 | 42 | 0 | 0 | 13 | 0 | 0 | 0 | target 57014: E>E>E>I x42; target ok: T>T>T>I x13 |
| direct-pg19 | one-sync | F2 | 0 | 2 | 52 | 30 | 0 | 0 | 22 | 0 | 0 | 0 | target 57014: E>E>E>E>I x30; target ok: T>T>T>T>I x22 |
| direct-pg19 | one-sync | F2 | 0 | 10 | 55 | 33 | 0 | 0 | 22 | 0 | 0 | 0 | target ok: T>T>T>T>I x22; target 57014: E>E>E>E>I x33 |
| direct-pg19 | one-sync | F3 | 0 | 2 | 58 | 20 | 0 | 0 | 38 | 0 | 0 | 0 | target 57014: E>E>E>E>I x20; target ok: T>T>T>T>I x38 |
| direct-pg19 | one-sync | F3 | 0 | 10 | 57 | 46 | 0 | 0 | 11 | 0 | 0 | 0 | target 57014: E>E>E>E>I x46; target ok: T>T>T>T>I x11 |
| direct-pg19 | one-sync | F0 | 5 | 2 | 58 | 0 | 58 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x58 |
| direct-pg19 | one-sync | F0 | 5 | 10 | 57 | 12 | 44 | 0 | 1 | 0 | 0 | 0 | target ok: T>E>E>I x44; target 57014: E>E>E>I x12; target ok: T>T>T>I x1 |
| direct-pg19 | one-sync | F1 | 5 | 2 | 55 | 0 | 0 | 0 | 55 | 0 | 0 | 0 | target ok: T>T>T>I x55 |
| direct-pg19 | one-sync | F1 | 5 | 10 | 58 | 17 | 0 | 0 | 41 | 0 | 0 | 0 | target 57014: E>E>E>I x17; target ok: T>T>T>I x41 |
| direct-pg19 | one-sync | F2 | 5 | 2 | 52 | 0 | 0 | 0 | 52 | 0 | 0 | 0 | target ok: T>T>T>T>I x52 |
| direct-pg19 | one-sync | F2 | 5 | 10 | 56 | 14 | 0 | 0 | 42 | 0 | 0 | 0 | target 57014: E>E>E>E>I x14; target ok: T>T>T>T>I x42 |
| direct-pg19 | one-sync | F3 | 5 | 2 | 57 | 0 | 0 | 0 | 57 | 0 | 0 | 0 | target ok: T>T>T>T>I x57 |
| direct-pg19 | one-sync | F3 | 5 | 10 | 54 | 15 | 0 | 0 | 39 | 0 | 0 | 0 | target 57014: E>E>E>E>I x15; target ok: T>T>T>T>I x39 |
| direct-pg19 | one-sync | F0 | 20 | 2 | 55 | 0 | 55 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x55 |
| direct-pg19 | one-sync | F0 | 20 | 10 | 58 | 0 | 58 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x58 |
| direct-pg19 | one-sync | F1 | 20 | 2 | 58 | 0 | 0 | 0 | 58 | 0 | 0 | 0 | target ok: T>T>T>I x58 |
| direct-pg19 | one-sync | F1 | 20 | 10 | 57 | 0 | 0 | 0 | 57 | 0 | 0 | 0 | target ok: T>T>T>I x57 |
| direct-pg19 | one-sync | F2 | 20 | 2 | 52 | 0 | 0 | 0 | 52 | 0 | 0 | 0 | target ok: T>T>T>T>I x52 |
| direct-pg19 | one-sync | F2 | 20 | 10 | 56 | 0 | 0 | 0 | 56 | 0 | 0 | 0 | target ok: T>T>T>T>I x56 |
| direct-pg19 | one-sync | F3 | 20 | 2 | 56 | 0 | 0 | 0 | 56 | 0 | 0 | 0 | target ok: T>T>T>T>I x56 |
| direct-pg19 | one-sync | F3 | 20 | 10 | 57 | 0 | 0 | 0 | 57 | 0 | 0 | 0 | target ok: T>T>T>T>I x57 |
| direct-pg19 | two-syncs | F0 | 0 | 2 | 53 | 34 | 12 | 0 | 7 | 0 | 0 | 0 | target ok: T>E>E>I x12; target 57014: E>E>E>I x34; target ok: T>T>T>I x7 |
| direct-pg19 | two-syncs | F0 | 0 | 10 | 59 | 49 | 5 | 0 | 5 | 0 | 0 | 0 | target ok: T>E>E>I x5; target 57014: E>E>E>I x49; target ok: T>T>T>I x5 |
| direct-pg19 | two-syncs | F1 | 0 | 2 | 58 | 31 | 0 | 0 | 27 | 0 | 0 | 0 | target 57014: E>E>E>I x31; target ok: T>T>T>I x27 |
| direct-pg19 | two-syncs | F1 | 0 | 10 | 54 | 37 | 0 | 0 | 17 | 0 | 0 | 0 | target 57014: E>E>E>I x37; target ok: T>T>T>I x17 |
| direct-pg19 | two-syncs | F2 | 0 | 2 | 53 | 29 | 0 | 0 | 24 | 0 | 0 | 0 | target 57014: E>E>E>E>I x29; target ok: T>T>T>T>I x24 |
| direct-pg19 | two-syncs | F2 | 0 | 10 | 55 | 41 | 0 | 0 | 14 | 0 | 0 | 0 | target 57014: E>E>E>E>I x41; target ok: T>T>T>T>I x14 |
| direct-pg19 | two-syncs | F3 | 0 | 2 | 56 | 29 | 0 | 0 | 27 | 0 | 0 | 0 | target 57014: E>E>E>E>I x29; target ok: T>T>T>T>I x27 |
| direct-pg19 | two-syncs | F3 | 0 | 10 | 58 | 43 | 0 | 0 | 15 | 0 | 0 | 0 | target 57014: E>E>E>E>I x43; target ok: T>T>T>T>I x15 |
| direct-pg19 | two-syncs | F0 | 5 | 2 | 56 | 0 | 56 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x56 |
| direct-pg19 | two-syncs | F0 | 5 | 10 | 55 | 11 | 44 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x44; target 57014: E>E>E>I x11 |
| direct-pg19 | two-syncs | F1 | 5 | 2 | 53 | 0 | 0 | 0 | 53 | 0 | 0 | 0 | target ok: T>T>T>I x53 |
| direct-pg19 | two-syncs | F1 | 5 | 10 | 58 | 13 | 0 | 0 | 45 | 0 | 0 | 0 | target 57014: E>E>E>I x13; target ok: T>T>T>I x45 |
| direct-pg19 | two-syncs | F2 | 5 | 2 | 58 | 0 | 0 | 0 | 58 | 0 | 0 | 0 | target ok: T>T>T>T>I x58 |
| direct-pg19 | two-syncs | F2 | 5 | 10 | 56 | 14 | 0 | 0 | 42 | 0 | 0 | 0 | target ok: T>T>T>T>I x42; target 57014: E>E>E>E>I x14 |
| direct-pg19 | two-syncs | F3 | 5 | 2 | 52 | 0 | 0 | 0 | 52 | 0 | 0 | 0 | target ok: T>T>T>T>I x52 |
| direct-pg19 | two-syncs | F3 | 5 | 10 | 55 | 11 | 0 | 0 | 44 | 0 | 0 | 0 | target ok: T>T>T>T>I x44; target 57014: E>E>E>E>I x11 |
| direct-pg19 | two-syncs | F0 | 20 | 2 | 53 | 0 | 53 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x53 |
| direct-pg19 | two-syncs | F0 | 20 | 10 | 56 | 0 | 56 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x56 |
| direct-pg19 | two-syncs | F1 | 20 | 2 | 55 | 0 | 0 | 0 | 55 | 0 | 0 | 0 | target ok: T>T>T>I x55 |
| direct-pg19 | two-syncs | F1 | 20 | 10 | 54 | 0 | 0 | 0 | 54 | 0 | 0 | 0 | target ok: T>T>T>I x54 |
| direct-pg19 | two-syncs | F2 | 20 | 2 | 53 | 0 | 0 | 0 | 53 | 0 | 0 | 0 | target ok: T>T>T>T>I x53 |
| direct-pg19 | two-syncs | F2 | 20 | 10 | 57 | 0 | 0 | 0 | 57 | 0 | 0 | 0 | target ok: T>T>T>T>I x57 |
| direct-pg19 | two-syncs | F3 | 20 | 2 | 55 | 0 | 0 | 0 | 55 | 0 | 0 | 0 | target ok: T>T>T>T>I x55 |
| direct-pg19 | two-syncs | F3 | 20 | 10 | 58 | 0 | 0 | 0 | 58 | 0 | 0 | 0 | target ok: T>T>T>T>I x58 |
| pgbouncer | one-sync | F0 | 0 | 2 | 55 | 21 | 23 | 0 | 11 | 0 | 0 | 0 | target 57014: E>E>E>I x21; target ok: T>T>T>I x11; target ok: T>E>E>I x23 |
| pgbouncer | one-sync | F0 | 0 | 10 | 58 | 41 | 11 | 0 | 6 | 0 | 0 | 0 | target 57014: E>E>E>I x41; target ok: T>E>E>I x11; target ok: T>T>T>I x6 |
| pgbouncer | one-sync | F1 | 0 | 2 | 55 | 20 | 0 | 0 | 35 | 0 | 0 | 0 | target 57014: E>E>E>I x20; target ok: T>T>T>I x35 |
| pgbouncer | one-sync | F1 | 0 | 10 | 55 | 43 | 0 | 0 | 12 | 0 | 0 | 0 | target 57014: E>E>E>I x43; target ok: T>T>T>I x12 |
| pgbouncer | one-sync | F2 | 0 | 2 | 53 | 27 | 0 | 0 | 26 | 0 | 0 | 0 | target ok: T>T>T>T>I x26; target 57014: E>E>E>E>I x27 |
| pgbouncer | one-sync | F2 | 0 | 10 | 53 | 35 | 0 | 0 | 18 | 0 | 0 | 0 | target ok: T>T>T>T>I x18; target 57014: E>E>E>E>I x35 |
| pgbouncer | one-sync | F3 | 0 | 2 | 56 | 21 | 0 | 0 | 35 | 0 | 0 | 0 | target ok: T>T>T>T>I x35; target 57014: E>E>E>E>I x21 |
| pgbouncer | one-sync | F3 | 0 | 10 | 57 | 44 | 0 | 0 | 13 | 0 | 0 | 0 | target 57014: E>E>E>E>I x44; target ok: T>T>T>T>I x13 |
| pgbouncer | one-sync | F0 | 5 | 2 | 56 | 0 | 56 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x56 |
| pgbouncer | one-sync | F0 | 5 | 10 | 56 | 12 | 43 | 0 | 1 | 0 | 0 | 0 | target ok: T>E>E>I x43; target 57014: E>E>E>I x12; target ok: T>T>T>I x1 |
| pgbouncer | one-sync | F1 | 5 | 2 | 55 | 0 | 0 | 0 | 55 | 0 | 0 | 0 | target ok: T>T>T>I x55 |
| pgbouncer | one-sync | F1 | 5 | 10 | 55 | 17 | 0 | 0 | 38 | 0 | 0 | 0 | target 57014: E>E>E>I x17; target ok: T>T>T>I x38 |
| pgbouncer | one-sync | F2 | 5 | 2 | 55 | 0 | 0 | 0 | 55 | 0 | 0 | 0 | target ok: T>T>T>T>I x55 |
| pgbouncer | one-sync | F2 | 5 | 10 | 56 | 14 | 0 | 0 | 42 | 0 | 0 | 0 | target 57014: E>E>E>E>I x14; target ok: T>T>T>T>I x42 |
| pgbouncer | one-sync | F3 | 5 | 2 | 58 | 0 | 0 | 0 | 58 | 0 | 0 | 0 | target ok: T>T>T>T>I x58 |
| pgbouncer | one-sync | F3 | 5 | 10 | 55 | 15 | 0 | 0 | 40 | 0 | 0 | 0 | target 57014: E>E>E>E>I x15; target ok: T>T>T>T>I x40 |
| pgbouncer | one-sync | F0 | 20 | 2 | 54 | 0 | 54 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x54 |
| pgbouncer | one-sync | F0 | 20 | 10 | 60 | 0 | 60 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x60 |
| pgbouncer | one-sync | F1 | 20 | 2 | 60 | 0 | 0 | 0 | 60 | 0 | 0 | 0 | target ok: T>T>T>I x60 |
| pgbouncer | one-sync | F1 | 20 | 10 | 58 | 0 | 0 | 0 | 58 | 0 | 0 | 0 | target ok: T>T>T>I x58 |
| pgbouncer | one-sync | F2 | 20 | 2 | 52 | 0 | 0 | 0 | 52 | 0 | 0 | 0 | target ok: T>T>T>T>I x52 |
| pgbouncer | one-sync | F2 | 20 | 10 | 59 | 0 | 0 | 0 | 59 | 0 | 0 | 0 | target ok: T>T>T>T>I x59 |
| pgbouncer | one-sync | F3 | 20 | 2 | 58 | 0 | 0 | 0 | 58 | 0 | 0 | 0 | target ok: T>T>T>T>I x58 |
| pgbouncer | one-sync | F3 | 20 | 10 | 57 | 0 | 0 | 0 | 57 | 0 | 0 | 0 | target ok: T>T>T>T>I x57 |
| pgbouncer | two-syncs | F0 | 0 | 2 | 54 | 32 | 17 | 0 | 5 | 0 | 0 | 0 | target 57014: E>E>E>I x32; target ok: T>E>E>I x17; target ok: T>T>T>I x5 |
| pgbouncer | two-syncs | F0 | 0 | 10 | 60 | 45 | 10 | 0 | 5 | 0 | 0 | 0 | target ok: T>E>E>I x10; target 57014: E>E>E>I x45; target ok: T>T>T>I x5 |
| pgbouncer | two-syncs | F1 | 0 | 2 | 59 | 27 | 0 | 0 | 32 | 0 | 0 | 0 | target ok: T>T>T>I x32; target 57014: E>E>E>I x27 |
| pgbouncer | two-syncs | F1 | 0 | 10 | 58 | 38 | 0 | 0 | 20 | 0 | 0 | 0 | target ok: T>T>T>I x20; target 57014: E>E>E>I x38 |
| pgbouncer | two-syncs | F2 | 0 | 2 | 55 | 27 | 0 | 0 | 28 | 0 | 0 | 0 | target ok: T>T>T>T>I x28; target 57014: E>E>E>E>I x27 |
| pgbouncer | two-syncs | F2 | 0 | 10 | 56 | 36 | 0 | 0 | 20 | 0 | 0 | 0 | target ok: T>T>T>T>I x20; target 57014: E>E>E>E>I x36 |
| pgbouncer | two-syncs | F3 | 0 | 2 | 58 | 24 | 0 | 0 | 34 | 0 | 0 | 0 | target 57014: E>E>E>E>I x24; target ok: T>T>T>T>I x34 |
| pgbouncer | two-syncs | F3 | 0 | 10 | 58 | 42 | 0 | 0 | 16 | 0 | 0 | 0 | target 57014: E>E>E>E>I x42; target ok: T>T>T>T>I x16 |
| pgbouncer | two-syncs | F0 | 5 | 2 | 58 | 0 | 58 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x58 |
| pgbouncer | two-syncs | F0 | 5 | 10 | 56 | 11 | 44 | 0 | 1 | 0 | 0 | 0 | target ok: T>E>E>I x44; target 57014: E>E>E>I x11; target ok: T>T>T>I x1 |
| pgbouncer | two-syncs | F1 | 5 | 2 | 54 | 0 | 0 | 0 | 54 | 0 | 0 | 0 | target ok: T>T>T>I x54 |
| pgbouncer | two-syncs | F1 | 5 | 10 | 57 | 10 | 0 | 0 | 47 | 0 | 0 | 0 | target ok: T>T>T>I x47; target 57014: E>E>E>I x10 |
| pgbouncer | two-syncs | F2 | 5 | 2 | 59 | 0 | 0 | 0 | 59 | 0 | 0 | 0 | target ok: T>T>T>T>I x59 |
| pgbouncer | two-syncs | F2 | 5 | 10 | 59 | 14 | 0 | 0 | 45 | 0 | 0 | 0 | target ok: T>T>T>T>I x45; target 57014: E>E>E>E>I x14 |
| pgbouncer | two-syncs | F3 | 5 | 2 | 58 | 0 | 0 | 0 | 58 | 0 | 0 | 0 | target ok: T>T>T>T>I x58 |
| pgbouncer | two-syncs | F3 | 5 | 10 | 56 | 12 | 0 | 0 | 44 | 0 | 0 | 0 | target ok: T>T>T>T>I x44; target 57014: E>E>E>E>I x12 |
| pgbouncer | two-syncs | F0 | 20 | 2 | 52 | 0 | 52 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x52 |
| pgbouncer | two-syncs | F0 | 20 | 10 | 56 | 0 | 56 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x56 |
| pgbouncer | two-syncs | F1 | 20 | 2 | 57 | 0 | 0 | 0 | 57 | 0 | 0 | 0 | target ok: T>T>T>I x57 |
| pgbouncer | two-syncs | F1 | 20 | 10 | 56 | 0 | 0 | 0 | 56 | 0 | 0 | 0 | target ok: T>T>T>I x56 |
| pgbouncer | two-syncs | F2 | 20 | 2 | 56 | 0 | 0 | 0 | 56 | 0 | 0 | 0 | target ok: T>T>T>T>I x56 |
| pgbouncer | two-syncs | F2 | 20 | 10 | 58 | 0 | 0 | 0 | 58 | 0 | 0 | 0 | target ok: T>T>T>T>I x58 |
| pgbouncer | two-syncs | F3 | 20 | 2 | 56 | 0 | 0 | 0 | 56 | 0 | 0 | 0 | target ok: T>T>T>T>I x56 |
| pgbouncer | two-syncs | F3 | 20 | 10 | 59 | 0 | 0 | 0 | 59 | 0 | 0 | 0 | target ok: T>T>T>T>I x59 |
| supavisor | one-sync | F0 | 0 | 2 | 56 | 10 | 31 | 0 | 15 | 0 | 0 | 0 | target 57014: E>E>E>I x10; target ok: T>T>T>I x15; target ok: T>E>E>I x31 |
| supavisor | one-sync | F0 | 0 | 10 | 60 | 30 | 20 | 0 | 10 | 0 | 0 | 0 | target 57014: E>E>E>I x30; target ok: T>E>E>I x20; target ok: T>T>T>I x10 |
| supavisor | one-sync | F1 | 0 | 2 | 56 | 17 | 28 | 0 | 11 | 0 | 0 | 0 | target 57014: E>E>E>I x17; target ok: T>E>E>I x28; target ok: T>T>T>I x11 |
| supavisor | one-sync | F1 | 0 | 10 | 55 | 34 | 15 | 0 | 6 | 0 | 0 | 0 | target 57014: E>E>E>I x34; target ok: T>E>E>I x15; target ok: T>T>T>I x6 |
| supavisor | one-sync | F2 | 0 | 2 | 54 | 12 | 17 | 0 | 25 | 0 | 0 | 0 | target ok: T>T>T>T>I x25; target ok: T>T>E>E>I x17; target 57014: E>E>E>E>I x12 |
| supavisor | one-sync | F2 | 0 | 10 | 55 | 30 | 12 | 0 | 13 | 0 | 0 | 0 | target ok: T>T>T>T>I x13; target ok: T>T>E>E>I x12; target 57014: E>E>E>E>I x30 |
| supavisor | one-sync | F3 | 0 | 2 | 58 | 12 | 18 | 0 | 28 | 0 | 0 | 0 | target ok: T>T>T>T>I x28; target 57014: E>E>E>E>I x12; target ok: T>T>E>E>I x18 |
| supavisor | one-sync | F3 | 0 | 10 | 56 | 27 | 10 | 0 | 19 | 0 | 0 | 0 | target ok: T>T>T>T>I x19; target 57014: E>E>E>E>I x27; target ok: T>T>E>E>I x10 |
| supavisor | one-sync | F0 | 5 | 2 | 56 | 0 | 56 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x56 |
| supavisor | one-sync | F0 | 5 | 10 | 55 | 10 | 43 | 0 | 2 | 0 | 0 | 0 | target ok: T>E>E>I x43; target 57014: E>E>E>I x10; target ok: T>T>T>I x2 |
| supavisor | one-sync | F1 | 5 | 2 | 56 | 0 | 56 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x56 |
| supavisor | one-sync | F1 | 5 | 10 | 55 | 15 | 37 | 0 | 3 | 0 | 0 | 0 | target 57014: E>E>E>I x15; target ok: T>E>E>I x37; target ok: T>T>T>I x3 |
| supavisor | one-sync | F2 | 5 | 2 | 50 | 0 | 50 | 0 | 0 | 0 | 0 | 0 | target ok: T>T>E>E>I x50 |
| supavisor | one-sync | F2 | 5 | 10 | 55 | 10 | 37 | 0 | 8 | 0 | 0 | 0 | target ok: T>T>E>E>I x37; target 57014: E>E>E>E>I x10; target ok: T>T>T>T>I x8 |
| supavisor | one-sync | F3 | 5 | 2 | 55 | 0 | 55 | 0 | 0 | 0 | 0 | 0 | target ok: T>T>E>E>I x55 |
| supavisor | one-sync | F3 | 5 | 10 | 53 | 11 | 37 | 0 | 5 | 0 | 0 | 0 | target ok: T>T>T>T>I x5; target ok: T>T>E>E>I x37; target 57014: E>E>E>E>I x11 |
| supavisor | one-sync | F0 | 20 | 2 | 55 | 0 | 55 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x55 |
| supavisor | one-sync | F0 | 20 | 10 | 60 | 0 | 60 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x60 |
| supavisor | one-sync | F1 | 20 | 2 | 59 | 0 | 59 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x59 |
| supavisor | one-sync | F1 | 20 | 10 | 58 | 0 | 58 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x58 |
| supavisor | one-sync | F2 | 20 | 2 | 53 | 0 | 53 | 0 | 0 | 0 | 0 | 0 | target ok: T>T>E>E>I x53 |
| supavisor | one-sync | F2 | 20 | 10 | 56 | 0 | 56 | 0 | 0 | 0 | 0 | 0 | target ok: T>T>E>E>I x56 |
| supavisor | one-sync | F3 | 20 | 2 | 58 | 0 | 58 | 0 | 0 | 0 | 0 | 0 | target ok: T>T>E>E>I x58 |
| supavisor | one-sync | F3 | 20 | 10 | 57 | 0 | 57 | 0 | 0 | 0 | 0 | 0 | target ok: T>T>E>E>I x57 |
| supavisor | two-syncs | F0 | 0 | 2 | 55 | 19 | 26 | 0 | 10 | 0 | 0 | 0 | target 57014: E>E>E>I x19; target ok: T>E>E>I x26; target ok: T>T>T>I x10 |
| supavisor | two-syncs | F0 | 0 | 10 | 59 | 42 | 12 | 0 | 5 | 0 | 0 | 0 | target ok: T>E>E>I x12; target 57014: E>E>E>I x42; target ok: T>T>T>I x5 |
| supavisor | two-syncs | F1 | 0 | 2 | 56 | 20 | 28 | 0 | 8 | 0 | 0 | 0 | target ok: T>E>E>I x28; target 57014: E>E>E>I x20; target ok: T>T>T>I x8 |
| supavisor | two-syncs | F1 | 0 | 10 | 57 | 31 | 18 | 0 | 8 | 0 | 0 | 0 | target ok: T>E>E>I x18; target 57014: E>E>E>I x31; target ok: T>T>T>I x8 |
| supavisor | two-syncs | F2 | 0 | 2 | 56 | 14 | 21 | 0 | 21 | 0 | 0 | 0 | target ok: T>T>E>E>I x21; target 57014: E>E>E>E>I x14; target ok: T>T>T>T>I x21 |
| supavisor | two-syncs | F2 | 0 | 10 | 57 | 27 | 12 | 0 | 18 | 0 | 0 | 0 | target ok: T>T>E>E>I x12; target 57014: E>E>E>E>I x27; target ok: T>T>T>T>I x18 |
| supavisor | two-syncs | F3 | 0 | 2 | 56 | 18 | 18 | 0 | 20 | 0 | 0 | 0 | target 57014: E>E>E>E>I x18; target ok: T>T>E>E>I x18; target ok: T>T>T>T>I x20 |
| supavisor | two-syncs | F3 | 0 | 10 | 59 | 38 | 9 | 0 | 12 | 0 | 0 | 0 | target 57014: E>E>E>E>I x38; target ok: T>T>T>T>I x12; target ok: T>T>E>E>I x9 |
| supavisor | two-syncs | F0 | 5 | 2 | 59 | 0 | 59 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x59 |
| supavisor | two-syncs | F0 | 5 | 10 | 55 | 10 | 44 | 0 | 1 | 0 | 0 | 0 | target ok: T>E>E>I x44; target 57014: E>E>E>I x10; target ok: T>T>T>I x1 |
| supavisor | two-syncs | F1 | 5 | 2 | 54 | 0 | 54 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x54 |
| supavisor | two-syncs | F1 | 5 | 10 | 57 | 6 | 45 | 0 | 6 | 0 | 0 | 0 | target ok: T>E>E>I x45; target 57014: E>E>E>I x6; target ok: T>T>T>I x6 |
| supavisor | two-syncs | F2 | 5 | 2 | 59 | 0 | 59 | 0 | 0 | 0 | 0 | 0 | target ok: T>T>E>E>I x59 |
| supavisor | two-syncs | F2 | 5 | 10 | 58 | 14 | 43 | 0 | 1 | 0 | 0 | 0 | target ok: T>T>E>E>I x43; target 57014: E>E>E>E>I x14; target ok: T>T>T>T>I x1 |
| supavisor | two-syncs | F3 | 5 | 2 | 55 | 0 | 55 | 0 | 0 | 0 | 0 | 0 | target ok: T>T>E>E>I x55 |
| supavisor | two-syncs | F3 | 5 | 10 | 56 | 12 | 44 | 0 | 0 | 0 | 0 | 0 | target ok: T>T>E>E>I x44; target 57014: E>E>E>E>I x12 |
| supavisor | two-syncs | F0 | 20 | 2 | 53 | 0 | 53 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x53 |
| supavisor | two-syncs | F0 | 20 | 10 | 56 | 0 | 56 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x56 |
| supavisor | two-syncs | F1 | 20 | 2 | 57 | 0 | 57 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x57 |
| supavisor | two-syncs | F1 | 20 | 10 | 56 | 0 | 56 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x56 |
| supavisor | two-syncs | F2 | 20 | 2 | 55 | 0 | 55 | 0 | 0 | 0 | 0 | 0 | target ok: T>T>E>E>I x55 |
| supavisor | two-syncs | F2 | 20 | 10 | 57 | 0 | 57 | 0 | 0 | 0 | 0 | 0 | target ok: T>T>E>E>I x57 |
| supavisor | two-syncs | F3 | 20 | 2 | 58 | 0 | 58 | 0 | 0 | 0 | 0 | 0 | target ok: T>T>E>E>I x58 |
| supavisor | two-syncs | F3 | 20 | 10 | 58 | 0 | 58 | 0 | 0 | 0 | 0 | 0 | target ok: T>T>E>E>I x58 |
| pgdog | one-sync | F0 | 0 | 2 | 52 | 21 | 17 | 0 | 14 | 0 | 0 | 0 | target 57014: E>E>E>I x21; target ok: T>T>T>I x14; target ok: T>E>E>I x17 |
| pgdog | one-sync | F0 | 0 | 10 | 57 | 34 | 11 | 0 | 12 | 0 | 0 | 0 | target 57014: E>E>E>I x34; target ok: T>T>T>I x12; target ok: T>E>E>I x11 |
| pgdog | one-sync | F1 | 0 | 2 | 56 | 20 | 0 | 0 | 36 | 0 | 0 | 0 | target 57014: E>E>E>I x20; target ok: T>T>T>I x36 |
| pgdog | one-sync | F1 | 0 | 10 | 55 | 43 | 0 | 0 | 12 | 0 | 0 | 0 | target 57014: E>E>E>I x43; target ok: T>T>T>I x12 |
| pgdog | one-sync | F2 | 0 | 2 | 54 | 21 | 0 | 0 | 33 | 0 | 0 | 0 | target ok: T>T>T>T>I x33; target 57014: E>E>E>E>I x21 |
| pgdog | one-sync | F2 | 0 | 10 | 54 | 32 | 0 | 0 | 22 | 0 | 0 | 0 | target ok: T>T>T>T>I x22; target 57014: E>E>E>E>I x32 |
| pgdog | one-sync | F3 | 0 | 2 | 58 | 18 | 0 | 0 | 40 | 0 | 0 | 0 | target ok: T>T>T>T>I x40; target 57014: E>E>E>E>I x18 |
| pgdog | one-sync | F3 | 0 | 10 | 57 | 41 | 0 | 0 | 16 | 0 | 0 | 0 | target 57014: E>E>E>E>I x41; target ok: T>T>T>T>I x16 |
| pgdog | one-sync | F0 | 5 | 2 | 56 | 0 | 56 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x56 |
| pgdog | one-sync | F0 | 5 | 10 | 55 | 12 | 42 | 0 | 1 | 0 | 0 | 0 | target ok: T>E>E>I x42; target 57014: E>E>E>I x12; target ok: T>T>T>I x1 |
| pgdog | one-sync | F1 | 5 | 2 | 55 | 0 | 0 | 0 | 55 | 0 | 0 | 0 | target ok: T>T>T>I x55 |
| pgdog | one-sync | F1 | 5 | 10 | 57 | 17 | 0 | 0 | 40 | 0 | 0 | 0 | target 57014: E>E>E>I x17; target ok: T>T>T>I x40 |
| pgdog | one-sync | F2 | 5 | 2 | 57 | 0 | 0 | 0 | 57 | 0 | 0 | 0 | target ok: T>T>T>T>I x57 |
| pgdog | one-sync | F2 | 5 | 10 | 57 | 14 | 0 | 0 | 43 | 0 | 0 | 0 | target 57014: E>E>E>E>I x14; target ok: T>T>T>T>I x43 |
| pgdog | one-sync | F3 | 5 | 2 | 57 | 0 | 0 | 0 | 57 | 0 | 0 | 0 | target ok: T>T>T>T>I x57 |
| pgdog | one-sync | F3 | 5 | 10 | 55 | 13 | 0 | 0 | 42 | 0 | 0 | 0 | target ok: T>T>T>T>I x42; target 57014: E>E>E>E>I x13 |
| pgdog | one-sync | F0 | 20 | 2 | 56 | 0 | 56 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x56 |
| pgdog | one-sync | F0 | 20 | 10 | 60 | 0 | 60 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x60 |
| pgdog | one-sync | F1 | 20 | 2 | 60 | 0 | 0 | 0 | 60 | 0 | 0 | 0 | target ok: T>T>T>I x60 |
| pgdog | one-sync | F1 | 20 | 10 | 60 | 0 | 0 | 0 | 60 | 0 | 0 | 0 | target ok: T>T>T>I x60 |
| pgdog | one-sync | F2 | 20 | 2 | 58 | 0 | 0 | 0 | 58 | 0 | 0 | 0 | target ok: T>T>T>T>I x58 |
| pgdog | one-sync | F2 | 20 | 10 | 58 | 0 | 0 | 0 | 58 | 0 | 0 | 0 | target ok: T>T>T>T>I x58 |
| pgdog | one-sync | F3 | 20 | 2 | 58 | 0 | 0 | 0 | 58 | 0 | 0 | 0 | target ok: T>T>T>T>I x58 |
| pgdog | one-sync | F3 | 20 | 10 | 58 | 0 | 0 | 0 | 58 | 0 | 0 | 0 | target ok: T>T>T>T>I x58 |
| pgdog | two-syncs | F0 | 0 | 2 | 54 | 29 | 19 | 0 | 6 | 0 | 0 | 0 | target 57014: E>E>E>I x29; target ok: T>E>E>I x19; target ok: T>T>T>I x6 |
| pgdog | two-syncs | F0 | 0 | 10 | 59 | 45 | 9 | 0 | 5 | 0 | 0 | 0 | target ok: T>E>E>I x9; target 57014: E>E>E>I x45; target ok: T>T>T>I x5 |
| pgdog | two-syncs | F1 | 0 | 2 | 59 | 25 | 0 | 0 | 34 | 0 | 0 | 0 | target ok: T>T>T>I x34; target 57014: E>E>E>I x25 |
| pgdog | two-syncs | F1 | 0 | 10 | 57 | 33 | 0 | 0 | 24 | 0 | 0 | 0 | target ok: T>T>T>I x24; target 57014: E>E>E>I x33 |
| pgdog | two-syncs | F2 | 0 | 2 | 54 | 22 | 0 | 0 | 32 | 0 | 0 | 0 | target ok: T>T>T>T>I x32; target 57014: E>E>E>E>I x22 |
| pgdog | two-syncs | F2 | 0 | 10 | 56 | 35 | 0 | 0 | 21 | 0 | 0 | 0 | target ok: T>T>T>T>I x21; target 57014: E>E>E>E>I x35 |
| pgdog | two-syncs | F3 | 0 | 2 | 59 | 25 | 0 | 0 | 34 | 0 | 0 | 0 | target 57014: E>E>E>E>I x25; target ok: T>T>T>T>I x34 |
| pgdog | two-syncs | F3 | 0 | 10 | 59 | 41 | 0 | 0 | 18 | 0 | 0 | 0 | target 57014: E>E>E>E>I x41; target ok: T>T>T>T>I x18 |
| pgdog | two-syncs | F0 | 5 | 2 | 59 | 0 | 59 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x59 |
| pgdog | two-syncs | F0 | 5 | 10 | 58 | 11 | 47 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x47; target 57014: E>E>E>I x11 |
| pgdog | two-syncs | F1 | 5 | 2 | 58 | 0 | 0 | 0 | 58 | 0 | 0 | 0 | target ok: T>T>T>I x58 |
| pgdog | two-syncs | F1 | 5 | 10 | 58 | 10 | 0 | 0 | 48 | 0 | 0 | 0 | target ok: T>T>T>I x48; target 57014: E>E>E>I x10 |
| pgdog | two-syncs | F2 | 5 | 2 | 60 | 0 | 0 | 0 | 60 | 0 | 0 | 0 | target ok: T>T>T>T>I x60 |
| pgdog | two-syncs | F2 | 5 | 10 | 59 | 14 | 0 | 0 | 45 | 0 | 0 | 0 | target ok: T>T>T>T>I x45; target 57014: E>E>E>E>I x14 |
| pgdog | two-syncs | F3 | 5 | 2 | 58 | 0 | 0 | 0 | 58 | 0 | 0 | 0 | target ok: T>T>T>T>I x58 |
| pgdog | two-syncs | F3 | 5 | 10 | 57 | 12 | 0 | 0 | 45 | 0 | 0 | 0 | target ok: T>T>T>T>I x45; target 57014: E>E>E>E>I x12 |
| pgdog | two-syncs | F0 | 20 | 2 | 53 | 0 | 53 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x53 |
| pgdog | two-syncs | F0 | 20 | 10 | 59 | 0 | 59 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x59 |
| pgdog | two-syncs | F1 | 20 | 2 | 60 | 0 | 0 | 0 | 60 | 0 | 0 | 0 | target ok: T>T>T>I x60 |
| pgdog | two-syncs | F1 | 20 | 10 | 57 | 0 | 0 | 0 | 57 | 0 | 0 | 0 | target ok: T>T>T>I x57 |
| pgdog | two-syncs | F2 | 20 | 2 | 58 | 0 | 0 | 0 | 58 | 0 | 0 | 0 | target ok: T>T>T>T>I x58 |
| pgdog | two-syncs | F2 | 20 | 10 | 58 | 0 | 0 | 0 | 58 | 0 | 0 | 0 | target ok: T>T>T>T>I x58 |
| pgdog | two-syncs | F3 | 20 | 2 | 59 | 0 | 0 | 0 | 59 | 0 | 0 | 0 | target ok: T>T>T>T>I x59 |
| pgdog | two-syncs | F3 | 20 | 10 | 59 | 0 | 0 | 0 | 59 | 0 | 0 | 0 | target ok: T>T>T>T>I x59 |
| odyssey | one-sync | F0 | 0 | 2 | 56 | 20 | 27 | 0 | 9 | 0 | 0 | 0 | target 57014: E>E>E>I x20; target ok: T>T>T>I x9; target ok: T>E>E>I x27 |
| odyssey | one-sync | F0 | 0 | 10 | 56 | 30 | 15 | 0 | 11 | 0 | 0 | 0 | target 57014: E>E>E>I x30; target ok: T>T>T>I x11; target ok: T>E>E>I x15 |
| odyssey | one-sync | F1 | 0 | 2 | 58 | 15 | 0 | 0 | 43 | 0 | 0 | 0 | target 57014: E>E>E>I x15; target ok: T>T>T>I x43 |
| odyssey | one-sync | F1 | 0 | 10 | 55 | 38 | 0 | 0 | 17 | 0 | 0 | 0 | target 57014: E>E>E>I x38; target ok: T>T>T>I x17 |
| odyssey | one-sync | F2 | 0 | 2 | 55 | 18 | 0 | 0 | 37 | 0 | 0 | 0 | target ok: T>T>T>T>I x37; target 57014: E>E>E>E>I x18 |
| odyssey | one-sync | F2 | 0 | 10 | 56 | 30 | 0 | 0 | 26 | 0 | 0 | 0 | target ok: T>T>T>T>I x26; target 57014: E>E>E>E>I x30 |
| odyssey | one-sync | F3 | 0 | 2 | 59 | 18 | 0 | 0 | 41 | 0 | 0 | 0 | target ok: T>T>T>T>I x41; target 57014: E>E>E>E>I x18 |
| odyssey | one-sync | F3 | 0 | 10 | 56 | 35 | 0 | 0 | 21 | 0 | 0 | 0 | target 57014: E>E>E>E>I x35; target ok: T>T>T>T>I x21 |
| odyssey | one-sync | F0 | 5 | 2 | 55 | 0 | 55 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x55 |
| odyssey | one-sync | F0 | 5 | 10 | 57 | 11 | 45 | 0 | 1 | 0 | 0 | 0 | target ok: T>E>E>I x45; target 57014: E>E>E>I x11; target ok: T>T>T>I x1 |
| odyssey | one-sync | F1 | 5 | 2 | 57 | 0 | 0 | 0 | 57 | 0 | 0 | 0 | target ok: T>T>T>I x57 |
| odyssey | one-sync | F1 | 5 | 10 | 56 | 17 | 0 | 0 | 39 | 0 | 0 | 0 | target 57014: E>E>E>I x17; target ok: T>T>T>I x39 |
| odyssey | one-sync | F2 | 5 | 2 | 57 | 0 | 0 | 0 | 57 | 0 | 0 | 0 | target ok: T>T>T>T>I x57 |
| odyssey | one-sync | F2 | 5 | 10 | 57 | 13 | 0 | 0 | 44 | 0 | 0 | 0 | target 57014: E>E>E>E>I x13; target ok: T>T>T>T>I x44 |
| odyssey | one-sync | F3 | 5 | 2 | 59 | 0 | 0 | 0 | 59 | 0 | 0 | 0 | target ok: T>T>T>T>I x59 |
| odyssey | one-sync | F3 | 5 | 10 | 54 | 14 | 0 | 0 | 40 | 0 | 0 | 0 | target 57014: E>E>E>E>I x14; target ok: T>T>T>T>I x40 |
| odyssey | one-sync | F0 | 20 | 2 | 55 | 0 | 55 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x55 |
| odyssey | one-sync | F0 | 20 | 10 | 60 | 0 | 60 | 0 | 0 | 0 | 0 | 0 | target ok: T>E>E>I x60 |
| odyssey | one-sync | F1 | 20 | 2 | 60 | 0 | 0 | 0 | 60 | 0 | 0 | 0 | target ok: T>T>T>I x60 |
| odyssey | one-sync | F1 | 20 | 10 | 60 | 0 | 0 | 0 | 60 | 0 | 0 | 0 | target ok: T>T>T>I x60 |
| odyssey | one-sync | F2 | 20 | 2 | 60 | 0 | 0 | 0 | 60 | 0 | 0 | 0 | target ok: T>T>T>T>I x60 |
| odyssey | one-sync | F2 | 20 | 10 | 60 | 0 | 0 | 0 | 60 | 0 | 0 | 0 | target ok: T>T>T>T>I x60 |
| odyssey | one-sync | F3 | 20 | 2 | 60 | 0 | 0 | 0 | 60 | 0 | 0 | 0 | target ok: T>T>T>T>I x60 |
| odyssey | one-sync | F3 | 20 | 10 | 59 | 0 | 0 | 0 | 59 | 0 | 0 | 0 | target ok: T>T>T>T>I x59 |
| odyssey | two-syncs | F0 | 0 | 2 | 54 | 35 | 16 | 0 | 3 | 0 | 0 | 0 | target 57014: E>E>E>I x35; target ok: T>E>E>I x16; target ok: T>T>T>I x3 |
| odyssey | two-syncs | F0 | 0 | 10 | 59 | 49 | 9 | 0 | 1 | 0 | 0 | 0 | target ok: T>E>E>I x9; target 57014: E>E>E>I x49; target ok: T>T>T>I x1 |
| odyssey | two-syncs | F1 | 0 | 2 | 60 | 30 | 0 | 0 | 30 | 0 | 0 | 0 | target ok: T>T>T>I x30; target 57014: E>E>E>I x30 |
| odyssey | two-syncs | F1 | 0 | 10 | 56 | 32 | 0 | 0 | 24 | 0 | 0 | 0 | target ok: T>T>T>I x24; target 57014: E>E>E>I x32 |
| odyssey | two-syncs | F2 | 0 | 2 | 58 | 26 | 0 | 0 | 32 | 0 | 0 | 0 | target ok: T>T>T>T>I x32; target 57014: E>E>E>E>I x26 |
| odyssey | two-syncs | F2 | 0 | 10 | 57 | 37 | 0 | 0 | 20 | 0 | 0 | 0 | target ok: T>T>T>T>I x20; target 57014: E>E>E>E>I x37 |
| odyssey | two-syncs | F3 | 0 | 2 | 59 | 27 | 0 | 0 | 32 | 0 | 0 | 0 | target 57014: E>E>E>E>I x27; target ok: T>T>T>T>I x32 |
| odyssey | two-syncs | F3 | 0 | 10 | 60 | 41 | 0 | 0 | 19 | 0 | 0 | 0 | target 57014: E>E>E>E>I x41; target ok: T>T>T>T>I x19 |
| odyssey | two-syncs | F0 | 5 | 2 | 58 | 0 | 57 | 0 | 1 | 0 | 0 | 0 | target ok: T>E>E>I x57; target ok: T>T>T>I x1 |
| odyssey | two-syncs | F0 | 5 | 10 | 55 | 11 | 43 | 0 | 1 | 0 | 0 | 0 | target ok: T>E>E>I x43; target 57014: E>E>E>I x11; target ok: T>T>T>I x1 |
| odyssey | two-syncs | F1 | 5 | 2 | 59 | 0 | 0 | 0 | 59 | 0 | 0 | 0 | target ok: T>T>T>I x59 |
| odyssey | two-syncs | F1 | 5 | 10 | 59 | 10 | 0 | 0 | 49 | 0 | 0 | 0 | target ok: T>T>T>I x49; target 57014: E>E>E>I x10 |
| odyssey | two-syncs | F2 | 5 | 2 | 60 | 0 | 0 | 0 | 60 | 0 | 0 | 0 | target ok: T>T>T>T>I x60 |
| odyssey | two-syncs | F2 | 5 | 10 | 59 | 13 | 0 | 0 | 46 | 0 | 0 | 0 | target ok: T>T>T>T>I x46; target 57014: E>E>E>E>I x13 |
| odyssey | two-syncs | F3 | 5 | 2 | 60 | 0 | 0 | 0 | 60 | 0 | 0 | 0 | target ok: T>T>T>T>I x60 |
| odyssey | two-syncs | F3 | 5 | 10 | 60 | 12 | 0 | 0 | 48 | 0 | 0 | 0 | target ok: T>T>T>T>I x48; target 57014: E>E>E>E>I x12 |
| odyssey | two-syncs | F0 | 20 | 2 | 57 | 0 | 53 | 0 | 4 | 0 | 0 | 0 | target ok: T>E>E>I x53; target ok: T>T>T>I x4 |
| odyssey | two-syncs | F0 | 20 | 10 | 56 | 0 | 55 | 0 | 1 | 0 | 0 | 0 | target ok: T>E>E>I x55; target ok: T>T>T>I x1 |
| odyssey | two-syncs | F1 | 20 | 2 | 59 | 0 | 0 | 0 | 59 | 0 | 0 | 0 | target ok: T>T>T>I x59 |
| odyssey | two-syncs | F1 | 20 | 10 | 56 | 0 | 0 | 0 | 56 | 0 | 0 | 0 | target ok: T>T>T>I x56 |
| odyssey | two-syncs | F2 | 20 | 2 | 59 | 0 | 0 | 0 | 59 | 0 | 0 | 0 | target ok: T>T>T>T>I x59 |
| odyssey | two-syncs | F2 | 20 | 10 | 58 | 0 | 0 | 0 | 58 | 0 | 0 | 0 | target ok: T>T>T>T>I x58 |
| odyssey | two-syncs | F3 | 20 | 2 | 60 | 0 | 0 | 0 | 60 | 0 | 0 | 0 | target ok: T>T>T>T>I x60 |
| odyssey | two-syncs | F3 | 20 | 10 | 60 | 0 | 0 | 0 | 60 | 0 | 0 | 0 | target ok: T>T>T>T>I x60 |

## Boundary: next statement already dispatched (pipelined)

| target | cancel delay ms | statement ms | sent | on target | late | absorbed | no effect | conn lost | not closed |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| direct-pg14 | 0 | 2 | 125 | 59 | 63 | 0 | 3 | 0 | 0 |
| direct-pg14 | 0 | 10 | 129 | 79 | 47 | 0 | 4 | 0 | 0 |
| direct-pg14 | 5 | 2 | 122 | 0 | 122 | 0 | 0 | 0 | 0 |
| direct-pg14 | 5 | 10 | 135 | 0 | 135 | 0 | 0 | 0 | 0 |
| direct-pg14 | 20 | 2 | 131 | 0 | 131 | 0 | 0 | 0 | 0 |
| direct-pg14 | 20 | 10 | 133 | 0 | 133 | 0 | 0 | 0 | 0 |
| direct-pg19 | 0 | 2 | 128 | 56 | 70 | 0 | 2 | 0 | 0 |
| direct-pg19 | 0 | 10 | 128 | 76 | 50 | 0 | 2 | 0 | 0 |
| direct-pg19 | 5 | 2 | 125 | 0 | 125 | 0 | 0 | 0 | 0 |
| direct-pg19 | 5 | 10 | 137 | 0 | 137 | 0 | 0 | 0 | 0 |
| direct-pg19 | 20 | 2 | 132 | 0 | 132 | 0 | 0 | 0 | 0 |
| direct-pg19 | 20 | 10 | 128 | 0 | 128 | 0 | 0 | 0 | 0 |
| pgbouncer | 0 | 2 | 132 | 53 | 75 | 0 | 4 | 0 | 0 |
| pgbouncer | 0 | 10 | 132 | 75 | 55 | 0 | 2 | 0 | 0 |
| pgbouncer | 5 | 2 | 144 | 0 | 144 | 0 | 0 | 0 | 0 |
| pgbouncer | 5 | 10 | 134 | 0 | 134 | 0 | 0 | 0 | 0 |
| pgbouncer | 20 | 2 | 136 | 0 | 136 | 0 | 0 | 0 | 0 |
| pgbouncer | 20 | 10 | 126 | 0 | 126 | 0 | 0 | 0 | 0 |
| supavisor | 0 | 2 | 139 | 35 | 103 | 0 | 1 | 0 | 0 |
| supavisor | 0 | 10 | 132 | 52 | 79 | 0 | 1 | 0 | 0 |
| supavisor | 5 | 2 | 140 | 0 | 140 | 0 | 0 | 0 | 0 |
| supavisor | 5 | 10 | 135 | 0 | 135 | 0 | 0 | 0 | 0 |
| supavisor | 20 | 2 | 141 | 0 | 141 | 0 | 0 | 0 | 0 |
| supavisor | 20 | 10 | 137 | 0 | 137 | 0 | 0 | 0 | 0 |
| pgdog | 0 | 2 | 129 | 45 | 30 | 0 | 54 | 0 | 0 |
| pgdog | 0 | 10 | 134 | 69 | 25 | 0 | 40 | 0 | 0 |
| pgdog | 5 | 2 | 142 | 0 | 42 | 0 | 100 | 0 | 0 |
| pgdog | 5 | 10 | 139 | 0 | 21 | 0 | 118 | 0 | 0 |
| pgdog | 20 | 2 | 139 | 0 | 31 | 0 | 108 | 0 | 0 |
| pgdog | 20 | 10 | 137 | 0 | 28 | 0 | 109 | 0 | 0 |
| odyssey | 0 | 2 | 124 | 44 | 13 | 0 | 67 | 0 | 0 |
| odyssey | 0 | 10 | 134 | 56 | 9 | 0 | 69 | 0 | 0 |
| odyssey | 5 | 2 | 134 | 0 | 17 | 0 | 117 | 0 | 0 |
| odyssey | 5 | 10 | 136 | 0 | 9 | 0 | 127 | 0 | 0 |
| odyssey | 20 | 2 | 127 | 0 | 11 | 0 | 116 | 0 | 0 |
| odyssey | 20 | 10 | 140 | 0 | 7 | 0 | 133 | 0 | 0 |

## Frozen backend (direct)

| target | case | variant | sent | on target | late | absorbed | no effect | conn lost | not closed |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| direct-pg14 | before-target | F1 | 20 | 0 | 0 | 0 | 20 | 0 | 0 |
| direct-pg14 | before-target | F2 | 20 | 0 | 0 | 0 | 20 | 0 | 0 |
| direct-pg14 | before-target | F3 | 20 | 0 | 0 | 0 | 20 | 0 | 0 |
| direct-pg14 | after-target | F1 | 20 | 0 | 0 | 0 | 20 | 0 | 0 |
| direct-pg14 | after-target | F2 | 20 | 0 | 0 | 0 | 20 | 0 | 0 |
| direct-pg14 | after-target | F3 | 20 | 0 | 0 | 0 | 20 | 0 | 0 |
| direct-pg19 | before-target | F1 | 20 | 0 | 0 | 0 | 20 | 0 | 0 |
| direct-pg19 | before-target | F2 | 20 | 0 | 0 | 0 | 20 | 0 | 0 |
| direct-pg19 | before-target | F3 | 20 | 0 | 0 | 0 | 20 | 0 | 0 |
| direct-pg19 | after-target | F1 | 20 | 0 | 0 | 0 | 20 | 0 | 0 |
| direct-pg19 | after-target | F2 | 20 | 0 | 0 | 0 | 20 | 0 | 0 |
| direct-pg19 | after-target | F3 | 20 | 0 | 0 | 0 | 20 | 0 | 0 |

## Cost over a 20 ms round trip

| target | cancel | variant | sent | on target | late | target answer to next dispatch ms p50/p99 | cancel socket open ms p50/p99 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| direct-pg14 | mid | F0 | 60 | 60 | 0 | 0.07 / 0.23 | 23.65 / 26.3 |
| direct-pg14 | mid | F1 | 60 | 60 | 0 | 1.36 / 3.99 | 23.39 / 26.96 |
| direct-pg14 | mid | F2 | 60 | 60 | 0 | 22.5 / 23.52 | 23.22 / 24.37 |
| direct-pg14 | mid | F3 | 60 | 60 | 0 | 22.61 / 24.25 | 23.28 / 25.01 |
| direct-pg14 | end | F0 | 49 | 0 | 4 | 0.03 / 0.04 | 23.39 / 24.68 |
| direct-pg14 | end | F1 | 48 | 0 | 0 | 21.28 / 23.67 | 23.2 / 25.15 |
| direct-pg14 | end | F2 | 47 | 0 | 0 | 42.28 / 44.22 | 23.18 / 23.72 |
| direct-pg14 | end | F3 | 46 | 0 | 0 | 41.7 / 44.17 | 23.14 / 23.87 |
| direct-pg19 | mid | F0 | 60 | 60 | 0 | 0.06 / 0.27 | 23.57 / 25.68 |
| direct-pg19 | mid | F1 | 60 | 60 | 0 | 1.21 / 3.74 | 22.99 / 25.32 |
| direct-pg19 | mid | F2 | 60 | 60 | 0 | 22.15 / 23.27 | 22.77 / 24.97 |
| direct-pg19 | mid | F3 | 60 | 60 | 0 | 22.28 / 22.83 | 22.94 / 24.09 |
| direct-pg19 | end | F0 | 50 | 0 | 4 | 0.02 / 0.05 | 23.28 / 23.76 |
| direct-pg19 | end | F1 | 49 | 0 | 0 | 21.23 / 23.39 | 23.2 / 24 |
| direct-pg19 | end | F2 | 46 | 0 | 0 | 41.91 / 44.88 | 22.7 / 23.26 |
| direct-pg19 | end | F3 | 46 | 0 | 0 | 41.65 / 43.87 | 22.77 / 24.52 |
| pgbouncer | mid | F0 | 60 | 60 | 0 | 0.04 / 0.17 | 24.05 / 24.83 |
| pgbouncer | mid | F1 | 60 | 60 | 0 | 1.15 / 1.74 | 23.93 / 25.05 |
| pgbouncer | mid | F2 | 60 | 60 | 0 | 22.32 / 23.58 | 23.78 / 25.21 |
| pgbouncer | mid | F3 | 60 | 60 | 0 | 22.3 / 22.98 | 23.65 / 24.47 |
| pgbouncer | end | F0 | 51 | 0 | 4 | 0.02 / 0.05 | 21.2 / 24.15 |
| pgbouncer | end | F1 | 56 | 0 | 0 | 19.39 / 21.15 | 21.24 / 21.69 |
| pgbouncer | end | F2 | 52 | 0 | 0 | 40.54 / 42.32 | 21.13 / 21.95 |
| pgbouncer | end | F3 | 53 | 0 | 0 | 40.2 / 42.5 | 21.15 / 21.57 |
| supavisor | mid | F0 | 60 | 60 | 0 | 0.05 / 0.18 | 21.59 / 22.34 |
| supavisor | mid | F1 | 60 | 60 | 0 | 0.04 / 0.07 | 21.46 / 22.45 |
| supavisor | mid | F2 | 60 | 60 | 0 | 20.85 / 21.09 | 21.38 / 22.47 |
| supavisor | mid | F3 | 60 | 60 | 0 | 21.32 / 21.57 | 21.25 / 22.07 |
| supavisor | end | F0 | 49 | 0 | 3 | 0.02 / 0.04 | 21.28 / 22.47 |
| supavisor | end | F1 | 45 | 0 | 0 | 19.31 / 23.15 | 21.19 / 24.65 |
| supavisor | end | F2 | 51 | 0 | 0 | 40.36 / 42.66 | 21.26 / 22.25 |
| supavisor | end | F3 | 46 | 0 | 0 | 40.6 / 42.88 | 21.26 / 21.83 |
| pgdog | mid | F0 | 60 | 60 | 0 | 0.05 / 0.22 | 24.11 / 26.06 |
| pgdog | mid | F1 | 60 | 60 | 0 | 1.08 / 1.47 | 23.6 / 24.44 |
| pgdog | mid | F2 | 60 | 60 | 0 | 22.06 / 23.78 | 23.93 / 25.99 |
| pgdog | mid | F3 | 60 | 60 | 0 | 22.41 / 60.71 | 23.93 / 25.29 |
| pgdog | end | F0 | 51 | 0 | 3 | 0.02 / 0.08 | 21.18 / 24.66 |
| pgdog | end | F1 | 53 | 0 | 0 | 19.12 / 21.06 | 21.19 / 22.08 |
| pgdog | end | F2 | 55 | 0 | 0 | 40.31 / 42.56 | 21.42 / 21.73 |
| pgdog | end | F3 | 50 | 0 | 0 | 40.22 / 42.9 | 21.14 / 22.08 |
| odyssey | mid | F0 | 60 | 60 | 0 | 0.05 / 0.3 | 25.02 / 27.17 |
| odyssey | mid | F1 | 60 | 60 | 0 | 1.14 / 1.67 | 24.11 / 25.24 |
| odyssey | mid | F2 | 60 | 60 | 0 | 22.54 / 23.59 | 24.2 / 25.41 |
| odyssey | mid | F3 | 60 | 60 | 0 | 22.79 / 23.73 | 24.55 / 25.51 |
| odyssey | end | F0 | 48 | 0 | 1 | 0.02 / 0.07 | 21.56 / 24.53 |
| odyssey | end | F1 | 50 | 0 | 0 | 19.69 / 21.33 | 21.53 / 21.84 |
| odyssey | end | F2 | 50 | 0 | 0 | 41.44 / 43.87 | 21.53 / 23 |
| odyssey | end | F3 | 46 | 0 | 0 | 40.96 / 43.49 | 21.45 / 21.85 |

## Steps

| target | cell | variants | started | finished |
| --- | --- | --- | --- | --- |
| direct-pg19 | tx | F0 F1 F2 F3 | 2026-12-22T20:38:47.824Z | 2026-12-22T20:39:35.459Z |
| pgdog | sweep | F0 | 2026-12-22T21:17:14.199Z | 2026-12-22T21:20:01.449Z |
| pgbouncer | pipeline | - | 2026-12-22T20:58:27.444Z | 2026-12-22T20:58:53.216Z |
| supavisor | sweep | F0 | 2026-12-22T21:00:28.383Z | 2026-12-22T21:02:46.756Z |
| pgbouncer | cross | F0 F1 F2 F3 | 2026-12-22T20:52:56.706Z | 2026-12-22T20:55:37.760Z |
| supavisor | reach | - | 2026-12-22T21:00:17.582Z | 2026-12-22T21:00:24.576Z |
| odyssey | crossshort | F0 F1 F2 F3 | 2026-12-22T22:05:21.502Z | 2026-12-22T22:08:13.248Z |
| pgdog | sweep | F2 | 2026-12-22T21:22:58.616Z | 2026-12-22T21:25:49.248Z |
| direct-pg14 | tx | F0 F1 F2 F3 | 2026-12-22T20:33:32.847Z | 2026-12-22T20:34:20.944Z |
| direct-pg19 | reach | - | 2026-12-22T20:36:20.494Z | 2026-12-22T20:36:27.259Z |
| odyssey | reach | - | 2026-12-22T21:36:20.187Z | 2026-12-22T21:36:27.221Z |
| supavisor | cross | F0 F1 F2 F3 | 2026-12-22T21:11:05.866Z | 2026-12-22T21:13:40.306Z |
| pgbouncer | sweep | F1 | 2026-12-22T20:44:24.051Z | 2026-12-22T20:47:15.097Z |
| supavisor | sweep | F3 | 2026-12-22T21:08:04.996Z | 2026-12-22T21:11:01.486Z |
| direct-pg14 | cost | F0 F1 F2 F3 | 2026-12-22T20:35:06.001Z | 2026-12-22T20:36:20.322Z |
| direct-pg19 | sweep | F0 F1 F2 F3 | 2026-12-22T20:36:27.398Z | 2026-12-22T20:38:47.657Z |
| direct-pg14 | reach | - | 2026-12-22T20:31:10.639Z | 2026-12-22T20:31:17.388Z |
| pgdog | sweep | F1 | 2026-12-22T21:20:02.112Z | 2026-12-22T21:22:58.035Z |
| odyssey | sweep | F0 | 2026-12-22T21:36:27.791Z | 2026-12-22T21:39:17.133Z |
| supavisor | pipeline | - | 2026-12-22T21:15:14.653Z | 2026-12-22T21:15:38.963Z |
| direct-pg19 | freeze | F1 F2 F3 | 2026-12-22T20:39:42.882Z | 2026-12-22T20:40:19.511Z |
| odyssey | tx | F0 F1 F2 F3 | 2026-12-22T21:50:56.064Z | 2026-12-22T21:53:56.267Z |
| odyssey | sweep | F2 | 2026-12-22T21:42:16.786Z | 2026-12-22T21:45:19.154Z |
| pgdog | tx | F0 F1 F2 F3 | 2026-12-22T21:31:21.197Z | 2026-12-22T21:34:17.038Z |
| odyssey | pipeline | - | 2026-12-22T21:53:56.927Z | 2026-12-22T21:54:42.513Z |
| pgdog | cost | F0 F1 F2 F3 | 2026-12-22T21:35:00.345Z | 2026-12-22T21:36:19.601Z |
| pgbouncer | sweep | F2 | 2026-12-22T20:47:15.811Z | 2026-12-22T20:50:04.197Z |
| pgbouncer | sweep | F0 | 2026-12-22T20:41:41.868Z | 2026-12-22T20:44:23.309Z |
| supavisor | crossshort | F0 F1 F2 F3 | 2026-12-22T21:59:04.830Z | 2026-12-22T22:02:29.371Z |
| pgbouncer | tx | F0 F1 F2 F3 | 2026-12-22T20:55:38.429Z | 2026-12-22T20:58:26.681Z |
| direct-pg19 | pipeline | - | 2026-12-22T20:39:35.651Z | 2026-12-22T20:39:42.702Z |
| direct-pg14 | sweep | F0 F1 F2 F3 | 2026-12-22T20:31:17.522Z | 2026-12-22T20:33:32.678Z |
| supavisor | sweep | F2 | 2026-12-22T21:05:29.444Z | 2026-12-22T21:08:00.544Z |
| direct-pg19 | cost | F0 F1 F2 F3 | 2026-12-22T20:40:19.667Z | 2026-12-22T20:41:33.670Z |
| odyssey | cost | F0 F1 F2 F3 | 2026-12-22T21:54:43.220Z | 2026-12-22T21:56:01.131Z |
| supavisor | sweep | F1 | 2026-12-22T21:02:51.145Z | 2026-12-22T21:05:25.639Z |
| direct-pg14 | pipeline | - | 2026-12-22T20:34:21.124Z | 2026-12-22T20:34:28.227Z |
| pgbouncer | sweep | F3 | 2026-12-22T20:50:04.905Z | 2026-12-22T20:52:55.979Z |
| supavisor | tx | F0 F1 F2 F3 | 2026-12-22T21:13:44.248Z | 2026-12-22T21:15:09.958Z |
| odyssey | sweep | F3 | 2026-12-22T21:45:19.832Z | 2026-12-22T21:48:13.705Z |
| pgbouncer | reach | - | 2026-12-22T20:41:34.176Z | 2026-12-22T20:41:41.217Z |
| odyssey | cross | F0 F1 F2 F3 | 2026-12-22T21:48:14.334Z | 2026-12-22T21:50:55.470Z |
| pgbouncer | crossshort | F0 F1 F2 F3 | 2026-12-22T21:56:09.874Z | 2026-12-22T21:58:59.908Z |
| pgbouncer | cost | F0 F1 F2 F3 | 2026-12-22T20:58:53.960Z | 2026-12-22T21:00:13.313Z |
| direct-pg14 | freeze | F1 F2 F3 | 2026-12-22T20:34:28.408Z | 2026-12-22T20:35:05.819Z |
| supavisor | cost | F0 F1 F2 F3 | 2026-12-22T21:15:44.056Z | 2026-12-22T21:17:00.828Z |
| odyssey | sweep | F1 | 2026-12-22T21:39:17.939Z | 2026-12-22T21:42:16.089Z |
| pgdog | cross | F0 F1 F2 F3 | 2026-12-22T21:28:45.168Z | 2026-12-22T21:31:20.667Z |
| pgdog | pipeline | - | 2026-12-22T21:34:17.683Z | 2026-12-22T21:34:59.667Z |
| pgdog | reach | - | 2026-12-22T21:17:06.604Z | 2026-12-22T21:17:13.630Z |
| pgdog | sweep | F3 | 2026-12-22T21:25:49.866Z | 2026-12-22T21:28:44.491Z |
| pgdog | crossshort | F0 F1 F2 F3 | 2026-12-22T22:02:30.182Z | 2026-12-22T22:05:20.900Z |
