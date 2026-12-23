# FS-24: MySQL and MariaDB cancel. `KILL QUERY` and its fence

Research only. This folder changes no OKDriver source, test, ADR, `AGENTS.md` or root file. The only files outside it are the evidence
records `spec/evidence/EV-0120.json` to `EV-0127.json`. Spec area: none yet. Feature record: none (research). It feeds P2-T04 (cancel
handle), P13 and P14, and decides none of them.

Base: `origin/main` at `34950e7`. Run date 2026-12-23 (UTC).

## Findings in short

1. **The late kill is real on all four servers.** Sending the next statement as soon as the target answered (F0), at natural timing, a
   later statement was interrupted in 57 of 1,280 kills (MySQL 8.4.13), 72 of 1,290 (MySQL 9.7.4), 58 of 1,334 (MariaDB 11.4.14) and
   34 of 1,281 (MariaDB 13.1.2). With the KILL delayed 5 or 20 ms on its way to the server, F0 hits nearly every time. These rates come
   from kills aimed around the statement's end; they are not a production rate.
2. **Direct, waiting for the KILL's `OK` (F1) had no late hit on any of the four:** 0 of 2,088, 2,186, 2,224 and 2,092 kills. A marker
   statement after it (F2) added nothing.
3. **A `KILL QUERY` that reaches an idle connection is dropped.** 0 of 800 next commands were interrupted on each direct server and
   behind each proxy that ran the cell (text query, prepare and execute, ping first, insert in a transaction). So the only dangerous KILL is one that
   arrives while the next statement runs, and F1 removes it by not sending that statement early.
4. **ProxySQL 3.0.12 cannot be fenced.** It answers the KILL `OK` before the server has it: with the KILL delayed 20 ms between
   ProxySQL and the server, the client still got `OK` within 1 ms. At natural timing F1 had late hits in 905 of 1,600 (my84), 1,116 of
   1,718 (my97), 786 of 1,512 (ma114) and 750 of 1,506 (ma131) kills.
5. **ProxySQL's late KILL also hits another client** on the shared backend (pool size 1). Under F1 the other client's statements were
   interrupted 19, 17, 14 and 10 times in about 590 kills per server. F0 and F2 did too. This fails the hard line.
6. **MaxScale 24.02.9 (default, no connection sharing) behaves like a direct server:** it answers `OK` after the server. F1: 0 late
   hits in 3,046 and 3,082 kills (MariaDB only). Sharing was not on, so another client's statement was never at risk from a late KILL.
7. **MaxScale: `SELECT CONNECTION_ID()` is the wrong id, and killing by it hits another client.** It returns the backend's thread id,
   while `KILL` takes MaxScale's session id (the one in the greeting). With a second client whose greeting id equaled the first's
   `CONNECTION_ID()`, `KILL QUERY <that number>` interrupted the **stranger** and not the caller, 20 of 20 on both MariaDB versions.
8. **MaxScale with connection sharing (`idle_session_pool_time=0s`, one routing connection): KILL answers `OK` and does nothing.** The
   statement ran to completion in 50 of 50 trials per variant on both versions. No other client was hit (cross cell, 0).
9. **A pipeline breaks every thread-id fence.** With the next statement written together with the target, F1 let it be interrupted in
   11 to 14% of kills at natural timing (direct), about half behind ProxySQL and MaxScale, and about all with the KILL delayed.
10. **MariaDB `KILL QUERY ID` is not a fix.** Looking the id up and killing without waiting hit the next statement often (F3: 297 of
    1,295 and 257 of 1,309 at natural timing). Looking it up by a unique comment in the target's text (F5) stopped pipelined hits (0 of
    about 790 per server) but still interrupted the next statement in 4 of 1,310 and 1 of 1,254 natural-timing kills, although the id it
    named was the target's. With a wait (F4) it had no late hit and was no better than F1, at one more round trip.
11. **The caller sees error 1317 (`70100`) or plain success**, and the connection stays usable in every case seen. MySQL's one-row
    `SELECT SLEEP()` returns `1` with no error when killed. Inside a transaction only the killed statement is undone: the transaction
    stays open, and `COMMIT` keeps the statements before and after. This differs from PostgreSQL.
12. **A MariaDB KILL sometimes takes about 2 s to answer**, and the statement's own answer is held with it. On direct MariaDB the
    slowest KILL took about 2 s in 25 of 36 natural-timing sweep combinations (in 9 of them the p99 did). Direct MySQL never showed it.
    MaxScale passed it through. Behind ProxySQL the client's `OK` stays immediate, so F1 does not even see it. F1 waits that long.
