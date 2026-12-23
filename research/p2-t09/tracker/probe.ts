// A raw MySQL-protocol client that prints the status flags and the session tracker entries of every OK.
// Ports are those of the servers in README.md. It is a probe: nothing of the driver is used.
import { connect } from "node:net";
const ST = 0x800000;
function lenenc(b: Buffer, o: number): [number, number] { const f = b[o]!; if (f < 0xfb) return [f, o + 1]; const w = f === 0xfc ? 2 : f === 0xfd ? 3 : 8; let v = 0; for (let i = w; i > 0; i--) v = v * 256 + b[o + i]!; return [v, o + 1 + w]; }
export async function open(port: number) {
  const sock = connect(port, "127.0.0.1");
  let buf = Buffer.alloc(0); const q: Buffer[] = []; let wake = () => {};
  sock.on("data", (d) => { buf = Buffer.concat([buf, d]); while (buf.length >= 4) { const n = buf.readUIntLE(0, 3); if (buf.length < 4 + n) break; q.push(buf.subarray(0, 4 + n)); buf = buf.subarray(4 + n); } wake(); });
  const next = async () => { while (!q.length) await new Promise<void>((r) => (wake = r)); return q.shift()!; };
  const send = (seq: number, p: Buffer) => { const h = Buffer.alloc(4); h.writeUIntLE(p.length, 0, 3); h[3] = seq; sock.write(Buffer.concat([h, p])); };
  const g = await next();
  const caps = g.readUInt16LE(g.indexOf(0, 5) + 14) | (g.readUInt16LE(g.indexOf(0,5) + 19) << 16);
  const flags = 1 | 8 | 0x200 | 0x2000 | 0x8000 | 0x80000 | 0x1000000 | 0x20000 | 0x10000 | ST;
  const head = Buffer.alloc(32); head.writeUInt32LE(flags, 0); head.writeUInt32LE(1 << 24, 4); head[8] = 45;
  send(1, Buffer.concat([head, Buffer.from("root\0"), Buffer.from([0]), Buffer.from("okd\0mysql_native_password\0")]));
  let a = await next();
  if (a[4] === 0xfe) { send(3, Buffer.alloc(0)); a = await next(); }
  if (a[4] !== 0) throw new Error(a.toString());
  const ok = (p: Buffer) => { let o = 1; [, o] = lenenc(p, o); [, o] = lenenc(p, o); const status = p.readUInt16LE(o); o += 4; let info = ""; let track: string[] = [];
    if (o < p.length) { const [n, s] = lenenc(p, o); info = p.toString("utf8", s, s + n); o = s + n; }
    if (o < p.length) { const [n, s] = lenenc(p, o); o = s; while (o < s + n) { const t = p[o]!; const [l, d] = lenenc(p, o + 1); if (t === 4 || t === 5) { const [sl, ss] = lenenc(p, d); track.push(`${t}:${p.toString("latin1", ss, ss + sl)}`); } else track.push(`${t}`); o = d + l; } }
    return `OK status=0x${status.toString(16)} ${track.join(" ")}`; };
  return { caps: caps >>> 0, close: () => sock.destroy(), async query(sql: string, code = 3): Promise<string> {
    send(0, Buffer.concat([Buffer.from([code]), Buffer.from(sql)]));
    const out: string[] = [];
    for (;;) {
      let p = (await next()).subarray(4);
      if (p[0] === 0xff) { out.push(`ERR ${p.readUInt16LE(1)}`); return out.join(" | "); }
      let status: number;
      if (p[0] === 0) { out.push(ok(p)); status = p.readUInt16LE(lenenc(p, lenenc(p, 1)[1])[1]); }
      else { const [cols] = lenenc(p, 0); for (let i = 0; i < cols; i++) await next();
        for (;;) { p = (await next()).subarray(4); if (p[0] === 0xff) { out.push(`ERR ${p.readUInt16LE(1)}`); return out.join(" | "); } if (p[0] === 0xfe && p.length < 0xffffff) break; }
        out.push("rows " + ok(p)); status = p.readUInt16LE(lenenc(p, lenenc(p, 1)[1])[1]); }
      if (!(status & 8)) return out.join(" | ");
    }
  } };
}
