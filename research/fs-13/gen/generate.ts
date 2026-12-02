// FS-13 generator. Reads table/messages.json (a data file) and emits one TypeScript core. Pure: the output depends on the table text, the
// level and the plant name, and on nothing else (no clock, no random numbers, no environment). Levels, each one adding one thing to the last:
//   0 generic        table-driven: a schema literal, a Map lookup by tag, a field-by-field interpreter, a fresh argument array per message, sink[name](...args)
//   1 switch         the dispatch is a `switch` on the tag and every message gets its own straight-line decoder with static call sites
//   2 no-alloc       no payload view, no DataView and no tuple per frame: decoders work on (buf, off, end) of the chunk; one DataView per chunk
//   3 fixed-width    fixed-width integers are read from the bytes directly, no DataView at all
// Plants (deliberately wrong output, used to test the instruments): drop-field, mis-dispatch, header-split, body-tail, nondeterministic, alloc, redo-all, redo-quarter
// (redo-all and redo-quarter decode every frame twice, or every fourth frame twice; shadow runs a second whole decoder, framing included, on every chunk,
// with a sink that does nothing: a known amount of extra work, to test what size of slowdown the timing rule can see; their events stay right except for the duplicates of redo).
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

type Scalar = { name: string; type: 'u8' | 'i16' | 'i32' | 'cstring' | 'bytes' | 'nbytes'; size?: number; drop?: boolean };
type Composite = { name: string; type: 'array' | 'list'; count?: string; event: string; of: Scalar[] };
type F = Scalar | Composite;
interface Variant { name: string; value: number; event: string; fields: F[] }
interface Message { name: string; tag: number; event: string | null; fields: F[]; variants: Variant[] | null; unknownEvent: string | null }
export type Level = 0 | 1 | 2 | 3;
export const PLANTS = ['drop-field', 'mis-dispatch', 'header-split', 'body-tail', 'nondeterministic', 'alloc', 'redo-all', 'redo-quarter', 'shadow'] as const;
export type Plant = (typeof PLANTS)[number];
export interface Options { level: Level; plant?: Plant }

const isComposite = (f: F): f is Composite => f.type === 'array' || f.type === 'list';
const WIDTH = { u8: 1, i16: 2, i32: 4 } as const;

// ---------- table -> IR ----------
export const parseTable = (text: string): { id: string; maxPayload: number; unknownTagEvent: string; messages: Message[] } => {
  const t = JSON.parse(text);
  const seen = new Set<number>();
  const messages: Message[] = t.messages.map((m: any): Message => {
    if (typeof m.tag !== 'string' || m.tag.length !== 1) throw new Error(`${m.name}: tag must be one character`);
    const tag = m.tag.charCodeAt(0);
    if (seen.has(tag)) throw new Error(`${m.name}: duplicate tag ${m.tag}`);
    seen.add(tag);
    const check = (fields: F[], where: string): void => {
      fields.forEach((f, i) => {
        if (isComposite(f) && i !== fields.length - 1) throw new Error(`${where}: ${f.name} is an array or list and must be last`);
        if (f.type === 'array') {
          const c = fields.slice(0, i).find((g) => g.name === f.count);
          if (!c || (c.type !== 'i16' && c.type !== 'i32')) throw new Error(`${where}: count ${f.count} must be an earlier i16 or i32`);
        }
        if (f.type === 'bytes' && f.size === undefined && i !== fields.length - 1) throw new Error(`${where}: open-ended bytes must be last`);
      });
    };
    if (m.variants) {
      if (m.discriminator?.type !== 'i32') throw new Error(`${m.name}: discriminator must be i32`);
      for (const v of m.variants) check(v.fields, `${m.name}/${v.name}`);
      return { name: m.name, tag, event: null, fields: [], variants: m.variants, unknownEvent: m.unknownVariant.event };
    }
    check(m.fields, m.name);
    return { name: m.name, tag, event: m.event, fields: m.fields, variants: null, unknownEvent: null };
  });
  return { id: t.id, maxPayload: t.framing.maxPayload, unknownTagEvent: t.framing.unknownTagEvent, messages };
};

