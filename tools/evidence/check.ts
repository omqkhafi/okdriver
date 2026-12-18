// Checks the Evidence Registry (ADR 055): the shape of every record from the schema, the rules a
// schema cannot express, every `[V]` tag in the tracked documents, and the `evidence` ids of the
// feature records. A rule runs only on a record of the right shape. A pure function: the loader
// reads the files.
import { validate, type Issue, type Json, type Reason } from "../schema/validate.ts";

export type EvidenceReason =
  | Reason
  | "invalid-json"
  | "duplicate-key"
  | "duplicate-id"
  | "path-mismatch"
  | "dispute-missing"
  | "dispute-on-non-disputed"
  | "stated-with-observed-date"
  | "verified-without-observed-date"
  | "reverify-product-missing"
  | "reverify-product-unused"
  | "source-path-missing"
  | "uncited-claim"
  | "malformed-citation"
  | "unknown-record"
  | "disputed-cited-by-adr"
  | "malformed-evidence-id"
  | "unknown-evidence-id";

export type EvidenceIssue = Issue<EvidenceReason>;

export interface LoadedDocument {
  /** Repository-relative path, such as `docs/adr/013-postgresql-protocol-3-0-default-3-2-opt-in.md`. */
  path: string;
  text: string;
}
export interface LoadedEvidence {
  /** Repository-relative path, such as `spec/evidence/EV-0001.json`. */
  path: string;
  value: Json;
}
export interface EvidenceInput {
  schema: Json;
  records: LoadedEvidence[];
  /** The tracked Markdown documents in scope (see `inScope`). */
  documents: LoadedDocument[];
  /** The feature records, by path. Only their `evidence` list is read. */
  featureRecords: LoadedEvidence[];
  /** Every tracked file, for `source.repo_path`. */
  trackedFiles: ReadonlySet<string>;
}
export interface EvidenceResult {
  issues: EvidenceIssue[];
  /** Valid records that no document and no feature record cites. Reported, not a failure (ADR 055). */
  uncited: string[];
  /** For each record id, the paths of the documents and feature records that cite it. Derived, never stored. */
  citedBy: Map<string, string[]>;
}

export const EVIDENCE_DIR = "spec/evidence";
export const evidencePath = (id: string): string => `${EVIDENCE_DIR}/${id}.json`;
export const ADR_PATH = /^docs\/adr\/\d{3}-[^/]+\.md$/;

/**
 * A tracked Markdown file is in scope unless it is a study (`research/**` quotes roadmap claims as
 * the things a study tests) or an installed third-party skill (`.claude/**`, pinned and not ours).
 */
export const inScope = (path: string): boolean => path.endsWith(".md") && !path.startsWith("research/") && !path.startsWith(".claude/");

const ID = /^EV-\d{4}$/;
export const CITATION = /^\[V EV-\d{4}(, EV-\d{4})*\]$/;
/** A `[V` tag: `[V]`, or `[V` then a space or colon. `[V1]` and `[Value]` are not tags. */
const TAG = /\[V(?:\](?!\()|[ :][^\]\n]*\])/g;

type Obj = { [key: string]: Json };
const isObject = (v: Json | undefined): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Replace code with spaces, keeping every offset and line. A fenced block and an inline code span
 * are text about a tag, not a claim, so `` `[V]` `` in a rule's own description is not a tag.
 * A span ends on its line; a span left open is not code.
 */
