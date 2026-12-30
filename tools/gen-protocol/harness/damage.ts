// The answers of the golden traces (ADR 080) as bytes again, and each of their lengths and counts made
// wrong (ADR 081). A trace is text: what it masks is written here as `x`, and its server is not needed.
// Test code.
import { readdirSync, readFileSync } from "node:fs";
import { parseTrace, type TraceLine } from "../../../src/verify/recorder/index.ts";

type Width = "u8" | "i16" | "i32" | "lenenc";
/** A length or a count: what it is, where in the body it stands, and how it is written. */
interface Mark {
  readonly name: string;
  readonly at: number;
  readonly width: Width;
}
export interface Message {
  readonly name: string;
  /** PostgreSQL. */
  readonly tag?: string;
  readonly body: Buffer;
  readonly marks: readonly Mark[];
}

class Body {
  private readonly parts: Buffer[] = [];
  private size = 0;
  readonly marks: Mark[] = [];
  raw(b: Buffer | number[]): this {
    const part = Buffer.from(b as Buffer);
    this.parts.push(part);
    this.size += part.length;
    return this;
  }
  int(n: number, width: number): this {
    const b = Buffer.alloc(width);
    if (width === 4) b.writeInt32BE(n | 0);
    else b.writeUInt16BE(n & 0xffff);
    return this.raw(b);
  }
  little(n: number, width: number): this {
    return this.raw(Array.from({ length: width }, (_, i) => Math.floor(n / 256 ** i) & 0xff));
  }
  z(text: string): this {
    return this.raw(Buffer.from(`${text}\0`));
  }
  mark(name: string, width: Width): this {
    this.marks.push({ name, at: this.size, width });
    return this;
  }
  lenenc(name: string, n: number): this {
    return this.mark(name, "lenenc").raw(n < 0xfb ? [n] : [0xfc, n & 0xff, n >> 8]);
  }
  string(name: string, value: Buffer | string): this {
    const b = Buffer.from(value as string);
    return this.lenenc(name, b.length).raw(b);
  }
  done(name: string, tag?: string): Message {
    return { name, ...(tag === undefined ? {} : { tag }), body: Buffer.concat(this.parts), marks: this.marks };
  }
}

/** A masked text is an `x`, a placeholder of the recorder a number. */
const plain = (text: unknown): string => (text === "*" ? "x" : String(text).replace(/^<.*>$/, "7"));
type Kept = { readonly v?: string; readonly x?: string } | null;
const cell = (value: Kept): Buffer => (value!.x === undefined ? Buffer.from(plain(value!.v)) : Buffer.from(value!.x, "hex"));

const NOTHING: Readonly<Record<string, string>> = { ParseComplete: "1", BindComplete: "2", CloseComplete: "3", NoData: "n", PortalSuspended: "s", EmptyQueryResponse: "I", CopyDone: "c" };

/** One line of a PostgreSQL server. Undefined: not a message our core has a use for. */
function postgres(line: TraceLine): Message | undefined {
  const b = new Body();
  const name = line.m!;
  if (NOTHING[name] !== undefined) return b.done(name, NOTHING[name]);
  switch (name) {
    case "AuthenticationOk":
      return b.int(0, 4).done(name, "R");
    case "ParameterStatus":
      return b.z(plain(line.name)).z(plain(line.value)).done(name, "S");
    case "BackendKeyData":
      return b.int(7, 4).int(9, 4).done(name, "K");
    case "ReadyForQuery":
      return b.raw(Buffer.from(line.status as string)).done(name, "Z");
    case "CommandComplete":
      return b.z(line.tag as string).done(name, "C");
    case "CopyData":
      return b.raw(Buffer.from("x\n")).done(name, "d");
    case "NotificationResponse":
      return b.int(7, 4).z("x").z("x").done(name, "A");
    case "ParameterDescription": {
      const types = line.paramTypes as number[];
      b.mark("count", "i16").int(types.length, 2);
      for (const type of types) b.int(type, 4);
      return b.done(name, "t");
    }
    case "CopyInResponse":
    case "CopyOutResponse": {
      const formats = line.columnFormats as number[];
      b.raw([line.format as number]).mark("count", "i16").int(formats.length, 2);
      for (const format of formats) b.int(format, 2);
      return b.done(name, name === "CopyInResponse" ? "G" : "H");
    }
    case "RowDescription": {
      const columns = line.columns as Record<string, number | string>[];
      b.mark("count", "i16").int(columns.length, 2);
      for (const c of columns) b.z(plain(c.name)).int(c.table as number, 4).int(c.attribute as number, 2).int(c.type as number, 4).int(c.size as number, 2).int(c.modifier as number, 4).int(c.format as number, 2);
      return b.done(name, "T");
    }
    case "DataRow": {
      const values = line.values as Kept[];
      b.mark("count", "i16").int(values.length, 2);
      // The -1 of a null is not a length: one more is 0, which is a right message with an empty value.
      values.forEach((value, i) => (value === null ? b.int(-1, 4) : b.mark(`value ${i}`, "i32").int(cell(value).length, 4).raw(cell(value))));
      return b.done(name, "D");
    }
    case "ErrorResponse":
    case "NoticeResponse": {
      const known: Record<string, unknown> = { S: line.severityName, V: line.severity, C: line.code };
      for (const field of line.present as string) b.z(field + plain(known[field] ?? "*"));
      return b.raw([0]).done(name, name === "ErrorResponse" ? "E" : "N");
    }
    default:
      return undefined;
  }
}

