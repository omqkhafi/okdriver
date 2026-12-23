// Emits, for one type file, the codec module, its tests and its documentation. The same column
// plan gives the same function source at build time (the module) and at run time (`jit`), as FS-09
// measured them to be the same speed.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Column, Engine, TypeEntry, TypeFile } from "./model.ts";

const RUNTIME: Record<Engine, string> = { postgres: "postgres", mysql: "mysql", mariadb: "mysql", sqlite: "sqlite" };
/** Bytes of a fixed-width value in a MySQL binary row; other values carry a length. */
const WIDTH: { [decode: string]: number } = { int1: 1, uint1: 1, int2: 2, uint2: 2, int4: 4, uint4: 4, int8: 8, uint8: 8, float4: 4, float8: 8 };

export const identifier = (name: string): string => name.replace("[]", "_array").replaceAll("-", "_");
export const decoderName = (type: string, optIn?: string, textRow = false): string => `${textRow ? "t" : "d"}_${identifier(type)}${optIn === undefined ? "" : `__${optIn}`}`;
const quote = (value: unknown): string => JSON.stringify(value);

function typeOf(file: TypeFile, name: string): TypeEntry {
  const type = file.types.find((t) => t.name === name);
  if (type === undefined) throw new Error(`unknown type ${name}`);
  return type;
}

const isMysql = (engine: Engine): boolean => engine === "mysql" || engine === "mariadb";

/** A shape has a text-protocol decoder unless one of its columns needs the binary protocol. */
export const hasTextRows = (file: TypeFile, columns: Column[]): boolean => isMysql(file.engine) && columns.every((c) => typeOf(file, c.type).requiresBinaryProtocol !== true);

/** A binary-listed type has its own text decoder; a text-listed type reads the same bytes in both. */
const textName = (type: TypeEntry, optIn?: string): string => decoderName(type.name, optIn, type.textDecode !== undefined);

/** The body of a shape decoder: plain JavaScript, so that `new Function` takes it unchanged. */
export function emitShape(file: TypeFile, columns: Column[], raw: boolean, textRow = false): string {
  const lines: string[] = [];
  const row: string[] = [];
  const count = columns.length;
  if (file.engine === "sqlite") {
    lines.push(`if (cells.length !== ${count}) fail("malformed", "column count");`);
    columns.forEach((column, i) => row.push(raw ? `rawValue(cells[${i}])` : `${decoderName(column.type, column.optIn)}(cells[${i}])`));
  } else if (file.engine === "postgres") {
    lines.push(`if (end - at < 2 || u16(b, at) !== ${count}) fail("malformed", "column count");`, "let o = at + 2;");
    columns.forEach((column, i) => {
      const type = typeOf(file, column.type);
      const read = raw ? (type.raw === "string" ? "utf8" : "copyBytes") : decoderName(column.type, column.optIn);
      lines.push(`const n${i} = field(b, o, end);`, `const v${i} = n${i} < 0 ? null : ${read}(b, o + 4, o + 4 + n${i});`, `o += n${i} < 0 ? 4 : 4 + n${i};`);
      row.push(`v${i}`);
    });
    lines.push('if (o !== end) fail("malformed", "trailing bytes");');
  } else if (textRow) {
    lines.push("let o = at;");
    columns.forEach((column, i) => {
      const type = typeOf(file, column.type);
      // In a text row a number or a temporal is a string cell (CD-01).
      const read = raw ? (type.format === "binary" || type.raw === "string" ? "utf8" : "copyBytes") : textName(type, column.optIn);
      lines.push(`let v${i} = null;`, `if (textNull(b, o, end)) o++; else { const n = lenenc(b, o, end); const s = valueStart(); o = s + n; v${i} = ${read}(b, s, o); }`);
      row.push(`v${i}`);
    });
    lines.push('if (o !== end) fail("malformed", "trailing bytes");');
  } else {
    const bitmap = (count + 9) >> 3;
    lines.push(`if (end - at < ${1 + bitmap} || b[at] !== 0) fail("malformed", "row header");`, `let o = at + ${1 + bitmap};`);
    columns.forEach((column, i) => {
      const type = typeOf(file, column.type);
      const width = WIDTH[type.decode ?? ""];
      const args = !raw && column.decimals !== undefined ? `, ${column.decimals}` : "";
      const read = raw ? (type.format === "text" && type.raw === "string" ? "utf8" : "copyBytes") : decoderName(column.type, column.optIn);
      const start = width === undefined ? `const n = lenenc(b, o, end); const s = valueStart(); o = s + n;` : `const s = o; o = fixed(o, ${width}, end);`;
      lines.push(`let v${i} = null;`, `if (!isNull(b, at, ${i})) { ${start} v${i} = ${read}(b, s, o${args}); }`);
      row.push(`v${i}`);
    });
    lines.push('if (o !== end) fail("malformed", "trailing bytes");');
  }
  // Computed keys, so that a column named __proto__ is a column and not a prototype.
  lines.push(raw ? `return [${row.join(", ")}];` : `return {${columns.map((c, i) => `[${quote(c.name)}]: ${row[i]}`).join(", ")}};`);
  return lines.map((line) => `  ${line}`).join("\n");
}

