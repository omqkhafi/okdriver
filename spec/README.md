# Specification

`spec/` holds the specification of OKDriver. Constitution principle 13 makes it the source of truth: change the spec before the core, and never edit a generated file by hand.

Today it holds the Driver Contract **format**, and the feature records with the matrix generated from them, as `planned` stubs that state targets only. The real contract and the per-engine specs come from later tasks (ADR 053, ADR 054).

| Path | What it is |
| --- | --- |
| `contract.schema.json` | The format of a contract document, as a JSON Schema. |
| `feature.schema.json` | The format of a feature record, as a JSON Schema. |
| `feature-inventory.schema.json` | The format of the feature inventory. |
| `features/inventory.json` | Every (feature, engine) pair that must have a record, and every N/A cell that must have none. |
| `features/<engine>/<feature>.json` | One feature record per feature and engine. |
| `features/matrix-target.md`, `features/matrix-capability.md` | Generated tables. Do not edit them: run `bun run gen:matrix`. |
| `features/<engine>/<feature>.json`, field `capabilities` | What the driver does today, each value with its evidence (ADR 066). `bun run gen:capabilities` writes `src/entry/<engine>/capabilities.ts` from it. Do not edit those files. |
| `features/sqlite/<feature>.json`, field `service_capabilities` | The same claims per SQLite-family service (ADR 071). The generator writes `src/entry/{d1,durable-objects,libsql,turso}/capabilities.ts`. |
| `session-contract.schema.json`, `<engine>/session-contract/contract.json` | The session contract (ADR 063): session state per engine, what each pooler mode does to it, and samples; `release` in the same document says who releases a connection, what is sent and what is refused (ADR 064). Checked by `tools/gen-session/check.ts` (`bun run check:session`). |
| `evidence/evidence.schema.json`, `evidence/EV-NNNN.json` | The Evidence Registry (ADR 055): one record per decision-bearing claim. A `[V]` tag in a document cites a record as `[V EV-NNNN]`. See `evidence/README.md`. |
| `type-contract.schema.json`, `<engine>/types/` | The type contract (ADR 062): `types.json` per engine, and `generated/` with the codec, tests and docs. Do not edit `generated/`: run `bun run gen:codec`. |
| `protocol/message-table.schema.json`, `protocol/*.json` | The message tables of the wire protocols (ADR 070), see `protocol/README.md`. The generator is `tools/gen-protocol`; do not edit what it writes (its `generated/` and the `reader.ts` of `src/engines/{postgres,mysql-family}`): run `bun run gen:protocol`. |
| `samples/*.sample.json` | Three small documents that show the format, taken from ADR 017, ADR 034 and the FS-01 provisional error taxonomy. They are samples. They are not the Driver Contract and they add no behaviour. |
| `error-taxonomy.schema.json`, `errors/` | The error taxonomy and the per-target mapping tables (ADR 061). `errors/errors.md` is generated: run `bun run gen:errors`. |
| `change-stream/` | The change-stream contract (ADR 069): events and typed positions per engine, the concern table and recordings of the FS-11 readers. See `change-stream/README.md`. |
| `wire-trace.schema.json` | The format of one line of a wire trace (ADR 079). It is a second keep list: a field it does not name may not appear. |
| `conformance-report.schema.json` | The report of the conformance runner (ADR 072): one verdict per contract id and subject. The committed reports are under `conformance/results/`. |

## The Driver Contract

The Driver Contract lists the behaviours that a driver must show, so that a test can fail them. The Conformance Suite generates shared tests from it, but only for a behaviour that is identical across engines (result modes, error fields, lifecycle rules). A behaviour that forks between engines is checked by each engine's own suite. A contract document is plain data and contains no code.

A document has a `format`, a `contractVersion`, a `status` (`sample`, `draft` or `published`), the `engines` it speaks about and a list of `behaviours`. A behaviour has:

| Field | Meaning |
| --- | --- |
| `id`, `area` | The id is the area, a dot and a slug (`result-modes.default-row-plain-object`). Ids are what FS-15 counts when it measures coverage of the contract. |
| `title`, `since` | A short name, and the contract version that added the behaviour. |
| `applies` | `variance` is `identical` or `forked`; `engines` lists the engines covered; a forked behaviour has one entry in `forks` per listed engine. |
| `observable` | What can be observed, stated so that a check can fail it, and optionally the output types it fixes (`outputTypes`). |
| `checks` | How a test or an oracle decides: `shared-test`, `engine-test` or `oracle`, each with a description. A `shared-test` needs an identical behaviour. |
| `evidence`, `adrs` | Repository paths that support the behaviour (an empty list means no evidence yet) and the numbers of the ADRs behind it. |
| `deprecation` | Present exactly when the behaviour is deprecated: `since`, `warning`, `migration`. |

## Feature records

