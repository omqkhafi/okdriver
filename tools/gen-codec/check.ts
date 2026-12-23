// Checks a type file: the shape from spec/type-contract.schema.json first, then the rules a schema
// cannot express. The semantic rules run only on a file of the right shape.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { validate, type Issue, type Json, type Reason } from "../schema/validate.ts";
import type { TypeEntry, TypeFile } from "./model.ts";

export type TypeReason =
  | Reason
  | "duplicate-name"
  | "kind-mismatch"
  | "unknown-type"
  | "unknown-opt-in"
  | "missing-vector-input"
  | "encode-vector"
  | "missing-source";

export function checkTypes(schema: Json, document: Json, root: string): Issue<TypeReason>[] {
  const shape = validate(schema, document);
  return shape.length > 0 ? shape : checkRules(document as unknown as TypeFile, root);
}

function checkRules(file: TypeFile, root: string): Issue<TypeReason>[] {
  const issues: Issue<TypeReason>[] = [];
  const add = (path: string, reason: TypeReason, message: string): void => {
    issues.push({ path, reason, message });
  };
  const unique = (names: string[], at: string): void => {
    names.forEach((name, i) => {
      if (names.indexOf(name) !== i) add(`${at}/${i}`, "duplicate-name", `${JSON.stringify(name)} is used twice`);
    });
  };
  const sources = (list: string[], at: string): void => {
    for (const source of list) if (!existsSync(join(root, source))) add(at, "missing-source", `${source} does not exist`);
  };
  const byName = new Map<string, TypeEntry>(file.types.map((t) => [t.name, t]));
  unique(file.types.map((t) => t.name), "/types");
  unique(file.shapes.map((s) => s.name), "/shapes");
  unique(file.rules.map((r) => r.id), "/rules");
  file.session.forEach((s, i) => sources(s.sources, `/session/${i}/sources`));
  file.rules.forEach((r, i) => sources(r.sources, `/rules/${i}/sources`));
  sources(file.rawCell.sources, "/rawCell/sources");

  file.types.forEach((type, i) => {
    const at = `/types/${i}`;
    sources(type.sources, `${at}/sources`);
    if (type.kind === "scalar") {
      if (type.decode === undefined || type.element !== undefined) add(at, "kind-mismatch", "a scalar has a decode and no element");
    } else {
      const element = byName.get(type.element ?? "");
      if (type.encodeVectors !== undefined && element?.encode === undefined) add(at, "encode-vector", "a composed encoder needs an element with an encoder");
      if (element === undefined || element.kind !== "scalar") add(at, "unknown-type", "an array or range needs a scalar element type of this file");
      else if (element.format !== type.format) add(at, "kind-mismatch", "an array or range has the format of its element");
      if (type.decode !== undefined || type.encode !== undefined) add(at, "kind-mismatch", "an array or range is composed, not written");
    }
    if (file.engine === "sqlite" ? type.format !== "value" : type.format === "value") add(at, "kind-mismatch", "only SQLite codecs work on values");
    unique(type.vectors.map((v) => v.name), `${at}/vectors`);
    unique((type.encodeVectors ?? []).map((v) => v.name), `${at}/encodeVectors`);
    if (type.kind === "scalar" && (type.encode === undefined) !== (type.encodeVectors === undefined)) add(at, "encode-vector", "an encoder has encode vectors, and only an encoder");
    checkText(file, type, at, add);
    type.vectors.forEach((vector, j) => {
      const given = file.engine === "sqlite" ? vector.input !== undefined : vector.wire !== undefined;
      if (!given) add(`${at}/vectors/${j}`, "missing-vector-input", "a vector needs its wire bytes, or for SQLite its input value");
      for (const name of Object.keys(vector.optIn ?? {})) {
        if (!type.optIns?.some((o) => o.name === name)) add(`${at}/vectors/${j}/optIn`, "unknown-opt-in", name);
      }
    });
    (type.encodeVectors ?? []).forEach((vector, j) => {
      const outcomes = [vector.wire, vector.result, vector.error].filter((o) => o !== undefined).length;
      const wanted = file.engine === "sqlite" ? vector.wire === undefined : vector.result === undefined;
      if (outcomes !== 1 || !wanted) add(`${at}/encodeVectors/${j}`, "encode-vector", "exactly one of wire (bytes), result (values) or error");
    });
  });

  file.shapes.forEach((shape, i) => {
    unique(shape.columns.map((c) => c.name), `/shapes/${i}/columns`);
    shape.columns.forEach((column, j) => {
      const at = `/shapes/${i}/columns/${j}`;
      const type = byName.get(column.type);
      if (type === undefined) add(at, "unknown-type", column.type);
      else {
        if (column.optIn !== undefined && !type.optIns?.some((o) => o.name === column.optIn)) add(at, "unknown-opt-in", column.optIn);
        if ((column.decimals !== undefined) !== (type.decimals === true)) add(at, "kind-mismatch", "decimals goes with a type that has them");
      }
    });
  });
  return issues;
}

/**
 * A MySQL or MariaDB binary-listed type also arrives as text, in a one-off statement. It names a
 * text decoder and gives the text bytes in every vector. A type that needs the binary protocol does not.
 */
function checkText(file: TypeFile, type: TypeEntry, at: string, add: (path: string, reason: TypeReason, message: string) => void): void {
  const wanted = (file.engine === "mysql" || file.engine === "mariadb") && type.format === "binary" && type.requiresBinaryProtocol !== true;
  if ((type.textDecode !== undefined) !== wanted) add(at, "kind-mismatch", "textDecode goes with a binary-listed MySQL or MariaDB type that may arrive as text");
  for (const optIn of type.optIns ?? []) {
    if ((optIn.textDecode !== undefined) !== wanted) add(at, "kind-mismatch", "an opt-in has a textDecode where its type has one");
  }
  type.vectors.forEach((vector, j) => {
    if ((vector.textWire !== undefined) !== wanted) add(`${at}/vectors/${j}`, "missing-vector-input", "textWire goes with textDecode");
  });
}
