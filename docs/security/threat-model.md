# Threat model

P2-T08. Decisions are in [ADR 068](../adr/068-security-model-secrets-tls-and-shared-endpoints.md). TLS and endpoint selection are in [tls-and-endpoints.md](tls-and-endpoints.md).

This describes the current skeletons and the rules that later code must meet. The skeletons have no TLS and no password authentication, so a row that names a control for those is design, not behaviour. "Not tested" means exactly that.

## Assets

| Asset | What it is |
| --- | --- |
| Credentials | User, password, database; later tokens, client certificates and keys. Also the cancel key (PostgreSQL process id and secret). |
| Parameter values | What the caller binds, and literals the caller writes into SQL text. |
| Cells | Values in result rows. |
| Server text | Message, detail, hint and where of a server error. It can hold parameter values and row data. |
| Integrity of a result | The rows and the outcome a caller gets belong to its own statement. |

## Actors

| Actor | What it can do |
| --- | --- |
| Network attacker | Read, change, drop and inject bytes between the driver and the server; answer in the server's place. |
| Proxy or pooler | Trusted with the traffic, not with correct behaviour: shares backends, rewrites identity, answers in its own name. |
| Malicious or compromised server | Send any bytes, any error text, any announced parameter. |
| Other tenants of a shared pooler | Run statements on the same backends. |
| The application's own logs | Keep whatever the application logs, traces or serializes, often longer and more widely than the database keeps data. |

## Entry points

- Pool configuration: endpoint, credentials, endpoint profile; for a service (ADR 071) a URL and token, a binding, or a connect function.
- The call surface: SQL text, parameter values, abort signals.
- Bytes from the peer: greeting, authentication requests, parameter status, row descriptions, rows, errors.
- The second connections the driver opens by itself: cancel, the in-flight probe (ADR 067), the commit lookup.
- What leaves the driver: errors, result objects, `stats()`, `serverInfo`, `capabilities`, commit tokens, and the driver objects a caller can print.
- Wire traces of the recorder (ADR 079, repository tooling), made to be committed to a public repository.

## Threats

`PS` is `tests/security/planted-secret.test.ts` and `SI` is `tests/security/server-input.test.ts`, and `FB` is `tests/security/field-bounds.test.ts`, all on Bun and Node 24. `F`, `C` and `H` are `tests/contract/failures.test.ts`, the other suites of `tests/contract` and `held-connection.test.ts` there (real servers; the CI job `contract` runs them). A quoted name is a test's title or the start of it.

