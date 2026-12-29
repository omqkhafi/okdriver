# Architecture Decision Records

ADRs 001–041 were copied from roadmap section 19 in P0-T04. The roadmap is not part of this repository. The files in this folder are the record of decisions from PR #6 on, and roadmap section 19 is a snapshot as of Revision 2. The next ADR is 081. Name files `NNN-short-title.md`.

## Index

| ADR | Title | Status |
| --- | --- | --- |
| [001](001-four-engines-in-scope-before-1-0.md) | Four engines in scope before 1.0 | Accepted |
| [002](002-long-0-x-line-1-0-is-production-excellence.md) | Long 0.x line, 1.0 is production excellence | Accepted |
| [003](003-shared-platform-designed-for-four-engines-up-front.md) | Shared platform designed for four engines up front | Accepted |
| [004](004-mariadb-is-an-independent-engine.md) | MariaDB is an independent engine | Accepted |
| [005](005-three-engine-classes-wire-embedded-service.md) | Three engine classes: wire, embedded, service | Accepted |
| [006](006-independent-oracles-are-mandatory.md) | Independent oracles are mandatory | Accepted |
| [007](007-replication-and-cdc-are-pre-1-0.md) | Replication and CDC are pre-1.0 | Accepted |
| [008](008-former-v1-x-items-enter-pre-1-0-scope.md) | Former v1.x items enter pre-1.0 scope | Accepted |
| [009](009-maturity-labels-per-cell-during-0-x.md) | Maturity labels per cell during 0.x | Accepted |
| [010](010-scope-change-process.md) | Scope-change process | Accepted |
| [011](011-sans-io-protocol-cores-thin-transports.md) | Sans-IO protocol cores, thin transports | Accepted |
| [012](012-executable-spec-generates-the-core-artifacts.md) | Executable spec generates the core artifacts | Accepted |
| [013](013-postgresql-protocol-3-0-default-3-2-opt-in.md) | PostgreSQL protocol 3.0 default, 3.2 opt-in | Accepted |
| [014](014-one-round-trip-execution-including-behind-poolers.md) | One-round-trip execution, including behind poolers | Accepted |
| [015](015-server-decides-parameter-types.md) | Server decides parameter types | Accepted |
| [016](016-binary-results-only-for-a-fixed-oid-list.md) | Binary results only for a fixed OID list | Accepted |
| [017](017-default-row-is-a-plain-object.md) | Default row is a plain object | Accepted |
| [018](018-simple-pipeline-scheduler-by-default.md) | Simple pipeline scheduler by default | Accepted |
| [019](019-no-connection-multiplexing.md) | No connection multiplexing | Rejected |
| [020](020-no-native-or-wasm-core-requirement.md) | No native or WASM core requirement | Rejected |
| [021](021-no-server-companion-proxy-or-extension.md) | No server companion, proxy or extension | Rejected |
| [022](022-no-quic-or-webtransport-transport.md) | No QUIC or WebTransport transport | Rejected |
| [023](023-no-implicit-transaction-context-by-default.md) | No implicit transaction context by default | Rejected |
| [024](024-no-auto-batching-across-a-tick-by-default.md) | No auto-batching across a tick by default | Rejected |
| [025](025-deno-is-not-a-tested-target.md) | Deno is not a tested target | Accepted |
| [026](026-compiler-does-not-depend-on-the-typescript-compiler-api.md) | Compiler does not depend on the TypeScript compiler API | Accepted |
| [027](027-dynamic-credential-providers-are-core.md) | Dynamic credential providers are core | Accepted |
| [028](028-conformance-suite-under-neutral-governance.md) | Conformance Suite under neutral governance | Open |
| [029](029-minimum-node-js-version.md) | Minimum Node.js version | Accepted |
| [030](030-one-unscoped-package-okdriver.md) | One unscoped package, okdriver | Accepted |
| [031](031-fs-01-runs-on-provisional-contracts.md) | FS-01 runs on provisional contracts | Accepted |
| [032](032-service-integration-contract-and-separate-execution-coordinator.md) | Service integration contract and separate execution coordinator | Accepted |
| [033](033-four-categories-with-separate-completeness-criteria.md) | Four categories with separate completeness criteria | Accepted |
| [034](034-two-level-outcomes.md) | Two-level outcomes | Accepted |
| [035](035-no-client-side-parameter-interpolation-by-default.md) | No client-side parameter interpolation by default | Accepted |
| [036](036-feature-records-separate-target-expected-and-verified-capability.md) | Feature records separate target, expected and verified capability | Accepted |
| [037](037-change-stream-contract-with-typed-per-engine-positions.md) | Change-stream contract with typed per-engine positions | Accepted |
| [038](038-evidence-registry.md) | Evidence Registry | Accepted |
| [039](039-scope-admission-rules-and-0-9-feature-freeze.md) | Scope admission rules and 0.9 feature freeze | Accepted |
| [040](040-longest-dependency-chain-replaces-critical-path.md) | Longest dependency chain replaces critical path | Accepted |
| [041](041-apache-2-0-license-with-notice.md) | Apache-2.0 license with NOTICE | Accepted |
| [042](042-repository-layout.md) | Repository layout: plain folders under `src/` with TypeScript project references | Accepted |
| [043](043-tag-triggered-stage-only-oidc-publishing.md) | Tag-triggered, stage-only OIDC publishing with no tokens | Accepted |
| [044](044-fs-01-contract-verdicts.md) | FS-01 contract verdicts: no contract is adopted yet | Accepted |
| [045](045-mysql-family-sharing-boundary.md) | MySQL and MariaDB share one family library; forks are limited to negotiation, naming and MariaDB-only forms | Accepted |
| [046](046-sqlite-engine-bindings-integers-no-worker.md) | SQLite engine: three bindings behind one embedded contract, a fixed integer rule, no worker, Durable Objects in the service class | Accepted |
| [047](047-composition-lives-in-per-engine-entry-projects.md) | Composition lives in one `src/entry/<name>` project per public entry | Accepted |
| [048](048-postgresql-protocol-3-2-negotiation.md) | PostgreSQL protocol 3.2 negotiation: 3.2 stays opt-in, a failed startup is named and never retried at 3.0 | Accepted |
| [049](049-commit-outcome-verification.md) | Commit-outcome verification: a staged PostgreSQL status lookup, a fenced marker lookup on MySQL and MariaDB, a client-assigned GTID on MySQL | Accepted |
| [050](050-bun-socket-api-net-with-onread.md) | Socket API on Bun: `net` with `onread`, one shared implementation for Node and Bun | Accepted |
| [051](051-pooler-sequence-unnamed-one-flush-default.md) | Pooler sequence: the unnamed one-flush form is the default behind any pooler, login evidence may only restrict | Accepted |
| [052](052-no-client-side-interpolation-opt-in-in-0-x.md) | No client-side parameter interpolation opt-in in 0.x | Accepted |
| [053](053-driver-contract-format.md) | Driver Contract format: JSON Schema documents of behaviours with ids, one contract version and a deprecation path | Accepted |
| [054](054-feature-record-format.md) | Feature records: one JSON file per feature and engine, status-driven required fields, an inventory, and generated matrix tables | Accepted |
| [055](055-evidence-registry-format-and-citation-check.md) | Evidence Registry: one JSON record per decision-bearing claim, a `[V EV-NNNN]` citation, and a check under `bun test` | Accepted |
| [056](056-type-budget-for-generated-query-types.md) | Type budget for the generated query types: a steady-state gate and a first-use gate, formulation B, TypeScript 7 as the measured and supported line | Accepted |
| [057](057-sibling-project-needs-enter-scope.md) | Sibling project needs (OKE, OKModel) enter scope: no wrong result or silent data loss behind any pooler or transport | Accepted |
| [058](058-cross-caller-sharing-depth-policy-named-statements.md) | Cross-caller sharing on by default, the depth policy per endpoint kind, and named statements as a direct-connection opt-in | Accepted |
| [059](059-encoder-safety.md) | Encoder safety: no byte that an encoder did not write reaches the wire | Accepted |
| [060](060-platform-open-to-more-engines.md) | The platform is open to more engines | Accepted |
| [061](061-error-taxonomy-format-and-mapping-tables.md) | Error taxonomy format: one schema, a data table per target, a generic resolver and generated mapping code | Proposed |
| [062](062-type-contract-format-and-codec-generator.md) | Type contract format: one type file per engine, and codecs, tests and docs generated from it | Proposed |
| [063](063-session-contract-format.md) | Session contract format: one JSON document per engine of session state, endpoint effects and samples | Accepted |
| [064](064-release-and-session-reset-contract.md) | Release and session reset: who owns a connection, what a release sends, and what is refused | Accepted |
| [065](065-platform-contracts-v0.md) | Platform contracts v0: members, cancel fence, handle generation, hot-path shapes and the allocation budget | Accepted |
| [066](066-capability-model-and-generated-entry-capabilities.md) | One capability model, and frozen capabilities per entry generated from the feature records | Accepted |
| [067](067-failure-semantics-on-the-platform-contracts.md) | Failure semantics on the platform contracts: ordering and release, a default queue deadline, a lost COMMIT and its lookup, the check of a silent statement | Accepted |
| [068](068-security-model-secrets-tls-and-shared-endpoints.md) | Security model: secret handling, TLS policy and shared endpoints | Accepted |
| [069](069-change-stream-contract.md) | Change-stream contract: whole transactions, typed resume positions, at-least-once | Proposed |
| [070](070-protocol-message-tables-and-generator.md) | Protocol message tables as data and the reader generator; both generated readers replace the hand-written parsers | Accepted |
| [071](071-service-core-v0.md) | ServiceCore v0 for the SQLite-family services: rows and effects apart, effects-only batch, unknown cancel outcome, refusals before send | Accepted |
| [072](072-conformance-runner.md) | Conformance runner: driver-agnostic checks in `src/verify`, adapters that translate and never repair, four verdicts | Accepted |
| [073](073-version-and-pooler-matrix.md) | Version and pooler matrix: every upstream series and real poolers, nightly, with `supported` and `past-eol` levels | Accepted |
| [074](074-statements-that-leave-state.md) | Statements that leave state: what `pool.query` refuses on every engine, and what an embedded SQLite release restores | Proposed |
| [075](075-no-wait-without-an-end.md) | No wait without an end: a statement cut off on its way is given up, and `transaction()` takes a signal | Proposed |
| [076](076-login-behind-a-proxy.md) | The login behind a proxy: backends stay shared, and a proxy is not taken for the server | Proposed |
| [077](077-deterministic-simulator.md) | The deterministic simulator: one seed is one run and one trace, on every runtime, with scripted servers checked against real ones | Proposed |
| [079](079-wire-recorder.md) | The wire recorder: a trace that keeps by list, safe to commit | Accepted (planner, under the owner's delegation) |

## Template

```md
# NNN. Title

## Status
Proposed | Accepted | Open | Rejected | Superseded by NNN

## Open question
Optional. The question that stays unsettled although the decision is.

## Context
Optional. What problem or force makes this decision necessary?

## Decision
What we decided, stated plainly.

## Consequences
Optional. What becomes easier, harder or different as a result.

## Evidence
Optional. Benchmarks, tests, specs or prior art that support the decision.

## Basis
Optional. The source the decision rests on.
```

Status values:

- Proposed: waits for the owner's confirmation.
- Accepted: settled; reopened only by a new ADR.
- Open: not decided yet; where the file names a study or task, that one decides it.
- Rejected: the idea is excluded and kept on record (constitution principle 14). The Decision line of a Rejected ADR names the excluded idea as a negative ("No X"), so Rejected means X is excluded.
- Superseded by NNN: replaced by the ADR with that number.

ADRs 001–041 were copied from the roadmap. They carry only Status, Decision, Basis and, where it applies, Open question. Their Status section also keeps the roadmap's own status text on a `Roadmap status:` line. An Accepted ADR with an Open question means the decision is settled and the named question is not.
| [078](078-ci-runs-what-a-change-reaches.md) | CI runs what a change reaches; everything runs nightly and before a release | Accepted (planner, under the owner's delegation) |
| [080](080-golden-traces-from-every-server.md) | Golden traces: what every server says is in the repository, and a change on the wire is a diff | Accepted (planner, under the owner's delegation) |
| [081](081-no-field-crosses-its-end.md) | No field crosses its end: a length past its message and a NUL in a name are refused | Accepted (planner, under the owner's delegation); the column bound waits for the owner |
