# 077. The deterministic simulator: one seed is one run, on every runtime

## Status

Proposed

Spec area: Driver Contract. It adds no behaviour to the driver.

## Context

The fault proxy (`tools/fault-proxy`) breaks real connections at a chosen byte, one fault at a time and
in real time. It cannot choose which of two things due together happens first, and a timeout of 30
seconds takes 30 seconds. Those are the failures a pool and a scheduler have. Stages 5, 6 and 8 need a
place where time belongs to the test, the order of events comes from a seed, and a failure replays
exactly.

## Decision

1. **It lives in `src/verify/sim`** and imports only the platform. The engine and its scripted server
   are arguments, so a third server is one new file. It has no public entry; `okdriver/testing` is P12.
2. **Virtual time replaces the globals for the length of one run**: `setTimeout`, `setInterval`, their
   `clear` functions, `performance.now` and `Date.now`. The driver's code does not change and the query
   path allocates nothing new. A run owns its process while it lasts: other work waiting on a timer
   there would be put on virtual time too, so the tests run it in a process of its own.
3. **A step is one event, and it is over after one real macrotask** (`setImmediate`, taken before the
   globals are replaced; `setTimeout` of 0 where there is none). Nothing in a run does real input or
   output, so all that can be pending is promise callbacks, and each runtime runs all of them before a
   macrotask [V EV-0253].
4. **The seed orders what is due at once.** Events are in lanes: one per direction of a connection, one
   per timer duration. A lane keeps its order, as a socket and a runtime's timers do. Among the heads of
   the lanes that are due, the seed picks.
5. **The network is behind `TransportFactory`**: latency, chunk sizes, what `sending()` says, delay,
   fragmentation, silence, close, reset and refused connects. A delivery buffer is overwritten after the
   callback returns (ADR 050). The plan format and the generator are those of the fault proxy, which now
   imports them from here. A plan has a byte position and is drawn when the connection opens: there is
   no clean run to take a shape from, as `planFromSeed` needs.
6. **Two scripted servers**, PostgreSQL and the MySQL family (MySQL or MariaDB): login, simple and
   prepared statements as the driver sends them, errors, transactions with their status, reset, ping and
   cancel on a second connection. They keep which rows are committed. One script gives the same message
   types, statuses and answers against the real servers [V EV-0254], and
   `tests/contract/sim-servers.test.ts` keeps it so.
7. **A workload and a judge.** The seed draws the pool's settings and what several callers do. The judge
   compares what the driver said with what the server holds, and checks that every call is answered, by
   its deadline, with a typed error that the run explains, and that the pool recovers.
8. **The trace** is one line per event with its virtual time, connection and direction, and its SHA-256.
   It holds no statement, parameter or value.
9. **One seed, one trace, on every runtime** [V EV-0253]. Node 26 cannot load `src/` without a build
   [V EV-0252], so Node and workerd run a `bun build` bundle. CI compares the hashes of 300 seeds per
   engine with Bun's in the Node and workerd jobs, and nightly runs long ranges (`sim.yml`).

### Sources of time, order and chance

`tests/architecture/time-sources.test.ts` counts them per file and fails on a new one.

| Source | In | How it is controlled |
| --- | --- | --- |
| `setTimeout`, `clearTimeout` | coordinator, client, connection pool, wire and service sessions | Virtual |
| `setInterval`, `clearInterval` | wire session | Virtual |
| `performance.now` | coordinator, connection pool | Virtual |
| `Date.now` | connection pool | Virtual |
| `queueMicrotask`, promise callbacks | sessions, and every `await` | Real. Their order is the language's, and all run within a step |
| `Promise.race` | client, service session | Its promises settle in the order of the events |
| `AbortSignal` listeners | platform, engines | Run at the abort, which is an event of the run, in the order added |
| `Map` and `Set` iteration | platform, engines | Insertion order |
| `node:net` | `transports/tcp.ts` | Not run: the simulated network takes its place |
| `fetch`, `WebSocket`, `node:sqlite` | SQLite engines | Not run: out of scope, they have no wire server here |
| `Math.random`, `crypto` | none | |

## Consequences

- A failure that depends on timing or order is a number: `bun tools/sim/main.ts <engine> <seed> --trace`.
- Five planted defects are each found, at a seed that is clean without them [V EV-0256].
- Its first finding was in the driver: `kill()` of the MySQL family rejected a promise that nothing
  waited for when the cancel was given up while its connection opened [V EV-0255]. The promise has a
  handler from the start, and the seeds that showed it are tests that they are clean.
- A change in what the driver sends changes the traces. No hash is committed, so nothing needs
  rewriting; the seeds the tests name for a plant or a finding may then need to be found again.
- A new source of time or chance in the driver fails a test until the table has it.

## Not done

- **What the simulator cannot show:** another order of promise callbacks than the language's, or anything
  between two statements of one synchronous block; a timer that fires late; a kernel's buffers, TCP
  itself, TLS; a password exchange with real cryptography; a server's locks, deadlocks and isolation, or
  any statement outside the script; a pooler or proxy; more than one pool; garbage collection; the
  SQLite engines.
- The scripted servers are checked against one version of each server, on the script's statements only.

## Basis

ADR 042, 047, 050, 067, 075; FS-24.
