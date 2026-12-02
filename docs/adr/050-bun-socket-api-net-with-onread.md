# 050. Socket API on Bun: `net` with `onread`, one shared implementation for Node and Bun

## Status
Accepted

Decided from FS-03 (`research/fs-03/`). A new ADR can change it.

## Context
FS-03 asked which socket API OKDriver should use on Bun (roadmap row FS-03; decision rule: "Pick the faster one that
passes the fragmentation suite on both builds"). No existing ADR carries this question; it is closed here. It feeds
P6-T01 (Node transport, shared read buffer) and P6-T02 (`transports/bun`), and risk 11 (Bun regressions that look like
driver bugs).

The study compared two candidates behind one sans-IO PostgreSQL core written for the study: B, `Bun.connect`, and N,
Bun's Node-compatible `net.connect` with the `onread` option. It also ran N-data (`net` with the default `data` events)
and the N adapter on Node 24 as references. The gate was a fragmentation suite (17 scenarios, plus ten real PostgreSQL
19.0 queries compared with `psql`) and four required capabilities, on a Bun release build and a canary build.
Throughput was measured in six cells (W1 to W4, with W3 at three burst sizes). `rule.json` was committed before any
measurement and says: if both pass the gate and no throughput cell separates them outside the noise floor, the tie
order is N before B. That order is the planner's choice, because the Node transport must exist anyway; it is not a
measured result. The study's last section is a "Proposed decision" table of six rows. This ADR takes those rows as the
decision, with row 1 settled as set out below.

## Decision
The numbers are the rows of the "Proposed decision" table in `research/fs-03/README.md`.

1. **Socket API: `net` with `onread`, one shared implementation for Node and Bun behind the transport boundary.** Bun
   uses the same `net`-based transport as Node. There is no `Bun.connect` transport. The README offers N by the tie
   order or B if the ADR weighs the canary W1 result or fresh-buffer delivery more, and says the data does not force
   either. This ADR picks N, for two reasons: no release throughput cell separates N from B, so no measured gain pays
   for a second transport; and `Bun.connect` cannot cancel a pending connect (row 4).
2. **Re-run the FS-03 comparison on each new Bun minor.** The gate runs first, then throughput; the tie order (N before
   B) stays. A re-run that changes the pick is brought to a new ADR; this one does not change on its own.
3. **Read-path buffer lifetime (row 2).** The transport contract says that bytes handed to the read callback are valid
   only during the callback. Anything kept past the callback is copied. This is the rule `onread` imposes: the
   callback gets a window on one reused buffer, and the next read overwrites it.
4. **TLS (row 3).** Keep the SSLRequest-then-upgrade sequence in the shared driver, with `tls.connect({ socket })` on the
   open socket. After the upgrade reads arrive as `data` events, not through `onread`.
5. **Cancel of a pending connect (row 4).** If the transport contract has a connect timeout, it cancels a pending connect
   with `destroy()` on the socket, which cancels the connect on N and is followed by a terminal event. The late-open
   guard the README names for B is not needed.
6. **ALPN is passed to Bun as wire-format bytes (row 5).** A string is silently not offered by Bun. A CI test checks on
   every Bun build, release and canary, that the server sees the offered protocol.
7. **Same suites on release and canary (row 6).** The fragmentation suite, the real PostgreSQL correctness list and the
   four capability checks run on both builds. The suite found no canary-specific failure on `1.4.6-canary.1`.

## Consequences
- **Row 1 and the canary result.** On release no throughput cell differs outside the noise floor. Applying the release
  floors to the canary run (no null run was made on canary), B wins W1 (N / B 0.933, floor 5.0 percent) and nothing
  else moves, so a pick made on canary alone would be B. W1 is one cell of six, its canary spread is wide (B 14,163 to
  19,104, N 13,777 to 17,871 statements/s), and the release W1 ratio is 0.968, inside noise. The decision does not rest
  on a measured advantage of N. It rests on the tie order, on one implementation instead of two, and on cancel. A
  re-run (decision 2) is the way a later Bun minor can change it.
- **P6-T01 (Node transport, shared read buffer).** The shared read buffer is the same contract as `onread`: the view is
  valid until the callback returns, and anything kept is copied. The study's core copies only a message split across
  chunks, and that costs nothing there. Code that keeps a view past the callback is wrong on N; the planted `keep_view`
  fault is that hazard and fails the suite on N. The buffer size (64 KiB in the study) was not tuned.
- **The lifetime rule has two phases.** Before a TLS upgrade, N reuses one buffer. After it, reads are `data` events,
  which hand out fresh memory every time (0 of 59 consecutive deliveries on a shared buffer). The contract must not let
  the core rely on fresh memory in the TLS phase; it states the weaker rule (valid during the callback) for both.
- **P6-T02 (`transports/bun`).** This ADR gives Bun no transport of its own on the socket side. P6-T02 consumes the
  shared `net` implementation and adds only what the study found Bun-specific: the ALPN bytes (decision 6), the CI
  runs on release and canary (decision 7), and the re-run on each Bun minor (decision 2). The task's folder and scope
  are the task's to settle; this ADR writes no task and no code.
- **No `Bun.connect` guards.** The late-open guard (a pending `Bun.connect` has no socket object until open, and
  `destroy()` before open threw) and the guard against TLS ciphertext still arriving on the raw socket after
  `upgradeTLS` are needed only if a later ADR adopts B.
- **Error events differ by API.** On a server RST, N sees an `error` and a `close` event and B sees only `close` with the
  error; on a local destroy N sees `end` and `close` and B only `close`. The transport reports one terminal event per
  connection; the study's adapters did, on every build.
- **Noise on Bun.** The study found no `onread` defect on either build, which says nothing about earlier builds. The
  roadmap claim "several `onread` bugs were fixed during 2026" was not supported by the release notes read, and the
  Bun 1.4 regression list could not be read verbatim. Both stay unverified.
- **Not verified, and no claim is made about them:** any pick on more than two Bun builds (release `1.4.5+a7733435c`,
  canary `1.4.6-canary.1+0966e99d8`); more than one machine (4 cores, loopback only); more than one PostgreSQL version
  (19.0); tuning (neither the `onread` buffer size nor Bun's `binaryType` was swept, so a different choice could move a
  cell); the canary null comparison; Windows, macOS, Unix-domain sockets and IPv6; connections that live longer than a
  run; the effect of `nodelay` (the call is accepted by every candidate and its effect was not observable); whether W3
  and W4 distinguish the APIs (W3 is client-bound by per-message work at 100-byte rows and W4 sits at its 500 MB/s
  throttle). The study makes no claim about OKDriver's speed.

## Evidence
All figures are from `research/fs-03/README.md`: run on 2026-11-25 and 2026-11-26 on one 4-core 2.1 GHz Xeon VM
(Linux 6.18), servers and proxy on Node 22.23.5, PostgreSQL in Docker (`postgres:19.0`). Nothing was re-run for this
ADR.
- **Gate.** N and B pass 17 of 17 fragmentation scenarios, the real PostgreSQL 19.0 query list against `psql`, and all
  four required capabilities (TLS upgrade of an open socket, bounded pause and resume, a write-backpressure signal, one
  terminal event) on release `1.4.5+a7733435c` and on canary `1.4.6-canary.1+0966e99d8`. The suite is not defective: the
  three planted faults (`drop_byte_at_edge`, `duplicate_chunk`, `keep_view`) all fail it on N.
- **Release throughput, N / B medians (15 measured rounds per cell, 2 warm-up rounds dropped, A B A B interleaved):**
  W1 0.968, W2 0.980, W3-8K 0.982, W3-64K 1.001, W3-1M 1.015, W4 1.000. Noise floors are 5.0 to 12.8 percent; the largest
  self-gap in the null comparison was 6.4 percent (B on W3-1M). CPU per statement and per MB and peak RSS are equal within
  a few percent.
- **Canary throughput, N / B, release floors applied:** W1 0.933, W2 1.014, W3-8K 1.019, W3-64K 1.031, W3-1M 0.999,
  W4 1.000.
- **Lifetime of delivered bytes (60 deliveries, 4 ms apart):** N shares one ArrayBuffer for 59 of 60 consecutive
  deliveries on release and canary (58 of 59 on Node 24), and the view changes before the next delivery; B and N-data
  share none.
- **Cancel of a pending connect (against a listener with a full accept queue):** the connect stays pending for every
  candidate; `destroy()` cancels it on N and a terminal event follows; on B there is no socket object until open and the
  adapter's `destroy()` threw.
- **ALPN:** Bun accepts `ALPNProtocols` as a plain string and silently does not offer it; it works only as wire-format
  bytes (length-prefixed names). The study's first adapter passed a string and the server saw no ALPN on both builds.
- **Reported only:** real PostgreSQL W5 N / B on release 0.942 (S1), 0.983 (depth 100), 0.968 (100 MB); under TLS N / B
  on W1 0.927; N-data is within the 5 percent floor of N on every cell.
- Independent evidence: `psql` output for ten real queries, plain and over TLS; a proxy with its own parser and a sha256
  and byte count per direction; three planted faults; Node 24 as a runtime baseline.

## Basis
FS-03 "Proposed decision" table, `research/fs-03/README.md`; ADR 011 (sans-IO protocol cores, thin transports), ADR 029
(Node 22, 24 and 26 are the tested lines); constitution principles 3 and 12.
