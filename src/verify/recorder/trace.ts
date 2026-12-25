// Reading a trace back: the first difference between two, and what a conversation cost on the wire
// (ADR 079). Errors name a line by its number and never quote it.
import { TRACE_FORMAT } from "./recorder.ts";

export interface TraceHeader {
  readonly format: string;
  readonly engine: string;
  readonly server: string;
  readonly runtime: string;
  readonly source: string;
  readonly masked: readonly string[];
  readonly kept: readonly string[];
}

export interface TraceLine {
  readonly c: number;
  readonly d?: ">" | "<";
  readonly m?: string;
  readonly mark?: string;
  readonly lost?: string;
  readonly cut?: number;
  /** Messages this line stands for. Absent: one. */
  readonly n?: number;
  /** Their bytes, headers included. Absent in the login, where a length hints at a credential. */
  readonly len?: number;
  /** Writes that began with these messages. */
  readonly w?: number;
  readonly [field: string]: unknown;
}

export interface Trace {
  readonly header: TraceHeader;
  readonly lines: readonly TraceLine[];
}

export function parseTrace(text: string): Trace {
  const rows = text.split("\n");
  if (rows.at(-1) === "") rows.pop();
  const parsed = rows.map((row, i) => {
    let value: unknown;
    try {
      value = JSON.parse(row);
    } catch {
      value = undefined;
    }
    if (typeof value !== "object" || value === null || (i > 0 && typeof (value as { c?: unknown }).c !== "number")) throw new Error(`line ${i + 1} is not a line of a wire trace`);
    return value;
  });
  const header = parsed[0] as TraceHeader | undefined;
  if (header?.format !== TRACE_FORMAT) throw new Error(`not a trace of format ${TRACE_FORMAT}`);
  return { header, lines: parsed.slice(1) as TraceLine[] };
}

const byConnection = (trace: Trace): Map<number, TraceLine[]> => {
  const out = new Map<number, TraceLine[]>();
  for (const line of trace.lines) {
    const lines = out.get(line.c);
    if (lines === undefined) out.set(line.c, [line]);
    else lines.push(line);
  }
  return out;
};

export interface Difference {
  /** Undefined: the headers differ. */
  readonly connection?: number;
  readonly direction?: ">" | "<";
  /** Which message of this connection and direction, from 0. */
  readonly index?: number;
  readonly message?: string;
  readonly field: string;
  /** What each side holds there; undefined where it holds nothing. */
  readonly a: unknown;
  readonly b: unknown;
}

/**
 * The first difference. Not compared: the server's version, the runtime, the source, the writes (chunk
 * boundaries), and the length of a message that holds a masked field, which follows from what was masked.
 */
export function compare(a: Trace | string, b: Trace | string): Difference | undefined {
  const [left, right] = [a, b].map((t) => (typeof t === "string" ? parseTrace(t) : t)) as [Trace, Trace];
  for (const field of ["engine", "kept"] as const) {
    const [x, y] = [left.header[field], right.header[field]];
    if (JSON.stringify(x) !== JSON.stringify(y)) return { field: `header.${field}`, a: x, b: y };
  }
  const [mine, theirs] = [byConnection(left), byConnection(right)];
  for (let c = 0; c < Math.max(mine.size, theirs.size); c++) {
    const [x, y] = [mine.get(c) ?? [], theirs.get(c) ?? []];
    const counted = { ">": 0, "<": 0 };
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const [p, q] = [x[i], y[i]];
      const line = (p ?? q)!;
      const place = { connection: c, ...(line.d === undefined ? {} : { direction: line.d, index: counted[line.d] }), ...(line.m === undefined ? {} : { message: line.m }) };
      if (p === undefined || q === undefined) return { ...place, field: line.mark === undefined ? "m" : "mark", a: p?.m ?? p?.mark, b: q?.m ?? q?.mark };
      const masked = hasMask(p) || hasMask(q);
      const keys = new Set(["mark", "d", "m", "lost", "cut", ...Object.keys(p), ...Object.keys(q)]);
      for (const key of keys) {
        if (key === "c" || key === "w" || (key === "len" && masked)) continue;
        const d = differs(p[key], q[key], key);
        if (d !== undefined) return { ...place, ...d };
      }
      if (p.d !== undefined && p.lost === undefined) counted[p.d] += p.n ?? 1;
    }
  }
  return undefined;
}

/** The innermost place at which two values differ, such as `columns.0.type`. */
function differs(a: unknown, b: unknown, path: string): { field: string; a: unknown; b: unknown } | undefined {
  if (JSON.stringify(a) === JSON.stringify(b)) return undefined;
  if (typeof a === "object" && typeof b === "object" && a !== null && b !== null) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = differs((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], `${path}.${key}`);
      if (d !== undefined) return d;
    }
  }
  return { field: path, a, b };
}

const hasMask = (value: unknown): boolean => value === "*" || (typeof value === "object" && value !== null && Object.values(value).some(hasMask));

export interface Count {
  readonly messages: { readonly client: number; readonly server: number };
  /** Of the messages whose length is written. */
  readonly bytes: { readonly client: number; readonly server: number };
  /** Messages of the login, whose lengths are not written and so not in `bytes`. */
  readonly unsized: number;
  /** Writes of the client; through a proxy, the chunks the proxy read from it. */
  readonly writes: number;
  readonly roundTrips: number;
  /** Connections of which some part could not be read: the figures leave it out. */
  readonly lost: number;
}

/**
 * The cost of the whole trace, or of what lies between two marks.
 *
 * A round trip is a turn of one connection from the client to the server and back: it is counted at each
 * message of the server whose predecessor on that connection, in the order recorded, is a message of the
 * client. Commands sent together and answered together are one. A command that is never answered adds
 * none of its own. A client that sends on while an answer is still arriving counts each turn, so the figure
 * is then an upper bound on the waits.
 */
export function count(trace: Trace | string, between: { from?: string; to?: string } = {}): Count {
  const parsed = typeof trace === "string" ? parseTrace(trace) : trace;
  const messages = { client: 0, server: 0 };
  const bytes = { client: 0, server: 0 };
  let [unsized, writes, roundTrips, lost] = [0, 0, 0, 0];
  let found = between.from === undefined;
  let ended = between.to === undefined;
  for (const lines of byConnection(parsed).values()) {
    let inside = between.from === undefined;
    let done = false;
    let previous: ">" | "<" | undefined;
    for (const line of lines) {
      if (line.mark !== undefined) {
        if (!inside && !done && line.mark === between.from) inside = found = true;
        else if (inside && line.mark === between.to) [inside, done, ended] = [false, true, true];
        continue;
      }
      if (line.lost !== undefined) {
        if (inside) lost++;
        continue;
      }
      const turn = line.d === "<" && previous === ">";
      previous = line.d;
      if (!inside) continue;
      writes += line.w ?? 0;
      if (line.cut !== undefined) continue;
      if (turn) roundTrips++;
      const side = line.d === ">" ? "client" : "server";
      messages[side] += line.n ?? 1;
      if (line.len === undefined) unsized += line.n ?? 1;
      else bytes[side] += line.len;
    }
  }
  if (!found || !ended) throw new Error("the trace has no mark of that name");
  return { messages, bytes, unsized, writes, roundTrips, lost };
}
