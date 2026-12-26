# 080. Golden traces: what every server says is in the repository, and a change on the wire is a diff

## Status

Accepted (planner, under the owner's delegation)

Spec area: Driver Contract. It adds no behaviour to the driver.

## Context

The engine tasks need to know what a real server says, series by series, without starting every server.
A change that adds a round trip to every query should show in its PR. The wire recorder (ADR 079) gives
the text of a conversation; this decision is about the recordings.

## Decision

1. **`traces/<engine>/<series>/<scenario>.trace`**, for every server target of
   `tools/matrix/targets.json`, which is the only list of servers. The scenarios are in
   `tools/traces/list.ts`, and so is the reason for each scenario a series lacks. A missing trace with no
   stated reason, or a trace with no scenario, fails.
2. **Two kinds.**
   - *Reference traces*, on every server target: the pinned drivers of `conformance/` talk to the server
     through the fault proxy. They are the truth about the server and change only with an image, that
     lockfile, a scenario or a rule of the recorder.
   - *Traces of our driver* (`okdriver-*`), only on the three servers of the CI job `contract`. They
     change with the driver, and then their diff is the point. On every server, each engine PR would have
     to start them all.
3. **A person changes a trace.** `bun tools/traces/main.ts capture` writes, `check` compares with
   `compare` and names the target, the scenario and the first difference. No job writes a trace. The diff
   is reviewed like code.
4. **Where each is checked.**
   - Always, with no server (`tools/traces/traces.test.ts`): every server target has its traces, each
     header names a version of its series, every file parses and fits the schema, holds no `lost` line,
     and no password of the setup as text, hex or base64.
   - On a pull request, in `contract`: the traces of its three servers, when the change reaches the
     driver, the recorder, the scenarios or their trace folders (ADR 078, `tools/ci-plan/rules.ts`).
   - Nightly and before a release: every server target of the matrix, as part of its contract files. A
     difference on a `supported` server fails the run.
5. **Fixed input, and nothing is retried or loosened.** No clock, no random value, no order of two
   connections, and no value the server makes up is selected. A scenario that cannot be made steady is
   dropped. What differed between two captures was fixed where it came from:
   - The fault proxy reads a client chunk and forwards it after a fixed delay (`holdClientMs`), so which
     of two pipelined writes it reads first no longer depends on scheduling.
   - A reference trace has no `w`, the chunks the proxy happened to read, which `compare` ignores anyway.
     A trace of our driver keeps it: there the recorder sees the writes.
   - The recorder writes a connection id that a client reads back (`pseudo_thread_id`) or names in
     `KILL` as its placeholder. Before, the number stayed in the trace.
   - The recorder writes the tracked system variables of a MySQL OK packet by name, since MariaDB 10.11
     sends them in an order of its own at each start [V EV-0303].
6. **Server setup.** The logins need users and, on MariaDB, `caching_sha2_password` with RSA keys, which
   the server makes only when it starts [V EV-0304]: `tools/matrix/servers.ts` and `ci.yml` load the
   plugin and start the server again.
7. **One trace has no version.** PostgreSQL refuses the login of `error-startup` before it states one:
   its header says `unknown`, and its series is its folder.

## Consequences

- Two captures of every scenario on every server target, on fresh containers, were equal as text, and a
  check after them found no difference [V EV-0300]. The traces of our driver are the same on Node
  [V EV-0301].
- One more round trip per query, a text result for a binary one, a trace in another series' folder and a
  deleted trace are each reported, with scenario and place [V EV-0302].
- The count of messages, bytes, writes and round trips of each scenario of our driver is the baseline of
  the next stage [V EV-0305].
- A new server series needs its traces in the PR that adds its target; a new image digest may need them
  again.
- A trace shows only what a rule of the recorder keeps (ADR 079, "What a recording cannot show"), and
  only what a pinned driver does.
- Not traced: PAM and unix socket logins, which need an account of the operating system or a local
  socket. The reference reset of a MySQL connection uses the MariaDB connector, since mysql2 has none.

## Basis

ADR 042, 054, 068, 073, 078, 079; the P3-T05 task brief.
