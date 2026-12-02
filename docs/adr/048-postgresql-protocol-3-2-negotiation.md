# 048. PostgreSQL protocol 3.2 negotiation: 3.2 stays opt-in, a failed startup is named and never retried at 3.0

## Status
Accepted

Decided from FS-02 (`research/fs-02/`, PR #21). A new ADR can change it.

## Context
ADR 013 sets PostgreSQL protocol 3.0 as the default and 3.2 as opt-in, and leaves one open question: "default
revisited by FS-02". The roadmap rule is that 3.2 becomes the default only if every supported endpoint negotiates
it. FS-02 asked whether a client that requests 3.2, or sends libpq's "grease" startup, gets a correct negotiation
from every endpoint OKDriver will support. It built its own probe (plain TypeScript on `node:net`, `node:tls` and
`node:crypto`, independent of `src/`), ran seven requests (R0 to R6) against each endpoint over plain TCP (tier A)
and over TLS (tier B), and checked the probe against libpq (psql 19.0 and psql from 19beta3) and against fault
servers that misbehave on purpose. The study's last section is a "Proposed decision" table of twelve rows. This ADR
takes those rows as the decision.

## Decision
The numbers are the rows of the "Proposed decision" table in `research/fs-02/README.md`.

1. **ADR 013 stands (3.2 stays opt-in).** Keep 3.0 as the default; 3.2 stays opt-in. The "revisited by FS-02"
   question is closed with this result.
2. **The reopen rule.** Re-run `scripts/run-all.sh` with newer releases and with the four unverified profiles added;
   3.2 can become the default only when every supported endpoint is OK-exact or OK-negotiated on R1 to R5 with a
   valid key length.
3. **A failed 3.2 startup fails with a named error and never retries silently at 3.0.** When a 3.2 request ends in
   Drop, Reject-clean or Hang during startup, fail with an error that names the endpoint and the requested version;
   do not retry at 3.0 on its own. libpq does not either: psql at 3.2 fails against Odyssey and PgBouncer 1.22.1
   with the errors in the study's failure catalogue.
4. **`NegotiateProtocolVersion` is validated like libpq.** Accept exactly one, before the end of authentication,
   with version 3.0 or 3.2, not above the requested one, not "same version and no options", and an option list that
   is a subset of what was sent; otherwise close with a protocol error.
5. **The cancel-key length comes from the message.** Read the `BackendKeyData` length from the message at any
   version in force (4 to 256 bytes at 3.2); do not assume 32 at 3.2 and do not assume 4 at 3.0.
6. **`_pq_.` options are trusted only from a known-good list.** Do not rely on a `_pq_.` extension being active
   unless the endpoint is on a known-good list.
7. **The P5-T04 grease test shape.** The grease test sends exactly libpq's shape (3.9999 plus
   `_pq_.test_protocol_negotiation` with an empty value) and also the study's diagnostics D1 to D3, because the empty
   value alone is what Supavisor rejects.
8. **P5-T04 passing list.** The grease test covers these endpoints as passing: direct PostgreSQL 14 to 19
   (OK-negotiated to 3.0 for 14 to 17 and to 3.2 for 18 and 19); PgBouncer 1.23.1 and 1.26.1 in session and
   transaction mode (OK-negotiated to 3.0, in front of 17 and 19); PgDog 0.1.66 in both modes (OK-negotiated to
   3.2); each also over TLS.
9. **P5-T04 expected-failure list.** The grease test covers these endpoints as expected-failure with the recorded
   class: PgBouncer 1.22.1 (Reject-clean, `08P01`), Odyssey 1.5.2 (Drop), Supavisor 2.10.1 (Silent-accept on R2, R4
   and R5, and Reject-clean on R3), pgpool-II 4.7.3 (intermittent Bad-negotiate). A recorded class that changes is a
   signal to re-evaluate that profile.
10. **P5-T04 acceptance is stated per protocol version.** "FS-02 endpoints all connect" is true at 3.0: every
    measured endpoint reaches ReadyForQuery on R0. At 3.2 only the passing list of decision 8 connects with a
    correct negotiation.
11. **Unverified profiles are "unknown", not assumed.** RDS Proxy, Cloudflare Hyperdrive, Neon (pooled, WebSocket,
    HTTP) and Aurora DSQL get profile rows only after the owner runs the probe; until then their 3.2 capability is
    "unknown".
12. **Cancel has its own test per profile at 3.2.** Every endpoint that reached 3.2 in the study cancelled
    correctly, but only the probe's simple-query case was tried.

## Consequences
- 3.2 is requested only when the caller opts in. Through PgBouncer 1.23.1 and 1.26.1 the opt-in buys nothing: they
  negotiate every 3.2 request down to 3.0 even in front of PostgreSQL 19. The protocol version in force is decided
  by the pooler hop, not by the backend, so a capability profile for a pooler keys on the negotiated version and the
  `BackendKeyData` it hands out, not on the backend's `server_version` (FS-06, ADR 014).
- Decision 3 is a startup failure path with no fallback. A caller who opted into 3.2 and whose endpoint drops or
  rejects the request gets an error naming the endpoint and the version, and decides itself whether to ask for 3.0.
  This is consistent with constitution principle 6 (no unsafe automatic retries).
