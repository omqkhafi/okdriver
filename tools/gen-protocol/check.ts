// The shape of a message table from its schema, then the rules a schema cannot express.
import { readJson } from "../schema/meta.ts";
import { validate, type Json } from "../schema/validate.ts";
import { select, type Field, type Table } from "./model.ts";

export const SCHEMA_PATH = new URL("../../spec/protocol/message-table.schema.json", import.meta.url).pathname;
const INTEGERS = new Set(["u8", "u16", "u32", "i16", "i32", "lenenc"]);

export function check(value: Json, schema: Json = readJson(SCHEMA_PATH)): string[] {
  const shape = validate(schema, value);
  if (shape.length > 0) return shape.map((i) => `${i.reason}: ${i.path} ${i.message}`);
  const table = value as unknown as Table;
  const issues: string[] = [];
  const versions = (item: { since?: string; until?: string; of?: readonly Field[] }, where: string): void => {
    for (const v of [item.since, item.until]) if (v !== undefined && !table.versions.includes(v)) issues.push(`unknown-version: ${where} ${v}`);
    item.of?.forEach((f) => versions(f, `${where}.${f.name}`));
  };
  for (const m of table.messages) {
    versions(m, m.name);
    m.fields.forEach((f) => versions(f, `${m.name}.${f.name}`));
  }
  for (const engine of table.engines) {
    for (const version of table.versions) {
      const where = `${engine} ${version}`;
      const names = new Set<string>();
      const tags = new Set<string>();
      for (const m of select(table, { engine, version })) {
        if (names.has(m.name)) issues.push(`duplicate-message: ${m.name} (${where})`);
        names.add(m.name);
        if (m.tag !== undefined) {
          const tag = `${m.direction} ${m.tag}`;
          if (tags.has(tag)) issues.push(`duplicate-tag: ${m.name} ${tag} (${where})`);
          tags.add(tag);
        } else if (table.framing === "tagged-int32" && m.direction === "backend") issues.push(`missing-tag: ${m.name}`);
        if (m.closed === true && m.fields.at(-1)?.type !== "repeat") issues.push(`bad-closed: ${m.name} (${where}) must end with a repeat`);
        fields(m.fields, `${m.name} (${where})`, true);
      }
    }
  }
  return [...new Set(issues)];

  function fields(list: readonly Field[], where: string, top: boolean): void {
    const seen = new Map<string, Field>();
    list.forEach((f, i) => {
      const at = `${where}.${f.name}`;
      if (seen.has(f.name)) issues.push(`duplicate-field: ${at}`);
      const integer = (name: string): boolean => INTEGERS.has(seen.get(name)?.type ?? "");
      const nested = f.type === "repeat" || f.type === "zero-list";
      if (nested !== (f.of !== undefined)) issues.push(`bad-of: ${at}`);
      if ((f.type === "repeat") !== (f.count !== undefined)) issues.push(`bad-count: ${at}`);
      // `context:x` is a number the reader keeps from an earlier message.
      if (f.count !== undefined && !f.count.startsWith("context:") && !integer(f.count)) issues.push(`bad-count: ${at} needs an earlier integer field`);
      if (typeof f.size === "string" && !integer(f.size)) issues.push(`bad-size: ${at} needs an earlier integer field`);
      if ((f.min !== undefined || f.max !== undefined || f.spans !== undefined || f.same !== undefined) && !INTEGERS.has(f.type)) issues.push(`bad-bound: ${at} is not an integer`);
      if (f.when?.field !== undefined && !integer(f.when.field)) issues.push(`bad-condition: ${at} needs an earlier integer field`);
      // `bytes` with no size runs to the end of the message.
      if (f.type === "bytes" && f.size === undefined && f.when === undefined && (!top || i !== list.length - 1)) issues.push(`open-bytes: ${at} must be last`);
      if (f.of !== undefined) fields(f.of, at, false);
      seen.set(f.name, f);
    });
  }
}
