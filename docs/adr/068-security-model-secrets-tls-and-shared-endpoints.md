# 068. Security model: secret handling, TLS policy and shared endpoints

## Status
Accepted

Written in P2-T08, which added the threat model and one test and closed the leaks the test found (decisions 7 to 9). Accepted at the stage 3 exit gate S, once decisions 10 and 11 had closed what the model listed as open in today's skeletons. What is under "Not done" stands.

## Context
Constitution principle 7 forbids secret leakage and asks for a planted-secret test on every output channel. ADR 059 bounds what an encoder writes, ADR 061 keeps server text out of errors, ADR 064 and 065 restrict what is done behind a pooler. No document said who the driver defends against, what TLS does, or when a parameter or a cell may appear in an output.

## Decision
1. **The threat model is [docs/security/threat-model.md](../security/threat-model.md).** A new output channel, entry point or connection the driver opens adds its row there in the same change.
2. **Secrets.** Credentials never appear in an error, a log, a trace, `stats()` or `serverInfo`, with any option. The cancel key is a credential. Parameter values and decoded cells are untrusted and are kept out of every output by default. A driver error takes no text from a server or a library.
3. **`debug: true`** is the one opt-in for parameter values and cells, set per client or per call, the call winning, and off by default. It applies to the driver's diagnostics (logs, traces). It never includes credentials, and it does not turn on server text, which stays behind `includeServerText` and `includeServerDetail` (ADR 061).
4. **TLS.** `verify-full` is the default. `verify-ca`, `require` and `disable` exist only when the caller names them. No `prefer` or `allow`, no silent downgrade, the same policy on every connection the driver opens. A URL that carries `prefer` or `allow` is refused. A TLS or authentication failure stops a multi-host list: the next host is not tried. Details per engine, and the design of multi-host and `target_session_attrs` (built in P6-T06), are in [docs/security/tls-and-endpoints.md](../security/tls-and-endpoints.md).
5. **Shared endpoints.** A risk that a proxy or pooler brings is stated as a capability or a refusal, never widened by a declaration (ADR 051). The map is in the threat model.
6. **The test.** `tests/security/planted-secret.test.ts` plants a password, a parameter value and a cell value and drives the failure paths of the skeletons. It runs under `bun test`, so CI runs it. It runs under `bun test` and, through `tests/security/node-run.mjs`, on Node 24, because `util.inspect` differs; CI runs both. A new output or failure path is added to it in the same change.
7. **A value that cannot be encoded or decoded** is a `data` error with the driver's own words: the engine, the column (from 0) or the parameter (from 1), the type and the reason. It never holds the value, and it keeps no library error, neither its message nor the error as `cause`: V8 quotes the input of a failed `BigInt` [V EV-0161] and Bun's SQLite binding quotes a `bigint` it cannot bind [V EV-0163]. When `debug` is built, `debug: true` is the only setting under which the library's error may be attached as `cause`.
8. **Held credentials.** The platform seals the caller's credentials when the pool is made. The password is in a `#` field and is read through a method that only an authentication step calls; the sealed object prints and serializes as `[credentials]`. Engines receive that object, never a plain `password` property. The PostgreSQL cancel key is in a `#` field of its core.
9. **Statements in flight.** A request gives its parameter values once, when the statement is encoded or executed, and drops its reference as it gives them: nothing needs them later, because nothing is sent again (CP-02). Until then, a statement that waits (for a slot, a connection or a cancel fence) holds them in a `#` field. What the driver holds of an answer that is not complete (bytes, rows, a server error, an answer behind a cancel fence) and the TCP socket with its read buffer are in `#` fields too. No path needs the values after encoding, so no object has a custom `[params]` inspection form: a `#` field is also hidden with `customInspect: false`, which such a form is not.
10. **A server message has a maximum size**, header included, checked from the header before the body is kept. Before login completes it is 64 KiB and no option changes it: the peer is not authenticated. After it, the pool option `maxMessageBytes` (64 MiB by default). Over it: `message-too-large`, which names the option and the size, the connection is discarded, and a statement already written has outcome `unknown`. The rule is in the reader generator (ADR 070), so both wire families have it. A message that arrives in many reads is collected in a buffer that doubles up to the message's size, never one of the announced length ahead of the bytes. A string with no terminator inside its message is a protocol violation. ADR 081 extends this to every field.
11. **Server-chosen strings.** A SQLSTATE is five characters of `0-9A-Z`, or it is dropped and the class is `internal`; a MySQL-family error with no SQLSTATE at all (the handshake) keeps the class of its error number. A server version, and each PostgreSQL parameter name and value, is at most 256 characters with no control character, or it is not kept. The parameter map has no prototype and holds at most 64 entries. A column name is the caller's data: it is in the result and in no error message.

## Consequences
- An engine, transport or diagnostic task inherits the rules and extends the test.
- A caller with a self-signed server certificate must give a CA or name a weaker mode.
- The test found two leaks, G1 (a library error's message was copied, and could quote a cell or a parameter) and G2 (deep inspection of a pool or handle showed the password). Both are closed (decisions 7 and 8), so constitution principle 7 is met for credentials and for every output the test drives.
- A third leak, G6 (deep inspection of a pool or handle reached the parameters and rows of a statement in flight), is closed (decision 9). Principle 7 is met with no open gap in it. A debugger or a heap snapshot still reads process memory, and SQL text is not hidden: a literal in it is a value the driver cannot find.
- A row, an error or a parameter over the limit fails where it was read before. A caller with larger rows raises `maxMessageBytes`. A MySQL-family packet is under 16 MiB by the protocol, and a split packet is still refused.
- The limit is on one message. The rows of a result are collected without a total bound.
- An encoded value is dropped as soon as it is written, so its memory is free sooner. The allocation added per query did not change for one caller [V EV-0165].

## Evidence
- `bun test tests/security` [V EV-0160]; the two leaks as found [V EV-0161, EV-0162, EV-0163]; closed on Bun and Node [V EV-0164]; G6 closed, and the allocation gate [V EV-0165].
- The peers are scripted: this shows what the driver does with what they send, not that a real server sends it. On Node, `tests/security/node-test.mjs` stands in for `bun:test`. No TLS, pooler or proxy was run here.
- The pooler and proxy findings are those of FS-18, FS-19, FS-24 and P2-T13.

- The message bound, on scripted peers and the three servers [V EV-0243]; server-chosen strings [V EV-0244]; what a split message copies [V EV-0245]; the allocation gate [V EV-0247].

## Not done

- **The authentication allowlist** (gap G5): a PostgreSQL server that asks for nothing is accepted with a password configured. It belongs to the task that builds authentication.
- **TLS** (decision 4, gap T8): there is no TLS code, so the second connections of T14 have no policy to copy. It belongs to the task that builds TLS.
- **`debug: true`** (decision 3), and with it the `cause` of decision 7.
- A bound on a service engine's responses, and on the total size of a result.

## Basis
Roadmap row P2-T08 as the owner's task brief states it; constitution principles 1, 7 and 10; ADR 035, 051, 052, 058, 059, 061, 064, 065 and 067.
