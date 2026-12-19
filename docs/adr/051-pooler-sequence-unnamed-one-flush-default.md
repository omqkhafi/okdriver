# 051. Pooler sequence: the unnamed one-flush form is the default behind any pooler, login evidence may only restrict

## Status
Accepted

Decided from FS-06 (`research/fs-06/`). It closes the open question of ADR 014 ("The per-pooler sequence is not settled;
FS-06 decides it"). A new ADR can change it.

## Context
ADR 014 sets one-round-trip execution, including behind poolers, and leaves one open question: the per-pooler sequence.
ADR 048 already reads the pooler hop, not the backend, as what decides the protocol version in force. ADR 049 notes that
ADR 014's per-pooler sequence "stays open (FS-06)".

FS-06 asked, per pooler and configuration, which message sequences succeed, what happens when they fail (SQLSTATE and
message), how many round trips they cost, and whether the connection stays pinned. Its decision rule was a per-pooler
profile written from the results, and a fallback sequence wherever the one-flush form fails. It built its own
PostgreSQL client and two recording proxies (client side and server side), ran 18 targets five times each (16 pooler
configurations, plus a direct control and a direct control over TLS), and checked the harness bytes against `pg` and
postgres.js. The poolers were PgBouncer 1.26.1, Supavisor 2.10.1, PgDog 0.1.66 and Odyssey 1.5.2, in front of
PostgreSQL 19.0, in transaction mode with each prepared-statement setting and in session mode. The study's last section
is a "Proposed decision" table with one row per pooler and configuration (13 rows). This ADR takes the evidence of those
rows and states one rule where the table gives per-pooler rows, because the rows say the same thing: the unnamed form
works everywhere, and the one thing that varies is whether named statements work, which the login does not reliably
tell.

## Decision
1. **The default is the unnamed one-flush form, behind any pooler.** `Parse(unnamed)`, `Bind`, `Describe(portal)`,
   `Execute` and `Sync` leave in one write for every execution (the study's S1, the form ADR 014 names). It cost one
   client-side round trip and succeeded on every target run. The default does not depend on detecting the pooler: PgDog
   and Odyssey send nothing in the login that names them, and no login value tells whether Supavisor's flag is on.
2. **Login evidence may only restrict, never unlock.** A value read from the login or the server's parameters may make
   the driver refuse something it would otherwise allow. It never makes the driver do something it would not otherwise
   do. A login that reports tracking on does not enable named statements.
3. **Named statements only on explicit user opt-in, and the opt-in is refused when the login reports tracking off.**
   Today the one such login value is `pgbouncer.max_prepared_statements` = 0 (PgBouncer 1.26.1 sends
   `pgbouncer.version`, `pgbouncer.pool_mode` and `pgbouncer.max_prepared_statements`). No profile assumes tracking from
   the login. Where the login carries no value, the opt-in is the user's statement, and the driver cannot check it.
   The named form the opt-in enables is the one the study measured: the first use with its Parse (S2), reuse by Bind
   only (S2b).
4. **Describe-first uses the Flush form.** When the client needs the answer to `Describe(statement)` before it binds, it
   sends `Parse`, `Describe(statement)`, `Flush`, reads the reply, then sends `Bind`, `Execute`, `Sync` (S3f). That is
   two writes, the second after the reply to the first, with no `Sync` between them. It passed 5 of 5 on all 16 pooler
   configurations, with tracking on and off.
5. **Never hold an unnamed statement across a Sync.** A statement parsed and described in one flush, then `Sync`, then
   bound in a second flush (S3ui) fails behind PgBouncer in transaction mode and behind Supavisor in transaction mode.
   No sequence the driver sends depends on an unnamed statement that survives a `Sync`.

## Consequences
- **Relation to ADR 014.** ADR 014's Decision line stands and its question is answered here: the sequence is the same
  for every pooler, so there is no per-pooler sequence to configure. ADR 014 is not edited, and its Status line still
  reads "per-pooler sequence Open (FS-06)".
- **Relation to ADR 048.** Same stance, different axis. ADR 048 decides that the protocol version in force comes from the
  pooler hop and that a capability profile keys on the negotiated version and the `BackendKeyData`, not on the backend's
  `server_version`. This ADR adds that what a profile may take from the login is a restriction only. ADR 048 decision 11
  ("unverified profiles are unknown, not assumed") and decision 6 (`_pq_.` options trusted only from a known-good list)
  point the same way: nothing the pooler does not state is assumed. Nothing here touches 3.2: FS-06 did not run it, and
  3.2 stays opt-in under ADR 048. The two ADRs do not conflict. ADR 048's cancel and startup rules are unchanged.
- **What the default costs.** Nothing on the client link: S1 is one client-side round trip, as on a direct connection.
  The pooler adds round trips on its own link, never on the client's. For a pipeline of depth 100 with a `Sync` each in
  transaction mode, the pooler-to-server link carried 1 round trip on PgBouncer and Supavisor, 100 on PgDog and 300 on
  Odyssey. These are counts from traces; the study makes no speed comparison and neither does this ADR.
- **What the opt-in risks.** With tracking off, named statements fail with 26000 or 42P05, or give a silent wrong row (a
  row for another client's statement and no error). The driver refuses the opt-in only where the login says tracking is
  off. On PgDog, Odyssey and Supavisor it cannot tell, so a user who opts in there owns the result. The documentation of
  the opt-in must say so. The same holds wherever the login carries no value to check.
- **Session mode.** The study's session-mode targets behave like a direct connection and keep each client on one
  backend. The default is unchanged there, because it costs the same single round trip. Named statements still need the
  opt-in.
- **Batches, pipelines and transactions.** The two-statement batch (S5), pipelines of depth 2, 10 and 100 with a `Sync`
  each (S6, results in order), and `BEGIN`, S1, `COMMIT` in one flush (S7, S7b) all succeeded on every configuration run.
  That is evidence for the scheduler and not a decision: FS-05 and ADR 018 decide whether and when to pipeline, and a
  pooler that sends each statement of a batch separately (PgDog: S5 is four exchanges on its link) is a cost, not a
  failure.
- **Relation to ADR 049.** S7 and S7b show the transaction shape works through the poolers run. ADR 049's lookups behind
  a pooler (same backend session) were not tested by either study and stay unverified.
- **The study's detection column.** The "detect from login" column of the study's table is kept as evidence, not as an
  input to decisions 1, 4 and 5. Only the row that can restrict (`max_prepared_statements` = 0) is used.
- **Not verified, and no claim is made about them:**
  - RDS Proxy, Neon (pooled) and Cloudflare Hyperdrive: no accounts. Until the study's runbook
    (`research/fs-06/results/hosted-runbook.md`) has been run, their rows are S1 only, and the Flush form for
    describe-first.
  - Other versions: only PgBouncer 1.26.1, Supavisor 2.10.1, PgDog 0.1.66 and Odyssey 1.5.2, in front of PostgreSQL 19.0.
  - Other settings: statement pooling mode, PgDog `full`, Supavisor `txn_mode_leak_action` and per-tenant flags, TLS between
    pooler and server, PgBouncer `server_reset_query`.
  - The hosted shared Supavisor pooler: the state of its flag is not observable.
  - Load: 8 clients on a server pool of 2 on one machine says nothing about throughput. No speed claim is made.
  - Why PgDog `disabled` answers a repeated statement name itself, why PgDog `extended_anonymous` differs from
    `extended`, and why Supavisor opens a third backend: observed, not traced to source.

## Evidence
All figures are from `research/fs-06/README.md`: run on 2026-11-21 on one machine (4 vCPU, Linux 6.18.44, Bun 1.4.4,
Docker 29.10.0), every container, proxy and client on it; the client-side proxy adds 20 ms each way, so one round trip
is about 40 ms. Nothing was re-run for this ADR.
- **S1 (the default).** 5 of 5 on PgBouncer 1.26.1, Supavisor 2.10.1, PgDog 0.1.66 and Odyssey 1.5.2 in all 16
  configurations (transaction mode with each prepared-statement setting, and session mode); one client-side round trip,
  identical to the direct control, in all 18 targets. S5, S6 and S7 / S7b passed on every configuration too.
- **S3f (describe-first with a Flush).** 5 of 5 in all 16 configurations.
- **S3ui (an unnamed statement across a Sync).** 0 of 5 on every PgBouncer transaction configuration (26000
  `unnamed prepared statement does not exist`) and on Supavisor (08P01 `bind message supplies 1 parameters, but prepared
  statement "" requires 0`: another client's unnamed statement was found). PgDog and Odyssey with tracking on passed.
- **Named statements with tracking off.** Bind without Parse (S2b) and shared names (S4) fail with 26000, 42P05 or give a
  wrong row on `pgbouncer-off`, `supavisor-default`, `pgdog-disabled` and `odyssey-off`. In the named pinning probe (8
  clients, 20 transactions each, 5 runs) the failing share was 373 of 800 transactions on `pgbouncer-off`, 516 on
  `supavisor-default`, 357 on `pgdog-disabled` and 760 on `odyssey-off`. A single S2b run is luck-dependent: it passes
  when the next server connection happens to hold the statement.
- **Silent wrong rows** (a row for another statement, no error), with tracking off: `pgbouncer-off` (S4b-B 5 of 5 runs,
  S4c 30 of 30), `supavisor-default` (S4b-B 5 of 5, S4c 30 of 30), `pgdog-disabled` (S4a-B 5 of 5, S4b-B 5 of 5, S4c 30
  of 30; PgDog answered B's Parse with a ParseComplete of its own and never forwarded it). `odyssey-off` gave 26000
  instead. With tracking on there was no wrong row anywhere.
- **Defaults.** PgBouncer, PgDog and Odyssey have tracking on by default. Supavisor 2.10.1 has it off by default (flag
  `NAMED_PREPARED_STATEMENTS_ENABLED`), so Supavisor out of the box is the one default configuration where named
  statements fail. PgBouncer's sample `pgbouncer.ini` says `;max_prepared_statements = 0` while the documented and
  effective default is 200, confirmed by the login value.
- **Reference clients** with named statements, 8 clients x 20 transactions: 160 of 160 wherever tracking is on; `pg` 60 of
  160 and postgres.js 103 of 160 on `supavisor-default`; 40 of 160 and 152 of 160 on `pgbouncer-off`; 8 of 160 and 80 of
  160 on `odyssey-off`; `pg` 160 of 160 and postgres.js 148 of 160 on `pgdog-disabled`. Unnamed use of both libraries:
  160 of 160 everywhere. They share one name and one SQL text across their 8 connections, which hides the wrong-row case
  that S4 exposes.
- **Sharing and pinning.** In every transaction-mode configuration 8 clients shared 2 backends (Supavisor used 3 for
  `pool_size` 2); in every session-mode control each client kept its backend (40 of 40 client runs on one PID, 8
  backends). The poolers' own views (`SHOW POOLS` and `SHOW SERVERS`, Supavisor's metrics) agree.
- **Bytes.** The harness and `pg` send the same five messages in the same order in one flush; Parse, Describe, Execute and
  Sync are byte for byte identical, and Bind differs only in explicit text format codes against none, which the protocol
  defines as equivalent. postgres.js sends `Parse Describe(statement) Bind Execute Sync`, still in one flush.
- Independent evidence: the direct controls (every sequence against PostgreSQL itself, plain and over TLS) before any
  pooler number was used; two recording proxies with their own framing parser; the poolers' own statistics views; the
  reference clients `pg` 8.23.1 and postgres.js 4.1.1; the poolers' configuration files and sources read as raw text at
  their release tags.

## Basis
FS-06 "Proposed decision" table, `research/fs-06/README.md`; ADR 014, ADR 048 and ADR 049; constitution principles 1 and 5.

## Note (2026-12-19)
ADR 057 tightens decision 3: an opted-in named statement must fail loudly (26000) and never return another client's rows, with driver-owned names (a random per-connection prefix and a hash of the SQL text) and no name sent to a connection that did not prepare it. Protocol-level prepared statements on PgBouncer 1.21 and later fit as an opt-in. Naming and sharing on poolers that deduplicate by SQL text are decided in ADR 058. The decisions above are not rewritten.

See also ADR 058 (2026-12-19): named statements stay off by default, the opt-in is refused on a declared or announced pooler, and the depth behind a pooler is 16.
