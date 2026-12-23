# P2-T04b: session state and allocation of the service path

Spec area: Driver Contract (`service.*`). ADR 071. Run date 2026-12-23 (UTC). Bun 1.5.0, Node 24.24.0, `@tursodatabase/database` 0.8.4.

## Allocation

Heap bytes per query of `pool.query("SELECT 1 AS a")` on the Turso entry, in memory, over a direct call of the same core. One process per side (`alloc.ts`), counted as in `research/p2-t04`. The cell is part of the gate:

```
bun research/p2-t04/scripts/run.ts /path/to/node24   # needs PostgreSQL for its wire cells
```

| runtime | before (commit 7067821) | after | budget (`rules.json`) |
| --- | --- | --- | --- |
| Bun | 1208 | 669 | 704 |
| Node | 2032 | 993 | 1024 |

`alloc.json` is the gate's run with the change, wire cells included. `profile.mjs direct|full` is the attribution by function (Node's sampling heap profiler).
