# gen-protocol

Reads the message tables of `spec/protocol/` and writes a TypeScript reader (ADR 070). Nothing here is published, and `src/` does not use it.

| Path | What it is |
| --- | --- |
| `model.ts`, `check.ts` | The table types, the selection of an engine and a version, and the checks a schema cannot express. |
| `generate.ts`, `targets.ts` | The emitter, and what it is asked to emit. |
| `generated/` | The PostgreSQL and MySQL-family readers. Do not edit: run `bun run gen:protocol`. |
| `harness/` | Each hand-written core's semantics on its generated reader, and the code that compares the two. |
| `fixtures/` | Bytes recorded from PostgreSQL 16.16 (`record.ts`, the cancel key overwritten) and from MySQL 8.4.13 and MariaDB 11.4.14 (`record-mysql.ts`). |
| `bench/` | The rules files, each frozen before its runs (`rules-4.json` is the latest), the benchmarks, their results and the diagnostics. `bun tools/gen-protocol/bench/run-4.ts /path/to/node24 <postgres\|mysql-family>` runs rules-4; `run.ts` runs rules-3 |

`bun test tools/gen-protocol` needs no database.