const applyPlant = (messages: Message[], plant: Plant | undefined): Message[] => {
  const m: Message[] = JSON.parse(JSON.stringify(messages));
  if (plant === 'drop-field') {
    const rd = m.find((x) => x.name === 'RowDescription')!;
    const arr = rd.fields.find(isComposite)!;
    arr.of.find((s) => s.name === 'typeMod')!.drop = true;
  }
  if (plant === 'mis-dispatch') {
    const notice = m.find((x) => x.name === 'NoticeResponse')!;
    const error = m.find((x) => x.name === 'ErrorResponse')!;
    notice.event = error.event;
    (notice.fields.find(isComposite) as Composite).event = (error.fields.find(isComposite) as Composite).event;
  }
  return m;
};

// ---------- expression helpers ----------
const i32At = (lvl: Level, buf: string, at: string): string =>
  lvl === 3 ? `((${buf}[${at}]! << 24) | (${buf}[${at} + 1]! << 16) | (${buf}[${at} + 2]! << 8) | ${buf}[${at} + 3]!)` : `dv.getInt32(${at})`;
const i16At = (lvl: Level, buf: string, at: string): string =>
  lvl === 3 ? `((((${buf}[${at}]! << 8) | ${buf}[${at} + 1]!) << 16) >> 16)` : `dv.getInt16(${at})`;
const ident = (s: string): string => s.replace(/[^A-Za-z0-9_]/g, '_');

// ---------- straight-line decoders (levels 1 to 3) ----------
interface Ctx { lvl: Level; ind: string; prefix: string }
const readScalar = (f: Scalar, c: Ctx, out: string[]): string[] => {
  const v = `${c.prefix}${ident(f.name)}`;
  const L: string[] = [];
  const lvl = c.lvl;
  switch (f.type) {
    case 'u8': L.push(`const ${v} = b[o]!; o += 1;`); return (out.push(v), L);
    case 'i16': L.push(f.drop ? `const ${v} = 0; o += 2;` : `const ${v} = ${i16At(lvl, 'b', 'o')}; o += 2;`); return (out.push(v), L);
    case 'i32': L.push(f.drop ? `const ${v} = 0; o += 4;` : `const ${v} = ${i32At(lvl, 'b', 'o')}; o += 4;`); return (out.push(v), L);
    case 'cstring':
      if (lvl === 1) L.push(`const ${v}_t = cString(b, o); const ${v} = ${v}_t[0]; o = ${v}_t[1];`);
      else L.push(`let ${v}_z = o; while (${v}_z < e && b[${v}_z] !== 0) ${v}_z++; const ${v} = dec.decode(b.subarray(o, ${v}_z)); o = ${v}_z + 1;`);
      return (out.push(v), L);
    case 'bytes':
      if (f.size !== undefined) { L.push(`const ${v}_off = o; o += ${f.size};`); out.push('b', `${v}_off`, String(f.size)); }
      else { L.push(`const ${v}_off = o; const ${v}_len = e - o; o = e;`); out.push('b', `${v}_off`, `${v}_len`); }
      return L;
    case 'nbytes':
      L.push(`const ${v}_len = ${i32At(lvl, 'b', 'o')}; o += 4; const ${v}_off = o; if (${v}_len > 0) o += ${v}_len;`);
      out.push('b', `${v}_off`, `${v}_len`);
      return L;
  }
};
const fieldBlock = (fields: F[], event: string, c: Ctx): string[] => {
  const lines: string[] = [];
  const args: string[] = [];
  let comp: Composite | null = null;
  for (const f of fields) { if (isComposite(f)) { comp = f; break; } lines.push(...readScalar(f, c, args)); }
  lines.push(`s.${event}(${args.join(', ')});`);
  if (comp) {
    const inner: string[] = [];
    const eargs: string[] = [];
    for (const g of comp.of) inner.push(...readScalar(g, { ...c, prefix: 'e_' }, eargs));
    inner.push(`s.${comp.event}(${eargs.join(', ')});`);
    const head = comp.type === 'array' ? `for (let i = 0; i < ${c.prefix}${ident(comp.count!)}; i++) {` : `while (o < e && b[o] !== 0) {`;
    lines.push(head, ...inner.map((l) => '  ' + l), '}');
  }
  return lines;
};
const decoder = (m: Message, lvl: Level): string => {
  const sig = lvl === 1 ? `(p: Uint8Array): void` : lvl === 2 ? `(b: Uint8Array, o: number, e: number, dv: DataView): void` : `(b: Uint8Array, o: number, e: number): void`;
  const pre = lvl === 1 ? [`const b = p; let o = 0; const e = b.length; const dv = new DataView(p.buffer, p.byteOffset, p.byteLength);`] : [];
  const body: string[] = ['const s = this.sink;'];
  const c: Ctx = { lvl, ind: '', prefix: 'v_' };
  if (m.variants) {
    body.push(`const code = ${i32At(lvl, 'b', 'o')}; o += 4;`, 'switch (code) {');
    for (const v of m.variants) body.push(`  case ${v.value}: {`, ...fieldBlock(v.fields, v.event, c).map((l) => '    ' + l), '    return;', '  }');
    body.push('  default: s.' + m.unknownEvent + '(code, b, o, e - o);', '}');
  } else body.push(...fieldBlock(m.fields, m.event!, c));
  return `  private m_${m.name}${sig} {\n${[...pre, ...body].map((l) => '    ' + l).join('\n')}\n  }`;
};

