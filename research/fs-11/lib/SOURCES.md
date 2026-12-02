# Copied code (research only; nothing is imported across study folders)

| here | copied from | commit | note |
| --- | --- | --- | --- |
| `lib/mywire/**` | `research/fs-07/wire/**` | `3e2fc81942f6e4006eb96361cf7fa1341131d68e` (tree `90e1bd275e5e2f61a54f0664f463f7f21d18ea0a`) | unchanged; `scripts/check-copies.ts` compares it with the source commit |
| `lib/pg/wire.ts`, `lib/pg/scram.ts` | `research/fs-17/scripts/lib/pg/` (itself a copy of `research/fs-06/scripts/lib/` at `5930580cd61a7bf5e03ab0f77f7c2f2320bf1d8d`) | `06ce59c9a4489ef3c3e47da212ba948c180727a7` | unchanged |
| `lib/pg/client.ts` | same | `06ce59c9a4489ef3c3e47da212ba948c180727a7` | one marked addition (`FS-11`): a public `read()` that returns the next backend message, because the replication stream is read message by message |
| `lib/proxy.ts` | skeleton of `research/fs-17/scripts/lib/proxy.ts` (itself derived from FS-06's proxy) | `06ce59c9a4489ef3c3e47da212ba948c180727a7` | rewritten for FS-11: server-to-client frame classification for pgoutput and the binlog stream, cut plans by transaction state |

The wire library's MySQL/MariaDB handshake, packet framing and text protocol are used for login, the `SET` statements and the dump command. The binlog event parsers, the pgoutput parser and every reader are new in this study.
