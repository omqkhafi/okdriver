# 079. The wire recorder: a trace that keeps by list, safe to commit

## Status

Accepted (planner, under the owner's delegation)

Spec area: Driver Contract. It adds no behaviour to the driver.

## Context

Golden traces of every real server (P3-T05) are committed to a public repository, the engine tasks
compare the driver with them, and later stages state what one call costs on the wire. Three places read
the wire on their own (`tools/fault-proxy/messages.ts`, `tests/contract/sim-wire.ts`,
`src/verify/sim/trace.ts`) and none keeps enough to compare two conversations field by field. A trace is
an output channel (ADR 068 decision 1), and a wire holds every secret the driver has.

## Decision

1. **It lives in `src/verify/recorder`** and imports only the platform. No public entry;
   `okdriver/testing` is P12. SQLite engines have no wire here.
2. **One reader of its own**, for PostgreSQL and the MySQL family, that shares nothing with `src/engines`,
   so a bug there does not hide here too. It replaces the framing of the fault proxy
   (`messages.ts`, deleted) and the cutting and naming in `tests/contract/sim-wire.ts`, which now reads
   the recorder's lines. `src/verify/sim/trace.ts` stays: it is the simulator's log of its own events and
   reads no byte of a wire.
3. **It keeps by list and masks everything else.** It never searches for a secret. The readers hand
   every field, credentials included, to the table in `rules.ts`; a field with no entry is not written.
   `spec/wire-trace.schema.json` is a second keep list, and a name or a server's text can only be `"*"`
   in it.

   | Kind | In a trace | With `values` |
   | --- | --- | --- |
   | Message type, flags, status, counts, column type ids and formats | kept | kept |
   | SQLSTATE, error number, severity, command tag | kept, in that form or `"*"` | the same |
   | Parameters, cells | `"*"`, NULL stays `null` | kept up to 4 KiB, as text or hex |
   | Statement text | `"*"` | kept |
   | Server error and notice text, notification payload | `"*"` | `"*"` |
   | User, database, column, table and channel names | `"*"` | `"*"` |
   | Statement and portal names, backend and connection ids, type and table ids | a placeholder | the same |
   | Session parameters | a listed name, and the value of a listed setting; else `"*"` | the same |
   | Passwords, everything of the authentication exchange, salts, the cancel key | not written | not written |
   | A message no rule names | type or command code, and length | the same |

4. **The opt-in `values`** keeps statement text, parameters and cells, for scripts in this repository
   with generated data. The header records it. Names, server text and credentials stay out (ADR 068
   decision 3). A password that a script writes into statement text, as `create user ... identified by`
   does, is statement text and is kept: the recorder does not search.
5. **No length of a masked value.** A masked value is `"*"` whatever its size. What the message length
   `len` then still says is weighed by kind:

   | Kind | Own length | `len` of its message |
   | --- | --- | --- |
   | Credentials, and every message of the login | not kept | not kept: the length of a password message is a hint too |
   | Parameters, cells, statement text | not kept: it would not help to compare | kept, for byte counts. A message with one value gives that value's size away |
   | Server text, names | not kept | kept, the same |

   `compare` ignores `len` on a line that holds a masked field, so two runs whose values differ only in
   size are equal. The hint that `len` leaves is accepted: without it `count` has no bytes, and a trace
   is made from scripts with generated data.
6. **What differs between equal runs** has a stable placeholder (`<pid:c0>`, `<id:c0>`, `<stmt1>`,
   `<portal1>`, `<type1>`, `<table1>`) or is masked. No time is recorded. The header has the server's
   version and the runtime, which `compare` ignores. Chunk boundaries are not compared; writes are
   counted. One line is one message of canonical JSON, except that a run of rows or copy data that
   differ only in length is one line with `n`.
7. **What it cannot read, it says.** TLS, MySQL compression, a malformed length, a MySQL packet out of
   sequence and an error of its own give the connection up with a `lost` line. A cut inside a message
   leaves a `cut` line with its name. Neither holds a byte of payload.
8. **Memory is bounded.** Per connection and direction it holds at most 64 KiB of the stream: a longer
   message is its name, its length and `unread`. It keeps lines, not bytes: rows collapse, and past
   `maxLines` (100,000) messages are merged into `overflow` lines, so the counts stay right.
9. **A round trip** is one turn of one connection from the client to the server and back. It is counted
   at each message of the server whose predecessor on that connection, in the order recorded, is a
   message of the client. So commands sent together and answered together are one; a command that is
   never answered adds none; a client that sends on while an answer arrives counts each turn, and the
   figure is then an upper bound on its waits. The TCP connect is not one. `count` also gives messages,
   bytes (of messages whose length is written; the others are `unsized`) and writes, for the whole trace
   or between two marks. Through the fault proxy, "writes" are the chunks the proxy read.
10. **Two ways in.** `Recorder.wrap` takes a `TransportFactory` of our driver; the fault proxy feeds
    `Recorder.connection` for any other driver. `tools/wire-trace` records through the proxy, prints,
    compares and counts.

## Consequences

- No planted secret was found in a trace, on scripted peers with cut, damaged and unknown streams
  [V EV-0260], or on PostgreSQL, MySQL and MariaDB with our driver and with reference drivers over every
  password login they were asked for [V EV-0261].
- One script gives the same lines after the header, twice and on Node, and one change is named by
  `compare` [V EV-0262].
- The bytes and writes counted agree with a packet capture, and the bytes with the server's own session
  counters [V EV-0263]. Round trips are checked by hand against the protocols in `tests/recorder`.
- The table in `rules.ts` is where a leak can be made. A change to it needs the planted-secret tests and
  a review of the schema.
- A new message or field of a protocol is invisible in a trace until it has a rule. That is the safe
  side; a golden trace (ADR 080) can then miss a difference, and a rule added or changed means the golden
  traces are captured again, with the diff reviewed.
- The reference-driver tests need the packages of `conformance/`, and PostgreSQL also three `pg_hba.conf`
  lines. The CI job `contract` and the matrix set up both, and a missing one is a failure there.

## What a recording cannot show

- Anything about a masked value: whether it is the right one, its type where the protocol does not say,
  or that two values are equal or differ.
- Time, latency, chunk boundaries, TCP segments, and the order of two connections against each other.
- Anything inside TLS or compression.
- The login's byte count.
- A difference in a field that no rule keeps: column display length, decimals, the last insert id.
- Parameters of a MariaDB execute of the statement just prepared (id -1), sent before its answer:
  they are one `"*"`, since their types are not yet known.
- That the server did what the messages say.

## Basis

ADR 042, 047, 068, 075, 077; the P3-T04 task brief.