// ---------- framing ----------
const framing = (lvl: Level, plant: Plant | undefined, maxPayload: number): string => {
  const view = lvl <= 1;
  const hdrOff = 1;
  const lenDirect = view
    ? `new DataView(chunk.buffer, chunk.byteOffset + off + 1, 4).getInt32(0) - 4`
    : lvl === 2 ? `dv.getInt32(off + 1) - 4` : `${i32At(3, 'chunk', 'off + 1')} - 4`;
  const minus = plant === 'header-split' ? '' : ' - 4'; // PLANT header-split: a length read from a header assembled out of two chunks forgets that it counts itself
  const lenHdr = lvl === 3 ? `${i32At(3, 'this.hdr', '1')}${minus}` : `new DataView(this.hdr.buffer, ${hdrOff}, 4).getInt32(0)${minus}`;
  const fullDispatch = view ? `this.dispatch(tag, chunk.subarray(off, off + plen));` : lvl === 2 ? `this.dispatch(tag, chunk, off, off + plen, dv);` : `this.dispatch(tag, chunk, off, off + plen);`;
  const doneDispatch = view ? `this.dispatch(this.bodyType, body);`
    : lvl === 2 ? `this.dispatch(this.bodyType, body, 0, body.length, new DataView(body.buffer, body.byteOffset, body.byteLength));` : `this.dispatch(this.bodyType, body, 0, body.length);`;
  const done = plant === 'body-tail' ? `this.bodyN === body.length || (this.bodyN === body.length - 1 && end === off)` : `this.bodyN === body.length`;
  return `  private hdr = new Uint8Array(5);
  private hdrN = 0;
  private body: Uint8Array | null = null;
  private bodyN = 0;
  private bodyType = 0;
  private sink: Events;
  constructor(sink: Events) { this.sink = sink; }
  /** true while a message is partly received */
  get midMessage(): boolean { return this.hdrN > 0 || this.body !== null; }

  push(chunk: Uint8Array): void {
    let off = 0;
    const end = chunk.length;${lvl === 2 ? '\n    const dv = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);' : ''}
    while (off < end) {
      if (this.body === null) {
        let tag: number, plen: number;
        if (this.hdrN === 0 && end - off >= 5) {
          tag = chunk[off]!;
          plen = ${lenDirect};
          off += 5;
        } else {
          while (this.hdrN < 5 && off < end) this.hdr[this.hdrN++] = chunk[off++]!;
          if (this.hdrN < 5) return;
          tag = this.hdr[0]!;
          plen = ${lenHdr};
          this.hdrN = 0;
        }
        if (plen < 0 || plen > MAX_PAYLOAD) throw new ProtocolError(\`bad message length \${plen + 4} for type \${tag}\`);
        if (end - off >= plen) { ${fullDispatch} off += plen; continue; }
        this.bodyType = tag;
        this.body = new Uint8Array(plen);
        this.bodyN = 0;
      }
      const body = this.body;
      const take = Math.min(body.length - this.bodyN, end - off);
      body.set(chunk.subarray(off, off + take), this.bodyN);
      this.bodyN += take;
      off += take;
      if (${done}) { this.body = null; ${doneDispatch} }
    }
  }
`;
};

