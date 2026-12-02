// Cost of capturing the transaction id before COMMIT on PostgreSQL (ADR 014 is about one round trip).
// Shapes of one write transaction, same row each time, one persistent connection per shape, shapes interleaved round by round:
//   baseline-staged           BEGIN | INSERT | COMMIT                                  (no capture)
//   capture-own-statement     BEGIN | INSERT | SELECT pg_current_xact_id() | COMMIT    (the capture is a statement of its own)
//   capture-same-batch        BEGIN | INSERT + capture in one batch | COMMIT
//   capture-with-begin        BEGIN + capture in one batch | INSERT | COMMIT
//   baseline-pipelined        BEGIN, INSERT, COMMIT in one write                       (no capture)
//   capture-pipelined-flush   BEGIN, INSERT, capture, Flush, COMMIT in one write
// Round trips come from the recording proxy's chunk trace (runs of client bytes followed by server bytes), not from the client.
// The proxy adds a one-way delay in each direction; wall time is measured at the client.
//   bun scripts/cost.ts [--n 300]     writes results/cost.json
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { CutProxy, roundTrips } from './lib/proxy.ts';
import { PgConn } from './lib/pg/client.ts';
import { parse, bind, execute, sync, flushMsg, query, u8, decodeDataRow } from './lib/pg/wire.ts';
import { ROOT, rulesSha256, startUnit, stopUnit } from './lib/servers.ts';

const N = process.argv.includes('--n') ? Number(process.argv[process.argv.indexOf('--n') + 1]) : 300;
const WARM = 30;
const DELAYS = [0, 2]; // one-way ms
const SHAPES = ['baseline-staged', 'capture-own-statement', 'capture-same-batch', 'capture-with-begin', 'baseline-pipelined', 'capture-pipelined-flush'] as const;
type Shape = (typeof SHAPES)[number];
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]!; };
const q = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]!; };

const INS = 'INSERT INTO fs17_data (run_id, tag, n) VALUES ($1, $2, $3)';
const CAP = 'SELECT pg_current_xact_id()::text';

async function txn(c: PgConn, shape: Shape, id: string): Promise<string | null> {
  const ins = [parse('', INS), bind('', '', [id, 'cost', '0']), execute('', 0)];
  const cap = [parse('', CAP), bind('', ''), execute('', 0)];
  let xid: string | null = null;
  const grab = (msgs: { type: string; body: Uint8Array }[]) => { const d = msgs.find((m) => m.type === 'D'); if (d) xid = decodeDataRow(d.body)[0] ?? null; };
  switch (shape) {
    case 'baseline-staged': c.write(query('BEGIN')); await c.collect(1); c.write(u8(...ins, sync())); await c.collect(1); c.write(query('COMMIT')); await c.collect(1); break;
    case 'capture-own-statement': c.write(query('BEGIN')); await c.collect(1); c.write(u8(...ins, sync())); await c.collect(1); c.write(query(CAP)); grab((await c.collect(1)).msgs); c.write(query('COMMIT')); await c.collect(1); break;
    case 'capture-same-batch': c.write(query('BEGIN')); await c.collect(1); c.write(u8(...ins, ...cap, sync())); grab((await c.collect(1)).msgs); c.write(query('COMMIT')); await c.collect(1); break;
    case 'capture-with-begin': c.write(u8(parse('', 'BEGIN'), bind('', ''), execute('', 0), ...cap, sync())); grab((await c.collect(1)).msgs); c.write(u8(...ins, sync())); await c.collect(1); c.write(query('COMMIT')); await c.collect(1); break;
    case 'baseline-pipelined': c.write(u8(parse('', 'BEGIN'), bind('', ''), execute('', 0), ...ins, parse('', 'COMMIT'), bind('', ''), execute('', 0), sync())); await c.collect(1); break;
    case 'capture-pipelined-flush': c.write(u8(parse('', 'BEGIN'), bind('', ''), execute('', 0), ...ins, ...cap, flushMsg(), parse('', 'COMMIT'), bind('', ''), execute('', 0), sync())); grab((await c.collect(1)).msgs); break;
  }
  return xid;
}

