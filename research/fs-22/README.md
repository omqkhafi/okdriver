# FS-22: does a driver notice a dead peer, and settle every caller?

Research only. This folder holds a small driver (connect, one text query, the protocol ping, a pool of one with waiters) for PostgreSQL, MySQL
and MariaDB, a TCP fault proxy, the orchestrator and the recorded results. It changes no OKDriver source and no test outside this folder.
Backlog row: WR-04 (`spec/needs/2026-12-weekly-research.md`). Spec area: none yet. Feature record: none (research). SQLite is not applicable.

**Outcome (c)** of the frozen rules (`rules.json`, `results/verdict.md`): in seven fault/state cells no mechanism set settles every caller
without also rejecting a healthy slow statement. All of them are a peer that stops answering while a statement is in flight, in a way keepalive
cannot see.

## Findings

Runtimes: Bun 1.5.0 and Node 22.24.0, `node:net`, plaintext, loopback. Servers: PostgreSQL 19.0, MySQL 26.10.0, MariaDB 13.1.2
(`results/run2.env.json` has the image digests). 3,396 cases in two runs; the two runs agree on the pass or fail of every matrix case.
Each cell of the matrix is 12 cases (2 runtimes × 3 engines × 2 runs) and every cell passed or failed all 12: no difference in outcome
between runtimes or engines. Per-cell times are in `results/tables.md`.

1. **The two cases no mechanism catches, short of a read deadline** [V EV-0052, EV-0053].
   - *The peer's TCP stack still answers* (`pause`: server processes frozen; `stall`: a middlebox or hung peer that ACKs and forwards
     nothing). Sequence: a statement is sent and ACKed → the peer goes silent → keepalive probes are answered, and no ping can be sent while
     the statement is in flight → the caller and the waiters stay unsettled at the 30 s bound.
   - *A statement written after the path went dead* (`drop` / `in-flight-then-call`). Sequence: statement 1 in flight → every packet is
     dropped → statement 2 is pipelined onto the connection → it is never ACKed, so the kernel is retransmitting and sends no keepalive probe
     → nothing settles within 30 s. With the same drop and no further write, keepalive does find it (finding 3). Cross-caller sharing
     (ADR 058) makes this the normal case on a busy connection.
2. **A read deadline catches both, and cannot tell slow from dead.** With a 3,000 ms deadline every fault case passed (432/432), the longest
   settle time being 3.0 s. It also rejected the healthy 10 s statement in 12 of 12 cases in each of the three in-flight states. A read
   deadline is safe only when it is longer than the longest legitimate statement, so it is a caller's timeout, not a liveness detector.
3. **Time to notice, by mechanism** (`drop`, `stall`, `pause`; "unsettled" means not within 30 s).

   | mechanism | connecting | idle, no caller | caller 1 s after the fault | statement in flight |
   | --- | --- | --- | --- | --- |
   | OS defaults | unsettled | never noticed | unsettled | unsettled |
   | keepalive, idle 5 s | unsettled | `drop` 11.9–14.0 s; `stall`, `pause` never | unsettled | `drop` 12.9–14.0 s; `stall`, `pause` unsettled |
   | idle ping 5 s + 3 s | unsettled | 5.8–7.0 s | unsettled | unsettled |
   | acquire ping 3 s | unsettled | at the next caller | 3.0 s | unsettled |
   | `liveness` (the three above + 3 s connect deadline) | 3.0 s | 6.4–7.3 s | 3.0 s | `drop` 14.0–14.7 s; otherwise unsettled |
   | read deadline 3 s | 3.0 s | at the next caller, +3 s | 3.0 s | ≤ 2.3 s after the fault (3 s after the last byte) |

4. **RST, FIN and a killed server are noticed by every set**, with no mechanism at all, within 0.2 s. The exception is a new connection to a
   killed container, which failed with `EHOSTUNREACH` after 4.1 s without a connect deadline (a property of the Docker bridge here).
5. **A connect needs its own deadline.** Keepalive and both pings do nothing before login ends: under `drop`, `stall` and `pause` a new
   connection was unsettled at 30 s unless a deadline covered it.
6. **OS defaults beyond the 30 s bound, computed from the sysctls and not measured:** an idle connection without keepalive is never noticed;
   keepalive without a delay argument waits 7,200 s + 9 × 75 s; unACKed data is given up after about 924 s (`tcp_retries2=15`); an unanswered
   SYN after about 127 s (`tcp_syn_retries=6`).
7. **What keepalive can be set to** [V EV-0050] (`results/sockopts.txt`, `strace`). On both runtimes `setKeepAlive(true, ms)` sets
   `TCP_KEEPIDLE` to the delay, and fixes `TCP_KEEPINTVL=1` and `TCP_KEEPCNT=10`; extra arguments are ignored. Without a delay only
   `SO_KEEPALIVE` is set. Neither runtime has a method for the interval, the count or `TCP_USER_TIMEOUT`. So detection by keepalive is the
   delay plus about 10 s, and a path outage longer than about 10 s during probing ends the connection (computed, not tested).
