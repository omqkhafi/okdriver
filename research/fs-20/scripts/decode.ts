// Named against unnamed, text against binary (FS-20 step 5). One statement with 17 column types, run by 3 concurrent clients through the target as
// named (first use Parse, later Bind only) and as unnamed, each with text and with binary result formats. Checks: (1) the cells of the named and the unnamed run are
// byte-identical per format, (2) the RowDescription format codes are what Bind asked for, (3) every binary cell decodes to the same value as its text cell.
// bun scripts/decode.ts <target> [out.jsonl]
import { appendFileSync } from 'node:fs';
import { PgConn } from './lib/client.ts';
import { Session, cellText, type Policy, type Resp } from './lib/driver.ts';
import { ctl, killPoolerBackends } from './lib/ctl.ts';
import { checkFreeze } from './freeze.ts';
import { bringUp, bringUpDirect, type Handle } from './poolers.ts';

const SQL = `SELECT 42::int2 AS i2, -123456::int4 AS i4, 9007199254740993::int8 AS i8, 1.5::float4 AS f4, 0.1::float8 AS f8, -12345.6789::numeric AS num, 'héllo wörld'::text AS t,
 true AS b, '\\xdeadbeef'::bytea AS by, 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'::uuid AS u, DATE '2026-12-18' AS d, TIMESTAMP '2026-12-18 12:34:56.789012' AS ts,
 TIMESTAMPTZ '2026-12-18 12:34:56.789012+00' AS tz, '{"a":[1,2,{"b":null}]}'::jsonb AS j, ARRAY[1,2,NULL,4]::int4[] AS arr, TIME '12:34:56.5' AS tm, $1::int4 AS p, NULL::int4 AS nl`;
const COLS = ['i2', 'i4', 'i8', 'f4', 'f8', 'num', 't', 'b', 'by', 'u', 'd', 'ts', 'tz', 'j', 'arr', 'tm', 'p', 'nl'];
const TD = new TextDecoder();
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const EPOCH_2000_US = 946684800000000n;

