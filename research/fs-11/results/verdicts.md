# Verdicts of the frozen rules

rules.json sha256 62dfe9a6d5c6042fbfc9ff1fab2bdb092b099b634c0b707eca302717c8f98e84

## Core rule

| field | pg17 | pg19 | mysql84 | mysql97 | mariadb1011 | mariadb118 | decision |
| --- | --- | --- | --- | --- | --- | --- | --- |
| kind.sequence | verified | verified | verified | verified | verified | verified | **core** |
| txn.id | verified | verified | verified | verified | verified | verified | **core** |
| commit.time | verified | verified | verified | verified | verified | verified | **core** |
| row.table | verified | verified | verified | verified | verified | verified | **core** |
| row.after.values | verified | verified | verified | verified | verified | verified | **core** |
| row.after.complete | mismatch | mismatch | verified | verified | verified | verified | **extension** |
| row.before.key | verified | verified | verified | verified | verified | verified | **core** |
| row.before.full | mismatch | mismatch | verified | verified | verified | verified | **extension** |
| row.columns.names | verified | verified | verified | verified | mismatch | verified | **extension** |
| relation.marker | verified | verified | verified | verified | verified | verified | **core** |
| relation.table | verified | verified | mismatch | mismatch | mismatch | mismatch | **extension** |
| relation.columns | verified | verified | mismatch | mismatch | mismatch | mismatch | **extension** |
| heartbeat.event | verified | verified | verified | verified | verified | verified | **core** |
| event.position | verified | verified | verified | verified | verified | verified | **core** |

## Resume rule (policy immediate)

| engine | unit | injected cuts | lost | partial | duplicate | corrupt | order | rolled-back leak | ok |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| postgres | pg17 | 321 | 0 | 0 | 0 | 0 | 0 | 0 | true |
| postgres | pg19 | 337 | 0 | 0 | 0 | 0 | 0 | 0 | true |
| mysql | mysql84 | 347 | 0 | 0 | 0 | 0 | 0 | 0 | true |
| mysql | mysql97 | 347 | 0 | 0 | 0 | 0 | 0 | 0 | true |
| mariadb | mariadb1011 | 340 | 0 | 0 | 0 | 0 | 0 | 0 | true |
| mariadb | mariadb118 | 332 | 0 | 0 | 0 | 0 | 0 | 0 | true |

| engine | resume correct | exactly once in order | reasons |
| --- | --- | --- | --- |
| postgres | true | true |  |
| mysql | true | true |  |
| mariadb | true | true |  |

## Planted faults

| engine | unit | fault | lost | partial | duplicate | corrupt | order | leak | caught |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| postgres | pg19 | drop-first-after-reconnect | 59 | 59 | 0 | 0 | 0 | 0 | true |
| postgres | pg19 | early-deliver | 0 | 51 | 0 | 0 | 0 | 0 | true |
| postgres | pg19 | plain-offset | 0 | 0 | 68 | 0 | 0 | 0 | true |
| mysql | mysql97 | drop-first-after-reconnect | 51 | 51 | 0 | 0 | 0 | 0 | true |
| mysql | mysql97 | early-deliver | 0 | 45 | 0 | 0 | 0 | 0 | true |
| mysql | mysql97 | plain-offset | 18 | 0 | 0 | 0 | 0 | 0 | true |
| mariadb | mariadb118 | drop-first-after-reconnect | 49 | 49 | 0 | 0 | 0 | 0 | true |
| mariadb | mariadb118 | early-deliver | 0 | 54 | 0 | 0 | 0 | 0 | true |
| mariadb | mariadb118 | plain-offset | 26 | 0 | 0 | 0 | 0 | 0 | true |

All planted faults caught on every engine: **true**