function family(line: TraceLine, version: string): Message | undefined {
  const b = new Body();
  const name = line.m!;
  switch (name) {
    case "Greeting": {
      const flags = line.flags as number;
      b.raw([10]).z(version).little(7, 4).raw(Buffer.alloc(8, 1)).raw([0]).little(flags & 0xffff, 2).raw([line.charset as number]).little(line.status as number, 2).little(flags >>> 16, 2);
      return b.mark("authentication data", "u8").raw([21]).raw(Buffer.alloc(10)).raw(Buffer.alloc(12, 2)).raw([0]).z("mysql_native_password").done(name);
    }
    case "AuthSwitchRequest":
      return b.raw([0xfe]).z("mysql_native_password").raw(Buffer.alloc(20, 3)).raw([0]).done(name);
    case "Ok":
    case "EndOfRows": {
      const status = line.status as number;
      b.raw([name === "Ok" ? 0 : 0xfe]).raw([line.affectedRows as number, 0]).little(status, 2).little(line.warnings as number, 2);
      if (line.info === undefined && (status & 0x4000) === 0) return b.done(name);
      b.string("message", line.info === undefined ? "" : "x");
      if ((status & 0x4000) === 0) return b.done(name);
      const entries = new Body();
      for (const e of (line.state ?? []) as Record<string, string | number>[]) {
        const data = new Body();
        if (e.kind === 5) data.string("transaction state", e.tx as string);
        else if (e.kind === 0) data.string("variable", e.name as string).string("variable's value", plain(e.value));
        else data.string("schema", plain(e.other));
        const d = data.done("");
        entries.raw([e.kind as number]).lenenc("state entry", d.body.length);
        shift(entries, d);
      }
      const all = entries.done("");
      b.lenenc("state", all.body.length);
      shift(b, all);
      return b.done(name);
    }
    case "Err":
      return b.raw([0xff]).little(line.errno as number, 2).raw(Buffer.from(`#${line.code as string}x`)).done(name);
    case "ColumnCount":
      if (line.metadata !== undefined || line.len === 6) return undefined;
      return b.lenenc("count", line.columns as number).done(name);
    case "ColumnDefinition": {
      for (const field of ["catalog", "schema", "table", "orgTable", "name", "orgName"]) b.string(field, plain(line[field]));
      // Only a client that asks for it gets the extended metadata of MariaDB: our core does not.
      if (line.extended !== undefined) return undefined;
      return b.lenenc("fixed part", 12).little(line.charset as number, 2).little(1, 4).raw([line.type as number]).little(line.flags as number, 2).raw([0, 0, 0]).done(name);
    }
    case "Row": {
      (line.values as Kept[]).forEach((value, i) => (value === null ? b.raw([0xfb]) : b.string(`value ${i}`, cell(value))));
      return b.done(name);
    }
    default:
      return undefined;
  }
}
/** Puts a part, with its marks, behind what `b` holds. */
function shift(b: Body, part: Message): void {
  const from = b.done("").body.length;
  b.raw(part.body);
  for (const m of part.marks) b.marks.push({ ...m, at: from + m.at });
}

