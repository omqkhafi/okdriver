// Emits a TypeScript reader for one direction of a message table (ADR 070). Pure: the output depends
// on the table text and the target, and on nothing else (no clock, no random numbers, no environment,
// no directory listing). With tagged framing, dispatch is a `switch` on the tag and a reader with no
// loop is written into its case; with sequenced packets the subclass picks the reader. A reader works
// on (bytes, start, end) of the transport's buffer: no view, no tuple and no string is built per
// message. What a value means is the job of the subclass that extends the reader.
//
// No field crosses its end (ADR 081). In a reader of what a server sends, the position only grows, and
// nothing is handed on before it was compared with the end of the message: one comparison, whatever was
// read since the last one. A length that ran past the end was read, and its value is never used.
import { createHash } from "node:crypto";
import { select, type Field, type Message, type Table } from "./model.ts";

export interface Target {
  /** Repository path of the table, for the header. */
  readonly table: string;
  readonly engine: string;
  readonly version: string;
  readonly direction: "backend" | "frontend";
  readonly className: string;
  /** Module specifier of the platform contracts as seen from the output file. */
  readonly contracts: string;
  /**
   * Per message, the fields the subclass reads (`columns.value` inside a repeat). A message that is not
   * named gets no reader and no handler. Fields that are not named are stepped over or not read.
   */
  readonly consume: { readonly [message: string]: readonly string[] };
  /**
   * The messages to test for first, most frequent first: a `switch` compares its cases in order. The
   * others follow in table order.
   */
  readonly hot?: readonly string[];
  /** Messages whose reader first asks the subclass whether it has seen these exact bytes. */
  readonly cached?: readonly string[];
  /**
   * Messages whose repeat reports a throwing handler to the subclass instead of the socket. A bound that
   * fails is not the handler's: it leaves the reader.
   */
  readonly guarded?: readonly string[];
  /** Capability bits the client always negotiates: a condition on one is resolved while generating. */
  readonly capabilities?: number;
}

/** Deliberate faults, used by the tests to show that the checks can fail. */
export type Plant = "nondeterministic" | "drop-field" | "mis-dispatch" | "short-skip" | "no-bound" | "caught-bound";

/** What a server may send before login completes, header included. No option changes it. */
const PRE_LOGIN_LIMIT = 64 * 1024;

const FIXED: { [type: string]: number } = { u8: 1, u16: 2, i16: 2, u32: 4, i32: 4 };

function readLittle(type: string, at: string): string {
  switch (type) {
    case "u8": return `b[${at}]!`;
    case "u16": return `(b[${at}]! | (b[${at} + 1]! << 8))`;
    case "i16": return `(((b[${at}]! | (b[${at} + 1]! << 8)) << 16) >> 16)`;
    case "i32": return `(b[${at}]! | (b[${at} + 1]! << 8) | (b[${at} + 2]! << 16) | (b[${at} + 3]! << 24))`;
    case "u32": return `((b[${at}]! | (b[${at} + 1]! << 8) | (b[${at} + 2]! << 16) | (b[${at} + 3]! << 24)) >>> 0)`;
    default: throw new Error(`cannot read ${type} as a number`);
  }
}

function read(type: string, at: string): string {
  switch (type) {
    case "u8": return `b[${at}]!`;
    case "u16": return `((b[${at}]! << 8) | b[${at} + 1]!)`;
    case "i16": return `((((b[${at}]! << 8) | b[${at} + 1]!) << 16) >> 16)`;
    case "i32": return `((b[${at}]! << 24) | (b[${at} + 1]! << 16) | (b[${at} + 2]! << 8) | b[${at} + 3]!)`;
    case "u32": return `(((b[${at}]! << 24) | (b[${at} + 1]! << 16) | (b[${at} + 2]! << 8) | b[${at} + 3]!) >>> 0)`;
    default: throw new Error(`cannot read ${type} as a number`);
  }
}

const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

interface Arg {
  readonly name: string;
  readonly type: string;
}

interface Hooks {
  readonly message: string;
  /** Fields of the server's messages are held to the end of the message. */
  readonly bounded: boolean;
  readonly declarations: string[];
  readonly generics: string[];
}

