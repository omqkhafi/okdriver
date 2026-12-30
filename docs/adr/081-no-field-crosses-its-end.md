# 081. No field crosses its end: a length past its message and a NUL in a name are refused

## Status

Accepted (planner, under the owner's delegation).

Extends ADR 068 decision 10 and ADR 070. Spec area: `spec/protocol/`.

## Context

Nothing checked where a field ends, in either direction.

- **Reading.** A generated reader knew the end of a message and compared only some strings with it. A cell whose length pointed past its row held the bytes of the messages behind it, and with pipelined statements that is another statement's answer. The caller saw success [V EV-0312].
- **Writing.** The startup message was one string joined with zero characters. A user name with a zero character ended its field early, and its rest became startup parameters. The MySQL-family login had the same fault.

A right server never sends the first. A broken or hostile server or proxy can (threat T10). The second matters where a name comes from a tenant (T19).

## Decision

### Reading: the generator emits the bound

1. **What the generator guarantees**, for every message of a server and both families, whatever the table says:
   - No field is handed on that crosses the end `e` of its message. The fixed fields a message begins with are covered by one check of its size before the first read. Behind that, one comparison of the position with `e` stands before each value is handed on: per item in a repeat, once elsewhere. No helper call and no view is added.
   - A last string taken as "up to `e - 1`" has its terminator there.
   - A PostgreSQL value length below -1 is refused. Only -1 is null.
   - A length-encoded integer that starts with 0xfb or 0xff, or is over 2^53 - 1, is refused where its value is used.
   - A MySQL-family packet has at least one byte: that byte says what the packet is.
2. **What the table adds** (`spec/protocol/README.md`): `closed`, `min`, `spans`, `same`. With them a row of either family ends exactly at `e`, a PostgreSQL row has the columns that were described, a MySQL-family result has at least one column, and the fixed part of a column definition has the bytes it claims.
3. **A count of the server sizes no memory.** A result's column count has no largest value here, only the one every used integer has, 2^53 - 1. The core keeps it as a number; an entry is made for a column when its definition has arrived, and a row's array when all of them have. The wire recorder does the same.
4. **Other messages may carry more bytes at their end.** Servers add fields to a message, and a reader that refuses them breaks on the next version. The bytes are stepped over and reach nobody.
5. **A failed bound is `protocol-violation`.** Everything in flight fails and the connection is discarded, because nothing behind a wrong length can be trusted. A decoder that throws keeps what it did: its statement fails as `data` and the connection stays. The two are apart by structure: only the call that decodes is inside the `try`, and the bounds are outside it. The rest of the row of a failed decoder is still held to its end. No error text is read.
6. **What a core reads by hand** it bounds by hand: the session state of the MySQL family (its message, its total, each entry, and the transaction state's fixed eight characters), and the first byte of the authentication data. The PostgreSQL decoders of `boolean` and `bytea` looked at the first bytes of a cell that may have none, and check that first.

### Writing: one way to write a zero-terminated string

7. **`writeZeroTerminated`** (`src/platform/contracts/bytes.ts`) refuses a zero character and writes the terminator. No core writes one any other way: `tests/architecture` fails on a string with a zero character in `src/engines`.
   - It is one shared function and not generated. The generator emits parsing only (ADR 070 decision 3), and writing the encoders' side for one rule would be a second generator. The contracts are the one folder both engines may import.
8. **The refusal is a `data` error in phase `bind` with the outcome `not-sent`.** It names the field and never holds the value.
9. **`createPool` of the wire engines** refuses a zero character in `user` and `database` with a `RangeError` before any connection, as it refuses other bad options. Decision 7 holds without it [V EV-0313].
10. **PostgreSQL SQL text** with a zero character is refused before anything is sent; the server answered it with 08P01. MySQL and MariaDB take SQL text by its length: it may hold one, and it is not refused there.
11. **Passwords are not part of this.** The task that builds authentication writes its zero-terminated strings with the same function.

### What real servers send past the brief's bounds

Two bounds of the task brief are broken by MySQL 8.4.13 and MariaDB 11.4.14 doing nothing wrong [V EV-0314].

- **A last insert id over 2^53 - 1.** An OK packet after `insert into t values (18446744073709551610, 1)` on a `bigint unsigned auto_increment` column is `0f000001 00 01 fefaffffffffffffff 0200 0000`. The bound "not a safe integer is refused" would end the connection of a right statement. The driver does not read this id, so the generated reader steps over it by its width and gives no value. The bound stands on every integer whose value is used. A later feature that hands the id out must read it as a `bigint`, not loosen the bound.
- **More than 4096 columns.** The brief had 1 to 4096. A `SELECT` of 5000 constants is answered with the column count `03000001 fc8813`, and one of 100000 with `04000001 fda08601`. 4096 is the limit of a table, not of a result, and no limit of a result was found. The owner decided that there is no fixed maximum: any number would refuse a right answer, and what it was for, that a count alone cannot take memory, is decision 3.

## Consequences

- Every length and count in the answers of the golden traces, made one less, one more, the maximum, 2^53 - 1 where it is length-encoded, and (PostgreSQL) -2, with a second statement behind it and in two ways of splitting, ends as `protocol-violation`, as the right answer, or in a wait for bytes. No cell holds a byte from outside its message. A generator with its bound left out, and one with the bound inside the row's `try`, are both caught [V EV-0310].
- A message length that is too large, or a column count with nothing behind it, makes the reader wait for bytes that do not come. The check of a silent statement (ADR 075) ends it as `dead-peer-in-flight`, and at the login `connectTimeoutMs` does. With `suspectAfterMs: false`, or behind a pooler, where that check asks nothing, only the caller's own signal ends it.
- The golden traces do not change [V EV-0315]. The allocation gate passes on Bun and Node [V EV-0316]. The time of reading rows is recorded, report only [V EV-0317].

## What is not checked

- The total size of a result: a server can send columns and rows without end, each within its message's limit.
- A length that lies inside its message in a way that still adds up: the row's own bytes are cut in other places. No other statement's bytes are reached.
- A zero character inside a string that runs to the end of its message, such as a command tag.
- The tag of a message that is not due, beyond what the core's state refuses, and the sequence number of a MySQL-family packet.
- The text of a MySQL-family error has no length but its packet's, so a wrong packet length moves its end. That text reaches no caller (ADR 061).

## Alternatives rejected

- **Bounds in the cores.** The next message or engine would have to remember them.
- **Telling a bound from a decoder's error by its text or class inside one `catch`.** One changed line would turn a violation into a lost statement on a kept connection.
- **An exact end for every message.** It refuses a server that adds a field.
- **Removing a zero character from a name.** It would log in as somebody else.

## Basis

ADR 042, 044, 047, 059, 061, 067, 068, 070, 075, 080; the task brief of this change.