export type Change = "one less" | "one more" | "maximum" | "-2" | "maximum, 8 bytes" | "2^53 - 1";
export interface Damage {
  readonly message: number;
  readonly mark: "frame" | Mark;
  readonly change: Change;
}

/** The messages as a server sends them, one length of one of them wrong. */
export function bytesOf(messages: readonly Message[], sequences: boolean, damage?: Damage): Buffer {
  return Buffer.concat(
    messages.map((m, i) => {
      let body = m.body;
      const hit = damage?.message === i ? damage : undefined;
      if (hit !== undefined && hit.mark !== "frame") body = wrong(body, hit.mark, hit.change);
      const header = Buffer.alloc(sequences ? 4 : 5);
      const length = body.length + (sequences ? 0 : 4);
      const told = hit?.mark !== "frame" ? length : hit.change === "one less" ? length - 1 : hit.change === "one more" ? length + 1 : hit.change === "-2" ? -2 : sequences ? 0xffffff : 0x7fffffff;
      if (sequences) {
        header.writeUIntLE(told, 0, 3);
        header[3] = i & 0xff;
      } else {
        header.write(m.tag!, "latin1");
        header.writeInt32BE(told, 1);
      }
      return Buffer.concat([header, body]);
    }),
  );
}

function wrong(body: Buffer, { at, width }: Mark, change: Change): Buffer {
  const out = Buffer.from(body);
  if (width === "i32") out.writeInt32BE(change === "maximum" ? 0x7fffffff : change === "-2" ? -2 : body.readInt32BE(at) + (change === "one less" ? -1 : 1), at);
  else if (width === "i16") out.writeUInt16BE((change === "maximum" ? 0xffff : change === "-2" ? 0xfffe : body.readUInt16BE(at) + (change === "one less" ? -1 : 1)) & 0xffff, at);
  // The packet grows with it: its own length stays right.
  else if (change === "maximum, 8 bytes" || change === "2^53 - 1") return Buffer.concat([body.subarray(0, at), Buffer.from(change === "2^53 - 1" ? "feffffffffffff1f00" : "feffffffffffffffff", "hex"), body.subarray(at + 1)]);
  else out[at] = change === "maximum" ? 0xfa : body[at]! + (change === "one less" ? -1 : 1);
  return out;
}

export function damages(messages: readonly Message[], sequences: boolean): Damage[] {
  const out: Damage[] = [];
  messages.forEach((m, message) => {
    for (const mark of ["frame", ...m.marks] as const) {
      const changes: Change[] = ["one less", "one more", "maximum"];
      if (!sequences) changes.push("-2");
      else if (mark !== "frame" && mark.width === "lenenc") changes.push("maximum, 8 bytes", "2^53 - 1");
      for (const change of changes) out.push({ message, mark, change });
    }
  });
  return out;
}

/** What one statement, or one release, of a trace was answered. */
export interface Answer {
  /** The first trace that has it. */
  readonly from: string;
  readonly command: "query" | "reset";
  readonly messages: readonly Message[];
}

const root = new URL("../../../traces/", import.meta.url).pathname;
type Engine = "postgres" | "mysql" | "mariadb";

const masks = (value: unknown): boolean => (typeof value === "object" && value !== null ? Object.values(value).some(masks) : typeof value === "string" && /^(\*|<.*>)$/.test(value));

/** Where nothing of a message is masked, its bytes here are as many as the server's were. */
function sized(line: TraceLine, message: Message | undefined): Message | undefined {
  if (message === undefined || line.len === undefined || line.n !== undefined || masks(line)) return message;
  const length = message.body.length + (message.tag === undefined ? 4 : 5);
  if (length !== line.len) throw new Error(`${line.m} has ${length} bytes, and the trace says ${line.len}`);
  return message;
}