export function generate(tableText: string, target: Target, plant?: Plant): string {
  const table = JSON.parse(tableText) as Table;
  const sequenced = table.framing === "int24-sequence";
  if (table.byteOrder !== (sequenced ? "little" : "big")) throw new Error(`no emitter for ${table.byteOrder} byte order with framing ${table.framing}`);
  const messages = select(table, { engine: target.engine, version: target.version }).filter((m) => m.direction === target.direction);
  for (const name of Object.keys(target.consume)) if (!messages.some((m) => m.name === name)) throw new Error(`unknown message ${name}`);
  const used = messages.filter((m) => target.consume[m.name] !== undefined);
  // Only what a server sends is bounded (ADR 068 decision 10): the other readers are the tests'.
  const bounded = target.direction === "backend";
  // PLANT no-bound: the readers without their bounds.
  const hooks: Hooks = { message: "", bounded: bounded && plant !== "no-bound", declarations: [], generics: [] };
  const readers = used.map((m) => reader(m, target, { ...hooks, message: m.name }, sequenced, plant));
  const sha = createHash("sha256").update(tableText).digest("hex");
  const stamp = plant === "nondeterministic" ? `\n// build ${Date.now()}-${Math.random().toString(36).slice(2)}` : "";
  const { dispatch, body } = sequenced ? packets(readers) : tags(used, readers, target, plant);
  const generics = hooks.generics.length === 0 ? "" : `<${hooks.generics.map((g) => `${g} = unknown`).join(", ")}>`;
  const lenenc = (body.includes("lenenc(") ? LENENC : "") + (body.includes("pastLenenc(") ? PAST_LENENC : "");
  const header = sequenced ? 4 : 5;
  return `// GENERATED by tools/gen-protocol from ${target.table} (${target.engine} ${target.version}, ${target.direction}),
// sha256 ${sha}. Do not edit: run \`bun run gen:protocol\`.${stamp}
import type { ByteAllocator, Bytes${bounded ? ", OversizedMessage" : ""} } from "${target.contracts}";
${lenenc}
export abstract class ${target.className}${generics} {
  // \`#\`: the bytes of a message in flight stay out of inspection output.
  /** A message that has not arrived whole: its bytes so far are the first \`#held\` of this buffer. */
  #carry: Bytes | null = null;
  #held = 0;
${bounded ? `  /** The largest message taken, header included: what holds before login, until the session raises it. */
  messageLimit = ${PRE_LOGIN_LIMIT};
` : ""}
  constructor(protected readonly bytes: ByteAllocator) {}

  receive(buf: Bytes, start: number, end: number): void {
    if (this.#carry !== null) {
      start = this.#join(buf, start, end);
      if (start < 0) return;
    }
    let off = start;
    while (end - off >= ${header}) {
      const next = off + this.#size(buf, off);
      if (next > end) break;
      ${sequenced ? "this.packet(buf, off + 4, next, buf[off + 3]!);" : "this.dispatch(buf[off]!, buf, off + 5, next);"}
      off = next;
    }
    if (off < end) {
      const rest = this.bytes.alloc(end - off);
      rest.set(buf.subarray(off, end), 0);
      this.#carry = rest;
      this.#held = rest.length;
    }
  }

  /** The bytes of the message whose header starts at \`off\`, header included. Throws before any is kept. */
  #size(b: Bytes, off: number): number {
${sequenced
    ? `    const length = b[off]! | (b[off + 1]! << 8) | (b[off + 2]! << 16);
    if (length >= 0xffffff) throw new Error("a split packet is not supported");${bounded ? `
    // Its first byte says what a packet is.
    if (length === 0) throw new Error("an empty packet");` : ""}
    const size = 4 + length;`
    : `    const length = ((b[off + 1]! << 24) | (b[off + 2]! << 16) | (b[off + 3]! << 8) | b[off + 4]!);
    if (length < 4) throw new Error("bad message length");
    const size = 1 + length;`}
${bounded ? `    if (size > this.messageLimit) throw { kind: "oversized-message", size, limit: this.messageLimit } satisfies OversizedMessage;
` : ""}    return size;
  }

  /**
   * Adds a read to the held message and hands it on when it is whole. Returns where the read goes on, or
   * -1 when all of it went into the message. The buffer is grown by doubling, never past the message and
   * never to the announced length ahead of the bytes.
   */
  #join(buf: Bytes, start: number, end: number): number {
    let carry = this.#carry!;
    let held = this.#held;
    let size = held < ${header} ? ${header} : this.#size(carry, 0);
    for (;;) {
      const take = Math.min(size - held, end - start);
      if (held + take > carry.length) {
        const grown = this.bytes.alloc(Math.min(size, Math.max(2 * carry.length, held + take)));
        grown.set(carry.subarray(0, held), 0);
        carry = grown;
      }
      carry.set(buf.subarray(start, start + take), held);
      held += take;
      start += take;
      if (held < size) {
        this.#carry = carry;
        this.#held = held;
        return -1;
      }
      const whole = this.#size(carry, 0);
      if (whole === size) break;
      size = whole;
    }
    this.#carry = null;
    ${sequenced ? "this.packet(carry, 4, size, carry[3]!);" : "this.dispatch(carry[0]!, carry, 5, size);"}
    return start;
  }
${dispatch}
${body}

${[...(sequenced ? ["  /** A packet has no tag: the state of the conversation says which reader takes it. */\n  protected abstract packet(b: Bytes, s: number, e: number, sequence: number): void;"] : []), ...hooks.declarations].join("\n")}
}
`;
}