// ---------- level 0 ----------
const GENERIC_RUNTIME = `interface FieldS { name: string; type: string; size?: number; count?: string; event?: string; of?: FieldS[]; drop?: boolean }
interface VariantS { value: number; event: string; fields: FieldS[] }
interface MsgS { name: string; tag: number; event: string | null; fields: FieldS[]; variants: VariantS[] | null; unknownEvent: string | null }
const BY_TAG = new Map<number, MsgS>();
for (const m of SCHEMA) BY_TAG.set(m.tag, m);

interface Cursor { b: Uint8Array; o: number; e: number; dv: DataView }
const readScalar = (f: FieldS, c: Cursor, args: unknown[]): number => {
  switch (f.type) {
    case 'u8': { const v = c.b[c.o]!; c.o += 1; args.push(v); return v; }
    case 'i16': { const v = c.dv.getInt16(c.o); c.o += 2; args.push(f.drop ? 0 : v); return v; }
    case 'i32': { const v = c.dv.getInt32(c.o); c.o += 4; args.push(f.drop ? 0 : v); return v; }
    case 'cstring': { let z = c.o; while (z < c.e && c.b[z] !== 0) z++; args.push(dec.decode(c.b.subarray(c.o, z))); c.o = z + 1; return 0; }
    case 'bytes': { const n = f.size ?? c.e - c.o; args.push(c.b, c.o, n); c.o += n; return 0; }
    case 'nbytes': { const n = c.dv.getInt32(c.o); c.o += 4; args.push(c.b, c.o, n); if (n > 0) c.o += n; return n; }
  }
  throw new Error('unknown field type ' + f.type);
};
const call = (sink: Events, name: string, args: unknown[]): void => { (sink as unknown as Record<string, (...a: unknown[]) => void>)[name]!(...args); };
const run = (sink: Events, fields: FieldS[], event: string, c: Cursor): void => {
  const args: unknown[] = [];
  const named: Record<string, number> = {};
  let comp: FieldS | null = null;
  for (const f of fields) { if (f.type === 'array' || f.type === 'list') { comp = f; break; } named[f.name] = readScalar(f, c, args); }
  call(sink, event, args);
  if (comp === null) return;
  if (comp.type === 'array') {
    const n = named[comp.count!]!;
    for (let i = 0; i < n; i++) { const a: unknown[] = []; for (const g of comp.of!) readScalar(g, c, a); call(sink, comp.event!, a); }
  } else {
    while (c.o < c.e && c.b[c.o] !== 0) { const a: unknown[] = []; for (const g of comp.of!) readScalar(g, c, a); call(sink, comp.event!, a); }
  }
};
`;
const GENERIC_DISPATCH = `  private dispatch(tag: number, p: Uint8Array): void {
    const m = BY_TAG.get(tag);
    if (m === undefined) { this.sink.unknownMessage(tag, p, 0, p.length); return; }
    const c: Cursor = { b: p, o: 0, e: p.length, dv: new DataView(p.buffer, p.byteOffset, p.byteLength) };
    if (m.variants !== null) {
      const code = c.dv.getInt32(0);
      c.o = 4;
      for (const v of m.variants) if (v.value === code) { run(this.sink, v.fields, v.event, c); return; }
      call(this.sink, m.unknownEvent!, [code, p, 4, p.length - 4]);
      return;
    }
    run(this.sink, m.fields, m.event!, c);
  }
`;