export const shapeParameters = (engine: Engine): string => (engine === "sqlite" ? "cells" : "b, at, end");
const typedParameters = (engine: Engine): string => (engine === "sqlite" ? "cells: readonly unknown[]" : "b: Uint8Array, at: number, end: number");

/** Builds a shape decoder at run time from the helpers of a generated module (JIT). */
export function jit(file: TypeFile, columns: Column[], helpers: { [name: string]: unknown }, raw = false, textRow = false): (...args: unknown[]) => unknown {
  const names = Object.keys(helpers);
  const source = `return function (${shapeParameters(file.engine)}) {\n${emitShape(file, columns, raw, textRow)}\n};`;
  return new Function(...names, source)(...names.map((n) => helpers[n])) as (...args: unknown[]) => unknown;
}

const header = (engine: Engine): string => `// Generated by tools/gen-codec from spec/${engine}/types/types.json. Do not edit: run \`bun run gen:codec\`.\n`;

function runtimeSource(root: string, name: string): string {
  return readFileSync(join(root, "tools/gen-codec/runtime", `${name}.ts`), "utf8").replace(/^import [^\n]*from "\.\/common\.ts";\n/m, "");
}

function emitCodec(file: TypeFile, root: string): string {
  const out = [header(file.engine), runtimeSource(root, "common"), runtimeSource(root, RUNTIME[file.engine]), "// Types\n"];
  const scalars = file.types.filter((t) => t.kind === "scalar");
  for (const type of scalars) {
    out.push(`export const ${decoderName(type.name)} = ${type.decode};`);
    for (const optIn of type.optIns ?? []) out.push(`export const ${decoderName(type.name, optIn.name)} = ${optIn.decode};`);
    if (type.textDecode !== undefined) {
      out.push(`export const ${textName(type)} = ${type.textDecode};`);
      for (const optIn of type.optIns ?? []) out.push(`export const ${textName(type, optIn.name)} = ${optIn.textDecode};`);
    }
    if (type.encode !== undefined) out.push(`export const e_${identifier(type.name)} = ${type.encode};`);
  }
  for (const type of file.types.filter((t) => t.kind !== "scalar")) {
    const element = typeOf(file, type.element as string);
    const read = decoderName(element.name);
    const call = type.kind === "array" ? `array(b, s, e, ${element.typeId}, ${read})` : `range(b, s, e, ${read})`;
    out.push(`export const ${decoderName(type.name)} = (b: Uint8Array, s: number, e: number) => ${call};`);
    if (type.encodeVectors !== undefined) {
      const write = `e_${identifier(element.name)}`;
      out.push(`export const e_${identifier(type.name)} = ${type.kind === "array" ? "arrayParameter" : "rangeParameter"}(${write});`);
    }
  }
  const entries = file.types.flatMap((t) => [[t.name, decoderName(t.name)], ...(t.optIns ?? []).map((o) => [`${t.name}:${o.name}`, decoderName(t.name, o.name)])]);
  out.push("", `export const decoders = {\n${entries.map(([k, v]) => `  ${quote(k)}: ${v},`).join("\n")}\n};`);
  if (isMysql(file.engine)) {
    const texts = file.types.filter((t) => t.requiresBinaryProtocol !== true);
    const keys = texts.flatMap((t) => [[t.name, textName(t)], ...(t.optIns ?? []).map((o) => [`${t.name}:${o.name}`, textName(t, o.name)])]);
    out.push(`export const textDecoders = {\n${keys.map(([k, v]) => `  ${quote(k)}: ${v},`).join("\n")}\n};`);
  }
  out.push(`export const encoders = {\n${file.types.filter((t) => t.encodeVectors !== undefined).map((t) => `  ${quote(t.name)}: e_${identifier(t.name)},`).join("\n")}\n};`);
  out.push("", "// Shapes");
  for (const shape of file.shapes) {
    const name = identifier(shape.name);
    for (const raw of [false, true]) {
      out.push(`export function ${raw ? "raw" : "decode"}_${name}(${typedParameters(file.engine)}) {\n${emitShape(file, shape.columns, raw)}\n}`);
    }
    const columns = shape.columns.map((column) => {
      const type = typeOf(file, column.type);
      const format = type.format === "value" ? "value" : type.format === "binary" ? 1 : 0;
      return `  Object.freeze({ name: ${quote(column.name)}, typeId: ${quote(type.typeId)}, format: ${quote(format)} }),`;
    });
    out.push(`export const columns_${name} = Object.freeze([\n${columns.join("\n")}\n]);`);
    if (hasTextRows(file, shape.columns)) {
      for (const raw of [false, true]) {
        out.push(`export function ${raw ? "raw_text" : "text"}_${name}(${typedParameters(file.engine)}) {\n${emitShape(file, shape.columns, raw, true)}\n}`);
      }
      // Every column of a text row is in the text format.
      out.push(`export const columns_text_${name} = Object.freeze(columns_${name}.map((c) => Object.freeze({ ...c, format: 0 })));`);
    }
  }
  return `${out.join("\n")}\n`;
}