| Id | Threat | Actor | Control | Where it is tested |
| --- | --- | --- | --- | --- |
| T1 | A password reaches an error, stats or `serverInfo` | logs | Driver errors are built from fixed text, the engine name and the vendor code; the transport's error is dropped | PS "connect failure", "authentication failure" [V EV-0160] |
| T2 | A parameter or cell reaches an output through server text | logs, malicious server | Server text is matched and never copied (ADR 061 decision 3); no `cause` with the raw error | PS "server error", "cancel", "abort"; "server errors and stats" (SQLite) |
| T3 | A value reaches an output through a library's own error (a decoder, an encoder) | malicious server | A driver error never takes its message or its `cause` from a library (ADR 068 decision 7) | PS "G1", "a cell the decoder is not made for", "a value the engine cannot encode or decode" |
| T4 | A value reaches logs through a driver object that the application prints | logs | Credentials are sealed (ADR 068 decision 8). Values in flight are dropped once encoded and otherwise in `#` fields (decision 9) | PS "G2", "G6" |
| T5 | A lost COMMIT report carries data | logs | The token is the engine id and a transaction id (ADR 067) | PS "CommitOutcomeUnknownError and its token" |
| T6 | The driver logs on its own | logs | The driver writes nothing to the console or the streams. A later diagnostic channel follows ADR 068 decision 3 | PS: console and stream capture, checked after each test, over the paths it drives |
| T7 | A value becomes SQL, or bytes nobody encoded reach the wire | caller input | No client-side interpolation (ADR 035, 052); encoder safety (ADR 059) | C "parameters.bound-not-interpolated" (PostgreSQL); ADR 059 codec tests in `tools/gen-codec`. The MySQL-family refusal of parameters: not tested. The skeleton encoders are not fuzzed |
| T8 | A network attacker reads or changes traffic, or takes the password | network | TLS `verify-full` by default, no downgrade (ADR 068 decision 4) | Not built: there is no TLS code |
| T9 | A server or attacker asks for a weaker authentication method than configured | network, malicious server | An authentication allowlist: with a password set, a login that skips or weakens authentication fails | Not built. The skeletons refuse every method but trust (PostgreSQL) and the empty password (MySQL family): PS "authentication the driver does not do". **Gap G5** |
| T10 | A server sends a frame that exhausts memory or breaks the parser | malicious server | A bad frame is `protocol-violation` and the connection is discarded. A message is at most 64 KiB before login and `maxMessageBytes` after it (ADR 068 decision 10). No field crosses the end of its message, a row ends exactly at it and has the columns described, so no cell holds another answer's bytes (ADR 081). Not seen: a length that lies inside its message in a way that still adds up, and a message whose tag or sequence number is not the one due | SI "server message size", "a string with no terminator"; C "connection.message-size-bound"; PS "a lost connection and broken protocol bytes"; `tools/gen-protocol/split.test.ts` [V EV-0243, EV-0245]; FB "a length past its message" [V EV-0311]; `tools/gen-protocol/damaged.test.ts`, every length of the golden traces [V EV-0310]. A column count sizes no memory by itself. The total size of a result and a service engine's responses: not bounded, not tested |
| T11 | Server-chosen strings (SQLSTATE, server version, parameters, column names) carry text into errors or `serverInfo` | malicious server | A SQLSTATE passes only in its form; a version or parameter is bounded and free of control characters; the parameter map has no prototype; a column name is in no error message (ADR 068 decision 11). A service's code must be an upper-case token | SI "server-chosen strings", "a column name", "the parameter map"; PS service tests [V EV-0244] |
| T12 | A late cancel interrupts another statement, or another tenant's | pooler, other tenants | Cancel fence (ADR 065); no server cancel where the fence was not shown | C "cancel.fence", "cancel.capability-per-endpoint"; `research/fs-19`, `research/fs-24`; [proxy and pooler risks](#proxy-and-pooler-risks) |
| T13 | Session state crosses tenants | other tenants | Refusals and release rules of ADR 064 | F "session.refused-on-pooled-query"; H "session.state-refused-behind-shared-backends" [V EV-0246]; C "release.reset-rolls-back". Against a running pooler: not tested |
| T14 | A second connection (cancel, probe) is weaker than the first | network | The same TLS policy, verification name and authentication rules on every connection | Not built. Today they reuse the transport factory and endpoint, with no TLS |
| T15 | The token of a service reaches an output, through a URL, a server's error or a binding's | logs, malicious server | The token is sealed as a password is. A URL with user, password, query or fragment is refused without quoting it. A service error holds the engine id, an upper-case code token and the class | PS service tests, "a libsql URL that holds a secret" [V EV-0219] |
| T16 | A redirect carries the token to another host or to plaintext | network, malicious server | Hrana over HTTP does not follow redirects | PS "a plaintext libsql URL needs tls disable, and a redirect is not followed" |
| T17 | A service connection is made in plaintext | network | `http` and `ws` need `tls: "disable"`; `https` and `wss` use the runtime's verification | PS, the same test. TLS to a real service: not tested |
| T18 | A recording of the wire puts a credential, a value, server text or a name into a committed file | logs | The recorder keeps by list and masks everything else; credentials and login lengths have no option; a stream it cannot follow keeps no bytes; the schema of a trace is a second keep list. `values`, for generated data only, keeps statements, parameters and cells, and so a password written into statement text (ADR 079). A message length outside the login can give one value's size away | `tests/security/recorder-secrets.test.ts`, on Bun and Node [V EV-0260]; `tests/contract/recorder.test.ts` and `recorder-auth.test.ts` (real servers; the second, with the password logins of reference drivers, runs in the CI job `contract` and in the matrix) [V EV-0261] |
| T19 | A name from a tenant holds a zero character and ends its field early, so that its rest becomes startup parameters of its own (`options`, and with it any setting) or another field of the MySQL-family login | caller input | One writer of zero-terminated strings refuses a zero character, and nothing is sent; a pool with one in `user` or `database` is not made; PostgreSQL SQL text with one is refused before it is sent (ADR 081). No error quotes the value | FB "a zero character in a name", "a zero character in PostgreSQL's SQL text"; `tests/contract/field-bounds.test.ts` with the pool's check left out (real servers) [V EV-0313]; `tests/architecture/graph.test.ts` "nul-literal" |

