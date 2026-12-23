# TLS policy, multi-host and `target_session_attrs`

Design only (ADR 068). No TLS or multi-host code exists. Statements about what a server or another client does are [E]: taken from documentation, not run here.

## Modes

One option, `tls`, with the same meaning on every engine that has a network.

| Mode | Encrypted | Chain checked | Name checked | Use |
| --- | --- | --- | --- | --- |
| `verify-full` (default) | yes | yes | yes | Everything |
| `verify-ca` | yes | yes | no | A certificate that does not carry the name dialled, with a private CA |
| `require` | yes | no | no | Stops a passive reader only. An active attacker passes |
| `disable` | no | no | no | A network the caller trusts |

Rules:

1. A weaker mode is used only when the caller writes it. No host name, address (loopback included), URL form or environment lowers it.
2. There is no `prefer` and no `allow`. A URL that carries them is refused, not mapped.
3. **No downgrade.** A server that does not offer TLS, a failed handshake and a failed check are all `tls-failed` (class `tls`, not retried). The driver never reconnects with less.
4. Nothing secret is sent before the handshake and the check have finished.
5. Trust roots are the runtime's, or the caller's `ca`, which replaces them. Client certificates are `cert` and `key`.
6. **SNI** carries the host name dialled, and is not sent for an IP address. `verify-full` checks that name, or the address against the certificate's IP entries. A `servername` option overrides both, for a tunnel.
7. Every connection follows the same mode and name: pool connections, cancel, the in-flight probe, the commit lookup and a later `LISTEN` connection.
8. A runtime that cannot do a mode refuses it (`unsupported-capability`). It does not do a weaker one.

## Per engine

| | PostgreSQL | MySQL | MariaDB | SQLite |
| --- | --- | --- | --- | --- |
| How TLS starts | `SSLRequest`, answered `S` or `N`; or direct TLS with ALPN `postgresql` (17 and later) | Greeting in cleartext, then an SSL request packet when the server offers `CLIENT_SSL` | As MySQL | No network: the option does not exist |
| Refused | `N`; bytes already buffered behind `S`; the text of an error sent before TLS is not shown | A greeting without `CLIENT_SSL` | As MySQL | |
| After the handshake | Channel binding (`SCRAM-SHA-256-PLUS`), required on request | Nothing from the cleartext greeting is trusted for a decision. No RSA public key is fetched from the server for password exchange | As MySQL | |
| Common failure under `verify-full` | | A server-generated self-signed certificate: give its CA, or name a weaker mode | As MySQL. MariaDB's password-based certificate check is not adopted without its own ADR | |

A Unix socket has no TLS; the option is refused there rather than ignored. A service target (D1, Turso, Durable Objects) uses HTTPS or a binding of the platform, and the driver offers no weaker mode. libSQL server (ADR 071) is reached over `https` or `wss` with the runtime's verification; an `http` or `ws` URL is refused unless the caller also writes `tls: "disable"`. The other modes are not built.

## Multi-host (P6-T06 builds it)

- A list of `host:port` pairs, each verified against its own name.
- Order as given; random order only on opt-in.
- One deadline for the whole attempt and one bound per host.
- The next host is tried after a network failure, a timeout or a server that refuses connections. It is **not** tried after a TLS failure or an authentication failure: both stop, so that a bad peer is reported and not stepped over, and a password is not offered down the list.
- When all fail, the error is `connect-failed` with `attempts` (host, port, cause) as ADR 061 states, under the same output rules as any error. An empty list is refused.
- A cancel dials the address its session is connected to, and verifies the session's name. Dialling the name again can reach another server.

## `target_session_attrs` (P6-T06)

| Value | Accepts a server that |
| --- | --- |
| `any` (default) | logs the driver in |
| `read-write` | does not default transactions to read-only |
| `read-only` | does |
| `primary` | is not in recovery or `read_only` |
| `standby` | is |
| `prefer-standby` | is a standby, or any server after a full pass found none |

- The role comes from what the server states (PostgreSQL `in_hot_standby` and `default_transaction_read_only`; MySQL and MariaDB `@@read_only`), asked on the connection itself, never from the host name.
- A role is true when it was read. A failover changes it, so a connection is checked at connect and a later read-only error is classified as ADR 061's replica conditions.
- Behind a pooler the answer describes one backend, not the endpoint: any value but `any` is refused there.
- `prefer-standby` is the only fallback, it is in the caller's words, and it never changes the TLS mode.