function emitTest(file: TypeFile): string {
  const out = [
    header(file.engine),
    'import { describe, test } from "bun:test";',
    'import * as codec from "./codec.ts";',
    'import { checkDecode, checkEncode, checkHostile, checkMutations, checkShape, checkValue } from "../../../../tools/gen-codec/harness.ts";',
    "",
    isMysql(file.engine) ? "const { CodecError, decoders, encoders, textDecoders } = codec;" : "const { CodecError, decoders, encoders } = codec;",
  ];
  for (const type of file.types) {
    out.push("", `describe(${quote(`${file.engine} ${type.name}`)}, () => {`);
    for (const vector of type.vectors) {
      const cases: [string, string, unknown][] = [["", type.name, vector.expect], ...Object.entries(vector.optIn ?? {}).map(([n, e]): [string, string, unknown] => [` as ${n}`, `${type.name}:${n}`, e])];
      for (const [suffix, key, expect] of cases) {
        const call =
          file.engine === "sqlite"
            ? `checkValue(CodecError, decoders[${quote(key)}], ${quote(vector.input)}, ${quote(expect)})`
            : `checkDecode(CodecError, decoders[${quote(key)}], ${quote(vector.wire)}, ${quote(expect)}${vector.decimals === undefined ? "" : `, ${vector.decimals}`})`;
        out.push(`  test(${quote(`decodes ${vector.name}${suffix}`)}, () => ${call});`);
        if (isMysql(file.engine) && type.requiresBinaryProtocol !== true) {
          const wire = vector.textWire ?? vector.wire;
          out.push(`  test(${quote(`decodes ${vector.name}${suffix} from a text row`)}, () => checkDecode(CodecError, textDecoders[${quote(key)}], ${quote(wire)}, ${quote(expect)}));`);
        }
      }
    }
    if (type.encodeVectors !== undefined) {
      const fn = `encoders[${quote(type.name)}]`;
      for (const vector of type.encodeVectors) {
        const outcome = vector.error !== undefined ? { error: vector.error } : vector.wire !== undefined ? { wire: vector.wire } : { result: vector.result };
        out.push(`  test(${quote(`encodes ${vector.name}`)}, () => checkEncode(CodecError, ${fn}, ${quote(vector.value)}, ${quote(outcome)}));`);
      }
      out.push(`  test("refuses unsupported values", () => checkHostile(CodecError, ${fn}, ${file.engine === "sqlite"}${type.kind === "array" ? ", true" : ""}));`);
    }
    if (file.engine !== "sqlite") {
      const wires = type.vectors.map((v) => [v.wire, v.decimals ?? 6]);
      out.push(`  test("survives damaged input", () => checkMutations(CodecError, decoders[${quote(type.name)}], ${quote(wires)}));`);
      if (isMysql(file.engine) && type.textDecode !== undefined) {
        const texts = type.vectors.map((v) => [v.textWire, 6]);
        out.push(`  test("survives damaged text input", () => checkMutations(CodecError, textDecoders[${quote(type.name)}], ${quote(texts)}));`);
      }
    }
    out.push("});");
  }
  out.push("", `describe(${quote(`${file.engine} shapes`)}, () => {`);
  for (const shape of file.shapes) {
    // One row from the first vector of each column that decodes to a value.
    const cells = shape.columns.map((column) => {
      const type = typeOf(file, column.type);
      const vector = type.vectors.find((v) => {
        const expect = column.optIn === undefined ? v.expect : v.optIn?.[column.optIn];
        return expect !== null && expect !== undefined && !("error" in expect) && (column.decimals === undefined || v.decimals === column.decimals);
      });
      if (vector === undefined) throw new Error(`${file.engine}: no vector for column ${column.name} of shape ${shape.name}`);
      return {
        name: column.name,
        text: vector.textWire ?? vector.wire,
        input: file.engine === "sqlite" ? vector.input : vector.wire,
        expect: column.optIn === undefined ? vector.expect : vector.optIn?.[column.optIn],
        fixed: WIDTH[type.decode ?? ""] !== undefined,
      };
    });
    const name = identifier(shape.name);
    out.push(`  test(${quote(shape.name)}, () => checkShape(CodecError, ${quote(file.engine)}, codec.decode_${name}, codec.raw_${name}, ${quote(cells.map(({ text: _, ...cell }) => cell))}));`);
    if (hasTextRows(file, shape.columns)) {
      const texts = cells.map(({ text, ...cell }) => ({ ...cell, input: text }));
      out.push(`  test(${quote(`${shape.name} from a text row`)}, () => checkShape(CodecError, "mysql-text", codec.text_${name}, codec.raw_text_${name}, ${quote(texts)}));`);
    }
  }
  out.push("});");
  return `${out.join("\n")}\n`;
}

