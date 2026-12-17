# 055. Evidence Registry: one JSON record per decision-bearing claim, a `[V EV-NNNN]` citation, and a check under `bun test`

## Status

Accepted

Written in P2-T12. It fills in ADR 038 ("Evidence Registry for decision-bearing claims, with re-verification triggers"): ADR 038 settled that the registry exists, this ADR decides its format, its citation form and its check. It records no new research. Every first record states what an ADR already said and claims no re-verification.

## Context

The roadmap's old evidence index listed the pages that the research rounds opened. It becomes a registry with one record per claim that a decision depends on. A `[V]` tag in any document must cite a record. Records are re-verified when the product they describe ships a new major version, and whenever an ADR that cites them is reopened. A record that can no longer be confirmed becomes `disputed`, and the ADRs that cite it are flagged. `[A]` (assumption) and `[E]` (expected) need no record. Constitution principle 1 asks for independent evidence behind a correctness claim, and principle 10 for evidence behind a critical decision. Feature records (ADR 054) already have an `evidence` field that "lists Evidence Registry ids and test-report links", and nothing made those ids real.

Seven accepted ADRs carry a bare `[V]` in their Basis: 007, 013, 018, 019, 025, 026 and 027. An accepted ADR is changed only by a new ADR, and the roadmap itself is not in this repository.

ADR 053 and ADR 054 set the conventions: plain JSON data described by a schema in the subset of `tools/schema/validate.ts`, rules a schema cannot say in a small checker next to it, every check under `bun test` in the existing `checks` job.

## Decision

1. **A record is a JSON file.** `spec/evidence/EV-NNNN.json`, described by `spec/evidence/evidence.schema.json` (`format` is `okdriver-evidence/1`). The id is `EV-` and four digits, is never reused and never renumbered, and is the file name (`path-mismatch` otherwise). Records are parsed with the strict parser of ADR 054, so a duplicate key fails. The fields are `id`, `claim` (one sentence), `subject`, `observed` (`version` and `date`, each only when known), `source` (`text`, optional `url`, optional `repo_path`), `how_checked`, `status`, `dispute` and `reverify`. An unknown field fails. No keyword was added to `tools/schema/`.
2. **Three statuses.** `verified`: confirmed on `observed.date` by the check in `how_checked` (the date is required). `disputed`: it can no longer be confirmed or something contradicts it, and `dispute` says what (required, and only here). `stated`: a document asserted the claim and nothing has re-checked it in this repository. A `stated` record has no `observed.date`, because nobody observed it here. A `source.repo_path` may link a tracked file, such as a study README, that already states a result about the claim; it must be a tracked file, and it does not change the status.
3. **Re-verification is data.** `reverify.triggers` lists `product-major-release` (with `reverify.product`) and `citing-adr-reopened`. The check cannot know that a product shipped a major version, so it enforces only that the data is consistent. The person who sees the release, or reopens the ADR, re-checks the record. Where the ADR names no product, the record has no major-release trigger.
4. **Citation form.** A `[V]` cites its records in the form `[V EV-0007]`, or `[V EV-0007, EV-0012]` for several. The record id goes after the `[V`, inside the brackets, once per claim. A bare `[V]`, a malformed id and any other text after `[V` fail. `[A]` and `[E]` are not checked. Text inside backticks and fenced code blocks is not a tag, so a document can describe the form.
5. **"Cited by" is derived, not stored.** A stored list would be a second copy that has to agree with the documents, and the scan that checks the citations already finds every one. The check builds the map from record id to citing paths on each run, from documents and from feature records. A `cited_by` field fails as an unknown field.
6. **Scope.** The check reads every tracked Markdown file except `research/**` and `.claude/**`. `research/` quotes roadmap claims as the things a study tests (the FS-02 README on ADR 013, the FS-04 and FS-06 ledgers and `claims.json`): there a `[V]` is a quotation and not a claim made here. `.claude/` holds pinned third-party skills. The rule is one path prefix each, kept in `inScope` in `tools/evidence/check.ts`. The FS-02 README sentence on the basis of ADR 013 is linked from record EV-0002 through `source.repo_path`. Feature records are JSON and are checked by their `evidence` field, not by tag.
7. **The check.** `tools/evidence/check.ts`, run by `bun test` (no new job, no new required-check name):
   - every record validates, has a unique id and the right file name, and follows the rules between fields (`dispute-missing`, `dispute-on-non-disputed`, `stated-with-observed-date`, `verified-without-observed-date`, `reverify-product-missing`, `reverify-product-unused`, `source-path-missing`);
   - every `[V]` in scope cites an existing record (`uncited-claim`, `malformed-citation`, `unknown-record`);
   - a `disputed` record cited by an ADR fails and names the ADRs (`disputed-cited-by-adr`). An ADR is reopened only by a new ADR, so the message is a stop sign and says each named ADR needs a new ADR that reopens it. It does not tell anyone to edit it. A `disputed` record cited only by other documents passes;
   - every entry of a feature record's `evidence` that starts with `EV-` is a well-formed id of an existing record (`malformed-evidence-id`, `unknown-evidence-id`). Other entries are test-report links and are not read;
   - a valid record that no document and no feature record cites is reported by the check (`uncited` in its result) and printed by the test as a warning. It does not fail: the roadmap's own `[V]` tags are outside this repository, and the records for them will exist before anything here cites them.
