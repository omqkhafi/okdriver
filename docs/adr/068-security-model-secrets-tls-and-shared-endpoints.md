# 068. Security model: secret handling, TLS policy and shared endpoints

## Status
Proposed

Written in P2-T08. It adds a threat model and one test, and closes the leaks the test found (decisions 7 to 9).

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

## Consequences
- An engine, transport or diagnostic task inherits the rules and extends the test.
- A caller with a self-signed server certificate must give a CA or name a weaker mode.
- The test found two leaks, G1 (a library error's message was copied, and could quote a cell or a parameter) and G2 (deep inspection of a pool or handle showed the password). Both are closed (decisions 7 and 8), so constitution principle 7 is met for credentials and for every output the test drives.
- A third leak, G6 (deep inspection of a pool or handle reached the parameters and rows of a statement in flight), is closed (decision 9). Principle 7 is met with no open gap in it. A debugger or a heap snapshot still reads process memory, and SQL text is not hidden: a literal in it is a value the driver cannot find.
- An encoded value is dropped as soon as it is written, so its memory is free sooner. The allocation added per query did not change for one caller [V EV-0165].

## Evidence
- `bun test tests/security` [V EV-0160]; the two leaks as found [V EV-0161, EV-0162, EV-0163]; closed on Bun and Node [V EV-0164]; G6 closed, and the allocation gate [V EV-0165].
- The peers are scripted: this shows what the driver does with what they send, not that a real server sends it. On Node, `tests/security/node-test.mjs` stands in for `bun:test`. No TLS, pooler or proxy was run here.
- The pooler and proxy findings are those of FS-18, FS-19, FS-24 and P2-T13.

## Basis
Roadmap row P2-T08 as the owner's task brief states it; constitution principles 1, 7 and 10; ADR 035, 051, 052, 058, 059, 061, 064, 065 and 067.