function numericBin(b: Uint8Array): string {
  const v = view(b); const nd = v.getInt16(0), w = v.getInt16(2), sign = v.getUint16(4), dscale = v.getInt16(6);
  if (sign === 0xc000) return 'NaN';
  const digits = Array.from({ length: nd }, (_, i) => v.getInt16(8 + 2 * i));
  let intPart = ''; for (let i = 0; i <= w; i++) intPart += String(digits[i] ?? 0).padStart(4, '0');
  intPart = intPart.replace(/^0+(?=\d)/, '') || '0';
  let frac = ''; for (let i = w + 1; i < nd; i++) frac += String(digits[i]).padStart(4, '0');
  if (w < -1) frac = '0000'.repeat(-w - 1) + frac;
  frac = frac.padEnd(dscale, '0').slice(0, dscale);
  return (sign === 0x4000 ? '-' : '') + intPart + (dscale ? '.' + frac : '');
}
const isoToUs = (s: string): bigint => { // 'YYYY-MM-DD HH:MM:SS[.ffffff][+hh[:mm]]' -> microseconds since the Unix epoch
  const m = /^(\d+)-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)(?:\.(\d+))?(?:([+-])(\d\d)(?::?(\d\d))?)?$/.exec(s)!;
  const ms = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!);
  const off = m[8] ? (m[8] === '-' ? -1 : 1) * (+m[9]! * 60 + +(m[10] ?? 0)) * 60000 : 0;
  return BigInt(ms - off) * 1000n + BigInt((m[7] ?? '').padEnd(6, '0').slice(0, 6) || '0');
};
const uuidBin = (b: Uint8Array) => { const h = Buffer.from(b).toString('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; };
function arrBin(b: Uint8Array): (number | null)[] {
  const v = view(b); const ndim = v.getInt32(0); if (ndim !== 1) throw new Error('ndim ' + ndim);
  const n = v.getInt32(12); let o = 20; const out: (number | null)[] = [];
  for (let i = 0; i < n; i++) { const l = v.getInt32(o); o += 4; if (l === -1) out.push(null); else { out.push(v.getInt32(o)); o += l; } }
  return out;
}

/** Canonical value of a cell, from its text form and from its binary form. */
function canon(col: string, cell: Uint8Array | null, binary: boolean): string {
  if (cell === null) return 'NULL';
  const t = binary ? '' : TD.decode(cell); const v = binary ? view(cell) : null;
  switch (col) {
    case 'i2': return binary ? String(v!.getInt16(0)) : String(BigInt(t));
    case 'i4': case 'p': return binary ? String(v!.getInt32(0)) : String(BigInt(t));
    case 'i8': return binary ? String(v!.getBigInt64(0)) : String(BigInt(t));
    case 'f4': return binary ? String(v!.getFloat32(0)) : String(Math.fround(parseFloat(t)));
    case 'f8': return binary ? String(v!.getFloat64(0)) : String(parseFloat(t));
    case 'num': return binary ? numericBin(cell) : t;
    case 't': return binary ? TD.decode(cell) : t;
    case 'b': return binary ? String(cell[0] === 1) : String(t === 't');
    case 'by': return binary ? Buffer.from(cell).toString('hex') : t.replace(/^\\x/, '');
    case 'u': return binary ? uuidBin(cell) : t;
    case 'd': return binary ? String(v!.getInt32(0)) : String(Math.round(Date.UTC(+t.slice(0, 4), +t.slice(5, 7) - 1, +t.slice(8, 10)) / 86400000) - 10957);
    case 'ts': return binary ? String(v!.getBigInt64(0) + EPOCH_2000_US) : String(isoToUs(t));
    case 'tz': return binary ? String(v!.getBigInt64(0) + EPOCH_2000_US) : String(isoToUs(t));
    case 'j': return JSON.stringify(JSON.parse(binary ? TD.decode(cell.subarray(1)) : t));
    case 'arr': return JSON.stringify(binary ? arrBin(cell) : t.slice(1, -1).split(',').map((x) => (x === 'NULL' ? null : Number(x))));
    case 'tm': { if (binary) return String(v!.getBigInt64(0)); const m = /^(\d\d):(\d\d):(\d\d)(?:\.(\d+))?$/.exec(t)!; return String(BigInt((+m[1]! * 3600 + +m[2]! * 60 + +m[3]!) * 1000000) + BigInt((m[4] ?? '').padEnd(6, '0') || '0')); }
    default: throw new Error('column ' + col);
  }
}

export async function runDecode(h: Handle, out?: string): Promise<void> {
  const target = h.target.id; const frozen = out ? checkFreeze() : null;
  selfCheck();
  {
    if (target !== 'direct') { await killPoolerBackends(); await new Promise((r) => setTimeout(r, 700)); }
    await ctl('select 1');
    const start = Date.now();
    const policy: Policy = { scheme: 'N2', fallback: true, maxStmts: Infinity, maxBytes: Infinity };
    const stats = { runs: 0, byteMismatch: 0, formatMismatch: 0, decodeMismatch: 0, errors: 0, fallbacks: 0, cellsCompared: 0, firstMismatch: null as string | null };
    const per = { named: { text: 0, binary: 0 }, unnamed: { text: 0, binary: 0 } };
    await Promise.all(Array.from({ length: 3 }, async (_, ci) => {
      const s = new Session(await PgConn.connect({ host: h.target.host, port: h.target.port, user: h.target.user, password: h.target.password, database: h.target.database, appName: `fs20d${ci}`, connectTimeoutMs: 15000 }), policy, { n: 0 });
      for (let i = 0; i < 40; i++) {
        const res: Record<string, Resp> = {};
        for (const [fmt, rf] of [['text', [0]], ['binary', [1]]] as [('text' | 'binary'), number[]][]) {
          const ex = await s.exec(SQL, [23], [String(i)], rf);
          if (ex.fallbackUsed) stats.fallbacks++;
          const u = await s.execUnnamed(SQL, [23], [String(i)], rf);
          res[`named-${fmt}`] = ex.final; res[`unnamed-${fmt}`] = u;
          if (ex.final.errors.length) stats.errors++; else per.named[fmt]++;
          if (u.errors.length) stats.errors++; else per.unnamed[fmt]++;
        }
        stats.runs++;
        for (const fmt of ['text', 'binary'] as const) {
          const a = res[`named-${fmt}`]!, b = res[`unnamed-${fmt}`]!;
          if (a.errors.length || b.errors.length || !a.rawRows[0] || !b.rawRows[0]) continue;
          const want = fmt === 'binary' ? 1 : 0;
          if (![...a.formats, ...b.formats].every((f) => f === want)) { stats.formatMismatch++; stats.firstMismatch ??= `format codes ${fmt}`; }
          for (let c = 0; c < COLS.length; c++) {
            stats.cellsCompared++;
            const x = a.rawRows[0]![c] ?? null, y = b.rawRows[0]![c] ?? null;
            if ((x === null) !== (y === null) || (x && y && Buffer.compare(Buffer.from(x), Buffer.from(y)) !== 0)) { stats.byteMismatch++; stats.firstMismatch ??= `bytes ${fmt} ${COLS[c]}`; }
          }
        }
        for (const mode of ['named', 'unnamed'] as const) {
          const t = res[`${mode}-text`]!, b = res[`${mode}-binary`]!;
          if (t.errors.length || b.errors.length || !t.rawRows[0] || !b.rawRows[0]) continue;
          for (let c = 0; c < COLS.length; c++) {
            const col = COLS[c]!; let ct: string, cb: string;
            try { ct = canon(col, t.rawRows[0]![c] ?? null, false); cb = canon(col, b.rawRows[0]![c] ?? null, true); } catch (e) { ct = 'x'; cb = 'y:' + (e as Error).message; }
            if (ct !== cb) { stats.decodeMismatch++; stats.firstMismatch ??= `decode ${mode} ${col}: text ${ct} binary ${cb}`; }
          }
        }
        void cellText;
      }
      s.close();
    }));
    const row = { kind: 'decode', target, start, end: Date.now(), freeze: frozen?.rulesSha256.slice(0, 12) ?? null, columns: COLS.length, ...stats, okPerKind: per };
    if (out) appendFileSync(out, JSON.stringify(row) + '\n'); else console.log(JSON.stringify(row, null, 1));
  }
}
/** The comparator must be able to fail: a deliberately different pair of cells is flagged. */
function selfCheck(): void {
  const enc = new TextEncoder(); const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, 5);
  if (canon('i4', b, true) === canon('i4', enc.encode('6'), false)) throw new Error('decode self-check: 5 and 6 compared equal');
  if (canon('i4', b, true) !== canon('i4', enc.encode('5'), false)) throw new Error('decode self-check: 5 and 5 compared different');
}
if (import.meta.main) { const [target = 'direct', out] = process.argv.slice(2); const h = target === 'direct' ? await bringUpDirect() : await bringUp(target); try { await runDecode(h, out); } finally { await h.down(); } }