8. **Which claims get a record.** A claim that a decision depends on. A claim that is only context does not, and the tags `[A]` and `[E]` never do. This keeps the registry from becoming a filing burden.
9. **The first records.** EV-0001 to EV-0007 are one per `[V]` in the ADRs, in ADR order (007, 013, 018, 019, 025, 026, 027). All are `stated`. Each ADR changes in one place only: the id is added after its `[V`. No ADR's decision text changes. EV-0002 links the FS-02 README, which states that the basis of ADR 013 holds. EV-0003 links the FS-05 README, which states that one search round did not find the field report ADR 018 cites; that result neither confirms nor refutes the claim, and the record says so.

## Consequences

- A `[V]` can no longer be written without a record, in an ADR or any tracked document outside `research/`. The cost is one small JSON file per claim.
- Seven ADRs now point at records that say plainly that the claim was stated and not re-checked here. Nothing in the repository says these claims are verified, and the registry makes that visible where before the tag implied it.
- Half of the roadmap's acceptance ("Every `[V]` claim in this roadmap and in the ADRs cites a record") cannot be checked here: the roadmap is not in the repository. The ADR half is checked. Importing the roadmap's tags is a follow-up: one record per roadmap `[V]`, cited from wherever the roadmap text is kept.
- `research/` is not covered. A study that turns a quoted claim into a result can cite it through a record's `source.repo_path`, but nothing forces it to.
- A feature record whose `status` is `done` may cite a `disputed` record in its `evidence` and pass; only an ADR citing one fails. Whether that should also fail is left open.
- The check cannot tell whether a `verified` record was really verified. It checks that the record says when and how; review checks that it is true.
- A mention of a tag in running text outside code fails the check. Writing about the form goes in backticks.

## Evidence

- `bun test tools` runs: the schema passes `checkSchema`; every record validates; every `[V]` in scope cites an existing record; and planted failures fail with a named reason: a `[V]` without a citation (`uncited-claim`), a citation to a missing id (`unknown-record`), a malformed citation, a duplicate id (`duplicate-id`), a `disputed` record cited by an ADR (`disputed-cited-by-adr`, naming the ADRs), an unknown field (`unknown-property`), a feature record citing a missing evidence id (`unknown-evidence-id`), and each rule between fields.
- Tests show what counts as a tag: code spans and fences are masked, `[V1]` and `[Value]` are not tags, a `[V](link)` is not a tag, and the line number is reported.
- This is evidence that the check does what it says. It is not evidence that any claim in a record is true: all seven records are `stated`.

## Basis

Roadmap row P2-T12 and the roadmap text on the Evidence Registry and the claim tags; ADR 038, 053, 054; constitution principles 1, 10 and 13.