export function maskCode(text: string): string {
  const blank = (s: string): string => s.replace(/[^\n]/g, " ");
  let fence: string | undefined;
  return text
    .split("\n")
    .map((line) => {
      const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      if (fence !== undefined) {
        if (marker !== undefined && marker[0] === fence[0] && marker.length >= fence.length && /^ {0,3}[`~]+\s*$/.test(line)) fence = undefined;
        return blank(line);
      }
      if (marker !== undefined) {
        fence = marker;
        return blank(line);
      }
      return line.replace(/(`+)(?!`)(.+?)(?<!`)\1(?!`)/g, (span) => blank(span));
    })
    .join("\n");
}

export interface Tag {
  /** The tag as written, such as `[V EV-0001]`. */
  text: string;
  line: number;
}

/** Every `[V` tag outside code, with its line number. */
export function findTags(text: string): Tag[] {
  const masked = maskCode(text);
  const tags: Tag[] = [];
  for (const match of masked.matchAll(TAG)) {
    const line = masked.slice(0, match.index).split("\n").length;
    tags.push({ text: match[0], line });
  }
  return tags;
}

function prefixed(file: string, issues: Issue[]): EvidenceIssue[] {
  return issues.map((issue) => ({ ...issue, path: `${file}#${issue.path}` }));
}

export function checkEvidence(input: EvidenceInput): EvidenceResult {
  const issues: EvidenceIssue[] = [];
  const add = (path: string, reason: EvidenceReason, message: string): void => {
    issues.push({ path, reason, message });
  };
  const citedBy = new Map<string, string[]>();
  const cite = (id: string, path: string): void => {
    const list = citedBy.get(id) ?? [];
    if (!list.includes(path)) list.push(path);
    citedBy.set(id, list);
  };

  // The records: shape, then the rules between fields.
  const byId = new Map<string, { path: string; status: string }>();
  // Every id a record claims, valid or not, so that one broken record does not make each citation of it fail too.
  const ids = new Set<string>();
  for (const record of input.records) {
    const shape = prefixed(record.path, validate(input.schema, record.value));
    issues.push(...shape);
    const value = record.value;
    const id = isObject(value) && typeof value.id === "string" ? value.id : undefined;
    if (id !== undefined) {
      const first = byId.get(id);
      if (first !== undefined) add(`${record.path}#/id`, "duplicate-id", `the id ${id} is already the id of ${first.path}`);
      else if (ids.has(id)) add(`${record.path}#/id`, "duplicate-id", `the id ${id} is already the id of another record`);
      ids.add(id);
      if (first === undefined && shape.length === 0) byId.set(id, { path: record.path, status: (value as Obj).status as string });
    }
    if (shape.length > 0) continue;
    const rec = value as Obj;
    const here = (pointer: string): string => `${record.path}#${pointer}`;
    if (record.path !== evidencePath(rec.id as string)) add(here("/id"), "path-mismatch", `the record ${rec.id as string} lives at ${evidencePath(rec.id as string)}`);

    const status = rec.status as string;
    const observed = rec.observed as Obj;
    if (status === "disputed" && rec.dispute === undefined) add(here("/dispute"), "dispute-missing", "a disputed record says why");
    if (status !== "disputed" && rec.dispute !== undefined) add(here("/dispute"), "dispute-on-non-disputed", `a record with status ${status} has no dispute text`);
    if (status === "stated" && observed.date !== undefined) add(here("/observed/date"), "stated-with-observed-date", "a stated record was not observed here, so it has no observed date");
    if (status === "verified" && observed.date === undefined) add(here("/observed/date"), "verified-without-observed-date", "a verified record says the day it was checked");
    const reverify = rec.reverify as Obj;
    const wantsProduct = (reverify.triggers as string[]).includes("product-major-release");
    if (wantsProduct && reverify.product === undefined) add(here("/reverify/product"), "reverify-product-missing", "the trigger product-major-release names the product");
    if (!wantsProduct && reverify.product !== undefined) add(here("/reverify/product"), "reverify-product-unused", "product is read only by the trigger product-major-release");
    const repoPath = (rec.source as Obj).repo_path;
    if (typeof repoPath === "string" && !input.trackedFiles.has(repoPath)) add(here("/source/repo_path"), "source-path-missing", `${repoPath} is not a tracked file`);
  }

  // The tags in the documents.
  const known = (id: string): boolean => ids.has(id);
  for (const doc of input.documents) {
    if (!inScope(doc.path)) continue;
    for (const tag of findTags(doc.text)) {
      const at = `${doc.path}#L${tag.line}`;
      if (tag.text === "[V]") {
        add(at, "uncited-claim", "a [V] claim cites a record: write [V EV-NNNN] (ADR 055)");
        continue;
      }
      if (!CITATION.test(tag.text)) {
        add(at, "malformed-citation", `${tag.text} is not a citation: the form is [V EV-NNNN], or [V EV-NNNN, EV-NNNN] for several`);
        continue;
      }
      const ids = tag.text.slice(3, -1).split(", ");
      for (const id of ids) {
        if (!known(id)) {
          add(at, "unknown-record", `${id} is not a record in ${EVIDENCE_DIR}/`);
          continue;
        }
        cite(id, doc.path);
      }
    }
  }
  // A disputed record is a stop sign for every ADR that cites it. An ADR is reopened only by a new
  // ADR, so the message names the ADRs and tells nobody to edit them.
  for (const [id, entry] of byId) {
    if (entry.status !== "disputed") continue;
    const adrs = (citedBy.get(id) ?? []).filter((path) => ADR_PATH.test(path)).sort();
    if (adrs.length > 0) {
      add(entry.path, "disputed-cited-by-adr", `${id} is disputed and cited by ${adrs.join(", ")}: each of these ADRs needs a new ADR that reopens it; do not edit them`);
    }
  }

  // The feature records.
  for (const feature of input.featureRecords) {
    const value = feature.value;
    if (!isObject(value) || !Array.isArray(value.evidence)) continue;
    value.evidence.forEach((entry, i) => {
      if (typeof entry !== "string" || !entry.startsWith("EV-")) return; // a test-report link
      const at = `${feature.path}#/evidence/${i}`;
      if (!ID.test(entry)) add(at, "malformed-evidence-id", `${JSON.stringify(entry)} looks like a registry id and is not EV- and four digits`);
      else if (!known(entry)) add(at, "unknown-evidence-id", `${entry} is not a record in ${EVIDENCE_DIR}/`);
      else cite(entry, feature.path);
    });
  }

  const uncited = [...ids].filter((id) => !citedBy.has(id)).sort();
  return { issues, uncited, citedBy };
}
