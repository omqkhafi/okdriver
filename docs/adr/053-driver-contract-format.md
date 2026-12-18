# 053. Driver Contract format: JSON Schema documents of behaviours with ids, one contract version and a deprecation path

## Status

Accepted

Written in P2-T01. Accepted on 2026-12-18 by the planner under the owner's delegation, with no change to the decision. It decides the format only. It does not adopt a contract, and it states no engine behaviour.

## Context

The roadmap makes the Driver Contract the machine-readable statement of what a driver must do. An engine descriptor names the contract version the engine implements (`EngineDescriptor.contractVersion`). The public Conformance Suite is driver-agnostic and each engine also has its own suite; shared tests are generated from the Driver Contract only for behaviour that is identical across engines (result modes, error fields, lifecycle rules). The stable-cell promise says that a breaking change needs a deprecation of at least one minor release, a development-mode warning and a migration note, and that the output types of the contract are frozen for that engine. Contract 1.0 is published at the 0.9 feature freeze. FS-15 later measures coverage of the contract, so every behaviour needs an id and must be readable by a program.

ADR 012 makes the executable spec the source of truth. ADR 031 and ADR 044 leave the real contracts to P2 and adopt none of them yet. AGENTS.md said not to invent spec paths, so there was no place for a contract, a schema or a sample to live.

The roadmap row for this task is "spec/contract.schema.json plus versioning rules" and its acceptance reads "the schema validates itself and the sample contracts". The package has no runtime dependency, and the repository adds none for tooling that a small program can do.

## Decision

1. **Format.** A contract document is plain JSON data with no code. `spec/contract.schema.json` defines it, in a subset of JSON Schema 2020-12. The document names its format (`okdriver-contract/1`), its `contractVersion`, a `status` (`sample`, `draft` or `published`), the engine ids it speaks about and a list of behaviours.
2. **Where the spec lives.** The specification lives under `spec/`. The contract format is `spec/contract.schema.json`; documents that show the format are under `spec/samples/`; `spec/README.md` explains both. AGENTS.md names these paths. Feature records and per-engine specs get their paths from their own tasks.
3. **A behaviour** has an id (the area, a dot and a slug, never reused), an area, a title, the version that added it (`since`), the engines it applies to, what is observable, the checks that decide it, evidence links, ADR links and, when deprecated, a `deprecation` object.
   - `applies.variance` is `identical` or `forked`. An identical behaviour has one statement for all listed engines. A forked behaviour has one statement per listed engine, in `forks`, and is checked by each engine's own suite.
   - A check has a method: `shared-test` (generated from the contract, only for an identical behaviour), `engine-test` (in an engine's own suite) or `oracle` (compared with an independent tool, ADR 006).
   - `evidence` may be empty. An empty list means no evidence yet; the contract states a requirement, and the evidence is what later makes a claim of it (constitution principle 1).
4. **Versioning rules** are the eight rules under "Versioning rules" below. They are written once, here and in `spec/README.md`, and a test fails if the two copies differ.
5. **A schema checker without a dependency.** `tools/schema/validate.ts` supports exactly the keywords that the schemas of this repository use, and it fails on any other keyword. `tools/schema/meta.schema.json` describes that subset in the subset itself. Later schemas (P2-T02, P2-T12) use the same checker and add a keyword only together with its meta-schema entry and tests. `tools/contract/check.ts` adds the rules that a schema cannot say: unique behaviour ids, an id that starts with its area, engines that the document declares, one fork per listed engine, a shared test only for an identical behaviour, and version order. `bun run typecheck:tools` typechecks `tools/` in the existing `checks` job, and `bun test` runs its tests.
6. **"The schema validates itself and the sample contracts"** means: the checker's meta schema is accepted by the checker; `contract.schema.json` is accepted by the meta schema and its references, patterns and required names hold; every sample passes the schema and the semantic rules; and planted invalid documents fail, each with a named reason.
7. **Samples are samples.** Three documents under `spec/samples/` take their content from ADR 017, ADR 034 and the FS-01 provisional taxonomy. They carry `status: sample`, a `SAMPLE:` title and version 0.0.0, and they add no behaviour that those records do not already state. They are not the Driver Contract, and coverage counts never include them.

### Versioning rules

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

## Consequences

- A behaviour has one id that tests, FS-15 coverage counts, feature records and ADRs can all cite. Renaming or reusing an id is a MAJOR change, so a citation does not silently change meaning.
- Per-engine differences are explicit data (`forked`) rather than hidden in prose or in a shared test. This follows constitution principle 5.
- The format is deliberately small. A field that the real contract needs and the format lacks is a new optional field (the format stays `/1`) or a new format version (rule 8). The first real contract exercises the format; until then nothing shows that it is enough.
- Rules 5 and 6 refer to stable cells, which the feature records of a later task define. This ADR does not say how a cell becomes stable.
- Cross-version rules (an id is never reused, a removal follows a deprecation) are not checkable inside one document. A check over two versions of the contract is for the task that has two versions.
- `tools/` is repository tooling. It is not in `package.json` `files`, and it adds no dependency and no install script.
- `release.yml` does not run `typecheck:tools`; the `checks` job in `ci.yml` does, and `bun test` in both runs the tool tests.

## Evidence

- `bun test tools` checks each keyword on valid and invalid input, the rejection of unknown keywords, the meta schema against itself, every sample, and one planted invalid document per named reason: `missing-required`, `unknown-property`, `pattern-mismatch` (bad version string), `type-mismatch` and `duplicate-behaviour-id`, plus the semantic reasons.
- A test checks that the keyword list of the checker equals the keywords of the meta schema, and that every supported keyword is used by the meta schema or by a schema under `spec/`.
- This is evidence that the format is well-formed and that the checker does what it says. It is not evidence that the format is adequate for the real contract.

## Basis

Roadmap row P2-T01 and the roadmap text on the Driver Contract, the Conformance Suite, the stable-cell promise and FS-15; ADR 006, 009, 012, 017, 028, 031, 034, 042, 044; constitution principles 1, 5, 10 and 13.