A feature record (ADR 054) keeps four things apart, because target is not capability: `target` is what 1.0 must support for the engine, `expected` is the current belief (each statement tagged [A] or [E]), `verified` is what tests have proven (empty until evidence exists), and `support_level` (`Stable`, `Limited Support`, `Experimental`, `Unsupported`) is set from `verified` only. Generated capability tables and public docs read `verified` and `support_level`, never `target`.

| Status | Needs, besides identity, `description` and `target` |
| --- | --- |
| `planned` | nothing |
| `specified` | the requirement, component, test and acceptance lists, and `dependencies`, `compatibility`, `security`, `performance`, `v1_required` |
| `in-progress` | the same as `specified` |
| `done` | the same, plus non-empty `evidence` and `verified`, and a `support_level` |

`support_level` needs a non-empty `verified`, and a non-empty `verified` needs `evidence`. Records are JSON, not YAML, and a duplicate key fails the check. An `evidence` entry that starts with `EV-` is an Evidence Registry id and must name an existing record (ADR 055); any other entry is a test-report link. A new feature or engine cell goes into `features/inventory.json` first (a scope change, ADR 010); `bun run gen:matrix -- stubs` then writes the missing `planned` stubs, which are hand-owned from then on.

## Versioning rules

The same text is in ADR 053. A test fails if the two copies differ.

<!-- versioning-rules:start -->
1. **Two versions.** `contractVersion` versions the behaviours. An engine's `EngineDescriptor.contractVersion` is the contract version it implements, and it is checked against the document of that version. `format` versions the document format that `spec/contract.schema.json` defines. The two change independently.
2. **Version string.** `MAJOR.MINOR.PATCH`: three decimal integers without leading zeros, no prerelease and no build part, compared as numbers part by part.
3. **Meaning of each part, from 1.0.0.**
   - MAJOR: a breaking change. That is removing a behaviour, changing what a behaviour makes observable so that an implementation that passed its checks now fails, removing an engine from `applies.engines`, or changing a type named in `outputTypes`.
   - MINOR: adding a behaviour, adding an engine to `applies.engines`, or deprecating a behaviour.
   - PATCH: a change that alters no check: wording, `title`, `evidence`, `adrs`.
4. **Before 1.0.0.** Versions below 1.0.0 are drafts: a MINOR may break, and a PATCH never alters a check. Contract 1.0.0 is published at the 0.9 feature freeze.
5. **Deprecation path.** A behaviour that any stable engine cell implements is removed or changed incompatibly only after it has carried `deprecation` in at least one MINOR release, in 0.x as well. `deprecation` holds the version it started in (`since`), the text of the development-mode warning (`warning`) and a migration note (`migration`). A behaviour is deprecated exactly when `deprecation` is present. The removal or change ships in the next MAJOR release, or in a MINOR release before 1.0.0.
6. **Frozen output types.** Once an engine's cell is stable, the types named in `outputTypes` of the behaviours it implements are frozen for that engine. Changing one follows rule 5.
7. **Ids.** A behaviour id is the area, a dot and a slug. It is never reused for a different behaviour and never renamed. Renaming is a removal plus an addition. `since` records the version that added the behaviour and may not be later than `contractVersion`.
8. **Format version.** `format` is `okdriver-contract/N`. A schema change that keeps every valid document valid keeps N. A change that makes a valid document invalid raises N, and the same change migrates every document in the repository.
<!-- versioning-rules:end -->

## Checks

`bun test tools` runs them; `bun run typecheck:tools` typechecks them. The schema checker is `tools/schema/validate.ts`, described in `tools/README.md`. `tools/contract/check.ts` checks a document: the shape from the schema, then the rules a schema cannot express (a unique behaviour id, an id that starts with its area, only declared engines, one fork per listed engine, a shared test only for an identical behaviour, version order).

"The schema validates itself and the sample contracts" means three things, all checked by `bun test`:

1. The meta schema of the checker (`tools/schema/meta.schema.json`), which is written in the subset the checker supports, is accepted by the checker. A schema that uses a keyword outside that subset is rejected.
2. `contract.schema.json` is accepted by the meta schema, and what a schema cannot say about itself holds: every `$ref` resolves, every pattern compiles, every required name is declared.
3. Every sample document passes `contract.schema.json` and the semantic rules, and planted invalid documents fail, each with a named reason.

Feature records are checked by `tools/gen-matrix/check.ts` under `bun test`: every record validates, the inventory and the records agree (a missing record, a record without an inventory cell, or a record for an N/A cell fails), and the two generated files equal the regenerated output.

The Evidence Registry is checked by `tools/evidence/check.ts` under `bun test`: every record validates, every `[V]` in the tracked Markdown outside `research/` cites an existing record, a `disputed` record cited by an ADR fails, and the `evidence` ids of the feature records exist (ADR 055).
