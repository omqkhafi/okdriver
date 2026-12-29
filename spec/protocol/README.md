# Protocol message tables

The wire messages of a protocol family as data (ADR 070). `message-table.schema.json` is the format, `tools/gen-protocol/check.ts` holds the rules a schema cannot say, and `tools/gen-protocol` generates readers from a table.

| File | Covers | Generated |
| --- | --- | --- |
| `postgres.json` | The messages that `src/engines/postgres/core.ts` sends and handles, protocol 3.0, with the 3.2 cancel key. | Yes, both directions. The server's reader is `src/engines/postgres/reader.ts`, which the core extends. |
| `mysql-family.json` | The packets that `src/engines/mysql-family/core.ts` sends and handles, with the MariaDB forks of the handshake. | Yes: the server's packets (`src/engines/mysql-family/reader.ts`, which the core extends), and the client's for both engines. |

## A table

`format`, `family`, `engines`, `versions` (oldest first), `byteOrder`, `framing` (`tagged-int32`: a tag byte and a length that counts itself; `int24-sequence`: a 3-byte length and a sequence number) and `messages`. A message has a `name`, a `direction` (`backend` from the server, `frontend` to it), a `tag` if it has one, and `fields` in wire order. A message a table does not list is ignored by a generated reader.

| Field type | On the wire |
| --- | --- |
| `u8`, `u16`, `u32`, `i16`, `i32` | An integer in the table's byte order. `value` is a constant. |
| `lenenc` | A MySQL length-encoded integer. |
| `cstring` | Bytes up to a zero byte. |
| `bytes` | `size` bytes, a number or an earlier field; without `size`, to the end of the message. |
| `nbytes` | An `i32` length and that many bytes; -1 is null. |
| `lenenc-bytes`, `lenenc-nullable` | A length-encoded length and the bytes; `nullable` allows the null marker. |
| `repeat` | The fields of `of`, `count` times: an earlier field, or `context:x` for a number from an earlier message. |
| `zero-list` | The fields of `of` until a zero byte. |

`when` makes a field conditional: `field` with `equals` or `anyOf`, a negotiated `capability` bit, or `next`, the value of the byte that stands there. `optional` marks a field that a shorter message ends before. `since` and `until` name protocol versions, inclusive, and `engines` limits a field or a message to some engines. Two fields may share a name when their engines differ.

## Bounds (ADR 081)

A generated reader of the server's messages hands on no field that crosses the end of its message, whatever the table says. A table adds what only the protocol knows. A generated reader checks these for messages of the server:

| Key | On | Meaning |
| --- | --- | --- |
| `closed` | a message | It ends exactly behind its last field, which is a `repeat`. Any other message may carry more bytes at its end: servers add fields. |
| `min`, `max` | an integer | The least and the largest value that is read. |
| `spans` | an integer | It is a length: at least that many bytes of the message follow it. |
| `same` | an integer | `context:x`: it equals that number of an earlier message. |
