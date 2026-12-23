rules.json sha256 ef116f45a7f5106cd150dc8da390526342506bce9abce279470241f87be7557a
Outcome (c). Null check holds: bun true, node false.

### bun, scenario 1 (1 caller, 1 connection)

| comparison | metric | direct us/q | rung us/q | ratio | 95% CI | width | verdict |
|---|---|---|---|---|---|---|---|
| A/A | wall | 60.9 | 60.8 | 1.010 | 0.988 to 1.029 | 0.041 | null-holds |
| A/A | cpu | 26.0 | 25.7 | 1.007 | 0.991 to 1.029 | 0.037 | null-holds |
| 2-wirecore | wall | 61.3 | 67.0 | 1.096 | 1.076 to 1.136 | 0.060 | measurable |
| 2-wirecore | cpu | 25.6 | 32.2 | 1.248 | 1.230 to 1.276 | 0.046 | measurable |
| 3-transport | wall | 62.4 | 70.4 | 1.122 | 1.104 to 1.148 | 0.044 | measurable |
| 3-transport | cpu | 26.5 | 34.4 | 1.280 | 1.244 to 1.304 | 0.060 | measurable |
| 4-coord-pool | wall | 60.4 | 67.3 | 1.127 | 1.107 to 1.140 | 0.033 | measurable |
| 4-coord-pool | cpu | 25.8 | 33.3 | 1.297 | 1.256 to 1.326 | 0.070 | measurable |
| 5-full | wall | 63.3 | 71.9 | 1.146 | 1.109 to 1.177 | 0.069 | measurable |
| 5-full | cpu | 27.0 | 35.7 | 1.345 | 1.301 to 1.380 | 0.079 | measurable |

### bun, scenario 2 (64 callers over 8 connections)

| comparison | metric | direct us/q | rung us/q | ratio | 95% CI | width | verdict |
|---|---|---|---|---|---|---|---|
| A/A | wall | 15.5 | 15.7 | 1.001 | 0.985 to 1.017 | 0.032 | null-holds |
| A/A | cpu | 14.5 | 14.4 | 0.994 | 0.978 to 1.016 | 0.038 | null-holds |
| 2-wirecore | wall | 15.2 | 21.7 | 1.452 | 1.347 to 1.584 | 0.237 | inconclusive |
| 2-wirecore | cpu | 12.9 | 21.5 | 1.625 | 1.509 to 1.708 | 0.199 | inconclusive |
| 3-transport | wall | 15.4 | 22.3 | 1.451 | 1.345 to 1.597 | 0.252 | inconclusive |
| 3-transport | cpu | 14.3 | 22.0 | 1.582 | 1.498 to 1.708 | 0.210 | inconclusive |
| 4-coord-pool | wall | 14.4 | 23.3 | 1.660 | 1.548 to 1.731 | 0.183 | inconclusive |
| 4-coord-pool | cpu | 12.8 | 23.5 | 1.827 | 1.764 to 1.929 | 0.165 | inconclusive |
| 5-full | wall | 15.5 | 28.2 | 1.835 | 1.755 to 1.923 | 0.169 | inconclusive |
| 5-full | cpu | 14.1 | 28.6 | 2.017 | 1.938 to 2.112 | 0.174 | inconclusive |

### node, scenario 1 (1 caller, 1 connection)

| comparison | metric | direct us/q | rung us/q | ratio | 95% CI | width | verdict |
|---|---|---|---|---|---|---|---|
| A/A | wall | 59.3 | 60.0 | 1.000 | 0.983 to 1.017 | 0.034 | null-holds |
| A/A | cpu | 28.3 | 29.5 | 1.006 | 0.969 to 1.057 | 0.088 | null-holds |
| 2-wirecore | wall | 65.1 | 74.4 | 1.152 | 1.138 to 1.182 | 0.044 | measurable |
| 2-wirecore | cpu | 32.2 | 44.7 | 1.376 | 1.341 to 1.433 | 0.093 | measurable |
| 3-transport | wall | 68.8 | 77.5 | 1.128 | 1.110 to 1.173 | 0.064 | measurable |
| 3-transport | cpu | 35.3 | 47.7 | 1.355 | 1.294 to 1.403 | 0.109 | inconclusive |
| 4-coord-pool | wall | 64.4 | 76.0 | 1.199 | 1.164 to 1.217 | 0.053 | measurable |
| 4-coord-pool | cpu | 32.6 | 47.4 | 1.470 | 1.408 to 1.501 | 0.093 | measurable |
| 5-full | wall | 64.1 | 79.2 | 1.224 | 1.204 to 1.255 | 0.051 | measurable |
| 5-full | cpu | 32.7 | 50.0 | 1.504 | 1.478 to 1.561 | 0.083 | measurable |

### node, scenario 2 (64 callers over 8 connections)

| comparison | metric | direct us/q | rung us/q | ratio | 95% CI | width | verdict |
|---|---|---|---|---|---|---|---|
| A/A | wall | 17.3 | 16.4 | 0.975 | 0.939 to 1.024 | 0.084 | null-holds |
| A/A | cpu | 18.0 | 16.8 | 0.981 | 0.925 to 1.038 | 0.113 | null-fails |
| 2-wirecore | wall | 17.0 | 28.8 | 1.688 | 1.634 to 1.783 | 0.148 | inconclusive |
| 2-wirecore | cpu | 18.1 | 31.8 | 1.740 | 1.685 to 1.856 | 0.171 | inconclusive |
| 3-transport | wall | 17.9 | 29.3 | 1.637 | 1.581 to 1.699 | 0.118 | inconclusive |
| 3-transport | cpu | 18.9 | 32.1 | 1.722 | 1.646 to 1.788 | 0.143 | inconclusive |
| 4-coord-pool | wall | 18.2 | 32.2 | 1.848 | 1.725 to 1.938 | 0.213 | inconclusive |
| 4-coord-pool | cpu | 18.6 | 36.8 | 2.014 | 1.919 to 2.109 | 0.191 | inconclusive |
| 5-full | wall | 18.0 | 34.5 | 1.930 | 1.847 to 2.029 | 0.183 | inconclusive |
| 5-full | cpu | 18.5 | 38.7 | 2.102 | 2.009 to 2.214 | 0.205 | inconclusive |

### Rungs

| rung | candidates | bun | node | both |
|---|---|---|---|---|
| 2-wirecore | WireCore | measurable | inconclusive | measurable |
| 3-transport | none | measurable | inconclusive | measurable |
| 4-coord-pool | ExecutionCoordinator, ConnectionPool | measurable | inconclusive | measurable |
| 5-full | Engine descriptor + capability model, Error taxonomy + ErrorMapper, CodecRegistry, Session | measurable | inconclusive | measurable |
