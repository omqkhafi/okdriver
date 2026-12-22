# Weekly research, December 2026

Source: driver-layer problems found by the owner's weekly research, checked against commit `c9eb8d6`.

5 items: priority P0 2, P1 2, P2 1; coverage New 2, Partial 3.

Columns and rules are those of `2026-12-sibling-backlog.md` and `README.md`. The problem text comes from the task that brought these rows. The task ids outside this repository are roadmap ids; the FS studies are recorded in ADR 057.

| id | priority | coverage | problem | closing task |
| --- | --- | --- | --- | --- |
| WR-01 | P0 | New | Encoder can send uninitialized memory to the server (CVE-2026-107383, MariaDB Connector/Node.js) | ADR 059, P2-T07, P7 |
| WR-02 | P0 | Partial | SQLite WAL-reset corruption in unfixed versions; `busy_timeout` set after other pragmas | ADR 046 (decision 12) |
| WR-03 | P1 | New | Pool retirement (`idleTimeout`/`maxLifetime`) kills in-flight queries (seen in Bun.sql) | P2-T04 (retirement drains in-flight work, then Terminate / `COM_QUIT`), P8 |
| WR-04 | P1 | Partial | Dead-peer liveness: half-open sockets go unnoticed and error events can be unhandled | FS-22 |
| WR-05 | P2 | Partial | MySQL and SQLite integer binding for values in 2^51..2^53 | P2-T07 (exact path and edge tests), P13, P15 |