13. **The server timeout fallback is weak on MySQL.** `max_execution_time` stops only `SELECT` (error 3024). An `UPDATE` and an
    `INSERT ... SELECT` ran to completion. MariaDB's `max_statement_time` stopped all of them (error 1969).

**Outcome (c)** of the frozen rule: F1 passes every direct target; all four ProxySQL targets fail F1 and F2, so there is no safe
server cancel there. The capability there is server-timeout-only.

## The variants

A KILL is sent on a second connection, only while the target is unanswered.

| variant | what is sent | before the next statement |
| --- | --- | --- |
| F0 (baseline) | `KILL QUERY <thread id>` | nothing: sent when the target has answered |
| F1 | the same | the KILL's `OK` has arrived |
| F2 | the same | F1, then `DO 1` and its `OK` |
| F3 (MariaDB) | lookup of the thread's query id in `processlist`, then `KILL QUERY ID` | nothing |
| F4 (MariaDB) | the same | lookup and KILL answered |
| F5 (MariaDB) | lookup by a unique comment in the target's text, then `KILL QUERY ID` | nothing |

A **late hit** is error 1317, or `SUM(SLEEP(..))` other than 0 with no error, on a statement after the target (two sentinels of 30 ms
each), or on another client's statement. One late hit fails a variant on a target (`rules.json`, frozen with `protocol.json` before any
recorded run; hashes and time in `results/freeze.json`).

## Results

Late hits / kills sent over the deciding cells (direct: sweep, idle; proxy: sweep, idle, cross). All tables, per delay, are in
`results/verdict.md`, generated by `scripts/verdict.ts`.

| target | F0 | F1 | F2 |
| --- | --- | --- | --- |
| direct MySQL 8.4.13 | 505 / 1728 | **0 / 2088** | 0 / 2149 |
| direct MySQL 9.7.4 | 524 / 1742 | **0 / 2186** | 0 / 2118 |
| direct MariaDB 11.4.14 | 518 / 1794 | **0 / 2224** | 0 / 2174 |
| direct MariaDB 13.1.2 | 472 / 1720 | **0 / 2092** | 0 / 2131 |
| ProxySQL, MySQL 8.4 | 1334 / 2582 | 1518 / 3154 | 1386 / 3126 |
| ProxySQL, MySQL 9.7 | 1555 / 2727 | 1743 / 3287 | 1505 / 3182 |
| ProxySQL, MariaDB 11.4 | 1307 / 2636 | 1352 / 3043 | 1110 / 3021 |
| ProxySQL, MariaDB 13.1 | 1139 / 2447 | 1319 / 3053 | 1165 / 2999 |
| MaxScale, MariaDB 11.4 (optional) | 1562 / 2513 | 0 / 3046 | 0 / 2978 |
| MaxScale, MariaDB 13.1 (optional) | 1785 / 2692 | 0 / 3082 | 0 / 3083 |
| MaxScale sharing (optional) | KILL never reaches | KILL never reaches | KILL never reaches |

MariaDB only, direct, natural timing: F3 297 / 1295 and 257 / 1309; F4 0 / 1311 and 0 / 1266; F5 4 / 1310 and 1 / 1254.

The F1 natural-timing runs sent 1,236 to 1,315 kills per direct server; 0 hits in n bounds the rate below 3/n at 95%, about 0.25%.
The delayed runs are the stronger argument: they put the bad order in place on purpose.

### The sequence that fails behind ProxySQL

One recorded F1 trial, natural timing (ms from the send, `results/proxysql-ma114.sweep.F1.json`, `examples`):

```
0.43 KILL QUERY sent to ProxySQL
0.61 ProxySQL answers OK
0.75 target answers, success
0.84 next statement sent
2.25 next statement answers 1317      <- the KILL reached the server after it
```

### Pipelined: the boundary

Target and next statement in one write, KILL sent after. Next statement interrupted / kills sent:

| target | natural | KILL delayed 5 ms | 20 ms |
| --- | --- | --- | --- |
| direct MySQL 8.4 | 29 / 257 | 261 / 261 | 260 / 260 |
| direct MySQL 9.7 | 28 / 253 | 259 / 260 | 258 / 258 |
| direct MariaDB 11.4 (F1) | 36 / 253 | 244 / 254 | 269 / 269 |
| direct MariaDB 13.1 (F1) | 30 / 253 | 251 / 256 | 270 / 270 |
| ProxySQL, four servers | 47 to 60% | 99 to 100% | 98 to 100% |
| MaxScale, two servers | 47 to 49% | about 100% | 100% |
| direct MariaDB, F5 | 0 of 264, 0 of 263 | 0 | 0 |

