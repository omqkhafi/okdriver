# 059. Encoder safety: no byte that an encoder did not write reaches the wire

## Status
Accepted

## Context
MariaDB Connector/Node.js exposed uninitialized Node.js heap memory in database values (CVE-2026-107383) [V EV-0023]. Its GeoJSON Polygon and MultiPolygon binary encoders sized a `Buffer.allocUnsafe()` allocation from each ring's numeric length before they checked that the ring was an array. A ring that was not an array reserved bytes that no loop wrote, and the whole buffer was sent. The advisory names other users' content, session material, database credentials and TLS keys as data that can be stored this way, and so reach backups and replicas. The fixed versions are 3.2.5, 3.3.4, 3.4.7 and 3.5.4.

OKDriver has no codec code yet. The rule is set before the first one is written.

## Decision
1. **Buffers.** Every encoder writes into size-exact or zero-filled buffers. No buffer reuse may expose stale bytes. Size-exact means that the encoder writes every byte of the buffer before any of it is sent: a size computed from the caller's input is not enough.
2. **Lengths.** A length prefix is computed from the bytes written, never from capacity.
3. **Pooled buffers.** A pooled or reused write buffer is cleared, or bounded by a written-length cursor.
4. **Errors.** Out-of-range or invalid input is a typed error before any byte is sent.
5. **Tests.** Every codec gets a fuzz or property test: random and edge inputs, a round trip against an independent reference, and a check that no byte beyond the written length reaches the wire.
6. **When.** The tests land with the first codec code (P2-T07, P7). The type contract of P2-T07 cites this ADR.

## Consequences
- A codec cannot land without its test.
- An encoder that cannot know its size before writing uses a zero-filled or cursor-bounded buffer.
- Zero-filling and clearing have a cost. No figure is claimed for it.

## Evidence
- The CVE record: <https://cveawg.mitre.org/api/cve/CVE-2026-107383> [V EV-0023].
- The advisory: <https://github.com/mariadb-corporation/mariadb-connector-nodejs/security/advisories/GHSA-48qf-xh34-q73r>.
- Not verified: the connector was not run and the bug was not reproduced here.

## Basis
The owner's task brief, which names the backlog item WR-01. No row with that id is in `spec/needs/` at commit `c9eb8d6`. Constitution principles 1 and 6; AGENTS.md (no mocks of the thing under test).