const out: any = { rulesSha256: rulesSha256(), n: N, warmup: WARM, delaysOneWayMs: DELAYS, shapes: SHAPES, servers: {} as Record<string, any> };
for (const unit of ['pg17', 'pg19']) {
  const running = await startUnit(unit, 'default');
  const res: any = { version: running.version, digest: running.digest, byDelay: {} as Record<string, any> };
  for (const d of DELAYS) {
    const base = running.def.dbPort + (d === 0 ? 0 : 1500);
    const proxy = new CutProxy({ name: unit, protocol: 'pg', faultPort: base + 1000, cleanPort: base + 2000, targetHost: '127.0.0.1', targetPort: running.def.dbPort, delayMs: d });
    proxy.recordChunks = true;
    await proxy.start();
    const conns = new Map<Shape, PgConn>();
    for (const s of SHAPES) conns.set(s, await PgConn.connect({ host: '127.0.0.1', port: base + 2000, user: 'postgres', password: '', database: 'fs17', appName: 'fs17-cost' }));
    // the proxy numbers plain connections 1.. in accept order; ours were opened one after another
    const connId = new Map<Shape, number>(SHAPES.map((s, i) => [s, i + 1]));
    const wall: Record<string, number[]> = Object.fromEntries(SHAPES.map((s) => [s, []]));
    const rts: Record<string, number[]> = Object.fromEntries(SHAPES.map((s) => [s, []]));
    let seq = 0; let captured = 0;
    for (let r = 0; r < N + WARM; r++) {
      for (const s of [...SHAPES].sort(() => Math.random() - 0.5)) {
        const c = conns.get(s)!;
        const t0 = performance.timeOrigin + performance.now(); const p0 = performance.now();
        const xid = await txn(c, s, `cost-${unit}-${d}-${seq++}`);
        const ms = performance.now() - p0; const t1 = performance.timeOrigin + performance.now();
        if (r >= WARM) { wall[s]!.push(ms); rts[s]!.push(roundTrips(proxy.chunks, connId.get(s)!, t0 - 0.01, t1 + 0.01)); if (xid) captured++; }
      }
    }
    for (const c of conns.values()) c.close();
    res.byDelay[String(d)] = Object.fromEntries(SHAPES.map((s) => [s, { roundTripsMedian: median(rts[s]!), roundTripsMin: Math.min(...rts[s]!), roundTripsMax: Math.max(...rts[s]!), wallMsMedian: +median(wall[s]!).toFixed(3), wallMsP99: +q(wall[s]!, 0.99).toFixed(3), n: wall[s]!.length }]));
    res.byDelay[String(d)].idsCaptured = captured;
    await proxy.stop();
  }
  // xid consumption of read-only transactions with and without the capture
  const L = await PgConn.connect({ host: '127.0.0.1', port: running.def.dbPort, user: 'postgres', password: '', database: 'fs17', appName: 'fs17-cost-ro' });
  const nextXid = async () => { L.write(query('SELECT pg_current_xact_id()::text')); const c = await L.collect(1); return Number(decodeDataRow(c.msgs.find((m) => m.type === 'D')!.body)[0]); };
  const x0 = await nextXid();
  for (let i = 0; i < 300; i++) { L.write(query('BEGIN; SELECT 1; COMMIT')); await L.collect(1); }
  const x1 = await nextXid();
  for (let i = 0; i < 300; i++) { L.write(query('BEGIN; SELECT pg_current_xact_id(); COMMIT')); await L.collect(1); }
  const x2 = await nextXid();
  for (let i = 0; i < 300; i++) { L.write(query('BEGIN; SELECT pg_current_xact_id_if_assigned(); COMMIT')); await L.collect(1); }
  const x3 = await nextXid();
  L.close();
  res.xidsConsumedBy300ReadOnlyTransactions = { plain: x1 - x0 - 1, withPgCurrentXactId: x2 - x1 - 1, withPgCurrentXactIdIfAssigned: x3 - x2 - 1 };
  out.servers[unit] = res;
  await stopUnit(running);
  console.log(unit, JSON.stringify(res.xidsConsumedBy300ReadOnlyTransactions));
}
writeFileSync(path.join(ROOT, 'results/cost.json'), JSON.stringify(out, null, 1) + '\n');
console.log('done');
process.exit(0);
