# 066. One capability model, and frozen capabilities per entry generated from the feature records

## Status

Accepted

Accepted at the stage 3 exit gate: the entry sets, the connection sets and the generator are tested in CI, and `transaction()` now reads a capability where it read an engine flag [V EV-0241].

Written in P2-T05. Spec area: Driver Contract (`spec/driver-contract/contract.json`, `capabilities.declared-per-entry` and `capabilities.connection-only-narrows`) and the feature record format. It adds to ADR 054 and ADR 065.

## Context

The `CapabilitySet` of ADR 065 has five members and exists only once a connection is ready. Backlog row ME-01 asks for feature records readable at boot. FS-23 found service targets that need their own capabilities. ADR 044 claims a capability only when a check passes, ADR 036 keeps target apart from capability, and ADR 051 lets evidence only restrict.

## Decision

### The model

1. `src/platform/contracts/capabilities.ts` holds `CapabilitySet` and `CAPABILITY_MODEL`: for each capability its allowed values, strongest first, or the members of its set, and its sources.
2. **Sources.** `declared` is the feature records and is the only one that grants. `login` is the caller's endpoint declaration and what the server said at login. `runtime` is what the host runtime, transport or binding can do. The last two only take away.
3. **Restriction is one function.** `narrow(base, restriction)` takes the weaker value of each capability and intersects each set, so nothing a restriction says can raise a value. An unlisted value becomes the weakest. A cancel that is not `server-request` has `cancelOutcome: "unknown"`.
4. **Pooler rules** are `endpointRestrictions`: no named statements behind any pooler (ADR 058), and no `LISTEN` behind one that does not keep a session.

| Capability | Values, strongest first | Sources |
| --- | --- | --- |
| `cancel` | `server-request`, `server-timeout-only`, `local-only`, `none` | declared, login |
| `cancelOutcome` | `reported`, `unknown` | declared, login |
| `interactiveTransactions` | yes, no | declared, runtime |
| `pipelining`, `pipeliningInTransaction` | yes, no | declared, login |
| `rawCells` | yes, no | declared |
| `int64` | `bigint`, `checked-number` | declared, runtime |
| `binaryFormats` | yes, no | declared, login |
| `namedStatements` | `direct-opt-in`, `none` | declared, login |
| `multiStatement`, `savepoints` | yes, no | declared |
| `verifiableCommit` | yes, no | declared, login |
| `implicitCommitDetection` | `full`, `partial`, `none` | declared |
| `listen`, `changeStreams` | yes, no | declared, login |
| `tlsModes` | set of `require`, `verify-ca`, `verify-full` | declared, runtime |
| `queryResult` | `combined`, `separate` | declared |
| `batchResult` | `rows`, `counts-only`, `none` | declared |

`local-only` stays: the DuckDB skeleton and the error taxonomy use it.

### Declared capabilities

5. **A feature record claims a value** in a new optional field, `capabilities`: `{ "<name>": { "value", "evidence" } }`. `evidence` is at least one id of the Evidence Registry that exists and is not disputed. `tools/gen-capabilities` states which record may claim which name, and each pair of engine and capability is claimed at most once.
6. **A claim is not verification.** `verified` and `support_level` are unchanged and stay empty, and the capability matrix still reads `unverified`.
7. **What no record claims has its weakest value.** Today that is named statements, `LISTEN`, change streams, savepoints, binary formats, TLS modes, multi-statement and batches: none of them is implemented.
8. `bun run gen:capabilities` writes `src/entry/<name>/capabilities.ts`, and each entry exports the frozen `capabilities`. A test regenerates the files and compares, so an edit by hand fails CI.

### Per connection

9. An engine's `capabilities()` narrows what the engine implements by the endpoint. It cannot import the entry's file (ADR 042), so a test holds the two together: a direct connection equals the entry's set, and no endpoint declaration or login fact tried gives a stronger value [V EV-0146].

### Today's claims

10. Server engines: interactive transactions, raw cells, `bigint`, combined results [V EV-0141]. SQLite: the same [V EV-0139].
11. Pipelining on the three wire engines; inside `transaction()` on PostgreSQL only (ADR 067 decision 14) [V EV-0142].
12. `server-request` with a reported outcome on the wire engines [V EV-0136, EV-0137]; verifiable commit on PostgreSQL only [V EV-0151].
13. Detection of a transaction the server ended is `partial` on PostgreSQL [V EV-0200], because of ADR 067 decision 21, MySQL and MariaDB [V EV-0144], because of the gaps ADR 067 lists, and `full` on SQLite [V EV-0145].

## Consequences

- A caller, and OKModel (ADR 060 decision 5), can read what an entry can do at boot.
- A new capability is added in the model, `CLAIMED_BY`, and the records, and the generator writes it into every entry.
- MySQL's pipelining is claimed by `one-round-trip-execution`, because its pipelining cell is N/A in the inventory. Changing that cell is a scope change (ADR 010) and is not made here.
- A connection's set is now 18 members, built once per connection. No per-query path changes.

## Alternatives rejected

- **Generate from `target`.** It is not a capability (ADR 036).
- **Generate from `verified` text.** It is prose with no name or value a generator can read, and `support_level` needs a finished feature.
- **Intersect with the entry's set inside the platform.** It cannot widen by construction, but it adds a member to the engine or pool contract for what one test shows.

## Not done

A capability for service engines beyond `queryResult`, `batchResult` and `cancelOutcome` (no `ServiceCore` contract exists); a narrowing by `runtime`, which no engine needs yet; per server version values.

## Evidence

- `tests/contract/capabilities.test.ts`, `tools/gen-capabilities/gen-capabilities.test.ts`; EV-0141 to EV-0146, EV-0200.

## Basis

ADR 036, 038, 044, 051, 054, 058, 060, 065, 067; FS-19, FS-23, FS-24; backlog ME-01, CX-02, OB-02; constitution principles 1, 5, 9, 10 and 13.
