// JS side of kernel/decode.c: memory layout, copy-in, the call, and the typed-array views over the results.
import { td, strAscii } from './text.ts';

export type Exports = {
  memory: WebAssembly.Memory;
  __heap_base: WebAssembly.Global;
  decode(inp: number, len: number, ncols: number, types: number, cols: number, st: number, cap: number): number;
  nop(): void;
  id0(x: number): number; id1(x: number): number; id2(x: number): number; id3(x: number): number; id4(x: number): number; id5(x: number): number; id6(x: number): number; id7(x: number): number;
  copy(dst: number, src: number, n: number): void;
};
export function instantiate(m: WebAssembly.Module): Exports {
  return new WebAssembly.Instance(m, {}).exports as unknown as Exports;
}
const align = (n: number, a: number) => (n + a - 1) & ~(a - 1);
const slot = [4, 8, 8, 8]; // bytes per row per column type: int4, int8, text (off, len), timestamp

export class Decoder {
  readonly ex: Exports;
  mem: WebAssembly.Memory;
  cap = 0;
  inCap = 0;
  ncols = 0;
  typesKey = '';
  inPtr = 0; typesPtr = 0; colsPtr = 0; stPtr = 0;
  dataPtr: number[] = []; nullPtr: number[] = [];
  buf: ArrayBufferLike | null = null;
  u8!: Uint8Array;
  st!: Int32Array;
  data: (Int32Array | BigInt64Array | Uint32Array | Float64Array)[] = [];
  nulls: Uint8Array[] = [];
  lastInput: Uint8Array | null = null;
  constructor(m: WebAssembly.Module) {
    this.ex = instantiate(m);
    this.mem = this.ex.memory;
  }
  private layout(inLen: number, ncols: number, types: Uint8Array, cap: number) {
    if (inLen > this.inCap) this.inCap = Math.ceil((inLen * 1.25) / 4096) * 4096;
    this.cap = cap;
    this.ncols = ncols;
    this.typesKey = types.join(',');
    let p = align(this.ex.__heap_base.value as number, 16);
    this.inPtr = p; p += align(this.inCap, 16);
    this.typesPtr = p; p += align(ncols, 16);
    this.colsPtr = p; p += ncols * 8;
    this.stPtr = p; p += 16;
    this.dataPtr = []; this.nullPtr = [];
    for (let c = 0; c < ncols; c++) {
      p = align(p, 8); this.dataPtr.push(p); p += cap * slot[types[c]!]!;
      p = align(p, 8); this.nullPtr.push(p); p += align(cap, 8);
    }
    const need = p - this.mem.buffer.byteLength;
    if (need > 0) this.mem.grow(Math.ceil(need / 65536));
    this.refresh();
    this.u8.set(types, this.typesPtr);
    const ct = new Uint32Array(this.mem.buffer, this.colsPtr, ncols * 2);
    for (let c = 0; c < ncols; c++) { ct[2 * c] = this.dataPtr[c]!; ct[2 * c + 1] = this.nullPtr[c]!; }
    this.lastInput = null;
  }
  /** Re-create the views; needed after memory.grow detached the old buffer. */
  refresh(types?: Uint8Array) {
    this.buf = this.mem.buffer;
    this.u8 = new Uint8Array(this.buf);
    this.st = new Int32Array(this.buf, this.stPtr, 4);
    if (!types) types = Uint8Array.from(this.typesKey.split(',').map(Number));
    this.data = []; this.nulls = [];
    for (let c = 0; c < this.ncols; c++) {
      const t = types[c]!;
      const p = this.dataPtr[c]!;
      this.data.push(t === 0 ? new Int32Array(this.buf, p, this.cap) : t === 1 ? new BigInt64Array(this.buf, p, this.cap) : t === 2 ? new Uint32Array(this.buf, p, this.cap * 2) : new Float64Array(this.buf, p, this.cap));
      this.nulls.push(new Uint8Array(this.buf, this.nullPtr[c]!, this.cap));
    }
  }
  /** Copy in (unless `copy` is false and the same input is already there), call, return rows. Throws E<code>:<row>:<col>. */
  decode(input: Uint8Array, ncols: number, types: Uint8Array, copy: boolean): number {
    if (input.length > this.inCap || ncols !== this.ncols || this.cap === 0 || this.typesKey !== types.join(',')) {
      this.layout(input.length, ncols, types, Math.max(this.cap, 64));
    } else if (this.mem.buffer !== this.buf) this.refresh(types);
    if (copy || this.lastInput !== input) { this.u8.set(input, this.inPtr); this.lastInput = input; }
    let rows = this.ex.decode(this.inPtr, input.length, ncols, this.typesPtr, this.colsPtr, this.stPtr, this.cap);
    if (rows === -2) {
      const need = this.st[3]!;
      this.layout(input.length, ncols, types, 1 << (32 - Math.clz32(need - 1)));
      this.u8.set(input, this.inPtr); this.lastInput = input;
      rows = this.ex.decode(this.inPtr, input.length, ncols, this.typesPtr, this.colsPtr, this.stPtr, this.cap);
    }
    if (rows < 0) throw new Error(`E${this.st[0]}:${this.st[1]}:${this.st[2]}`);
    return rows;
  }
}

export function text(d: Decoder, c: number, r: number, buf: Uint8Array): string {
  const tv = d.data[c] as Uint32Array;
  const off = tv[2 * r]!;
  const l = tv[2 * r + 1]!;
  const len = l & 0x7fffffff;
  return (l >>> 31) === 0 ? strAscii(buf, off, off + len) : td.decode(buf.subarray(off, off + len));
}
