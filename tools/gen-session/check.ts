// Checks a session contract (ADR 063): the shape from spec/session-contract.schema.json first, then
// the rules a schema cannot express. The semantic rules run only on a document of the right shape.
import { validate, type Issue, type Json, type Reason } from "../schema/validate.ts";

export type SessionReason =
  | Reason
  | "path-mismatch"
  | "duplicate-id"
  | "unknown-variable"
  | "unknown-endpoint"
  | "connect-without-startup-role"
  | "pin-without-value"
  | "refuse-mismatch"
  | "pinned-value-refused"
  | "reset-without-startup-role"
  | "default-without-startup-role"
  | "encoding-type-mismatch"
  | "encoding-mismatch"
  | "missing-pooler-mode"
  | "direct-mismatch"
  | "effect-without-fact"
  | "fact-not-in-effect"
  | "sample-unsupported"
  | "missing-source";

type Aspect = "startup" | "report" | "handover";
const ASPECTS: readonly Aspect[] = ["startup", "report", "handover"];
const MODES = ["session", "transaction", "statement"] as const;
/** The poolers PostgreSQL contracts list in every mode, so that an unmeasured one is stated, not absent. */
const PG_POOLERS = ["pgbouncer", "supavisor", "pgdog", "odyssey"] as const;

type Effect = { variable: string; sources: string[] } & Partial<Record<Aspect, string>>;
type Fact = { variable: string } & Partial<Record<Aspect, string>>;
interface Variable {
  id: string;
  roles: string[];
  report: string;
  connect?: { action: string; value?: string };
  refuse?: { values?: string[] };
  decoding: string;
  resetTarget: string;
  sources: string[];
}
interface SessionDefault {
  key: string;
  variable: string;
  valueType: "string" | "identifier-list";
  encoding: "verbatim" | "quoted-identifier-list";
  examples: { input: string[]; encoded: string }[];
}
interface Contract {
  engine: string;
  variables: Variable[];
  sessionDefaults: SessionDefault[];
  serverInfo: { field: string; sources: string[] }[];
  liveness: { id: string; sources: string[] }[];
  endpoints: { id: string; pooler: string; mode: string; effects: Effect[]; sources?: string[] }[];
  releaseNeeds: { id: string; sources: string[] }[];
  samples: { id: string; endpoint: string; driver: string; value?: string; facts: Fact[]; sources: string[] }[];
}

/** The reference for `encoding`: it exists to check the examples in the data, not to be shipped. */
export function encodeExample(encoding: SessionDefault["encoding"], input: string[]): string | undefined {
  if (input.some((part) => part.includes("\0"))) return undefined;
  if (encoding === "verbatim") return input.length === 1 ? input[0] : undefined;
  return input.map((part) => `"${part.replaceAll('"', '""')}"`).join(", ");
}

export interface SessionInput {
  schema: Json;
  /** Repository-relative path of the document. */
  path: string;
  document: Json;
  /** Repository-relative paths that a `sources` entry may name. */
  trackedFiles: ReadonlySet<string>;
}

export const contractPath = (engine: string): string => `spec/${engine}/session-contract/contract.json`;

