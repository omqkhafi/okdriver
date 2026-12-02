// FS-13 hand-written core. Framing and dispatch copied from research/fs-03 at 874b390 (scripts/lib/core.ts, blob 5f32b578efb899e0c4bf368c8dc6c301e0266d76),
// adapted to the Events contract of lib/events.ts. SOURCES.md lists what is copied verbatim, what is adapted and what is written new in the same style.
// Not edited to be faster: it keeps fs-03's per-frame payload view, per-frame DataView and tuple-returning cString on purpose.
import type { Events } from '../lib/events.ts';

const dec = new TextDecoder('utf-8');

// ---------- framing (copied: FrameDecoder, with the sink call replaced by `dispatch`) ----------
export class ProtocolError extends Error {}
type Sink = (type: number, payload: Uint8Array) => void;
const MAX_PAYLOAD = 1 << 30;

/** Incremental framing of server-to-client messages. `payload` passed to the sink is valid only during the call. */
class FrameDecoder {
  private hdr = new Uint8Array(5);
  private hdrN = 0;
  private body: Uint8Array | null = null;
  private bodyN = 0;
  private bodyType = 0;
  /** true while a message is partly received */
  get midMessage(): boolean { return this.hdrN > 0 || this.body !== null; }

  push(chunk: Uint8Array, sink: Sink): void {
    let off = 0;
    const end = chunk.length;
    while (off < end) {
      if (this.body === null) {
        let type: number, plen: number;
        if (this.hdrN === 0 && end - off >= 5) {
          type = chunk[off]!;
          plen = new DataView(chunk.buffer, chunk.byteOffset + off + 1, 4).getInt32(0) - 4;
          off += 5;
        } else {
          while (this.hdrN < 5 && off < end) this.hdr[this.hdrN++] = chunk[off++]!;
          if (this.hdrN < 5) return;
          type = this.hdr[0]!;
          plen = new DataView(this.hdr.buffer, 1, 4).getInt32(0) - 4;
          this.hdrN = 0;
        }
        if (plen < 0 || plen > MAX_PAYLOAD) throw new ProtocolError(`bad message length ${plen + 4} for type ${type}`);
        if (end - off >= plen) { sink(type, chunk.subarray(off, off + plen)); off += plen; continue; }
        this.bodyType = type;
        this.body = new Uint8Array(plen);
        this.bodyN = 0;
      }
      const body = this.body;
      const take = Math.min(body.length - this.bodyN, end - off);
      body.set(chunk.subarray(off, off + take), this.bodyN);
      this.bodyN += take;
      off += take;
      if (this.bodyN === body.length) { this.body = null; sink(this.bodyType, body); }
    }
  }
}

// ---------- decoding helpers (copied: cString; decodeError and decodeDataRow loops, emitting events instead of building values) ----------
const cString = (b: Uint8Array, off: number): [string, number] => {
  let e = off;
  while (e < b.length && b[e] !== 0) e++;
  return [dec.decode(b.subarray(off, e)), e + 1];
};

export class Core {
  private frames = new FrameDecoder();
  private sink: Events;
  private readonly onFrame: Sink;
  constructor(sink: Events) { this.sink = sink; this.onFrame = (t, p) => this.message(t, p); }
  get midMessage(): boolean { return this.frames.midMessage; }
  push(chunk: Uint8Array): void { this.frames.push(chunk, this.onFrame); }

  private message(type: number, p: Uint8Array): void {
    const s = this.sink;
    switch (type) {
      case 0x52: return this.authentication(p);
      case 0x53: { const [k, o] = cString(p, 0); const [v] = cString(p, o); return s.parameterStatus(k, v); }
      case 0x4b: { const dv = new DataView(p.buffer, p.byteOffset, p.byteLength); return s.backendKeyData(dv.getInt32(0), dv.getInt32(4)); }
      case 0x5a: return s.readyForQuery(p[0]!);
      case 0x54: return this.rowDescription(p);
      case 0x44: { // DataRow (loop shape of fs-03 decodeDataRow)
        const dv = new DataView(p.buffer, p.byteOffset, p.byteLength);
        const n = dv.getInt16(0);
        s.dataRow(n);
        let o = 2;
        for (let i = 0; i < n; i++) {
          const len = dv.getInt32(o); o += 4;
          if (len === -1) s.dataRowColumn(p, o, -1); else { s.dataRowColumn(p, o, len); o += len; }
        }
        return;
      }
      case 0x43: return s.commandComplete(cString(p, 0)[0]);
      case 0x45: { s.errorResponse(); return this.fields(p, true); }
      case 0x4e: { s.noticeResponse(); return this.fields(p, false); }
      case 0x31: return s.parseComplete();
      case 0x32: return s.bindComplete();
      default: return s.unknownMessage(type, p, 0, p.length);
    }
  }

  /** Loop shape of fs-03 decodeError: (code byte, cstring) pairs until a zero code byte. */
  private fields(body: Uint8Array, error: boolean): void {
    let o = 0;
    while (o < body.length && body[o] !== 0) {
      const code = body[o]!;
      const [v, n] = cString(body, o + 1);
      if (error) this.sink.errorResponseField(code, v); else this.sink.noticeResponseField(code, v);
      o = n;
    }
  }

  private rowDescription(p: Uint8Array): void {
    const dv = new DataView(p.buffer, p.byteOffset, p.byteLength);
    const n = dv.getInt16(0);
    this.sink.rowDescription(n);
    let o = 2;
    for (let i = 0; i < n; i++) {
      const [name, next] = cString(p, o);
      o = next;
      this.sink.rowDescriptionField(name, dv.getInt32(o), dv.getInt16(o + 4), dv.getInt32(o + 6), dv.getInt16(o + 10), dv.getInt32(o + 12), dv.getInt16(o + 16));
      o += 18;
    }
  }

  /** Branch structure of fs-03 authentication(); the codes it does not know go to authenticationUnknown. */
  private authentication(p: Uint8Array): void {
    const s = this.sink;
    const code = new DataView(p.buffer, p.byteOffset, p.byteLength).getInt32(0);
    if (code === 0) return s.authenticationOk();
    if (code === 3) return s.authenticationCleartextPassword();
    if (code === 5) return s.authenticationMD5Password(p, 4, 4);
    if (code === 10) {
      s.authenticationSASL();
      for (let o = 4; o < p.length && p[o] !== 0;) { const [m, n] = cString(p, o); s.authenticationSASLMechanism(m); o = n; }
      return;
    }
    if (code === 11) return s.authenticationSASLContinue(p, 4, p.length - 4);
    if (code === 12) return s.authenticationSASLFinal(p, 4, p.length - 4);
    return s.authenticationUnknown(code, p, 4, p.length - 4);
  }
}
