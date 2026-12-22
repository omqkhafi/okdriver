# Needs

Consumer-reported needs: problems that a project built on a PostgreSQL, MySQL, MariaDB or SQLite driver reported at the driver layer. Each need is traced to the ADR or task that closes it, so that a report cannot sit in a backlog without an owner. ADR 057 admits the first batch into scope.

A need is not a requirement. It becomes one only through the ADR or task named in its row, and a feature record (ADR 054) where it adds a feature. Nothing in this folder is generated, and nothing in it is evidence: a claim that a decision depends on goes into the Evidence Registry (ADR 055).

| Path | What it is |
| --- | --- |
| `2026-12-sibling-backlog.md` | 70 driver-layer problems reported by the sibling projects OKE and OKModel (OKM), checked against commit `8f555cb`. |
| `2026-12-weekly-research.md` | 5 driver-layer problems found by the weekly research (WR), checked against commit `c9eb8d6`. |

## Rules

- One file per report, named `YYYY-MM-<source>.md`.
- Every row has an id, a priority, a coverage value and a closing task. A row with no closing task says `to assign`. A P0 row never does (ADR 057).
- Priority: P0 is a wrong result or silent data loss, P1 is a failure the caller must work around, P2 is a cost or a gap. Coverage is against the repository at the commit named in the report: Covered (an accepted decision or a task already closes it), Partial (a decision closes part of it), New (nothing does).
- The `problem` text is the reporter's, kept as received. A line that the report cut off is marked `[…]`. It is not rewritten here.
- A row changes when its closing task changes. The row is never deleted: a closed row says which ADR or task closed it.
