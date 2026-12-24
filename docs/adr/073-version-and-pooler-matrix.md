# 073. Version and pooler matrix: every upstream series and real poolers, nightly, with `supported` and `past-eol` levels

## Status

Accepted (planner, under the owner's delegation)

Written in P3-T12. Spec area: none yet.

## Context

Pull requests run one version per engine. What was known about other versions rested on one-off studies, and no test had run through a real pooler: the tests only declared one in `endpointProfile`. The engine cores that come next need this ground first.

## Decision

1. **One data file**, `tools/matrix/targets.json`, lists every target: engine, series, image pinned by digest, upstream end of life with its source, and level. CI and local runs read it.
2. **Two levels**, the rule of ADR 029 applied to servers. `supported`: upstream still maintains the series, and a failure fails the run. `past-eol`: upstream has ended it; it still runs and is reported, and a failure does not fail the run. For MariaDB the end is that of community maintenance, not of the paid one. A level changes by an edit of the data file when the date passes; nothing reads the clock.
3. **Series.** PostgreSQL 14 to 19. MySQL 8.0, 8.4, 9.7 and the current innovation release. MariaDB 10.6, 10.11, 11.4, 11.8, the newest 12.x and the newest stable rolling release. `past-eol` today: PostgreSQL 14, MySQL 8.0, MariaDB 10.6. A new series replaces or joins the list by an edit of the data file.
4. **A server target** runs the files of `tests/contract` that ask for its engine and the conformance runner on OKDriver.
5. **A pooled target** has its own suite (`tests/matrix/`), because the shared one kills and counts server sessions: PgBouncer (transaction and session), Supavisor, PgDog and Odyssey on PostgreSQL 19, ProxySQL on MySQL 8.4, MaxScale (without and with connection sharing) on MariaDB 11.4. A second client on a direct connection reads what the database holds. PgBouncer is built from the upstream tarball, checked by sha256; the others are the upstream images.
6. **Blocked is not passed.** The driver has no password login. A pooler that cannot be used without one is listed `blocked: authentication` with the server's answer, and fails once a login works. Today: Supavisor.
7. **PGlite** gets a smoke test through its own socket server. Its transport is P6-T10. Its two packages have their own lockfile in `tools/matrix/pglite`: the root gets no dependency.
8. **Every target reports.** A container that does not start is a failed result. The final job fails when a `supported` target or a pooler failed or reported nothing.
9. **Open findings** are tests named `known: `, which pass while the defect is there and fail once it is fixed.
10. **Not on pull requests.** `.github/workflows/matrix.yml` runs nightly and by hand, one job per target.

## Consequences

- A statement about a server version or a pooler can point at a run.
- A new upstream release reaches the matrix only when somebody edits the data file.
- A failure on a nightly run does not block a merge; it has to be read.
- The pooled suite is smaller than the contract tests: it covers login, a query, a parameter, commit, rollback, the refusal of session state and two clients on one backend. It does not cover cancel.

## Evidence

- End of life, read on 2026-12-24: <https://www.postgresql.org/support/versioning/> (14 ended 2026-11-12), <https://dev.mysql.com/doc/relnotes/mysql/8.0/en/> (8.0 ended April 2026), <https://mariadb.org/about/#maintenance-policy> (10.6 community end 2026-07-06).
- The pooler settings are those of `research/fs-19`, `fs-20` and `fs-24`.

## Basis

Roadmap row P3-T12; ADR 029 and 072; constitution principles 1 and 5.
