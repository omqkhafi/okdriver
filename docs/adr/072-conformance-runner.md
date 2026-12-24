# 072. Conformance runner: driver-agnostic checks in `src/verify`, adapters that translate and never repair, four verdicts

## Status

Accepted (planner, under the owner's delegation)

Written in P3-T01. Spec area: Driver Contract (the conformance report).

## Context

The Driver Contract (ADR 053) says what a driver must show. Its only checks were `tests/contract/conformance.ts`, written against OKDriver's `Pool` and `bun:test`, so no other driver could run them. The engine cores that come next should be judged by checks that already work on drivers whose behaviour is known.

## Decision

1. **Where it lives.** The runner is `src/verify`: plain TypeScript with no test framework, no OKDriver import and no driver import, in syntax that Node can strip. It takes a subject (the adapter) and a host (a second client, a TCP relay, the unhandled errors) as values.
2. **Adapters live outside `src/`**, in `conformance/`, which has its own `package.json` and frozen lockfile with exact versions. The root package gets no dependency and the packed tarball does not change. OKDriver's adapter is one among them and gets no special treatment.
3. **Translate, never repair.** An adapter passes on a wrong value, a lost error field and a badly reused connection as the driver left them. It never builds a part the driver does not have, such as a callback transaction from `BEGIN` and `COMMIT`: it declares the part as not offered, with the reason. It lists every driver option it sets and why, and the report repeats the list.
4. **Every check carries one contract id**, of a behaviour that is `identical` across engines and can be seen from outside the driver. Every other id is listed with the reason (`src/verify/left-out.ts`), and a test fails on an id in neither list.
5. **A check asserts the observable behaviour.** It asserts OKDriver's error fields only where the behaviour is about what the caller is told (the errors, a lost COMMIT, an implicit commit, a detached caller, the message bound, the COPY refusal). Elsewhere the name a driver gives a refusal does not matter.
6. **Verdicts:** `pass`; `differs`, with what was expected and what was seen; `not-offered`, the driver has no such part; `error`, the check itself could not finish. An `error`, a timeout included, never counts as a pass. A call of the subject that hangs where the behaviour is that it settles is a `differs`.
7. **`differs` means different from OKDriver's contract, not a bug** in that driver. A check of a behaviour that is OKDriver's own choice is marked `policy`, and the report says which.
8. **What a check claims about the database is read by a second client that is not the subject.** Faults that only the network can make (a connection cut mid-result, a COMMIT whose answer is lost, a peer that goes silent) are made by a relay outside the driver.
9. **A check must be shown to fail.** Each one has a faulty adapter that makes it say `differs` (`tests/contract/verify-faults.ts`). A check without one does not go in.
10. **CI.** OKDriver runs on the four servers in the `contract` job and any `differs` or `error` fails it. The reference drivers run nightly and by hand, the report is an artifact, and only an `error` or a driver that cannot run fails the run.

ADR 028, a neutral repository for the suite, stays open. Nothing here needs it, and the runner's lack of OKDriver imports keeps a move possible.

## Consequences

- A new contract behaviour needs a check with a fault, or a line in the left-out list.
- A verdict is a fact about one driver version with the options listed, one server and one runtime. The report ranks nothing.
- Where one id covers several situations and a driver offers only some, `pass` notes what was not checked.
- The tests under `tests/contract` stay; several behaviours are now checked twice.

## Evidence

- `conformance/results/2026-12-24/`, the first report [V EV-0248].
- `tests/contract/verify-faults.test.ts`, one planted fault per check.

## Basis

Roadmap row P3-T01; ADR 028, 053 and 065; constitution principles 1, 3 and 5.