## Secret handling

1. **Credentials** never appear in an error, a log, a trace, `stats()` or `serverInfo`. There is no opt-in for them.
2. **Parameter values and decoded cells** are untrusted data. They are kept out of every output by default. `debug: true` is the one opt-in (ADR 068 decision 3); it is not built.
3. **Server text** is separate: `includeServerText` and `includeServerDetail` as ADR 061 states them. They are not built either, and `debug` does not set them.
4. A result's rows are the caller's data and are not "output" in this sense. An application that logs rows logs cells.
5. SQL text is not put into errors. A literal in SQL text is a value the driver cannot find; bind parameters instead.
6. An abort reason is the caller's and is not copied. The `cause` of a `transaction()` rejection can be the caller's own error, with whatever it holds.

## Proxy and pooler risks

| Risk | Shown by | Capability or rule | What is left |
| --- | --- | --- | --- |
| Supavisor in transaction mode: a `SET` reaches another client [V EV-0133] | P2-T13 | `SET` and `RESET` refused on `pool.query`; behind a declared or announced transaction pooler also on held connections, and no `DISCARD ALL` on release (ADR 064) | `set_config(..., false)` and functions pass the guard |
| Supavisor closes the cancel socket before the cancel arrived [V EV-0033] | FS-19 | `cancel` is `server-timeout-only`; the caller is detached | The server keeps running the statement until its own timeout |
| ProxySQL answers `KILL QUERY` early, and the late kill hits another client [V EV-0122] | FS-24 | `cancel` is `server-timeout-only` when the login shows ProxySQL or any proxy (greeting 5.5.30, or a connection id that differs) | A proxy that keeps both ids equal and hides its version is treated as direct |
| ProxySQL with a shared backend: one client's `SET` disturbs another [V EV-0074] | FS-18 | `SET` and `USE` refused on `pool.query`; behind ProxySQL a release only ends the transaction | As above |
| An undeclared, unannounced transaction pooler | ADR 058, ADR 064 | None: it looks direct | `DISCARD ALL` and a server cancel can reach a shared backend. Declare the pooler in `endpointProfile` |

A declaration and the login can only restrict a capability, never widen it (ADR 051).

## Known gaps

| Id | Gap | Where it goes |
| --- | --- | --- |
| G5 | A PostgreSQL server that asks for nothing is accepted even with a password configured | The authentication allowlist, with the task that builds authentication |

TLS is not built (T8, T14, T17): it goes with the task that builds it. Closed: G1, G2 and G6 (ADR 068 decisions 7 to 9) [V EV-0164, EV-0165], and G3 and G4 (decisions 10 and 11) [V EV-0243, EV-0244].

## Not covered

The compiler and adapters, what a service or its binding does with what it is sent, the host that runs the application, dependencies of the toolchain, and a database server's own access control.
