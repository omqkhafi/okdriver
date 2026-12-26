# Golden traces

What the real servers say, one recording per scenario, in the trace format of the wire recorder
(`spec/wire-trace.schema.json`, ADR 079). Who may change one and where each is checked: ADR 080.

`<engine>/<series>/<scenario>.trace`, for every server target of `tools/matrix/targets.json`. The
scenarios, and the reason for each one a series lacks, are in `tools/traces/list.ts`.

| Scenarios | Recorded from | Servers | Changes when |
| --- | --- | --- | --- |
| all but `okdriver-*` | the pinned drivers of `conformance/` | every server target | an image in `targets.json`, `conformance/bun.lock` or a scenario changes |
| `okdriver-*` | our driver | the three servers of the CI job `contract` | the driver changes |

All data is made up and recorded with `values` on. Users and passwords are set up on connections that are
not recorded.

## Capture and check

Needs Docker and bun.

```sh
(cd conformance && bun install --frozen-lockfile)
bun tools/traces/main.ts check postgres-16           # records again, compares, writes nothing
bun tools/traces/main.ts capture all --jobs 4        # records again and writes traces/
bun tools/traces/main.ts count                       # what each scenario of our driver costs
```

A target is an id of `bun tools/matrix/run.ts --list` that names a server. Behind a registry limit,
`mirror.gcr.io/library/<image>` has the same digests.

## When to capture again

When you meant to change what is on the wire: the driver, a scenario, a rule of the recorder, a pinned
driver or a server image. Then read the diff line by line and put it in the same PR. A check that fails
for no such reason has found something: do not capture over it. No job writes a trace.
