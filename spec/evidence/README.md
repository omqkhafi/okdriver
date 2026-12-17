# Evidence Registry

One record per claim that a decision depends on (ADR 038, ADR 055). A document that states such a claim tags it `[V]` and cites the record. The registry covers decision-bearing claims only, so that it stays a tool and not a filing burden.

| Path | What it is |
| --- | --- |
| `evidence.schema.json` | The format of a record, as a JSON Schema in the subset that `tools/schema/validate.ts` checks. |
| `EV-NNNN.json` | One record. The file name is the id. |

## Tags

| Tag | Meaning | Needs a record |
| --- | --- | --- |
| `[V]` | Verified: a source or a check stands behind the claim. | Yes. |
| `[A]` | Assumption. | No. |
| `[E]` | Expected: believed from a source not yet tested. | No. |

## Citation form

A `[V]` is written with the id of its record, once, in this form:

- `[V EV-0007]`
- `[V EV-0007, EV-0012]` when two records stand behind one claim: a comma and one space.

Anything else that starts a tag fails the check: a bare `[V]`, `[V EV-7]`, `[V: EV-0007]`. Text inside backticks or a code fence is not a tag, so a document can talk about the form, as this one does. `[A]` and `[E]` are not checked.

## A record

| Field | Meaning |
| --- | --- |
| `format`, `id` | `okdriver-evidence/1`, and `EV-` with four digits. An id is never reused and never renumbered. |
| `claim` | The claim, in one sentence. |
| `subject` | The product, document or thing the claim is about. |
| `observed` | `version`: the version of the subject the claim is about. `date`: the day the claim was observed to hold. Each only when known. |
| `source` | `text`: the source as its author named it. `url` and `repo_path` are optional; a `repo_path` is a tracked file that already states a result about the claim, such as a study README. |
| `how_checked` | What was done to confirm the claim. For a `stated` record: that nothing was. |
| `status` | `verified`, `disputed` or `stated`; see below. |
| `dispute` | Why the record is disputed. Present exactly when the status is `disputed`. |
| `reverify` | `triggers`: `product-major-release` (the record names the `product`) and `citing-adr-reopened`. |

There is no `cited_by` field. Who cites a record is derived by scanning the documents and the feature records (ADR 055), so it cannot disagree with them.

## Status

| Status | Meaning | Rules |
| --- | --- | --- |
| `verified` | Confirmed on `observed.date` by the check in `how_checked`. | Needs `observed.date`. |
| `stated` | A document asserted it and nothing has re-checked it in this repository. The honest default for a claim copied into an ADR. | Has no `observed.date`: nobody observed it here. |
| `disputed` | It can no longer be confirmed, or something contradicts it. | Needs `dispute`. An ADR that cites a disputed record fails the check. |

A `stated` record may link a study through `source.repo_path` where the study already states a result. That link does not make the record `verified`.

## Re-verification

A record is checked again when the product it describes ships a new major version, and whenever an ADR that cites it is reopened. A claim that can no longer be confirmed becomes `disputed`, and the ADRs that cite it are flagged. The check cannot know that a product shipped a major version: `reverify` is data for the reviewer, and the person who sees the release or reopens the ADR re-checks the record.

A `disputed` record cited by an ADR fails `bun test` and names the ADRs. An accepted ADR is reopened only by a new ADR, so the failure is a stop sign: it is not an instruction to edit the ADR.

## Where it is checked

`bun test tools` (`tools/evidence/check.ts`, described in `tools/README.md`) checks every record, every `[V]` in the tracked Markdown documents outside `research/` and `.claude/`, and the `evidence` ids of the feature records. A record that nothing cites is reported and does not fail. `research/` quotes roadmap claims as the things a study tests, so a `[V]` there is a quotation and not a claim of this repository.

## Adding a record

1. Take the next id, `EV-NNNN`, and write `spec/evidence/EV-NNNN.json`.
2. Cite it after the claim: `[V EV-NNNN]`, or list it in the `evidence` field of the feature record that depends on it.
3. Run `bun test tools`.

Do not edit an accepted ADR to cite a new record: a new ADR cites it.
