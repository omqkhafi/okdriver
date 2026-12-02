# Sources

Nothing is imported across study folders. Every file here is a copy or is written for this study.

## research/fs-03 at 874b390

- Commit: `874b3909f95b0e115f9721fdae7a073dd577360c` (FS-03 merge commit; `git diff 874b390 origin/main -- research/fs-03` is empty at this study's base, so the files on `main` are the same).
- File: `research/fs-03/scripts/lib/core.ts`, git blob `5f32b578efb899e0c4bf368c8dc6c301e0266d76`, sha256 `46b264be5c042f62682c1c804363637a52f14e3edea8fd74c3895ca96c30bc92`.
- Copied into `cores/hand.ts`:

| Part | fs-03 lines | Here | Change |
| --- | --- | --- | --- |
| `FrameDecoder` (header assembly, length check, partial-frame copy, `midMessage`) | 72-113 | `cores/hand.ts` 14-55 | none besides dropping `export` on the class and on the `Sink` type |
| `ProtocolError`, `MAX_PAYLOAD` | 68, 70 | 9, 11 | none |
| `cString` (tuple-returning) | 116-120 | 57-61 | none |
| `decodeError` loop shape | 122-127 | `Core.fields` | emits `errorResponseField(code, value)` instead of filling a record; code byte is delivered as a number |
| `decodeDataRow` loop shape | 128-137 | `message`, case `0x44` | emits `dataRowColumn(buf, off, len)` instead of decoding each column to a string |
| `PgCore.message` switch | 234-261 | `Core.message` | same switch on the tag byte, same helpers; the actions are event calls instead of state changes |
| `PgCore.authentication` branches | 263-280 | `Core.authentication` | codes 0, 3, 10, 11, 12 as in fs-03, no SCRAM work; added code 5 and the unknown-code event |
| `receive`'s per-push closure | 220 | `Core` constructor | the closure is built once per core, not once per push (fs-03 allocates one per `receive`) |

- Written new in the same style, because fs-03 does not handle them: `BackendKeyData`, `RowDescription` (fields), `NoticeResponse`, `ParseComplete`/`BindComplete` events, and `unknownMessage` for tags outside the subset.
- Not copied: everything about SCRAM, the encoders, stages, result bookkeeping, `PgCore` options and the callbacks.
- Deliberately kept as fs-03 has it, although a tuned core would not: one payload view (`subarray`) and one `DataView` per frame, a tuple per `cString`.

## Written for this study

`lib/`, `gen/`, `scripts/`, `table/messages.json` and the generated `cores/generated/`, `cores/plants/` are new. `lib/prng.ts` is the public-domain mulberry32 generator.

## Runtimes used

Recorded in each result file and in the README: Node 24.22.3 (`/opt/node24`), Bun 1.4.5 (`bun --revision` 1.4.5+a7733435c, fetched as the `@oven/bun-linux-x64@1.4.5` package into the ignored `work/`), workerd 2026-11-18 (npm `workerd@1.20261118.1`, the repo's pin). Node 22.23.5, the VM default, ran the generator in the determinism check only.