- Decision 4 closes the connection on the pgpool-II 4.7.3 corruption the study measured (malformed
  `NegotiateProtocolVersion` in 9 of 120 and 5 of 120 repeated requests). It uses the study's rules for "before the
  end of authentication". The study notes that the PostgreSQL message-flow page lists `NegotiateProtocolVersion`
  among messages that can follow `AuthenticationOk`; no measured endpoint sent one that late, so no cell depends on
  the difference.
- Decision 5 means no code path assumes a key size. Supavisor 2.10.1 sends 4 bytes at 3.2; PgDog and PostgreSQL
  send 32.
- Decision 6 leaves `_pq_.` extensions unused until a profile names them. Odyssey and Supavisor accept an unknown
  `_pq_.` option and ignore it with no message.
- Decisions 7 to 10 are the acceptance shape of P5-T04. This ADR writes no test.
- **Not verified, and no claim is made about them:** RDS Proxy, Cloudflare Hyperdrive, Neon (pooled, over WebSocket,
  over HTTP), Aurora DSQL, PgBouncer 1.24.x and 1.25.x (1.22.1, 1.23.1 and 1.26.1 were measured), Odyssey other than
  1.5.2, PgDog and Supavisor versions other than 0.1.66 and 2.10.1, pgpool-II versions other than 4.7.3, PgCat
  (measured only up to its MD5 authentication request), CockroachDB, YugabyteDB, AlloyDB, Timescale, PGlite and the
  other pgwire implementations. Also not exercised: certificate verification, direct TLS (`sslnegotiation=direct`),
  client certificates, authentication other than SCRAM-SHA-256, cancel for anything but a simple query, and
  transaction semantics behind Supavisor (its session and transaction modes were chosen by proxy port and not
  independently checked). The study is loopback on one machine and says nothing about latency or network faults.
- **ADR 013's Decision line does not change.** Row 1 keeps "PostgreSQL protocol 3.0 default, 3.2 opt-in" as it is.
  Row 1 also closes the open question that ADR 013 carries ("The default protocol version is revisited by FS-02"),
  and ADR 013's Status line still reads "default revisited by FS-02". This ADR does not edit ADR 013; the question
  is answered here.

## Evidence
All figures are from `research/fs-02/README.md` (PR #21): 32 endpoints, measured on 2026-11-21 on one machine over
loopback, Docker 29.10.0, bun 1.4.4. Nothing was re-run for this ADR.
- 32 endpoints measured; 18 negotiate correctly and 14 do not. 320 tier A cells (diagnostics D1 to D3 included) and
  196 tier B cells. R0 (3.0, the control) reached OK-exact on 32 of 32.
- Negotiate correctly in every request R0 to R5: direct PostgreSQL 14, 15, 16, 17, 18 and 19 (1 endpoint each);
  PgBouncer 1.23.1 and 1.26.1 (4 each: session and transaction, in front of 17 and 19); PgDog 0.1.66 (4).
- Do not: PgBouncer 1.22.1 (4 of 4: `08P01 bad packet header` on 3.2 and on 3.9999, `08P01 unsupported startup
  parameter` on an unknown `_pq_` option; negotiation arrived in 1.23.0); Odyssey 1.5.2 (4 of 4: Drop on 3.2, 3.9999,
  the grease shape and 4.0, Silent-accept of an unknown `_pq_` option; source at tag v1.5.2 accepts only 3.0);
  Supavisor 2.10.1 (4 of 4: Silent-accept on 3.9999, on unknown `_pq_` options and on 4.0, Reject-clean
  `08P01 Invalid startup message` on the grease shape); pgpool-II 4.7.3 (2 of 2, outside the roadmap list:
  intermittent malformed `NegotiateProtocolVersion`).
- Which endpoints decide the outcome: Odyssey 1.5.2 and Supavisor 2.10.1; either alone fails the rule.
- Version in force after a 3.2 request (R1): PostgreSQL 14 to 17 and PgBouncer 1.23.1 and 1.26.1 negotiate to 3.0
  (4-byte key); PostgreSQL 18 and 19 and PgDog 0.1.66 serve 3.2 (32-byte key); Supavisor 2.10.1 accepts 3.2 and sends
  a 4-byte key. A major version 4.0 request (R6, informational) ends in a clean error or a close everywhere except
  Supavisor 2.10.1, which accepts it with no negotiation.
- Cancel: 82 cancel tests over tiers A and B, 82 cancelled; every cancel socket was closed by the server with no reply.
- Tier B (TLS 1.3, self-signed certificate, no verification) showed no class difference for the passing list of
  decision 8 (study, row 8).
- Independent evidence: libpq (psql 19.0 against R0 and R1; psql from `postgres:19beta3`, which sends the grease
  startup, whose packet is byte-identical to the probe's R3); five fault servers, each yielding its own class;
  PostgreSQL 18 and 19 documentation, PgBouncer changelog, libpq sources at `REL_19_BETA3`, `REL_19_0` and `REL_18_0`,
  and Odyssey source at v1.5.2, read as raw text.

## Basis
FS-02 "Proposed decision" table, `research/fs-02/README.md`; ADR 013 and 014; constitution principles 1 and 6.
