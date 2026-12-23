# gen-protocol

Reads the message tables of `spec/protocol/` and writes a TypeScript reader (ADR 070). Nothing here is published, and `src/` does not use it.

| Path | What it is |
| --- | --- |
| `model.ts`, `check.ts` | The table types, the selection of an engine and a version, and the checks a schema cannot express. |
| `generate.ts`, `targets.ts` | The emitter, and what it is asked to emit. |
| `generated/` | The PostgreSQL readers. Do not edit: run `bun run gen:protocol`. |
| `harness/` | The hand-written core's semantics on the generated reader, and the code that compares the two. |
| `fixtures/` | Bytes recorded from PostgreSQL 16.16 (`record.ts`), with the cancel key overwritten. |
| `bench/` | `rules.json` (frozen before the first run), the benchmark and its results. `bun tools/gen-protocol/bench/run.ts /path/to/node24` |

`bun test tools/gen-protocol` needs no database.