8. **Unhandled errors: none in 3,360 matrix cases**, with an `error` listener attached before connect and never removed. Without a listener
   [V EV-0051]:

   | socket error, no listener | Node 22.24.0 | Bun 1.5.0 |
   | --- | --- | --- |
   | peer reset (`ECONNRESET`) | `uncaughtException` (6/6) | reported as a clean `end`, nothing thrown (6/6) |
   | keepalive timeout (`ETIMEDOUT`) | `uncaughtException` (6/6) | reported as a clean `end`, nothing thrown (6/6) |
   | connect refused | `uncaughtException` (6/6) | `uncaughtException` (6/6) |

   A missing listener crashes a Node process, and on Bun it hides the cause: a reset looks like an orderly close. A test run on Bun alone
   cannot find a missing listener for a reset. `write()` after `end()` without a listener also threw on both, and `write()` after `destroy()`
   emitted nothing on both (checked by hand, not part of the recorded runs).
9. **WR-03, side observation** (`results/retire.json`). `Bun.SQL` on Bun 1.5.0 with `maxLifetime: 1` and a 3 s statement: the statement was
   fulfilled on all three engines and the connection was replaced afterwards. So retirement drained in this shape. `idleTimeout: 1` never
   fired (the connection was not idle long enough), so it says nothing. The fix stays with P2-T04 and P8.

## Proposed decision

For P2-T04, P6 and P8. These are proposals; nothing here changes an ADR. "Measured" means a finding above supports the row; "judgement" means
the value was not tested.

| item | proposal | basis |
| --- | --- | --- |
| Liveness member (P2-T04) | A connection has one terminal "dead" signal carrying a typed error and a reason. The transport attaches `error` before connect and never removes it; `error`, `end` and `close` all lead to that signal. The protocol ping is an engine member (PostgreSQL `Sync`, MySQL family `COM_PING`); keepalive is a transport option | measured: findings 4, 8 |
| Listener test (P2-T04) | The transport's test asserts that the listener is present, or runs on Node; a reset on Bun cannot reveal its absence | measured: finding 8 |
| Settle every waiter (P2-T04) | When a connection dies, every statement in flight rejects with the typed error (outcome unknown, never retried), and every waiter either rejects or moves to a new connection whose connect has a deadline. Either way it is bounded | rejection measured; moving waiters not tested |
| Connect deadline (P6, P8) | On by default, covering TCP connect and login | measured: finding 5; the default value is judgement |
| Keepalive (P6) | On by default, delay 60 s (detection about 70 s). Always pass the delay | settings measured (finding 7); 5 s was the only delay run, 60 s is judgement |
| Acquire ping (P8) | Ping before use only when the connection has been idle longer than a threshold, ping timeout 3 s. A ping on every acquire costs a round trip, against ADR 014 | measured for a ping on every idle acquire on loopback; the threshold and the timeout under load are judgement |
| Idle ping timer (P8) | Off by default. It only finds a `stall` or `pause` before a caller does; the acquire ping finds it then | judgement; `liveness` without the timer was not run |
| Read deadline (P6, P8) | No driver default. A per-operation caller timeout, restarted by bytes from the peer and never by a write; the documentation says that without it a silent peer can hold a statement until the OS gives up | measured: findings 1, 2 |

The open choice for the maintainer: with no default deadline, the seven cells of finding 1 are bounded only by a caller's timeout. A default
statement timeout would bound them and would cut long statements.

## Method

- **Frozen first.** `rules.json` and `protocol.json` were hashed (`results/rules.sha256`) and committed before `run1`.
- **Faults** (`protocol.json`): `drop` is an nftables rule on the loopback input hook that discards every packet between the client and the
  proxy; `stall`, `rst` and `fin` are the proxy (under Node); `kill` and `pause` are `docker kill -s KILL` and `docker pause` of the server
  container, with the client connected to the container address. `none` is the healthy control.
- **States:** connecting; idle with a caller 25 s later; idle with a caller 1 s later; one statement in flight; one in flight and more
  pipelined 1 s after the fault; four in flight (ADR 058). Two waiters queue behind the callers where the state has them.
- **One process per case**, counting `uncaughtException` and `unhandledRejection` until 1 s after teardown.
- **Reproduce** (root, Docker): `bun scripts/run.ts run1 none rst fin planted`, then `drop stall`, then `kill pause`; the same for `run2`;
  `bun scripts/sockopts.ts` (needs `strace`); `bun scripts/retire.ts`; `bun scripts/report.ts`. `bun test research/fs-22` is hermetic.

## Deviations

- Unrecorded smoke runs changed the rules before the freeze: the planted control moved from a reset to a refused connect (finding 8); the
  state `in-flight-then-call` was added; the `liveness` sets got a connect deadline; a write no longer restarts the read deadline.
- The harness was written for this study. It follows the shape of the FS-06 client and proxy; it does not reuse their code.
- "Server process kill" is a `SIGKILL` of the whole container, not of one backend. "Host lost" is `drop`; `pause` is a frozen server whose
  kernel still answers.
- The ping is PostgreSQL `Sync` only; the empty query was not run.
- The harness never reconnects.

## Not verified

- workerd and Node 24 and 26 were not run.
- TLS. A TLS socket wraps the TCP socket, and neither its error events nor keepalive on it were checked.
- Any network with latency, loss or a real NAT or load balancer; only the client-to-proxy leg was dropped, on one machine.
- Poolers, the extended query protocol, transactions, cancel, and a pool of more than one connection.
- Ping false positives on a loaded server; the pings ran against an idle one.
- The times in finding 6, and anything past 30 s.
- Keepalive delays other than 5 s.

## Not done

- A second-connection check for the seven cells (ask the server over a new connection whether the statement still runs). It might separate
  slow from dead without a deadline; it needs its own study.
- `TCP_USER_TIMEOUT` would cover `drop` / `in-flight-then-call`, and neither runtime exposes it.
- A default statement timeout: a product decision.