### What the caller sees (direct)

| case | answer |
| --- | --- |
| running statement: `SLEEP` over rows, rows streaming, `UPDATE`, row lock wait, prepared execute | error 1317, `70100`; the next statement on the connection runs |
| `UPDATE` killed in autocommit | no row changed |
| one-row `SELECT SLEEP()`, MySQL | success, value `1` (MariaDB answers 1317) |
| statement inside a transaction | 1317; still in a transaction; `COMMIT` keeps the other statements |
| `KILL QUERY SOFT` / `HARD` (MariaDB) | both interrupt these statements |
| KILL of an unknown thread / another user's thread / unknown query id | 1094 / 1095 / 1957 |
| `processlist` lookup by another user | no rows |

No connection was lost and every KILL was answered, in every cell.

### Server timeouts

| setting | SELECT | DML |
| --- | --- | --- |
| MySQL `max_execution_time` (session or `/*+ MAX_EXECUTION_TIME() */`) | 3024; a one-row `SLEEP` returns `1` | not stopped |
| MariaDB `max_statement_time` (session or `SET STATEMENT ... FOR`) | 1969 | 1969 |

The per-statement forms worked directly, behind ProxySQL and behind MaxScale (post hoc, `results/posthoc.timeouts.json`). A session
`SET` behind ProxySQL with one backend left the second client without a connection (error 9001 after 10 s), so the session form is not
usable there. The limit did not reach the second client in the other paths.

### Behind a proxy, the two ids

| path | `CONNECTION_ID()` | greeting version seen in the probes |
| --- | --- | --- |
| ProxySQL | equals the greeting id (ProxySQL's session id) | `5.5.30` (ProxySQL's default, configurable) |
| MaxScale | the backend's thread id, **not** the greeting id | the backend's version string |

## Proposed decision

Nothing here is decided. P2-T04's cancel member, P13 and P14 are where a decision would land.

| # | for | proposal | basis |
| --- | --- | --- | --- |
| 1 | P2-T04 | The cancel handle holds the **greeting's** connection id and the endpoint and account to open a second connection. Never `CONNECTION_ID()`. | finding 7 |
| 2 | P2-T04 | Send `KILL QUERY` only while the target is unanswered **and** is the only statement dispatched and unanswered on its connection. Otherwise send none. | findings 1, 9 |
| 3 | P2-T04 | After sending, dispatch nothing more until the KILL has been answered **and** the target has answered. No marker statement. The connection stays usable. | findings 2, 3, 11 |
| 4 | P2-T04 | `cancel()` resolves when both have happened and reports the target's outcome: canceled (1317) or completed. It never promises a cancel. | finding 11 |
| 5 | P2-T04 | Bound the wait for the KILL's answer well above 2 s, and discard the connection past it. **The bound is not measured**, and no KILL went unanswered here. | finding 12 |
| 6 | P2-T04 | Do not use `KILL QUERY ID`. | finding 10 |
| 7 | P2-T04 | Capability per path: direct MySQL and MariaDB `server-request`; MaxScale without connection sharing `server-request` (tested with `readconnroute` only); ProxySQL `server-timeout-only`; MaxScale with sharing `server-timeout-only`. | findings 2, 4, 5, 6, 8 |
| 8 | P2-T04 | An endpoint gets server cancel only where this order is verified. Login evidence may restrict it (ADR 051), never unlock it: a proxy can look like a server. | findings 4, 7, 8 |
| 9 | P13, P14 | ADR 061's tables say `none` for MySQL and MariaDB cancel; this study supports `server-request` on the paths of row 7. A 1317 leaves the transaction **active**, not aborted: the error mapping must say so. | finding 11 |
| 10 | P14 | Fallback: `SET STATEMENT max_statement_time=... FOR ...`, per statement. | finding 13 |
| 11 | P13 | Fallback: the `MAX_EXECUTION_TIME` hint covers `SELECT` only. Behind ProxySQL, DML has **no** server limit and no server cancel: the driver can only stop waiting and report the outcome unknown (ADR 061). Say so in the capability. | finding 13 |

Open for that decision: with sharing on by default (ADR 058), rule 2 means a statement with an abort signal is either dispatched alone or
often not cancelable on the server, as in FS-19.

## What ran

