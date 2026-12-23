# FS-23: one ServiceCore for the SQLite-family service class?

Research only. This folder holds a candidate `ServiceCore` v0 (interface only), one skeleton per target and a conformance runner. It changes no
OKDriver source, test, ADR or root file, and it is a **contract test, not support** (ADR 060). The only files outside it are
`spec/evidence/EV-0060.json` to `EV-0063.json`. Spec area: none yet. Feature record: none (research).

Base: `origin/main` at `5f6b0390ff38c49c87d33918768c9bd286a66229`. Run date 2026-12-23 (UTC). Roadmap rows FS-23, P2-T04.

**Outcome (b)** of the rules hashed before the first probe (`rules.json`, `results/rules.sha256`): one `ServiceCore` fits all five carriers of the
four targets with **0 branch hits and 0 transport leaks above it, and 1 shim** (Turso's error classes are read from English prose).

| carrier | runtime | checks passed / failed / skipped by capability |
| --- | --- | --- |
| D1, Workers binding | workerd 1.20261217.1 (miniflare 5.20261217.1, local) | 12 / 0 / 1 |
| Durable Objects SQLite | same | 12 / 0 / 1 |
| libSQL server 0.24.33, Hrana HTTP | Bun 1.5.0 | 13 / 0 / 0 |
| libSQL server 0.24.33, Hrana WebSocket | Bun 1.5.0 | 13 / 0 / 0 |
| Turso Database, `@tursodatabase/database` 0.8.4 | Bun 1.5.0 | 13 / 0 / 0 |

The skipped check is the interactive transaction. After each run `bun:sqlite` read the database file of every carrier and found the committed
rows and no rolled-back one (`results/independent-read.json`).

## Findings

1. **Sessions.** libSQL server and Turso give an interactive transaction. D1 refuses `BEGIN` and has `batch()` only. Durable Objects refuses
   `BEGIN` and has callback transactions (`transactionSync`, `transaction`); v0 uses `transactionSync` for `batch` and offers no interactive one.
2. **A transaction needs its own connection.** The first Turso skeleton ran it on the core's one connection and the conformance run hung: the
   outside read waited for the transaction that was waiting for the read. A Hrana stream is already separate.
3. **Batch.** All are atomic in the form used: D1 `batch()`, a Hrana batch of `BEGIN IMMEDIATE`, conditional steps, `COMMIT` or `ROLLBACK`,
   `transactionSync`, and Turso `batch(list, "immediate")`. Turso's `batch(list)` with no mode is **not** atomic [V EV-0063]. The failing index is
   given by all but D1.
4. **D1 cannot give exact rows and effects in one call.** `raw()` keeps duplicate column names and carries no `meta`; `all()` and `run()` carry
   `meta` and return objects, which lose duplicates. So v0 has `query` (rows) and `run` (effects), and `batch` returns effects only.
5. **Parameters.** Positional on all. Named ones work on Hrana and Turso; D1 refuses an object. Durable Objects binds `:a` by position, and an
   object passed as a parameter is bound as the text `[object Object]` with no error. An integer-valued `number` is stored
   with type `real` on D1 and Durable Objects and `integer` on the others.
6. **int64** [V EV-0060]. Hrana (decimal strings) and Turso (`safeIntegers`) are exact both ways. D1 and Durable Objects round on read and take no
   bigint. The skeleton refuses every integer-valued number above 2^53-1 with a data error, which also refuses a large `REAL` such as `1e300`, and
   refuses a bigint parameter above that range before sending it.
7. **Column types.** libSQL server reports the declared type (`BIGINT`). Turso reports `INTEGER` for a `BIGINT` column. D1 and Durable Objects
   report none. The declared-type integer rule of ADR 046 decision 4 can be applied on libSQL server only.
8. **Effects.** Hrana: `affected_row_count`, `last_insert_rowid` (null unless reported). D1: `meta.changes`, `meta.last_row_id`, which keeps the
   last insert's value after other statements. Turso: `changes`, and `lastInsertRowid`, which keeps its value in the same way. Durable Objects: the cursor's
   `rowsWritten` counts index writes (6 for 3 rows with a unique index) and `changes()` keeps its value across DDL and `SELECT`, so the skeleton
   compares `total_changes()` before and after. So `lastInsertId` means something only after an insert.
9. **Errors.** Code tokens: Hrana `error.code` (`SQLITE_CONSTRAINT`, `SQL_PARSE_ERROR`); D1 and Durable Objects put `SQLITE_…` in the message;
   Turso gives `GenericFailure` and nothing else [V EV-0063].
10. **Versions.** `sqlite_version()` is not authorized on D1 or Durable Objects. libSQL server reports 3.47.0 and Turso 3.50.4. The floor of ADR
    046 decision 12 is for the embedded class; applied here it would refuse both.

### Cancel, timeouts, liveness

| carrier | abort during a statement | server or engine time limit seen | cancel claimed |
| --- | --- | --- | --- |
| D1 | caller released, outcome unknown; the statement was applied | not run (documented: 30 s per query) | none |
| Durable Objects | the abort cannot fire during the call; it returns applied | not run | none |
| libSQL HTTP | caller released; **not applied in 15 of 15** [V EV-0061] | transaction limit below; 8,000,000 rows ran 5.4 s with no statement limit (one unrecorded probe) | none |
| libSQL WebSocket | caller released; **applied in 15 of 15** | same | none |
| Turso | the abort cannot fire during the call; it returns applied | `defaultQueryTimeout` 100 ms interrupted at 101 ms, 0 rows; `interrupt()` throws "not implemented" | timeout-only when the option is set |

- **The same abort has opposite effects on the two Hrana carriers.** A contract can promise only "outcome unknown".
- **Idle and held transactions** (libSQL server). With a second writer waiting, the holder got `TRANSACTION_TIMEOUT` and the writer proceeded
  after 5.0 s on both carriers [V EV-0062]. Left alone for 12 s, the HTTP stream had expired (`STREAM_EXPIRED`) and the WebSocket stream still
  answered.
- **Server killed** during a statement: both carriers settled in about 0.34 s with class `connection`, outcome `unknown`. The next call over HTTP
  also said `unknown` although the connect was refused: `fetch` errors are not split into "not sent" and "sent". Over WebSocket it said
  `not-sent`.
- **Server paused**: nothing settled until the caller's deadline (8 s here). This is FS-22's case: without a deadline the caller waits.
- **Auth.** libSQL server with a JWT key: a missing and a wrong token gave class `auth` on both carriers, a valid one opened. HTTP sends an
  `Authorization: Bearer` header and answers 401; WebSocket sends the token in `hello` and gets `AUTH_JWT_INVALID`. The other targets have no
  handshake: a binding, the object itself, a file.
- **Who owns the transport.** In every skeleton the core does: URL and token, a `D1Database` binding, `ctx.storage`, or a connect function. FS-19's
  fence has no counterpart here: no target has a cancel request.

## ServiceCore v0

`contracts/service-core.ts`. Sketch:

```ts
interface ServiceCore {
  open(signal): Promise<{ version: string | null; capabilities: ServiceCaps }>;
  query(statement, signal): Promise<{ columns; rows }>;
  run(statement, signal): Promise<{ affectedRows: number | null; lastInsertId: bigint | number | null }>;
  batch(statements, signal): Promise<readonly Effects[]>;          // atomic
  openTransaction?(signal): Promise<{ query; run; commit; rollback }>; // iff capabilities.interactiveTransactions
  close(): Promise<void>;
}
interface ServiceCaps {
  interactiveTransactions: boolean; atomicBatch: boolean; cancel: "none" | "timeout-only";
  abortReleasesCaller: boolean; int64: "exact" | "checked-number";
}
```

Every rejection carries `class`, `outcome` (`not-sent`, `rejected`, `unknown`), `code`, `batchIndex`. The core holds no SQL-level transaction
state the caller reads: a transaction is an object, and `commit` and `rollback` are methods, so no `BEGIN` text crosses the contract.

Against FS-01's `ServiceCore`: `handshake` became `open` and states capabilities; `openStream` became `openTransaction` with `commit` and
`rollback`; `execute` split into `query` and `run`; `batch` is required; `ServiceRequest.params` are values, not engine-encoded.

### Can the capability model read service caps without the transport?

Yes, in this skeleton: `src/platform/session.ts` derives its set from `open()`'s facts, the transaction check runs or is skipped on that set, and
the leak scan finds no transport word above the contract. A Supavisor-like "only a time limit stops a statement" is `cancel: "timeout-only"`.
This removes the FS-01 shim where `ConnectContext.transport` was `undefined` for a service. `capabilitySet` here is only a projection: no real
capability model was built.

## Counting

`scripts/count.ts`, `results/counts.json`. Above the contract: `src/platform/` and `contracts/` (277 code lines, 30 contract members).

| | D1 | Durable Objects | Turso | libSQL HTTP | libSQL WS |
| --- | --- | --- | --- | --- | --- |
| branch hits above the contract (all carriers together) | 0 | | | | |
| transport leaks above the contract | 0 | | | | |
| shims | 0 | 0 | **1** | 0 | 0 |
| contract members used | 27 | 27 | 30 | 30 | 30 |
| own code lines below the contract (41 more are shared) | 49 | 60 | 121 | 195 | 231 |

No member is used by one carrier only. The three D1 and Durable Objects lack are `openTransaction`, `commit`, `rollback`. Reported, not counted:
two tests of `interactiveTransactions` and one test of whether `openTransaction` exists.

**The shim.** `src/engines/turso.ts`, `mapError`: constraint, syntax, interrupt and busy are matched on message text. It would go away if the
binding gave a code; no contract split removes it. `shims.json` also lists what was considered and not counted.

`fs23.test.ts` runs the conformance checks against a `bun:sqlite` core: it passes all of them, and four planted faults (rounded integers,
non-atomic batch, stale affected rows, dropped duplicate columns) each fail their check.

## D1 HTTP API (Cloudflare documentation only, not run)

Read on 2026-12-23 from developers.cloudflare.com: the `query` and `raw` API pages, limits, return object, binding and prepared-statement pages.

- `POST /accounts/{account_id}/d1/database/{database_id}/query` and `/raw`, `Authorization: Bearer`.
- Body `{sql, params}` or `{batch: [{sql, params}]}`. **`params` is typed as an array of strings.** Whether numbers, null or blobs may be sent is
  not documented. A core that sends every value as a string would store a number in an untyped column as text: the main open risk for an HTTP core.
- `query` returns row objects, `raw` returns `{columns, rows}`; both carry `meta.changes` and `meta.last_row_id`. So finding 4 would not apply.
- Atomicity of an HTTP batch, sessions, cancel, named parameters and rate limits: not documented on the REST pages. Binding `batch()` is documented
  as one transaction. Query limit 30 s, 100 bound parameters, 2,000,000 bytes per value or row. Integers are "affected by JavaScript's 52-bit
  precision".

## Proposed decision

Nothing here is decided.

| # | for | proposal | basis |
| --- | --- | --- | --- |
| 1 | P2-T04 | `ServiceCore` members: `open`, `query`, `run`, `batch`, `openTransaction?`, `close`; transaction: `query`, `run`, `commit`, `rollback`. No transport, SQL transaction text or handshake member. | counting; findings 2, 4 |
| 2 | P2-T04 | `batch` is required and atomic, and returns effects only. `atomicBatch` is then a requirement of the member, claimed by its check, and needs no capability id. | finding 3, 4 |
| 3 | P2-T04 | Capability ids `interactiveTransactions`, `cancel`, `int64`. | conformance |
| 4 | P2-T04 | Merge v0's `abortReleasesCaller` into `cancel`: `server`, `timeout-only`, `local-only` (caller released, statement may still apply: D1, Hrana), `none` (the call blocks: Durable Objects, Turso). Not tested in this merged form. | cancel table |
| 5 | P2-T04 | `int64`: `"bigint"` or `"checked-number"`. A checked-number core raises a data error and never returns a rounded integer. | finding 6 |
| 6 | P2-T04 | Every abort in flight is `unknown`; a connect deadline and a caller deadline are needed for a paused server. | cancel table |
| 7 | P2-T04 | The class mapping of a binding with no error code is a shim; an engine for Turso would carry it until the binding gives codes. | finding 9 |
| 8 | ADR 046 decision 10 | Keep Durable Objects in the service class with `int64` checked-number; put the D1 binding in the same class. libSQL server over Hrana is a service engine. Do not apply decision 4's declared-type rule where no declared type is reported. | findings 6, 7 |
| 9 | ADR 046 decision 10 | Leave Turso Database local's class open. It fits `ServiceCore`, but it is an in-process library and was not run against `EmbeddedCore`. | finding 2 |

## Method and reproduction

- `rules.json` was hashed and committed before the first probe of a target. Exploratory probes then ran and are not recorded.
- Needs Docker, Node 22 and Bun 1.5.0. In this folder: `bun install`, `bun scripts/run.ts`, `bun scripts/faults.ts`, `bun scripts/count.ts`,
  `bun test fs23.test.ts`; typecheck with `bunx tsc -p research/fs-23/tsconfig.json` from the root. The server image is pinned by digest in
  `scripts/sqld.ts`.
- The wire shapes follow the FS-01 libSQL core and the FS-08 Durable Objects probe; code was rewritten here, nothing is imported from another
  study. `scripts/count.ts` imports the repository's `tests/architecture/scan.ts`, as FS-01 did.

## Deviations

- The first count found one SQL literal in `conformance.ts`, and the check result field was named `status`, a word on the leak list. The literal
  moved to `statements.ts` and the field became `verdict` before the recorded run.
- The counting rule does not say whose use counts. It is counted per carrier over that carrier's engine files (FS-01 also counted the platform
  driver, which here would make every member used by all).
- Engine code changed after conformance runs: Turso got a connection per transaction (finding 2); Hrana closes its stream when `BEGIN` fails.

## Not verified

- The D1 HTTP API, Turso Cloud (hosted Hrana), production D1 and Durable Objects. No account was used.
- Node for the libSQL and Turso conformance runs. TLS. libSQL replicas, embedded replicas and sync.
- Concurrent use of a core: many streams on one socket, parallel calls on one Turso connection, two transactions at once.
- Large results, streaming, Hrana cursors and protobuf.
- A transaction statement aborted in flight: what state the transaction is left in.
- Performance: no claim. The times above are single observations.

## Not done

- Rows from `batch` (D1 returns objects); named parameters; a per-call time limit as a contract member; the Durable Objects callback transaction.
- A second Turso binding route (`@tursodatabase/sync`, the `./compat` export).
