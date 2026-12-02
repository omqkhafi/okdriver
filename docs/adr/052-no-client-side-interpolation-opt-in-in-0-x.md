# 052. No client-side parameter interpolation opt-in in 0.x

## Status
Accepted

Decided from FS-18 (`research/fs-18/`). It closes the open question of ADR 035 ("Whether an opt-in is ever allowed is
not settled; FS-18 decides it"), for 0.x. A later ADR can reopen it (see Decision 3).

## Context
ADR 035 sets no client-side parameter interpolation by default, a capability error instead, and "opt-in only if FS-18
proves it safe". It leaves one open question: whether an opt-in is ever allowed.

FS-18 asked whether client-side interpolation is ever safe on the MySQL-family text protocol (roadmap row FS-18). Its
decision rule, frozen in `rules.json` before any fuzz, mutation or plant run: "Adopt only as an explicit opt-in, and only
with zero structural breaks and reliable tracking of session state; otherwise Reject, and the profile has no
parameterised queries." It built research-only interpolators (not exported from `src/`) with two string strategies,
`escape` (quoted text under the tracked `sql_mode` and character set) and `hex` (`_<charset> X'..'`, which needs only the
client character set), and three ways to know the session state: `ok` (follow the OK packets under a tracking list the
client sets), `ok-hardened` (`ok` plus a re-read after every ERR packet and after a connection reset) and `poll` (read
`@@sql_mode` and the character sets back from the server before each statement). It attacked them with a fuzzer
(336,000 cases) and with 1,500 random sequences of mid-session state changes per server, on four servers: MySQL 8.4.13
and 9.7.4, MariaDB 10.11.20 and 11.8.10. The oracle was the server's own statement events
(`performance_schema.events_statements_history`), checked against a hand-written reference statement. The study says at
its top that it makes no safety claim, and it makes no claim about speed. Its last section is a "Proposed decision" with
one table per profile; it says nothing is decided there. This ADR decides.

## Decision
1. **No explicit client-side interpolation opt-in in 0.x.** ADR 035's default stands (no interpolation, a capability
   error instead) and no opt-in is added behind it, for MySQL and MariaDB. Parameters on this family go only through
   `COM_STMT_EXECUTE`, as ADR 045 says. A statement the server will not prepare gets the capability error ADR 035 names,
   not an interpolated text. FS-18 studied only the MySQL-family text protocol, and no evidence for an opt-in exists
   for any other engine, so none is allowed there either.
2. **Reason.** The only configuration that passes the frozen rule on every server of a profile reads the session state
   back before each statement (`escape` + `poll`, `hex` + `poll`). That costs one extra exchange per interpolated
   statement, which removes the reason to interpolate. Following the OK packet's session-state tracking instead does not
   hold: the tracked state was right in only about two thirds of the random sequences (66.27 percent on MySQL, 67.47
   percent on MariaDB), and when the `escape` strategy used the stale state, 459 (MySQL) and 448 (MariaDB) of 12,000
   injection probes changed the statement's structure. A re-read after every ERR packet and reset lifts that to about
   90 percent (90.00 and 89.80) and still leaves 218 and 221 breaking probes. The cost of the extra exchange is by
   construction, not measured: the study makes no speed claim.
3. **The evidence is kept so a later ADR can reopen the question for a concrete need.** That ADR must bring: the need
   itself, that is a case server-side binding cannot serve; the `poll` form as the candidate (state read back before
   each statement, with `escape` or `hex`), because it is the one form the frozen rule accepted; and a re-run of the
   FS-18 suite on the server versions OKDriver supports at that time. The study ran four servers and ADR 045's matrix is
   larger.

## Consequences
- **Relation to the frozen rule.** The rule's verdict was "Opt-in possible" for both profiles, in `escape + poll` and
  `hex + poll`, and it failed the default configuration (`escape` with OK-packet tracking) on all four servers. This
  ADR decides Reject for 0.x all the same. The rule is narrower than "is it safe": it counts structural breaks seen by
  one oracle and compares tracked state with actual state. `poll` passes the tracking gate by construction, because it
  reads and does not track. The rule does not test what `poll` costs, what happens between the read and the statement,
  a statement written ahead of an unread reply that may change the mode or the character set (ADR 018's pipelining,
  ADR 045 decision 6), or one connection shared by several tasks. None of these was measured.
- **ADR 035.** Not edited. Its Decision line stands. Its open question is answered here. Its Status line still reads
  "Roadmap status: New; Open (FS-18)".
- **No OKDriver code is affected.** The study code (`research/fs-18/interp/`) is research code: it is never exported from
  `src/`, nothing in `src/` imports it, and nothing in the study says any interpolator is safe. This ADR adds no
  interpolator and no flag.
- **What the evidence says if the question is reopened.** These findings carry over to that ADR:
  - `sql_mode` is not in any server's default tracked list; a `SET sql_mode` under the default list reports nothing.
  - The handshake OK packet carries no state on MySQL and MariaDB 10.11, and carries the default list on MariaDB 11.8
    before `init_connect` has run (the state after `init_connect` was `gbk` and `ANSI_QUOTES,NO_BACKSLASH_ESCAPES`).
  - A stored routine that changes state, returns a row set and then fails leaves the tracker at the intermediate value,
    because an ERR packet carries no state. A routine can switch `session_track_system_variables` off, after which later
    changes are not reported at all. `COM_RESET_CONNECTION` reports nothing.
  - The `NO_BACKSLASH_ESCAPES` bit in the OK packet's status flags is not a way out: it equalled the actual mode in 91.71
    percent (MySQL) and 91.80 percent (MariaDB) of steps, and combined with OK-packet tracking it got all three needed
    values right in 58.07 and 59.33 percent of sequences, against 67.27 and 68.67 for the `ok` tracker alone.
  - The `hex` strategy had no structural break even with stale state (0 probe breaks with the `ok` tracker): a stale
    character set makes the value wrong, not the statement. It refuses more input (18.09 percent of fuzz cases against
    6.34 for `escape`: templates with a backslash or a non-ASCII byte, text not well-formed in the character set). The
    frozen rule still applied its tracking gate to it (78.20 and 93.47 percent on MySQL; 80.20 and 93.33 on MariaDB, for
    `ok` and `ok-hardened`). Whether that gate should depend on what a strategy needs is a rule question for the later ADR.
  - Value equality with server-side binding is not complete, and differs in kind per profile (see Evidence).
