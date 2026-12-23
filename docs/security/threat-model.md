# Threat model

P2-T08. Decisions are in [ADR 068](../adr/068-security-model-secrets-tls-and-shared-endpoints.md). TLS and endpoint selection are in [tls-and-endpoints.md](tls-and-endpoints.md).

This describes the P2-T04 skeletons and the rules that later code must meet. The skeletons have no TLS and no password authentication, so a row that names a control for those is design, not behaviour. "Not tested" means exactly that.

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

## Threats

`PS` is `tests/security/planted-secret.test.ts`, `F` is `tests/contract/failures.test.ts` (real servers; the CI job `contract` runs it).

| Id | Threat | Actor | Control | Where it is tested |
| --- | --- | --- | --- | --- |
| T1 | A password reaches an error, stats or `serverInfo` | logs | Driver errors are built from fixed text, the engine name and the vendor code; the transport's error is dropped | PS: connect failure, authentication failure [V EV-0160] |
| T2 | A parameter or cell reaches an output through server text | logs, malicious server | Server text is matched and never copied (ADR 061 decision 3); no `cause` with the raw error | PS: server error, cancel, abort, SQLite |
| T3 | A value reaches an output through a library's own error (a decoder, an encoder) | malicious server | A driver error never takes its message or its `cause` from a library (ADR 068 decision 7) | PS: the G1 test, a bad cell, a `bigint` SQLite cannot bind |
| T4 | A value reaches logs through a driver object that the application prints | logs | Credentials are sealed (ADR 068 decision 8). Values in flight are dropped once encoded and otherwise in `#` fields (decision 9) | PS: the G2 and G6 tests |
| T5 | A lost COMMIT report carries data | logs | The token is the engine id and a transaction id (ADR 067) | PS: `CommitOutcomeUnknownError` |
| T6 | The driver logs on its own | logs | The driver writes nothing to the console or the streams. A later diagnostic channel follows ADR 068 decision 3 | PS: console and stream capture, over the paths it drives |
| T7 | A value becomes SQL, or bytes nobody encoded reach the wire | caller input | No client-side interpolation (ADR 035, 052); encoder safety (ADR 059) | ADR 035: the MySQL skeleton refuses parameters. ADR 059: codec tests of P2-T07; the skeleton encoders are not fuzzed |
| T8 | A network attacker reads or changes traffic, or takes the password | network | TLS `verify-full` by default, no downgrade (ADR 068 decision 4) | Not tested: no TLS code |
| T9 | A server or attacker asks for a weaker authentication method than configured | network, malicious server | An authentication allowlist: with a password set, a login that skips or weakens authentication fails | Not built. The skeletons refuse every method but trust (PostgreSQL) and the empty password (MySQL family). **Gap G5** |
| T10 | A server sends a frame that exhausts memory or breaks the parser | malicious server | A bad frame is `protocol-violation` and the connection is discarded; a bound on message size | PS: broken bytes (PostgreSQL). **Gap G4**: no bound |
| T11 | Server-chosen strings (SQLSTATE, server version, column names) carry text into errors or `serverInfo` | malicious server | They are identifiers of the protocol; a mapper passes a code through only when it has the code's form | Not tested. **Gap G3** |
| T12 | A late cancel interrupts another statement, or another tenant's | pooler, other tenants | Cancel fence (ADR 065); no server cancel where the fence was not shown | F, FS-19, FS-24; [proxy and pooler risks](#proxy-and-pooler-risks) |
| T13 | Session state crosses tenants | other tenants | Refusals and release rules of ADR 064 | `bun test tools/gen-session` (data only); see below |
| T14 | A second connection (cancel, probe) is weaker than the first | network | The same TLS policy, verification name and authentication rules on every connection | Not built. Today they reuse the transport factory and endpoint, with no TLS |
| T15 | The token of a service reaches an output, through a URL, a server's error or a binding's | logs, malicious server | The token is sealed as a password is. A URL with user, password, query or fragment is refused without quoting it. A service error holds the engine id, an upper-case code token and the class | PS: the service and libsql tests [V EV-0219] |
| T16 | A redirect carries the token to another host or to plaintext | network, malicious server | Hrana over HTTP does not follow redirects | PS: the redirect test |
| T17 | A service connection is made in plaintext | network | `http` and `ws` need `tls: "disable"`; `https` and `wss` use the runtime's verification | PS: the refusal. TLS to a real service: not tested |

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
| Supavisor in transaction mode: a `SET` reaches another client [V EV-0133] | P2-T13 | `SET` and `RESET` refused on `pool.query`; behind a declared or announced transaction pooler also on held connections, and no `DISCARD ALL` on release (ADR 064) | The held-connection refusal is not built. `set_config(..., false)` and functions pass the guard |
| Supavisor closes the cancel socket before the cancel arrived [V EV-0033] | FS-19 | `cancel` is `server-timeout-only`; the caller is detached | The server keeps running the statement until its own timeout |
| ProxySQL answers `KILL QUERY` early, and the late kill hits another client [V EV-0122] | FS-24 | `cancel` is `server-timeout-only` when the login shows ProxySQL or any proxy (greeting 5.5.30, or a connection id that differs) | A proxy that keeps both ids equal and hides its version is treated as direct |
| ProxySQL with a shared backend: one client's `SET` disturbs another [V EV-0074] | FS-18 | `SET` and `USE` refused on `pool.query`; behind ProxySQL a release only ends the transaction | As above |
| An undeclared, unannounced transaction pooler | ADR 058, ADR 064 | None: it looks direct | `DISCARD ALL` and a server cancel can reach a shared backend. Declare the pooler in `endpointProfile` |

A declaration and the login can only restrict a capability, never widen it (ADR 051).

## Known gaps

| Id | Gap | Fix proposed |
| --- | --- | --- |
| G3 | SQLSTATE, `server_version` and names from the server are passed on unchecked | Check the form of codes and bound the length of the rest |
| G4 | PostgreSQL accepts any message length and buffers until it arrives | A maximum message size |
| G5 | A PostgreSQL server that asks for nothing is accepted even with a password configured | The authentication allowlist, with the authentication task |

G1 (a library's message copied into an error), G2 (the password reachable by inspection) and G6 (values in flight reachable by inspection) are closed: ADR 068 decisions 7 to 9 [V EV-0164, EV-0165].

## Not covered

The compiler and adapters, what a service or its binding does with what it is sent, the host that runs the application, dependencies of the toolchain, and a database server's own access control.