/** The login our driver makes there, and every different answer of the engine's traces, reference drivers' included. */
export function answers(engine: Engine): { login: Message[]; answers: Answer[] } {
  let login: Message[] = [];
  const found = new Map<string, Answer>();
  for (const series of readdirSync(root + engine).sort()) {
    for (const file of readdirSync(`${root}${engine}/${series}`).sort()) {
      const { header, lines } = parseTrace(readFileSync(`${root}${engine}/${series}/${file}`, "utf8"));
      const encode = (line: TraceLine): Message | undefined => sized(line, engine === "postgres" ? postgres(line) : family(line, header.server));
      const own = lines.filter((l) => l.c === 0);
      if (file === "okdriver-login.trace") login = own.filter((l) => l.d === "<").map((l) => encode(l)!);
      const add = (command: Answer["command"], part: readonly TraceLine[]): void => {
        const messages = part.map(encode);
        if (part.length === 0 || messages.includes(undefined)) return;
        const key = command + bytesOf(messages as Message[], engine !== "postgres").toString("hex");
        if (!found.has(key)) found.set(key, { from: `${engine}/${series}/${file}`, command, messages: messages as Message[] });
      };
      let part: TraceLine[] = [];
      if (engine === "postgres") {
        // An answer ends with ReadyForQuery; the first is the login's.
        let first = true;
        for (const line of own.filter((l) => l.d === "<")) {
          part.push(line);
          if (line.m !== "ReadyForQuery") continue;
          if (!first) add("query", part);
          first = false;
          part = [];
        }
        continue;
      }
      // One statement in one write, or the release's; a flight of the login or of a ping belongs to the core.
      let sent: TraceLine[] = [];
      const flush = (): void => {
        const names = sent.map((l) => l.m);
        const reset = names[0] === "ComResetConnection" && names.includes("ComInitDb");
        // Several results are not something the core reads.
        const single = names.length === 1 && names[0] === "ComQuery" && part.filter((l) => l.m === "Ok" || l.m === "Err" || l.m === "EndOfRows").length === 1;
        if (part.length > 0 && (single || (reset && file.startsWith("okdriver-")))) add(reset ? "reset" : "query", part);
        [sent, part] = [[], []];
      };
      for (const line of own) {
        if (line.d === ">" && part.length > 0) flush();
        (line.d === ">" ? sent : part).push(line);
      }
      flush();
    }
  }
  return { login, answers: [...found.values()] };
}

const encoded = (engine: Engine, lines: readonly Record<string, unknown>[]): Message[] =>
  lines.map((line) => (engine === "postgres" ? postgres(line as unknown as TraceLine) : family(line as unknown as TraceLine, ""))!);

/** An answer of `rows` rows, each of `columns` text columns. */
export const rowsOf = (engine: Engine, columns: number, rows: number, value: string): Message[] => table(engine, Array.from({ length: rows }, () => Array.from({ length: columns }, () => value)));

function table(engine: Engine, rows: readonly (readonly string[])[]): Message[] {
  const names = rows[0]!.map((_, i) => (i === 0 ? "v" : `v${i}`));
  const values = (row: readonly string[]): Kept[] => row.map((v) => ({ v }));
  return encoded(
    engine,
    engine === "postgres"
      ? [
          { m: "ParseComplete" },
          { m: "BindComplete" },
          { m: "RowDescription", columns: names.map((name) => ({ name, table: 0, attribute: 0, type: 25, size: -1, modifier: -1, format: 0 })) },
          ...rows.map((row) => ({ m: "DataRow", values: values(row) })),
          { m: "CommandComplete", tag: `SELECT ${rows.length}` },
          { m: "ReadyForQuery", status: "I" },
        ]
      : [
          { m: "ColumnCount", columns: names.length },
          ...names.map((name) => ({ m: "ColumnDefinition", catalog: "def", schema: "", table: "", orgTable: "", name, orgName: "", charset: 45, type: 253, flags: 0 })),
          ...rows.map((row) => ({ m: "Row", values: values(row) })),
          { m: "EndOfRows", affectedRows: 0, status: 2, warnings: 0 },
        ],
  );
}

/** The answer to the statement behind: one row, of a word that is nowhere else. */
export const BEHIND = "belongs-to-the-next-caller";
export const behind = (engine: Engine): Message[] => table(engine, [[BEHIND]]);
/** The server's word that it runs nothing for the connection asked about (ADR 075). */
export const idle = (engine: Engine): Message[] => (engine === "postgres" ? table(engine, [["idle", "ClientRead"]]) : table(engine, [["Sleep"]]));
