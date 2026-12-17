# 054. Feature records: one JSON file per feature and engine, status-driven required fields, an inventory, and generated matrix tables

## Status

Accepted

Written in P2-T02. It decides the format, the checks and the generated tables of the feature records. It adds no feature content: every record is a `planned` stub that states its target and nothing else.

## Context

ADR 036 separates target, expected and verified capability in a feature record. The roadmap makes the capability matrix a set of machine-readable records in `spec/features/`, one file per feature per engine, with the matrix table generated from them, and says that a feature cannot merge without its record (constitution principle 9). A record has to hold the fields the roadmap lists, keep `target` apart from `verified`, and make a status of `done` point at proof (constitution principle 1, ADR 038). Generated capability tables and public docs read `verified` and `support_level`, never `target`.

ADR 053 gave the spec folder its conventions: plain JSON data described by a schema in the subset that `tools/schema/validate.ts` checks, with the rules a schema cannot say in a small checker. AGENTS.md named no path for feature records until this task. The package has no runtime dependency and tooling adds none.

The V1 target inventory of the roadmap has 33 features over four engines. Some cells rest on [A] or [E] knowledge that later studies (ADR 045, ADR 046, FS-07, FS-08) corrected. This task copies the inventory as targets and corrects nothing.

## Decision

1. **Format: JSON, not YAML.** YAML would need either a dependency or a YAML parser of our own, and `Bun.YAML.parse` (Bun 1.4.5) silently keeps the last of two equal keys, so a YAML record needs a tested duplicate-key check that nothing here provides. JSON is what ADR 053 uses and the checker already reads it. `JSON.parse` has the same flaw as `Bun.YAML.parse`: it keeps the last duplicate. So `tools/gen-matrix/strict-json.ts` parses every record and the inventory and reports each duplicate key by JSON Pointer (`duplicate-key`). A planted file proves it. Cost of JSON: no comments, and long text strings.
2. **Where and what.**
   - `spec/feature.schema.json` defines a record; `spec/feature-inventory.schema.json` defines the inventory. Both use the existing checker. No keyword was added to `tools/schema/`. The checker has no boolean type, so `v1_required` is `{ "enum": [true, false] }`.
   - A record lives at `spec/features/<engine>/<feature>.json`, and the check fails if its `feature` and `engine` say otherwise. Engine ids are `postgres`, `mysql`, `mariadb`, `sqlite`; feature ids are slugs.
   - The fields are those of the roadmap: `feature`, `engine`, `description`, `functional_requirements`, `dependencies`, `architectural_components`, `compatibility` (`servers`, `poolers`, `transports`), `security`, `performance`, `test_strategy`, `acceptance`, `v1_required`, `status`, `evidence`, plus `format`, `target`, `expected`, `verified`, `support_level` and `server_versions`. `target` is `{ level: full | partial, detail?, tag? }`. `expected` is a list of `{ statement, tag }`. `verified` is a list of statements. `support_level` is `Stable`, `Limited Support`, `Experimental` or `Unsupported`. An unknown field fails.
3. **Status and required fields.** A planned record needs little. Statuses are `planned`, `specified`, `in-progress` and `done`.

   | Status | Needs, besides the identity, `description` and `target` |
   | --- | --- |
   | `planned` | nothing |
   | `specified` | `functional_requirements`, `architectural_components`, `test_strategy` and `acceptance` non-empty; `dependencies`, `compatibility`, `security`, `performance` and `v1_required` present (`dependencies` may be empty) |
   | `in-progress` | the same as `specified` |
   | `done` | the same, plus non-empty `evidence` and non-empty `verified`, and a `support_level` |

   Rules that hold at every status: `support_level` only when `verified` is non-empty; a non-empty `verified` needs a non-empty `evidence`. The check is on the state of a record. A status may advance one step or several, if the record then has what the new status needs. Going back (for example `done` to `in-progress` when evidence is withdrawn) is allowed and is a reviewed change. A transition between two versions of a file is not checkable inside one document (ADR 053 has the same limit), so the checker enforces the invariants of the current status and review enforces the history.
4. **The inventory.** `spec/features/inventory.json` lists the engines and every feature with one cell per engine. A `record` cell says the pair needs a record and holds its target (`level`, `detail`, `tag`). An `na` cell says the concept does not exist for the engine; it has no record and carries the cell's tag. The check fails with `missing-record` (an expected pair has no file), `orphan-record` (a record has no inventory cell), `record-for-na` (an N/A cell has a record), `duplicate-pair`, `path-mismatch` and `target-mismatch` (a record's target differs from its inventory cell, so a change of scope edits both places in one visible diff). Planted-failure tests name each reason.
5. **Stubs.** `bun run gen:matrix -- stubs` writes a `planned` stub for each record cell that has no file: identity, a description that says it is a stub, the target, `verified: []` and `evidence: []`. It never overwrites a file. After the first run the 108 records are hand-owned.
6. **Generated files.** `bun run gen:matrix` writes `spec/features/matrix-target.md` (the inventory table, from each record's `target`, N/A cells from the inventory) and `spec/features/matrix-capability.md` (from `verified` and `support_level` only; `unverified` when `verified` is empty, which is every cell today). Both start with a "GENERATED ... Do not edit by hand" header. A test fails when a committed file differs from the regenerated output, and the generator refuses to run on records that fail the checks.
7. **CI.** Every check runs under `bun test`, in the existing `checks` job. There is no new job and no new required-check name. A feature without a record fails `bun test`, so it fails CI.

## Consequences

- A cell's target lives in two places (inventory and record) and a test keeps them equal. That makes a change of scope deliberate; it also means a record's target cannot drift on its own.
- `done` cannot be reached without proof listed in the record. That is a check on the presence of evidence ids and links, not on their content: whether an evidence item is spec-independent (constitution principle 1) is for review and for the Evidence Registry task.
- The format fixes only the shape of `compatibility`, `expected` and `verified`. A later task that writes the first real record may add optional fields (the format stays `/1`) or change the shape (a new format number, with every record migrated).
- Capability contracts, tests and docs generated from a record are not part of this task.
- The matrix files add 108 small JSON files and two Markdown files to `spec/`. `tools/` stays unpublished and dependency-free.
- The 108 stubs state targets copied from the roadmap inventory. Some are contradicted by later research and are listed in the pull request of P2-T02 as follow-ups; they are not corrected here.

## Evidence

- `bun test tools` runs: the schemas pass `checkSchema`; every record and the inventory validate and agree; the generated files equal the regenerated output; and planted failures fail with a named reason: `missing-record`, `record-for-na`, `orphan-record`, `done-without-evidence`, `done-without-verified`, `done-without-support-level`, `support-level-without-verified`, `verified-without-evidence`, `missing-for-status`, `unknown-property` (unknown field), `duplicate-pair`, `path-mismatch`, `target-mismatch`, `duplicate-key`.
- A test shows that `JSON.parse` keeps the last of two equal keys and that the strict parser reports it.
- This is evidence that the format and the checks do what they say. It is not evidence that any feature works: every record is `planned` and no `verified` entry exists.

## Basis

Roadmap row P2-T02 and the roadmap text on feature records and the capability matrix; ADR 006, 009, 012, 036, 038, 042, 053; constitution principles 1, 9 and 13.
