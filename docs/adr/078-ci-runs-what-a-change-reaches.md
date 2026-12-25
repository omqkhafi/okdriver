# 078. CI runs what a change reaches; everything runs nightly and before a release

## Status

Accepted (planner, under the owner's delegation)

It amends what ADR 043, ADR 054 (decision 7), ADR 071, ADR 072 (decision 10), ADR 077 and the context
of ADR 073 say about which checks run on a pull request. It changes no gate's threshold and nothing the
driver does. Spec area: none yet.

## Context

`ci.yml` had no selection. A change to one document started the same jobs as a change in the shared
core: the runtime smoke tests, `workerd`, the pack check, the eight allocation jobs, the contract on
four servers, the security run and the whole `bun test`. The push to `main` then ran all of it again.
`release.yml` ran only typecheck and `bun test`: no server, no allocation gate and no Node.

The owner's rule: checks are targeted at what a change affects. The full run is for a convincing reason
or before a release.

## Decision

1. **A pull request runs what its changed files reach**, test files included. The job `changes` runs
   `tools/ci-plan/plan.ts` with git and Bun only (no install, no API, no token), diffs the merge commit
   against its first parent and writes the summary: every changed file, the rule it matched, what runs,
   and what does not and why. The plan is the union over the changed files.
2. **Facts before lists.** What loads what comes from the import graph. What is read from disk or
   started as a process is declared in `tools/ci-plan/rules.ts`. `plan.test.ts` fails when a file that a
   test loads reads the disk and has no line there, and when a tracked file matches no rule.
3. **A path that no rule knows runs everything** and the summary says so.
4. **Servers follow the engines.** A file under `src/` reaches the engines whose entry loads it. A suite
   starts the servers that are both named in it and reached. A shared file reaches every engine that
   imports it.
5. **Allocation cells** run when the measured path, the gate's code or its pinned runtime changes. The
   cell jobs are listed once, in `tools/ci-plan/alloc-jobs.json`.
6. **Dependencies and `ci.yml` are compared by content.** A changed package runs what imports it. A
   changed job runs that job. Another top level key, or the job `changes`, runs everything.
7. **A push to `main` is light**: the three typechecks and the tests under `tools/`, `tests/architecture`
   and `spec/`, which two merged pull requests can break together. No server.
8. **A full run** is the nightly schedule, a run by hand with a required reason, or a release. A tag needs
   a full run of `ci.yml` that passed on the same commit: `release.yml` reuses one or runs one. A dry run
   stages nothing and needs none.
9. **Required names always report.** `checks`, `node 22`, `node 24`, `node 26`, `bun latest`, `workerd`
   and `pack` have no job-level condition on the plan, only step-level ones. Each runs with `always()`
   and fails when `changes` did not succeed, because a skipped required check counts as passed. A matrix
   job skipped at job level would report its unexpanded name and leave the required name pending.
10. **`alloc-gate` and `contract` are final jobs.** They pass when every planned part passed or nothing
    was planned, and fail on a failed or cancelled part, or a failed `changes`.
11. **A missing planned server still fails.** `OKDRIVER_REQUIRE_SERVERS=1` stays. A partial run names the
    variables of the servers it did not start in `OKDRIVER_NOT_PLANNED`, and only their suites may skip.
    The summary names them.
12. **A red nightly run lists the pull requests merged** since the last full run that passed.
13. **Bun canary** runs in full runs only. It was informative already.

## Consequences

A pull request waits for less. These risks are accepted, each with the run that catches it:

| Risk | Caught by |
| --- | --- |
| Two pull requests pass alone and break together, outside what the push to `main` runs | The nightly run |
| The planner misses an edge: a computed path, or a declared read that was not declared | The nightly run; the guards of decision 2 narrow it |
| A new release of Bun "latest" or canary, or a change of the runner image, breaks a runtime | The nightly run |
| A change breaks a check whose inputs it does not touch, such as a timing-dependent test | The nightly run |
| A server suite is reached through a path the engine rule does not see, such as a server name built at run time | The nightly run, which starts every server |

What a nightly run misses, a release does not get past: it needs a full run on its own commit.

- The fault sweep (`fault.yml`) and the version and pooler matrix (`matrix.yml`) are nightly, as before.
  A release does not wait for them.
- A full run that is reused may be days old in its external inputs, though not in the commit.
- The graph is by file. A change to one export of a shared module counts as a change to all of it.
- Adding a test that reads a file, or a new kind of path, needs a line in `rules.ts`.

## Evidence

`bun tools/ci-plan/replay.ts` compares the old selection with the new one over merged pull requests, from
git alone. `bun test tools/ci-plan` holds the fixtures, the guards, the verdicts of the final jobs and
the case of pull request #94, whose `src/` files alone must reach `tests/security` and the MySQL and
MariaDB contract.