/** A length-encoded integer, as the server writes it. The position behind it is left in `at`. */
const LENENC = `
/**
 * Also for a subclass that reads what the table holds as plain bytes. It does not know where the message
 * ends: the caller compares \`at\`, and then what it adds to it, with the end before it uses either.
 */
export let at = 0;
export function lenenc(b: Bytes, o: number): number {
  const first = b[o]!;
  if (first < 0xfb) {
    at = o + 1;
    return first;
  }
  const width = first === 0xfc ? 2 : first === 0xfd ? 3 : first === 0xfe ? 8 : 0;
  // 0xfb is the null of a row and 0xff an error: neither starts a length.
  if (width === 0) throw new Error("not a length-encoded integer");
  let value = 0;
  for (let i = width; i > 0; i--) value = value * 256 + b[o + i]!;
  // Written so that what stands behind the last byte of the buffer, which is not a number, fails too.
  if (!(value <= ${Number.MAX_SAFE_INTEGER})) throw new Error("a length-encoded integer over 2^53 - 1");
  at = o + 1 + width;
  return value;
}
`;

/**
 * Behind a length-encoded integer that nobody reads. It may be any 64-bit value: the id of an inserted row
 * is one, and a server sends ids over 2^53 (ADR 081).
 */
const PAST_LENENC = `
/** The position behind a length-encoded integer whose value is not used, so that it may be over 2^53. */
function pastLenenc(b: Bytes, o: number): number {
  const first = b[o]!;
  if (first < 0xfb) return o + 1;
  if (first === 0xfc) return o + 3;
  if (first === 0xfd) return o + 4;
  if (first === 0xfe) return o + 9;
  throw new Error("not a length-encoded integer");
}
`;

/** What a failed bound throws. The session answers with `protocol-violation` and closes the connection. */
const crossed = (message: string): string => `throw new Error("a field of ${message} crosses its end");`;

/** The bytes a field takes. Undefined: its size is on the wire. */
const sizeOf = (f: Field): number | undefined => FIXED[f.type] ?? (f.type === "bytes" && typeof f.size === "number" ? f.size : undefined);

const limited = (f: Field): boolean => f.min !== undefined || f.max !== undefined || f.spans === true || f.same !== undefined;

/** The bounds the table puts on an integer, behind its read. */
function limits(message: string, f: Field, hooks: Hooks, stop: boolean): string[] {
  const lines: string[] = [];
  const tests = [...(f.min === undefined ? [] : [`${f.name} < ${f.min}`]), ...(f.max === undefined ? [] : [`${f.name} > ${f.max}`])];
  if (tests.length > 0) lines.push(`if (${tests.join(" || ")}) throw new Error("${f.name} of ${message} is out of range");`);
  if (f.spans === true) {
    if (stop) throw new Error(`${message}.${f.name}: the position behind it is not known`);
    lines.push(`if (o + ${f.name} > e) ${crossed(message)}`);
  }
  if (f.same !== undefined) {
    const known = f.same.slice("context:".length);
    lines.push(`if (${f.name} !== this.${known}()) throw new Error("${f.name} of ${message} is not what was described");`);
    hooks.declarations.push(`  /** What an earlier message said. */\n  protected abstract ${known}(): number;`);
  }
  return lines;
}

function packets(readers: readonly string[]): { dispatch: string; body: string } {
  return { dispatch: "", body: readers.join("\n\n") };
}