| cell | what | where |
| --- | --- | --- |
| reach | KILL 100 ms into a 300 ms statement, 50 per variant: did it interrupt, did it pass the delay hop | `results/*.reach.json` |
| idle | KILL on an idle connection, answered, then the next command; 100 per kind and variant | `results/*.idle.json` |
| sweep | variants x KILL delayed 0, 5, 20 ms x statement 0, 2, 10 ms; offset uniform around the statement's median round trip | `results/*.sweep.*.json` |
| cross | a second client running about 2 ms statements on the same proxy, pool size 1 | `results/*.cross.*.json` |
| pipeline | target and next written together | `results/*.pipeline.json` |
| behaviour | direct: error codes, transaction state, KILL's errors, timeouts | `results/*.behaviour.json` |
| ids | proxies: which id `KILL` takes | `results/*.ids.json` |
| timeouts | **post hoc**: server timeouts through each path | `results/posthoc.timeouts.json` |

Targets (digests in `scripts/servers.json` and `scripts/targets.ts`): MySQL 8.4.13 and 9.7.4, MariaDB 11.4.14 and 13.1.2 (`mariadb:latest`
on the run date), ProxySQL 3.0.12, MaxScale 24.02.9. Bun 1.5.0, Docker 29.10.1, 4 vCPU, 15 GiB, one machine, plaintext.

## Method

- **Client:** FS-07's wire prototype as copied by FS-09b (`wire/`, no cross-folder imports). The sweep uses the text protocol.
- **Delay hop:** a small TCP proxy in front of the server delays only `KILL` packets and the `processlist` lookup: client to server when
  direct, proxy to server otherwise. So a proxy that answers before the server has the KILL shows as such.
- **Offsets:** `uniform(max(0, rt - 4 ms), rt + 0.5 ms)` after the send, seed 24. No KILL is sent if the answer has already arrived.
- **Verdict:** `scripts/lib/judge.ts` applies `rules.json`. A target where KILL never interrupts anything cannot pass, however few its
  late hits. `bun test research/fs-24` checks the hop and the rule on hand-made rows.
- **Copied or adapted:** from FS-19, `paths.ts`, `tally.ts`, `freeze.ts`, and the shape of `proxy.ts`, `study.ts`, `judge.ts` and
  `verdict.ts`; from FS-09b, `wire/` and the shape of `servers.sh`.

Reproduce: `scripts/servers.sh up`, delete `results/`, `bun scripts/freeze.ts write`, `scripts/run-all.sh direct|proxysql|maxscale`,
`bun scripts/timeouts.ts`, `bun scripts/verdict.ts`, `scripts/servers.sh down`.

## Deviations

1. **MaxScale sharing is incomplete.** A statement there waits about 1 s for the shared connection (the idle cell took 13 min 21 s), so
   its sweeps could not fit the 15-minute step cap. I stopped that lane during the MariaDB 11.4 pipeline cell. Ran: 11.4 reach, idle,
   ids, cross; 13.1 reach, ids, cross. Not run: all sweeps, both pipeline cells, 13.1 idle. It is an optional target and its result
   rests on `reach` (the KILL never interrupts).
2. The post hoc `timeouts` cell is outside the frozen rule.
3. Two lanes ran side by side on one 4-vCPU machine (direct then MaxScale, and ProxySQL), sometimes against the same server. In one
   ProxySQL cross run the server showed 9 `app` threads instead of 1, probably from the other lane.
4. The cross cell sent kills in only part of its trials and counts the other client's hits per run, not per kill. The counts are small
   (tens), which is enough for the hard line and not a rate.
5. `scripts/verdict.ts`, `scripts/run-all.sh` and `scripts/timeouts.ts` were written after the freeze. `rules.json`, `protocol.json`
   and `scripts/study.ts` did not change after it.
6. Probes and smoke runs preceded the freeze (the rule's `status` says what they had shown). They are not in `results/`.

## Not verified

- TLS. A real network (loss, a KILL that is never answered). The cost of opening the second connection, or keeping it open.
- Why F5 hits the next statement, and why a MariaDB KILL takes 2 s: server source was not read.
- ProxySQL with other settings or versions, pools above 1, more than one backend. MaxScale with `readwritesplit`, other versions, or
  in front of MySQL. Vitess, RDS Proxy, Aurora, Hyperdrive, hosted services.
- KILL during `COMMIT`, DDL, `CALL`, multi-statement queries, cursors, `LOAD DATA`; the prepared protocol in the sweep.
- A KILL connection refused because `max_connections` is reached.

## Not done

- MaxScale sharing sweeps (deviation 1).
- `KILL QUERY ID` behind a proxy.
- A statement **ahead** of the target in a pipeline.
- A latency cost cell. By count, F1 is one round trip on the KILL connection, F2 one more on the statement connection.