- **Not verified, and no claim is made about them:**
  - Other servers: MySQL 8.0 and 26.10, MariaDB 10.6, 11.4, 12.3 and 13.0, Percona Server, Aurora and any fork.
  - Proxies and hosted services (ProxySQL, MaxScale, Vitess, TiDB, SingleStore, RDS Proxy, Hyperdrive; RDS, Aurora, Cloud
    SQL, PlanetScale): a proxy can pool, multiplex, rewrite or swallow the session state and the OK packets the study
    reads, and hosted `sql_mode`, `init_connect`, character-set and tracking defaults are not known.
  - Character sets beyond the seven (utf8mb4, latin1, binary, gbk, big5, sjis, cp932); `sql_mode` flags beyond
    `NO_BACKSLASH_ESCAPES` and `ANSI_QUOTES` in the fuzz cells; statements outside the template catalogue (DDL,
    identifiers, `ORDER BY`, `LIKE ... ESCAPE`, stored-routine arguments, `LIMIT` with expressions); other client
    libraries; TLS and compression; concurrent use of one connection.
  - That the oracle sees every structural change: the digest collapses a value list of literals, so an injection that only
    lengthens a `VALUES` or `IN` list is seen only through effects (INSERT row counts), and not at all in a result set that
    happens to be equal. Zero breaks over a budget is a bound, not a proof.
  - Timing and speed: nothing is claimed about what polling the state costs.

## Evidence
All figures are from `research/fs-18/README.md`. The rule was frozen on 2026-12-02 (`frozenAt` 2026-12-02T12:24:56Z)
before any fuzz, mutation or plant run, and tried first on a toy (eight scenarios, each got the verdict it had to get).
Nothing was re-run for this ADR.
- **Structure, fuzz cells.** 336,000 cases (4 servers x 2 string strategies x 42,000), across `NO_BACKSLASH_ESCAPES`,
  `ANSI_QUOTES`, both, and neither, seven character sets and every type, with the session state read back from the
  server before each statement: 0 `parse_error`, 0 `extra_statement`, 0 `shape` events. Refused before sending: 2,663
  of 42,000 per server for `escape` and 7,596 for `hex`. A bound for this fuzzer and this oracle, not a proof.
- **Tracking, 1,500 mutation sequences per server** (state equals the server's after every step, for what `escape`
  needs: `sql_mode` and the client character set): `ok` 66.27 percent on MySQL 8.4 and 9.7, 67.47 percent on MariaDB
  10.11 and 11.8 (steps diverged 1,094 and 1,048 of 5,124); `ok-hardened` 90.00 and 89.80 percent (312 and 324 of 5,124);
  `poll` 100 percent (0 of 5,124).
- **Probes with each tracker's state** (12,000 per server, strategy and tracker): `escape` with `ok`, 459 breaks on
  MySQL (248 `parse_error`, 211 `shape`) and 448 on MariaDB (250 and 198); with `ok-hardened`, 218 (137 and 81) and 221
  (138 and 83); with `poll`, 0. `hex` had 0 breaks with every tracker.
- **Verdict of the frozen rule, per profile.** MySQL and MariaDB: opt-in possible only in `escape + poll` and `hex +
  poll`; the default configuration (`escape` + `ok`) passes on no server.
- **Value equality with server-side binding** (does not gate the rule; cases with equal structure): mismatches for
  `escape` in 1,448 (8.4) and 1,420 (9.7) cases on MySQL and 86 (10.11) and 23 (11.8) on MariaDB; for `hex` 1,101 on both
  MySQL servers and 195 on both MariaDB servers. The classes differ per profile (for example MySQL error 3854, a hex
  literal compared with a text column, which the bound path accepts as a `BLOB`).
- **Planted faults.** Four deliberately wrong interpolators or trackers (backslash under `NO_BACKSLASH_ESCAPES`,
  addslashes under gbk, no `ANSI_QUOTES`, stale mode after a hidden mutation), each caught by name on all four servers
  (16 of 16). The three interpolator plants broke structure only in the cells they concern, with 0 breaks from the correct
  interpolator in the same cells; the stale-mode tracker was right in 41.17 percent (MySQL) and 42.33 percent (MariaDB) of
  600 sequences and gave 354 and 335 breaking probes, while the `poll` tracker was at 100 percent.
- Independent evidence: the server's own statement events as oracle (event name, digest text and error number per
  statement), the general log examined and not used (MySQL logs one row per statement of a multi-statement text, MariaDB
  one for the whole text), a probe of what each mechanism reports against what the server says afterwards, and the four
  planted faults.

## Basis
FS-18 "Proposed decision" tables and its "Observations on locked decisions", `research/fs-18/README.md`; ADR 035, ADR
045 and ADR 018; constitution principles 1 and 5.