function emitDocs(file: TypeFile): string {
  const cell = (text: string): string => text.replaceAll("|", "\\|");
  const links = (sources: string[]): string => sources.map((s) => `\`${s}\``).join(", ");
  const out = [`<!-- ${header(file.engine).slice(3).trim()} -->`, "", `# ${file.engine} types`, "", "Format: `spec/type-contract.schema.json` (ADR 062). This is a specification; no engine implements it yet.", ""];
  if (file.session.length > 0) {
    out.push("## Session", "", "| Setting | Value | Why | Task | Sources |", "| --- | --- | --- | --- | --- |");
    for (const s of file.session) out.push(`| \`${s.setting}\` | \`${s.value}\` | ${cell(s.reason)} | ${s.task ?? ""} | ${links(s.sources)} |`);
    out.push("");
  }
  out.push("## Rules", "", "| Rule | Statement | Sources |", "| --- | --- | --- |");
  for (const r of file.rules) out.push(`| \`${r.id}\` | ${cell(r.statement)} | ${links(r.sources)} |`);
  out.push("", "## Raw cells", "", `A cell is \`string | Uint8Array | null\`. Type id: ${file.rawCell.typeId}. Format: ${file.rawCell.format}.`, "");
  out.push("## Types", "", "| Type | Type id | Format | Output | Opt-in | Encoder | Vectors | Notes | Sources |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const t of file.types) {
    const optIns = (t.optIns ?? []).map((o) => `${o.name}: ${o.output}`).join(", ");
    const notes = [t.requiresBinaryProtocol ? "needs the binary protocol" : "", t.textDecode ? "also read from a text row" : "", t.parameterTypeId === undefined ? "" : `bound as type ${t.parameterTypeId}`, t.declared?.length ? `declared: ${t.declared.join(", ")}` : "", t.verification ?? ""].filter((n) => n !== "").join("; ");
    out.push(`| \`${t.name}\` | ${t.typeId} | ${t.format} | ${cell(t.output)} | ${optIns} | ${t.encodeVectors === undefined ? "" : "yes"} | ${t.vectors.length + (t.encodeVectors?.length ?? 0)} | ${cell(notes)} | ${links(t.sources)} |`);
  }
  out.push("", "## Shapes", "", "| Shape | Columns |", "| --- | --- |");
  for (const s of file.shapes) out.push(`| \`${s.name}\` | ${cell(s.columns.map((c) => `${c.name}: ${c.type}${c.optIn ? `:${c.optIn}` : ""}`).join(", "))} |`);
  return `${out.join("\n")}\n`;
}

/** Repository-relative path to content, for one type file. */
export function generate(file: TypeFile, root: string): { [path: string]: string } {
  const dir = `spec/${file.engine}/types/generated`;
  return { [`${dir}/codec.ts`]: emitCodec(file, root), [`${dir}/codec.test.ts`]: emitTest(file), [`${dir}/README.md`]: emitDocs(file) };
}
