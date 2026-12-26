# Tools

Repository tooling. It is not part of `src/` and not published (`package.json` `files` lists no `tools/`). No dependency, no install script. `bun run typecheck:tools` typechecks it and `bun test` runs its tests.

| Path | What it is |
| --- | --- |
| `schema/validate.ts` | A JSON Schema checker for the subset of 2020-12 that this repository's schemas use. `validate(schema, instance)` returns issues `{ path, reason, message }` and throws if the schema fails `checkSchema`. `checkSchema(schema)` checks a schema itself. |
| `schema/meta.schema.json` | The subset, as a schema written in the subset. It is the list of supported keywords. |
| `schema/meta.ts` | Loads the meta schema; `readJson` for callers. |
| `contract/check.ts` | `checkContract(schema, document)`: the shape from `spec/contract.schema.json`, then the contract rules a schema cannot express. |
| `gen-matrix/check.ts` | `checkFeatures(input)`: the shape of the feature records and the inventory, then the rules between fields, between a record and the inventory, and by status (ADR 054). |
| `gen-matrix/strict-json.ts` | `parseStrictJson(text)`: `JSON.parse` plus every duplicate key, which `JSON.parse` silently drops. |
| `gen-matrix/render.ts`, `index.ts` | `bun run gen:matrix` writes `spec/features/matrix-target.md` and `matrix-capability.md`. `bun run gen:matrix -- stubs` writes a `planned` stub for each inventory record cell that has no file, and never overwrites one. |
| `gen-capabilities/generate.ts`, `index.ts` | `bun run gen:capabilities` writes `src/entry/<name>/capabilities.ts` from the `capabilities` claims of the feature records, after checking names, values, evidence and which record claims what (ADR 066). |
| `evidence/check.ts` | `checkEvidence(input)`: the shape of the Evidence Registry records, the rules between fields, every `[V]` tag in the tracked Markdown outside `research/` and `.claude/`, and the `evidence` ids of the feature records (ADR 055). It returns the issues, the records cited nowhere, and the derived map of who cites each record. |
| `evidence/load.ts` | Reads the records, the feature records and the tracked Markdown (`git ls-files`) for the check. |
| `gen-protocol/` | The reader generator for the message tables of `spec/protocol/` (ADR 070). See `gen-protocol/README.md`. |
| `fault-proxy/` | A TCP proxy for tests that breaks a connection at a chosen byte, reproducible by seed. It can also feed the wire recorder with what it passes on. See `fault-proxy/README.md`. |
| `wire-trace/` | Wire traces (`src/verify/recorder`, ADR 079): `bun tools/wire-trace/main.ts record --protocol postgres\|mysql --to host:port --out file [--listen port] [--values]` records through the fault proxy (a line on stdin sets a mark, `stop` ends); `print <file>`, `compare <a> <b>` (exit 1 when they differ), `count <file> [--from mark] [--to mark]`. |
| `traces/` | The golden traces of `traces/` (ADR 080): `bun tools/traces/main.ts capture\|check <target ...\|all> [--jobs n]` starts each server target and records or compares; `count` gives the wire cost of each scenario of our driver. `list.ts` holds the scenarios and the stated absences. Needs Docker and `cd conformance && bun install`. |
| `sim/` | Runs the deterministic simulator (`src/verify/sim`, ADR 077): `bun tools/sim/main.ts <engine\|all> <seed\|from..to>`, `--trace` to replay, `--digest` to compare runtimes. |
| `perf-report/index.ts`, `report.ts` | `bun tools/perf-report/index.ts` prints the report-only performance summary (package tarball size, runtime dependencies, one line per skipped measurement) and appends it to `$GITHUB_STEP_SUMMARY` when set. It always exits 0. `--baseline <measures.json>` applies the PERF.md flag thresholds. |
| `ci-plan/` | What a change reaches, and so what CI runs for it (ADR 078): `plan.ts` (`bun run plan`), the declared reads in `rules.ts`, the cell jobs in `alloc-jobs.json`, `gate.ts` for the final jobs, and `replay.ts`, which compares the selection over merged pull requests. |
| `**/*.test.ts` | Tests. |

## Reuse by another schema

Another schema (P2-T02, P2-T12) uses `validate` and `checkSchema` as they are. The checker fails on a keyword it does not support, so that nothing is silently ignored. To support one more keyword, add it to `KEYWORDS` and to `check` in `validate.ts`, add it to `meta.schema.json`, and cover it in `validate.test.ts`. A test fails if a supported keyword is used by no schema under `spec/` and not by the meta schema.

A rule that a schema cannot say (cross-references between fields, uniqueness by key) goes in a small checker next to the schema, as `contract/check.ts` does, and runs only on a document of the right shape.

Reasons are fixed names (`missing-required`, `unknown-property`, `pattern-mismatch`, `type-mismatch`, `unknown-keyword`, and so on; see `Reason` in `validate.ts`), so a test can say why a planted document fails.

## The version and pooler matrix

`matrix/` runs the driver against every server series and through the real poolers (ADR 073). It needs
Docker and bun.

```sh
bun tools/matrix/run.ts postgres-16                 # start one target, run its suite, print its row
bun tools/matrix/run.ts --list                      # the target ids
bun tools/matrix/run.ts --summary .build/matrix     # one table from the results written so far
```

- `matrix/targets.json` lists every target: series, image pinned by digest, upstream end of life with its
  source, and level. `.github/workflows/matrix.yml` reads the same file.
- A server target runs the files of `tests/contract` that ask for its engine, the golden traces of `traces/`
  among them (ADR 080), then the conformance runner.
  A pooled target runs `tests/matrix/`.
- Behind a proxy that re-signs TLS, set `OKDRIVER_MATRIX_BUILD_CA` to its CA bundle: the PgBouncer image is
  built from source and `apt` needs it.
- A test whose name starts with `known: ` holds an open finding. It passes while the defect is there and
  fails once it is fixed: then turn it into the test of the right behaviour.