function tags(used: readonly Message[], readers: readonly string[], target: Target, plant: Plant | undefined): { dispatch: string; body: string } {
  const rank = (name: string): number => (target.hot?.includes(name) ? target.hot.indexOf(name) : Number.MAX_SAFE_INTEGER);
  const tagged = used.filter((m) => m.tag !== undefined).sort((a, b) => rank(a.name) - rank(b.name));
  const inlined = new Set<string>();
  const cases = tagged.map((m, i) => {
    // PLANT mis-dispatch: two neighbours trade their tags.
    const tag = plant === "mis-dispatch" && i < 2 ? tagged[1 - i]!.tag! : m.tag!;
    const label = `      case 0x${tag.charCodeAt(0).toString(16).padStart(2, "0")}:`;
    // A reader with no loop is written into its case: one call less per message.
    const at = readers[used.indexOf(m)]!;
    const body = at.split("\n").slice(1, -1);
    if (body.some((l) => /\b(for|while) \(/.test(l))) return `${label} return this.read${m.name}(b, s, e); // ${tag}`;
    inlined.add(at);
    return `${label} { // ${tag} ${m.name}\n${body.map((l) => `    ${l}`).join("\n")}\n        return;\n      }`;
  });
  const dispatch = `
  private dispatch(type: number, b: Bytes, s: number, e: number): void {
    switch (type) {
${cases.join("\n")}
      default:
        return;
    }
  }
`;
  const body = [...readers.filter((r) => !inlined.has(r)), ...used.filter((m) => m.tag === undefined).map((m) => `  /** Untagged: the caller frames it. */\n  untagged${m.name}(b: Bytes, s: number, e: number): void {\n    this.read${m.name}(b, s, e);\n  }`)].join("\n\n");
  return { dispatch, body };
}

function reader({ name, fields, closed: isClosed = false }: Message, target: Target, hooks: Hooks, little: boolean, plant: Plant | undefined): string {
  const consumed = new Set(target.consume[name]);
  const known = new Set<string>();
  const walk = (list: readonly Field[], prefix: string): void => list.forEach((f) => (known.add(prefix + f.name), f.of && walk(f.of, `${prefix}${f.name}.`)));
  walk(fields, "");
  for (const c of consumed) if (!known.has(c)) throw new Error(`${name} has no field ${c} in ${target.engine} ${target.version}`);
  const cached = target.cached?.includes(name) === true;
  const closed = hooks.bounded && isClosed;
  const body: string[] = ["let o = s;"];
  if (cached) {
    body.push(`if (this.cached${name}(b, s, e)) return;`);
    hooks.declarations.push(`  protected abstract cached${name}(b: Bytes, s: number, e: number): boolean;`);
  }
  let args: Arg[] = [];
  let repeats = 0;
  const context: string[] = [];
  // Fields behind the last one that is read do not have to be stepped over.
  let last = -1;
  fields.forEach((f, i) => (consumed.has(f.name) ? (last = i) : undefined));
  const own = new Set(fields.map((f) => f.name));
  const { bounded } = hooks;
  // As long as every field has a fixed size, one minimum size at the top covers them. Behind the first
  // other field, the position is compared with the end before anything is handed on.
  let lead = 0;
  let least = 0;
  let fixed = true;
  let ahead = false;
  const check = (): string[] => {
    if (!bounded) return [];
    if (fixed) least = lead;
    if (fixed || !ahead) return [];
    ahead = false;
    return [`if (o > e) ${crossed(name)}`];
  };
  for (let i = 0; i <= last; i++) {
    const f = fields[i]!;
    const wanted = consumed.has(f.name) || (bounded && limited(f)) || fields.some((g) => consumed.has(g.name) && (g.count === f.name || g.size === f.name || g.when?.field === f.name)) || (f.name === "capabilities" && fields.some((g) => g.when?.capability !== undefined));
    const test = condition(name, f, target, own);
    // A condition on a capability the client does not have: the field is never on the wire.
    if (test === false) continue;
    if (f.type === "repeat" || f.type === "zero-list") {
      if (test !== true) throw new Error(`${name}.${f.name}: a conditional repeat is not supported`);
      if (!consumed.has(f.name)) {
        body.push(...skipList(name, f, i === last, little, bounded));
        fixed = false;
        ahead = true;
        continue;
      }
      repeats++;
      if (f.count?.startsWith("context:")) context.push(f.count.slice("context:".length));
      body.push(...check(), ...list(name, f, args, consumed, cached, target, hooks, little, plant, closed && i === last));
      // Each item was compared with the end, and so was the list's terminator.
      fixed = false;
      ahead = false;
      args = [];
      continue;
    }
    const width = test === true ? sizeOf(f) : undefined;
    if (width !== undefined && fixed) lead += width;
    else {
      fixed = false;
      ahead = true;
    }
    if (!wanted) {
      const lines = skip(name, f, little, bounded, plant);
      body.push(...(test === true ? lines : [`if (${test}) {`, ...lines.map((l) => `  ${l}`), "}"]));
      continue;
    }
    const tail = i === fields.length - 1;
    // The last field that is read needs no step, unless the step is what is compared with the end.
    const stop = i === last && test === true && (fixed || !bounded);
    const r = scalar(name, f, f.name, tail, stop, little, bounded, plant);
    if (test === true) body.push(...r.lines);
    else {
      // Absent: the handler is told zero, or an empty range.
      body.push(...r.args.map((a) => `let ${a.name} = 0;`), `if (${test}) {`, ...r.lines.map((l) => `  ${assignOnly(l, r.args)}`), "}");
    }
    // The terminator of the last string was read, inside the message.
    if (f.type === "cstring" && tail && test === true) ahead = false;
    if (bounded) body.push(...limits(name, f, hooks, stop));
    if (consumed.has(f.name)) args.push(...r.args);
  }
  if (closed && fields[last]?.type !== "repeat") throw new Error(`${name}: a closed message has to be read to its last repeat`);
  body.push(...check());
  // Behind `let o`, ahead of every read.
  if (least > 0) body.splice(1, 0, `if (e - s < ${least}) ${crossed(name)}`);
  if (repeats === 0 || args.length > 0) {
    const bytes = args.some((a) => a.type === "range");
    body.push(`this.on${name}(${[...(bytes ? ["b"] : []), ...args.map((a) => a.name)].join(", ")});`);
    hooks.declarations.push(`  protected abstract on${name}(${[...(bytes ? ["b: Bytes"] : []), ...args.map((a) => `${a.name}: number`)].join(", ")}): void;`);
  }
  if (body.length === 2 && body[1] === `this.on${name}();`) body.shift();
  const parameters = ["b: Bytes", "s: number", "e: number", ...context.map((c) => `${c}: number`)].join(", ");
  return `  ${little ? "protected" : "private"} read${name}(${parameters}): void {\n${body.map((l) => `    ${l}`).join("\n")}\n  }`;
}

/** `const x = …` to `x = …` for the variables declared ahead of a condition. */
function assignOnly(line: string, args: readonly Arg[]): string {
  const declared = /^const (\w+) = /.exec(line);
  return declared && args.some((a) => a.name === declared[1]) ? line.slice("const ".length) : line;
}

/** True: always there. False: never. A string: the test that decides while reading. */
function condition(message: string, f: Field, target: Target, own: ReadonlySet<string>): string | boolean {
  if (f.optional === true) {
    const width = FIXED[f.type];
    if (width === undefined) throw new Error(`${message}.${f.name}: only an integer can be optional`);
    return `o + ${width} <= e`;
  }
  const when = f.when;
  if (when === undefined) return true;
  if (when.next !== undefined) return `o < e && b[o] === ${when.next}`;
  if (when.field !== undefined) {
    const values = when.anyOf ?? [when.equals!];
    return values.map((v) => `${when.field} === ${v}`).join(" || ");
  }
  if (when.capability !== undefined) {
    // A message that carries the flags decides for itself; otherwise the client's own do.
    if (own.has("capabilities")) return `(capabilities & ${when.capability}) !== 0`;
    if (target.capabilities !== undefined) return (target.capabilities & when.capability) !== 0;
  }
  throw new Error(`${message}.${f.name}: this conditional field cannot be resolved`);
}

/** One value field: the lines that read it and the arguments it hands on. `tail`: it ends the message. */
function scalar(message: string, f: Field, local: string, tail: boolean, stop: boolean, little: boolean, bounded: boolean, plant: Plant | undefined): { lines: string[]; args: Arg[] } {
  const width = FIXED[f.type];
  const number = little ? readLittle : read;
  if (width !== undefined) {
    // PLANT drop-field: the value is stepped over and reported as zero.
    const value = plant === "drop-field" && (f.name === "typeOid" || f.name === "charset") ? "0" : number(f.type, "o");
    return { lines: [`const ${local} = ${value};`, ...(stop ? [] : [`o += ${width};`])], args: [{ name: local, type: "number" }] };
  }
  const range = (a: string, b: string): Arg[] => [{ name: a, type: "range" }, { name: b, type: "range" }];
  switch (f.type) {
    case "lenenc":
      return { lines: [`const ${local} = lenenc(b, o);`, ...(stop ? [] : ["o = at;"])], args: [{ name: local, type: "number" }] };
    case "lenenc-bytes":
      return { lines: [`const ${local}Length = lenenc(b, o);`, `const ${local}Start = at;`, `const ${local}End = ${local}Start + ${local}Length;`, ...(stop ? [] : [`o = ${local}End;`])], args: range(`${local}Start`, `${local}End`) };
    case "lenenc-nullable": {
      // A null is one marker byte and a length of -1.
      const lines = [`let ${local}Start = o;`, `let ${local}Length = -1;`, "if (b[o] === 0xfb) o += 1;", "else {", `  ${local}Length = lenenc(b, o);`, `  ${local}Start = at;`, `  o = at + ${local}Length;`, "}"];
      return { lines, args: range(`${local}Start`, `${local}Length`) };
    }
    case "cstring": {
      // The terminator of the last string is the last byte of the message: no scan.
      const lines = [`const ${local}Start = o;`, `const ${local}End = ${tail ? "e - 1" : "b.indexOf(0, o)"};`];
      if (bounded) lines.push(`if (${tail ? `${local}End < ${local}Start || b[${local}End] !== 0` : `${local}End < 0 || ${local}End >= e`}) throw new Error("unterminated string");`);
      if (!stop && !(tail && bounded)) lines.push(`o = ${local}End + 1;`);
      return { lines, args: range(`${local}Start`, `${local}End`) };
    }
    case "nbytes": {
      const lines = [`const ${local}Length = ${number("i32", "o")};`, "o += 4;", `const ${local}Start = o;`];
      if (!stop) lines.push(`if (${local}Length > 0) o += ${local}Length;`);
      // Only -1 is null.
      if (bounded) lines.push(`else if (${local}Length < -1) throw new Error("a length below -1");`);
      return { lines, args: range(`${local}Start`, `${local}Length`) };
    }
    case "bytes": {
      if (typeof f.size === "string") return { lines: [`const ${local}Start = o;`, `const ${local}End = ${local}Start + ${f.size};`, ...(stop ? [] : [`o = ${local}End;`])], args: range(`${local}Start`, `${local}End`) };
      if (f.size !== undefined) return { lines: [`const ${local}Start = o;`, ...(stop ? [] : [`o += ${f.size};`]), `const ${local}End = ${local}Start + ${f.size};`], args: range(`${local}Start`, `${local}End`) };
      return { lines: [`const ${local}Start = o;`, `const ${local}End = e;`], args: range(`${local}Start`, `${local}End`) };
    }
    default:
      throw new Error(`${message}.${f.name}: ${f.type} is not supported`);
  }
}

function skip(message: string, f: Field, little: boolean, bounded: boolean, plant: Plant | undefined): string[] {
  const width = FIXED[f.type];
  // PLANT short-skip: one byte short.
  if (width !== undefined) return [`o += ${plant === "short-skip" && (f.name === "format" || f.name === "warnings") ? width - 1 : width};`];
  if (f.type === "cstring") return ["o = b.indexOf(0, o) + 1;", ...(bounded ? ['if (o === 0) throw new Error("unterminated string");'] : [])];
  if (f.type === "bytes" && typeof f.size === "number") return [`o += ${f.size};`];
  if (f.type === "nbytes" && bounded) throw new Error(`${message}.${f.name}: a value the server sends is read, not stepped over`);
  if (f.type === "nbytes") return [`o += 4 + Math.max(0, ${(little ? readLittle : read)("i32", "o")});`];
  if (f.type === "lenenc") return ["o = pastLenenc(b, o);"];
  if (f.type === "lenenc-bytes") return ["o = lenenc(b, o) + at;"];
  throw new Error(`${message}.${f.name}: cannot step over ${f.type}`);
}

/** Merges `o += 4; o += 2;` into one step. */
function merge(lines: string[]): string[] {
  const out: string[] = [];
  let sum = 0;
  const flush = (): void => {
    if (sum > 0) out.push(`o += ${sum};`);
    sum = 0;
  };
  for (const line of lines) {
    const step = /^o \+= (\d+);$/.exec(line);
    if (step) sum += Number(step[1]);
    else {
      flush();
      out.push(line);
    }
  }
  flush();
  return out;
}

function loop(message: string, f: Field): string {
  if (f.type === "zero-list") return "while (o < e && b[o] !== 0) {";
  return `for (let i = 0; i < ${f.count!.replace("context:", "")}; i++) {`;
}

function skipList(message: string, f: Field, stop: boolean, little: boolean, bounded: boolean): string[] {
  if (stop) return [];
  const inner = merge(f.of!.flatMap((g) => skip(message, g, little, bounded, undefined)));
  return [loop(message, f), ...inner.map((l) => `  ${l}`), "}", ...(f.type === "zero-list" ? ["o += 1;"] : [])];
}

function list(message: string, f: Field, before: Arg[], consumed: Set<string>, cached: boolean, target: Target, hooks: Hooks, little: boolean, plant: Plant | undefined, closed: boolean): string[] {
  const { bounded } = hooks;
  const hook = `${message}${upper(f.name)}`;
  const context = `T${hook}`;
  hooks.generics.push(context);
  const item: string[] = [];
  const args: Arg[] = [];
  for (const g of f.of!) {
    if (g.when !== undefined || g.of !== undefined) throw new Error(`${message}.${f.name}.${g.name}: not supported inside a repeat`);
    if (!consumed.has(`${f.name}.${g.name}`)) {
      item.push(...skip(message, g, little, bounded, plant));
      continue;
    }
    // Inside a repeat every field is followed by the next item, so none of them may stop early.
    const r = scalar(message, g, g.name, false, false, little, bounded, plant);
    item.push(...r.lines);
    args.push(...r.args);
  }
  const bytes = args.some((a) => a.type === "range");
  const index = f.type === "repeat" ? ["i"] : [];
  const end = `if (o > e) ${crossed(message)}`;
  if (bounded) item.push(end);
  const hand = `this.item${hook}(${[`${f.name}List`, ...index, ...(bytes ? ["b"] : []), ...args.map((a) => a.name)].join(", ")});`;
  const rangesBefore = before.some((a) => a.type === "range");
  const local = `${f.name}List`;
  if (f.count?.startsWith("context:")) before = [...before, { name: f.count.slice("context:".length), type: "number" }];
  const open = `const ${local} = this.begin${hook}(${[...(rangesBefore ? ["b"] : []), ...before.map((a) => a.name)].join(", ")});`;
  const close = `this.end${hook}(${cached ? `${local}, b, s, e` : local});`;
  hooks.declarations.push(
    `  protected abstract begin${hook}(${[...(rangesBefore ? ["b: Bytes"] : []), ...before.map((a) => `${a.name}: number`)].join(", ")}): ${context};`,
    `  protected abstract item${hook}(${[`list: ${context}`, ...index.map((i) => `${i}: number`), ...(bytes ? ["b: Bytes"] : []), ...args.map((a) => `${a.name}: number`)].join(", ")}): void;`,
    `  protected abstract end${hook}(list: ${context}${cached ? ", b: Bytes, s: number, e: number" : ""}): void;`,
  );
  const run = (handler: readonly string[]): string[] => [loop(message, f), ...merge([...item, ...handler]).map((l) => `  ${l}`), "}", ...(f.type === "zero-list" ? ["o += 1;", ...(bounded ? [end] : [])] : [])];
  const exact = closed ? [`if (o !== e) throw new Error("${message} does not end with its last field");`] : [];
  if (!target.guarded?.includes(message)) return [open, ...run([hand]), ...exact, close];
  hooks.declarations.push(`  protected abstract failed${hook}(error: unknown): void;`);
  // PLANT caught-bound: the bound inside the handler's `try`, where its error is taken for the handler's.
  if (plant === "caught-bound") return [open, "try {", ...run([hand]).map((l) => `  ${l}`), "} catch (error) {", `  this.failed${hook}(error);`, "  return;", "}", ...exact, close];
  return [
    open,
    "let failed = false;",
    ...run([
      "// A handler that throws fails its own statement, not the socket's data handler. The rest of the",
      "// message is still held to its end: only the handler is in the `try`.",
      "if (failed) continue;",
      "try {",
      `  ${hand}`,
      "} catch (error) {",
      "  failed = true;",
      `  this.failed${hook}(error);`,
      "}",
    ]),
    ...exact,
    "if (failed) return;",
    close,
  ];
}