export function checkSessionContract({ schema, path, document, trackedFiles }: SessionInput): Issue<SessionReason>[] {
  const shape = validate(schema, document);
  if (shape.length > 0) return shape;
  const contract = document as unknown as Contract;
  const issues: Issue<SessionReason>[] = [];
  const add = (at: string, reason: SessionReason, message: string): void => {
    issues.push({ path: at, reason, message });
  };

  if (path !== contractPath(contract.engine)) add("/engine", "path-mismatch", `the ${contract.engine} contract lives at ${contractPath(contract.engine)}`);

  const unique = (at: string, ids: string[]): void => {
    ids.forEach((id, i) => {
      if (ids.indexOf(id) !== i) add(`${at}/${i}`, "duplicate-id", `${JSON.stringify(id)} is used twice`);
    });
  };
  unique("/variables", contract.variables.map((v) => v.id));
  unique("/sessionDefaults", contract.sessionDefaults.map((d) => d.key));
  unique("/serverInfo", contract.serverInfo.map((f) => f.field));
  unique("/liveness", contract.liveness.map((l) => l.id));
  unique("/endpoints", contract.endpoints.map((e) => e.id));
  unique("/releaseNeeds", contract.releaseNeeds.map((n) => n.id));
  unique("/samples", contract.samples.map((s) => s.id));

  const sources = (at: string, list: string[] | undefined): void => {
    list?.forEach((source, i) => {
      if (!trackedFiles.has(source)) add(`${at}/sources/${i}`, "missing-source", `${source} is not a tracked file`);
    });
  };

  const variables = new Map(contract.variables.map((v) => [v.id, v]));
  const defaulted = new Set(contract.sessionDefaults.map((d) => d.variable));
  contract.variables.forEach((v, i) => {
    const at = `/variables/${i}`;
    sources(at, v.sources);
    if (v.connect !== undefined) {
      if (!v.roles.includes("startup")) add(`${at}/connect`, "connect-without-startup-role", "a variable sent at connect has the role startup");
      if (v.connect.value === undefined) add(`${at}/connect`, "pin-without-value", "a connect action names the value");
      else if (v.refuse?.values?.includes(v.connect.value)) add(`${at}/connect/value`, "pinned-value-refused", `${v.connect.value} is also refused`);
    }
    if (v.roles.includes("refused") !== (v.refuse !== undefined)) add(at, "refuse-mismatch", "the role refused and the refuse object come together");
    if (v.decoding === "pinned" && v.connect === undefined && v.refuse === undefined) add(`${at}/decoding`, "pin-without-value", "a pinned decoding needs a pin or a refusal");
    if (v.resetTarget === "startup-value" && !v.roles.includes("startup")) add(`${at}/resetTarget`, "reset-without-startup-role", "only a startup variable has a startup value");
  });

  contract.sessionDefaults.forEach((d, i) => {
    const at = `/sessionDefaults/${i}`;
    const variable = variables.get(d.variable);
    if (variable === undefined) add(`${at}/variable`, "unknown-variable", `${d.variable} is not a variable`);
    else if (!variable.roles.includes("startup")) add(`${at}/variable`, "default-without-startup-role", `${d.variable} has no role startup`);
    else if (variable.connect?.action === "set-and-verify") add(`${at}/variable`, "pinned-value-refused", `${d.variable} is pinned, so a caller cannot set it`);
    if ((d.valueType === "identifier-list") !== (d.encoding === "quoted-identifier-list")) add(`${at}/encoding`, "encoding-type-mismatch", "a list is encoded as a quoted identifier list, a string verbatim");
    d.examples.forEach((example, j) => {
      const expected = encodeExample(d.encoding, example.input);
      if (expected !== example.encoded) add(`${at}/examples/${j}/encoded`, "encoding-mismatch", `the rule gives ${JSON.stringify(expected)}`);
    });
  });
  // A startup value that no caller sets and the driver does not send would have nothing to reset to.
  contract.variables.forEach((v, i) => {
    if (v.roles.includes("startup") && v.connect === undefined && !defaulted.has(v.id)) add(`/variables/${i}/roles`, "pin-without-value", "a startup variable is pinned or is a session default");
  });

  for (const field of ["serverInfo", "liveness", "releaseNeeds"] as const) contract[field].forEach((entry, i) => sources(`/${field}/${i}`, entry.sources));

  const endpoints = new Map(contract.endpoints.map((e) => [e.id, e]));
  contract.endpoints.forEach((e, i) => {
    const at = `/endpoints/${i}`;
    sources(at, e.sources);
    if ((e.pooler === "none") !== (e.mode === "direct")) add(`${at}/mode`, "direct-mismatch", "no pooler and the mode direct come together");
    unique(`${at}/effects`, e.effects.map((f) => f.variable));
    e.effects.forEach((effect, j) => {
      const here = `${at}/effects/${j}`;
      if (!variables.has(effect.variable)) add(`${here}/variable`, "unknown-variable", `${effect.variable} is not a variable`);
      if (ASPECTS.every((aspect) => effect[aspect] === undefined)) add(here, "effect-without-fact", "an effect states startup, report or handover");
      sources(here, effect.sources);
    });
  });
  if (contract.engine === "postgres") {
    const has = (pooler: string, mode: string): boolean => contract.endpoints.some((e) => e.pooler === pooler && e.mode === mode);
    if (!has("none", "direct")) add("/endpoints", "missing-pooler-mode", "no direct endpoint");
    for (const pooler of PG_POOLERS) for (const mode of MODES) if (!has(pooler, mode)) add("/endpoints", "missing-pooler-mode", `${pooler} in ${mode} mode is not listed`);
  }

  contract.samples.forEach((sample, i) => {
    const at = `/samples/${i}`;
    sources(at, sample.sources);
    const endpoint = endpoints.get(sample.endpoint);
    if (endpoint === undefined) add(`${at}/endpoint`, "unknown-endpoint", `${sample.endpoint} is not an endpoint`);
    sample.facts.forEach((fact, j) => {
      const here = `${at}/facts/${j}`;
      const variable = variables.get(fact.variable);
      if (variable === undefined) {
        add(`${here}/variable`, "unknown-variable", `${fact.variable} is not a variable`);
        return;
      }
      const effect = endpoint?.effects.find((f) => f.variable === fact.variable);
      for (const aspect of ASPECTS) {
        if (fact[aspect] !== undefined && effect?.[aspect] !== fact[aspect]) add(`${here}/${aspect}`, "fact-not-in-effect", `${sample.endpoint} does not state ${aspect} ${fact[aspect]} for ${fact.variable}`);
      }
      const holds =
        sample.driver === "pins-and-verifies" ? variable.connect?.action === "set-and-verify" :
        sample.driver === "refuses" ? variable.refuse !== undefined && (sample.value === undefined || variable.refuse.values?.includes(sample.value) === true) :
        sample.driver === "does-not-rely" ? variable.decoding !== "pinned" || variable.connect !== undefined :
        endpoint?.mode === "transaction" || endpoint?.mode === "statement";
      if (!holds) add(`${at}/driver`, "sample-unsupported", `the contract does not support ${sample.driver} for ${fact.variable}`);
    });
  });
  return issues;
}