// ---------- the whole file ----------
export const generate = (tableText: string, opts: Options): string => {
  const t = parseTable(tableText);
  const messages = applyPlant(t.messages, opts.plant);
  const lvl = opts.level;
  const sha = createHash('sha256').update(tableText).digest('hex');
  const stamp = opts.plant === 'nondeterministic' ? `\n// build ${Date.now()}-${Math.random().toString(36).slice(2)}` : '';
  const names = ['generic', 'switch', 'no-alloc', 'fixed-width'] as const;
  const out: string[] = [];
  out.push(`// GENERATED by research/fs-13/gen/generate.ts, level ${lvl} (${names[lvl]})${opts.plant ? `, PLANT ${opts.plant} (deliberately wrong, never used as a result)` : ''}.
// Input: table/messages.json (${t.id}), sha256 ${sha}. Never edit by hand; regenerate with \`bun gen/generate.ts --all\`.${stamp}
import type { Events } from '../../lib/events.ts';

const dec = new TextDecoder('utf-8');
const MAX_PAYLOAD = ${opts.plant === 'header-split' || opts.plant === 'body-tail' ? '1 << 20; // PLANT: bounded so that a misframed stream cannot ask for a gigabyte' : t.maxPayload};
export class ProtocolError extends Error {}
`);
  if (lvl === 0) out.push(`const SCHEMA = ${JSON.stringify(messages.map((m) => ({ name: m.name, tag: m.tag, event: m.event, fields: m.fields, variants: m.variants, unknownEvent: m.unknownEvent })))} as unknown as MsgS[];\n${GENERIC_RUNTIME}`);
  if (lvl === 1) out.push(`const cString = (b: Uint8Array, off: number): [string, number] => {\n  let e = off;\n  while (e < b.length && b[e] !== 0) e++;\n  return [dec.decode(b.subarray(off, e)), e + 1];\n};\n`);
  out.push(`export class ${opts.plant === 'shadow' ? 'CoreOnce' : 'Core'} {\n${opts.plant === 'alloc' ? '  private scratch: unknown = null;\n' : ''}${framing(lvl, opts.plant, t.maxPayload)}`);
  if (lvl === 0) out.push(GENERIC_DISPATCH);
  else {
    const params = lvl === 1 ? 'p' : lvl === 2 ? 'b, o, e, dv' : 'b, o, e';
    const sig = lvl === 1 ? 'tag: number, p: Uint8Array' : lvl === 2 ? 'tag: number, b: Uint8Array, o: number, e: number, dv: DataView' : 'tag: number, b: Uint8Array, o: number, e: number';
    const extra = opts.plant === 'alloc' ? '    this.scratch = new Uint8Array(64);\n' : '';
    const unk = lvl === 1 ? 'this.sink.' + t.unknownTagEvent + '(tag, p, 0, p.length)' : 'this.sink.' + t.unknownTagEvent + '(tag, b, o, e - o)';
    const redo = opts.plant === 'redo-all' || opts.plant === 'redo-quarter';
    if (redo) out.push(`  private n = 0;\n  private dispatch(${sig}): void {\n    this.dispatchOnce(tag, ${params});\n    ${opts.plant === 'redo-all' ? '' : 'this.n = (this.n + 1) & 3;\n    if (this.n !== 0) return;\n    '}this.dispatchOnce(tag, ${params});\n  }\n`);
    out.push(`  private ${redo ? 'dispatchOnce' : 'dispatch'}(${sig}): void {\n${extra}    switch (tag) {\n${messages.map((m) => `      case ${m.tag}: this.m_${m.name}(${params}); return;`).join('\n')}\n      default: ${unk};\n    }\n  }\n\n${messages.map((m) => decoder(m, lvl)).join('\n\n')}\n`);
  }
  out.push('}\n');
  if (opts.plant === 'shadow') {
    const events = messages.flatMap((m) => (m.variants ? [...m.variants.flatMap((v) => [v.event, ...v.fields.filter(isComposite).map((f) => (f as Composite).event)]), m.unknownEvent!] : [m.event!, ...m.fields.filter(isComposite).map((f) => (f as Composite).event)]));
    out.push(`const NOTHING = { ${[...events, t.unknownTagEvent].map((e) => `${e}() {}`).join(', ')} } as unknown as Events;
/** Runs every chunk through a second decoder whose sink does nothing: about twice the work, the same events. */
export class Core {
  private real: CoreOnce;
  private shadow: CoreOnce;
  constructor(sink: Events) { this.real = new CoreOnce(sink); this.shadow = new CoreOnce(NOTHING); }
  get midMessage(): boolean { return this.real.midMessage; }
  push(chunk: Uint8Array): void { this.real.push(chunk); this.shadow.push(chunk); }
}
`);
  }
  return out.join('\n');
};

