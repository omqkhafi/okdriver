# 068. Security model: secret handling, TLS policy and shared endpoints

## Status
Proposed

Written in P2-T08. It adds a threat model and one test. It changes no driver code.

## Context
Constitution principle 7 forbids secret leakage and asks for a planted-secret test on every output channel. ADR 059 bounds what an encoder writes, ADR 061 keeps server text out of errors, ADR 064 and 065 restrict what is done behind a pooler. No document said who the driver defends against, what TLS does, or when a parameter or a cell may appear in an output.

## Decision
1. **The threat model is [docs/security/threat-model.md](../security/threat-model.md).** A new output channel, entry point or connection the driver opens adds its row there in the same change.
2. **Secrets.** Credentials never appear in an error, a log, a trace, `stats()` or `serverInfo`, with any option. The cancel key is a credential. Parameter values and decoded cells are untrusted and are kept out of every output by default. A driver error takes no text from a server or a library.
3. **`debug: true`** is the one opt-in for parameter values and cells, set per client or per call, the call winning, and off by default. It applies to the driver's diagnostics (logs, traces). It never includes credentials, and it does not turn on server text, which stays behind `includeServerText` and `includeServerDetail` (ADR 061).
4. **TLS.** `verify-full` is the default. `verify-ca`, `require` and `disable` exist only when the caller names them. No `prefer` or `allow`, no silent downgrade, the same policy on every connection the driver opens. Details per engine, and the design of multi-host and `target_session_attrs` (built in P6-T06), are in [docs/security/tls-and-endpoints.md](../security/tls-and-endpoints.md).
5. **Shared endpoints.** A risk that a proxy or pooler brings is stated as a capability or a refusal, never widened by a declaration (ADR 051). The map is in the threat model.
6. **The test.** `tests/security/planted-secret.test.ts` plants a password, a parameter value and a cell value and drives the failure paths of the skeletons. It runs under `bun test`, so CI runs it. A new output or failure path is added to it in the same change.

## Consequences
- An engine, transport or diagnostic task inherits the rules and extends the test.
- A caller with a self-signed server certificate must give a CA or name a weaker mode.
- The test found two leaks that this change does not fix: G1 (a library error's message is copied; on Node it can quote a cell) and G2 (deep inspection of a pool or handle shows the password). The test states both as they are today. Principle 7 is not met until they are closed.

## Evidence
- `bun test tests/security` [V EV-0160]; G1 [V EV-0161]; G2 [V EV-0162].
- The peers are scripted: this shows what the driver does with what they send, not that a real server sends it. Node was not used to run the test, and no TLS, pooler or proxy was run here.
- The pooler and proxy findings are those of FS-18, FS-19, FS-24 and P2-T13.

## Basis
Roadmap row P2-T08 as the owner's task brief states it; constitution principles 1, 7 and 10; ADR 035, 051, 052, 058, 059, 061, 064, 065 and 067.
