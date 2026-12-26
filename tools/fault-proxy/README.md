# Fault proxy

A TCP proxy for tests. It breaks one connection at a chosen place in its byte stream, against any server
or pooler. No dependency. Runs on Bun and Node.

| File | What it is |
| --- | --- |
| `proxy.ts` | `startProxy({ target, protocol?, plan?, record?, onMessage?, holdClientMs? })`. `drained()` resolves when every connection has closed. |
| `plan.ts` | A plan as plain data, and `planFromSeed(seed, shape)`. The plan's types and the generator are the simulator's (`src/verify/sim/plan.ts`). |
| `main.ts` | By hand: `bun tools/fault-proxy/main.ts --to 127.0.0.1:5432 --protocol postgres --plan '<json>'`. |

## A plan

```json
{"connection": 0, "direction": "down", "at": {"message": 12, "offset": "middle"}, "fault": {"kind": "reset"}}
```

- `connection`: counted from 0 in the order the proxy accepts them. `direction`: `up` is client to server.
- `at`: `{"bytes": n}` or `{"message": k, "offset": n | "middle" | "last"}`. Offset 0 is the boundary before
  message `k`; `k` equal to the number of messages is the boundary after the last. A position is never a time
  or a socket chunk.
- `fault`: `delay` (`ms`), `fragment` (`size`), `silence`, `close` (FIN), `reset` (RST). All but the first two
  break the connection; close and reset do so on both sides.

Where a message ends is read by `src/verify/recorder/framing.ts`, the wire recorder's own reader, never the one of
`src/engines`. `record` hands what passes to the recorder (ADR 079); see `tools/wire-trace`. `holdClientMs` records
each client chunk when it is read and forwards it that much later, so that two recordings of one conversation
have the same order of lines (ADR 080).

A plan by message needs `protocol` and a plaintext stream. A plan by bytes needs neither. What the proxy
prints and keeps: message types, lengths and byte counts, never payload.

## The fault runs

`tests/contract/fault-script.ts` holds one short conversation per engine and the judge of what came of it:
every call settles, the reported outcome agrees with what a second client reads from the database, no result
is another call's or half of one, a broken connection is not used again, the pool answers afterwards,
nothing is unhandled, and delay and fragment change nothing.

```sh
bun test tests/contract/fault-proxy                                # the fixed set, planted faults, findings
bun tests/contract/fault-run.ts sweep postgres --jobs 4            # every message, both directions, every kind
bun tests/contract/fault-run.ts random mysql --seed 7 --count 200  # plans drawn from seeds 7 to 206
bun tests/contract/fault-run.ts replay mysql --seed 7              # one of them again
```

The variables are those of the contract tests. A seed and the number of messages of a run without a fault
give the plan, so a seed means the same plan as long as the script and the server send the same messages; a
finding also prints the plan itself, which `replay ... --plan '<json>'` takes. The same plan delivers the same
messages before the fault. A server-chosen number written as text can change a length by a byte when it gains
a digit: MySQL and MariaDB's connection id, PostgreSQL's transaction id. `stableCounters` moves a server past
such an edge before runs are compared.
