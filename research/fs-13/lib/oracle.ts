// The independent oracle: messages are written as plain values, encoded to bytes here, and the events they must produce are written
// out here too, without parsing anything. It shares no code with the cores or the generator (only the text format of lib/sinks.ts).
import { fmt, hex } from './sinks.ts';

const enc = new TextEncoder();
export type Col = Uint8Array | null;
export interface FieldDesc { name: string; tableOid: number; column: number; typeOid: number; typeSize: number; typeMod: number; format: number }
export type Msg =
  | { k: 'AuthOk' } | { k: 'AuthCleartext' } | { k: 'AuthMD5'; salt: number[] } | { k: 'AuthSASL'; mechs: string[] }
  | { k: 'AuthSASLContinue'; data: number[] } | { k: 'AuthSASLFinal'; data: number[] } | { k: 'AuthOther'; code: number; data: number[] }
  | { k: 'ParameterStatus'; name: string; value: string } | { k: 'BackendKeyData'; pid: number; secret: number } | { k: 'ReadyForQuery'; status: number }
  | { k: 'RowDescription'; fields: FieldDesc[] } | { k: 'DataRow'; columns: Col[] } | { k: 'CommandComplete'; tag: string }
  | { k: 'ErrorResponse'; fields: [number, string][] } | { k: 'NoticeResponse'; fields: [number, string][] }
  | { k: 'ParseComplete' } | { k: 'BindComplete' }
  | { k: 'Other'; tag: number; body: number[] }          // a tag outside the subset
  | { k: 'BadLength'; tag: number; length: number };     // a header whose length field is outside [4, 2^30 + 4]

const i32 = (v: number): number[] => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const i16 = (v: number): number[] => [(v >>> 8) & 255, v & 255];
const cstr = (s: string): number[] => [...enc.encode(s), 0];
const frame = (tag: string | number, body: number[] | Uint8Array): number[] => [typeof tag === 'string' ? tag.charCodeAt(0) : tag, ...i32(body.length + 4), ...body];

/** Bytes of one message. */
export const encode = (m: Msg): Uint8Array => {
  switch (m.k) {
    case 'AuthOk': return Uint8Array.from(frame('R', i32(0)));
    case 'AuthCleartext': return Uint8Array.from(frame('R', i32(3)));
    case 'AuthMD5': return Uint8Array.from(frame('R', [...i32(5), ...m.salt]));
    case 'AuthSASL': return Uint8Array.from(frame('R', [...i32(10), ...m.mechs.flatMap(cstr), 0]));
    case 'AuthSASLContinue': return Uint8Array.from(frame('R', [...i32(11), ...m.data]));
    case 'AuthSASLFinal': return Uint8Array.from(frame('R', [...i32(12), ...m.data]));
    case 'AuthOther': return Uint8Array.from(frame('R', [...i32(m.code), ...m.data]));
    case 'ParameterStatus': return Uint8Array.from(frame('S', [...cstr(m.name), ...cstr(m.value)]));
    case 'BackendKeyData': return Uint8Array.from(frame('K', [...i32(m.pid), ...i32(m.secret)]));
    case 'ReadyForQuery': return Uint8Array.from(frame('Z', [m.status]));
    case 'RowDescription': return Uint8Array.from(frame('T', [...i16(m.fields.length), ...m.fields.flatMap((f) => [...cstr(f.name), ...i32(f.tableOid), ...i16(f.column), ...i32(f.typeOid), ...i16(f.typeSize), ...i32(f.typeMod), ...i16(f.format)])]));
    case 'DataRow': {
      const out: number[] = [...i16(m.columns.length)];
      for (const c of m.columns) { if (c === null) out.push(...i32(-1)); else { out.push(...i32(c.length)); for (const b of c) out.push(b); } }
      return Uint8Array.from(frame('D', out));
    }
    case 'CommandComplete': return Uint8Array.from(frame('C', cstr(m.tag)));
    case 'ErrorResponse': return Uint8Array.from(frame('E', [...m.fields.flatMap(([c, v]) => [c, ...cstr(v)]), 0]));
    case 'NoticeResponse': return Uint8Array.from(frame('N', [...m.fields.flatMap(([c, v]) => [c, ...cstr(v)]), 0]));
    case 'ParseComplete': return Uint8Array.from(frame('1', []));
    case 'BindComplete': return Uint8Array.from(frame('2', []));
    case 'Other': return Uint8Array.from(frame(m.tag, m.body));
    case 'BadLength': return Uint8Array.from([m.tag, ...i32(m.length)]);
  }
};