// ---------- CLI ----------
export const OUTPUTS: { path: string; opts: Options }[] = [
  { path: 'cores/generated/s0-generic.ts', opts: { level: 0 } },
  { path: 'cores/generated/s1-switch.ts', opts: { level: 1 } },
  { path: 'cores/generated/s2-no-alloc.ts', opts: { level: 2 } },
  { path: 'cores/generated/s3-fixed-width.ts', opts: { level: 3 } },
  ...([0, 1, 2, 3] as Level[]).flatMap((level) => (['drop-field', 'mis-dispatch'] as Plant[]).map((plant) => ({ path: `cores/plants/${plant}-s${level}.ts`, opts: { level, plant } }))),
  ...([1, 3] as Level[]).flatMap((level) => (['header-split', 'body-tail'] as Plant[]).map((plant) => ({ path: `cores/plants/${plant}-s${level}.ts`, opts: { level, plant } }))),
  { path: 'cores/plants/alloc-s1.ts', opts: { level: 1, plant: 'alloc' } },
  { path: 'cores/plants/shadow-s1.ts', opts: { level: 1, plant: 'shadow' } },
  { path: 'cores/plants/redo-all-s1.ts', opts: { level: 1, plant: 'redo-all' } },
  { path: 'cores/plants/redo-quarter-s1.ts', opts: { level: 1, plant: 'redo-quarter' } },
];

if (import.meta.main !== false && process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const table = readFileSync(join(root, 'table/messages.json'), 'utf8');
  const args = process.argv.slice(2);
  if (args.includes('--all')) {
    for (const o of OUTPUTS) { mkdirSync(dirname(join(root, o.path)), { recursive: true }); writeFileSync(join(root, o.path), generate(table, o.opts)); }
    console.log(`wrote ${OUTPUTS.length} files`);
  } else {
    const level = Number(args[args.indexOf('--level') + 1]) as Level;
    const plant = args.includes('--plant') ? (args[args.indexOf('--plant') + 1] as Plant) : undefined;
    const oi = args.indexOf('--out');
    const out = oi >= 0 ? args[oi + 1] : undefined;
    const text = generate(table, plant ? { level, plant } : { level });
    if (out) writeFileSync(out, text); else process.stdout.write(text);
  }
}