/** Events the message must produce, in canonical text. A BadLength message produces the error text from `expectedError`, not events. */
export const expected = (m: Msg): string[] => {
  switch (m.k) {
    case 'AuthOk': return [fmt('authenticationOk')];
    case 'AuthCleartext': return [fmt('authenticationCleartextPassword')];
    case 'AuthMD5': return [fmt('authenticationMD5Password', m.salt.map((b) => (b + 256).toString(16).slice(1)).join(''))];
    case 'AuthSASL': return [fmt('authenticationSASL'), ...m.mechs.map((x) => fmt('authenticationSASLMechanism', x))];
    case 'AuthSASLContinue': return [fmt('authenticationSASLContinue', hex(Uint8Array.from(m.data), 0, m.data.length))];
    case 'AuthSASLFinal': return [fmt('authenticationSASLFinal', hex(Uint8Array.from(m.data), 0, m.data.length))];
    case 'AuthOther': return [fmt('authenticationUnknown', m.code, hex(Uint8Array.from(m.data), 0, m.data.length))];
    case 'ParameterStatus': return [fmt('parameterStatus', m.name, m.value)];
    case 'BackendKeyData': return [fmt('backendKeyData', m.pid, m.secret)];
    case 'ReadyForQuery': return [fmt('readyForQuery', m.status)];
    case 'RowDescription': return [fmt('rowDescription', m.fields.length), ...m.fields.map((f) => fmt('rowDescriptionField', f.name, f.tableOid, f.column, f.typeOid, f.typeSize, f.typeMod, f.format))];
    case 'DataRow': return [fmt('dataRow', m.columns.length), ...m.columns.map((c) => fmt('dataRowColumn', c === null ? -1 : c.length, c === null ? 'NULL' : hex(c, 0, c.length)))];
    case 'CommandComplete': return [fmt('commandComplete', m.tag)];
    case 'ErrorResponse': return [fmt('errorResponse'), ...m.fields.map(([c, v]) => fmt('errorResponseField', c, v))];
    case 'NoticeResponse': return [fmt('noticeResponse'), ...m.fields.map(([c, v]) => fmt('noticeResponseField', c, v))];
    case 'ParseComplete': return [fmt('parseComplete')];
    case 'BindComplete': return [fmt('bindComplete')];
    case 'Other': return [fmt('unknownMessage', m.tag, hex(Uint8Array.from(m.body), 0, m.body.length))];
    case 'BadLength': return [];
  }
};
export const expectedError = (m: Msg & { k: 'BadLength' }): string => `bad message length ${m.length} for type ${m.tag}`;

export interface Encoded {
  bytes: Uint8Array;
  events: string[];
  /** byte offset of the start of each message, then the total length */
  starts: number[];
  /** index into `events` at which each message's events begin */
  eventStart: number[];
  error: string | null;
  /** per message: byte offsets (relative to the message start) of structural sub-boundaries inside the body, for the boundary classes */
  inner: { name: string; at: number }[][];
}
export const encodeAll = (msgs: Msg[]): Encoded => {
  const parts: Uint8Array[] = [];
  const events: string[] = [], starts: number[] = [], eventStart: number[] = [], inner: Encoded['inner'] = [];
  let pos = 0;
  let error: string | null = null;
  for (const m of msgs) {
    const b = encode(m);
    starts.push(pos); eventStart.push(events.length);
    inner.push(innerBoundaries(m));
    parts.push(b); pos += b.length;
    if (m.k === 'BadLength') { error = expectedError(m); break; }
    events.push(...expected(m));
  }
  starts.push(pos);
  const bytes = new Uint8Array(pos);
  let o = 0;
  for (const p of parts) { bytes.set(p, o); o += p.length; }
  return { bytes, events, starts, eventStart, error, inner };
};

/** Structural sub-boundaries inside a message body: offsets from the message start (5 = first body byte). */
const innerBoundaries = (m: Msg): { name: string; at: number }[] => {
  const r: { name: string; at: number }[] = [];
  if (m.k === 'DataRow') {
    r.push({ name: 'in-column-count', at: 6 });
    let o = 7;
    for (const c of m.columns) {
      r.push({ name: 'in-column-length', at: o + 1 }, { name: 'in-column-length', at: o + 2 }, { name: 'in-column-length', at: o + 3 });
      o += 4;
      if (c !== null && c.length > 0) { r.push({ name: 'column-start', at: o }); if (c.length > 1) r.push({ name: 'in-column-data', at: o + 1 }); o += c.length; }
      r.push({ name: 'column-end', at: o });
    }
  } else if (m.k === 'RowDescription') {
    r.push({ name: 'in-column-count', at: 6 });
    let o = 7;
    for (const f of m.fields) {
      const n = enc.encode(f.name).length;
      if (n > 0) r.push({ name: 'in-cstring', at: o + 1 });
      o += n + 1;
      for (const w of [4, 2, 4, 2, 4, 2]) { r.push({ name: 'in-fixed-field', at: o + 1 }); o += w; }
    }
  } else if (m.k === 'ParameterStatus') {
    if (enc.encode(m.name).length > 0) r.push({ name: 'in-cstring', at: 6 });
    r.push({ name: 'cstring-end', at: 5 + enc.encode(m.name).length + 1 });
  } else if (m.k === 'ErrorResponse' || m.k === 'NoticeResponse') {
    let o = 5;
    for (const [, v] of m.fields) { r.push({ name: 'after-field-code', at: o + 1 }); o += 2 + enc.encode(v).length; }
  } else if (m.k === 'AuthSASL') {
    r.push({ name: 'in-cstring', at: 10 });
  }
  return r;
};
