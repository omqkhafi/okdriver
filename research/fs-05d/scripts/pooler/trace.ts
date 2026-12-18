// Copied from research/fs-05c; plan s3x removed, and FS-05d adds the starved connection of a run (the longest stretch with statements waiting and no ReadyForQuery, and the depth the connection held then).
// Reads the per-run traces of plan s3 (work/trace/*.json: the delay proxy's per-connection series and the client's own series, both every 20 ms) and the raw run lines,
// and writes results/trace-summary.json and results/trace-summary.md: one terse row per run, a median per (cell, config, load point), and the downsampled series of the
// worst run of each (cell, config) at open 0.5 (results/trace-worst.json).
//   proxy row:  [ms since reset, then per connection: depth, oldest-Sync age (ms), ReadyForQuery delivered (cumulative), largest Sync-to-ReadyForQuery (ms) since the last sample]
//   client row: [wall ms, callers queued in the pool, statements in flight on each of 8 connections, policy cap, rtt estimate (ms), service-time estimate (ms)]
// bun scripts/pooler/trace.ts
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadLines } from '../real/driver.ts';
import { RAW, TRACE_DIR, traceFile, cellId, loadId } from '../real/run-real.ts';

const ROOT = new URL('../../', import.meta.url).pathname;
const median = (x: number[]) => { const v = x.filter(Number.isFinite).sort((p, q) => p - q); if (!v.length) return NaN; const m = v.length >> 1; return v.length % 2 ? v[m]! : (v[m - 1]! + v[m]!) / 2; };
const r1 = (x: number) => (Number.isFinite(x) ? Number(x.toFixed(1)) : null);
const STALL_MS = 100;

interface RunRow { label: string; cell: string; config: string; load: string; run: number; p999: number | null; thr: number | null; proxy?: any; client: any }
const rows: RunRow[] = [];
const worst = new Map<string, { p999: number; series: any }>();
for (const [, attempts] of loadLines(RAW + 's3.jsonl')) {
  const ok = attempts.find((a) => a.ok); if (!ok) continue;
  const f = traceFile(ok.spec); if (!existsSync(f)) continue;
  const tr = JSON.parse(readFileSync(f, 'utf8'));
  const row: RunRow = { label: ok.spec.label ?? '', cell: cellId(ok.spec.cell), config: ok.spec.config, load: loadId(ok.spec.load), run: ok.spec.run, p999: r1(ok.fastP999), thr: ok.spec.load.kind === 'closed' ? Math.round(ok.thr) : null, client: null };
  // client series
  {
    const s: number[][] = tr.client.samples; const cap = s.map((x) => x[10]!), rtt = s.map((x) => x[11]!), svc = s.map((x) => x[12]!);
    const finite = (a: number[]) => a.filter(Number.isFinite);
    row.client = { samples: s.length, queuedMax: Math.max(0, ...s.map((x) => x[1]!)), inFlightMaxPerConn: Math.max(0, ...s.flatMap((x) => x.slice(2, 10))), capMedian: median(cap), capMin: Math.min(...finite(cap)), capMax: Math.max(...finite(cap)), rttMsMedian: r1(median(rtt)), rttMsMax: r1(Math.max(...finite(rtt))), svcMsMedian: Number(median(svc).toPrecision(3)) };
  }
  if (tr.proxy) {
    const s: number[][] = tr.proxy.samples; const n = Math.max(...s.map((x) => (x.length - 1) / 4));
    const per = Array.from({ length: n }, (_, c) => {
      let maxDepth = 0, maxAge = 0, maxLat = 0, stall = 0, cur = 0, lastZ = -1, tPrev = 0, zEnd = 0, depthSum = 0, active = 0;
      let curDepths: number[] = [], stallDepths: number[] = [], stallAt = 0; // FS-05d: the depth the connection held during its longest stall
      for (const x of s) {
        if (x.length < 1 + 4 * (c + 1)) continue; const o = 1 + 4 * c; const depth = x[o]!, age = x[o + 1]!, z = x[o + 2]!, lat = x[o + 3]!; const dt = x[0]! - tPrev; tPrev = x[0]!;
        if (depth > maxDepth) maxDepth = depth; if (age > maxAge) maxAge = age; if (lat > maxLat) maxLat = lat;
        if (depth > 0) { depthSum += depth; active++; if (z === lastZ) { cur += dt; curDepths.push(depth); if (cur > stall) { stall = cur; stallDepths = [...curDepths]; stallAt = x[0]! - cur; } } else { cur = 0; curDepths = []; } } else { cur = 0; curDepths = []; }
        lastZ = z; zEnd = z;
      }
      return { maxDepth, meanDepthWhileActive: r1(active ? depthSum / active : 0), maxOldestAgeMs: r1(maxAge), maxSyncToReadyMs: r1(maxLat), longestNoProgressMs: r1(stall), delivered: zEnd, stallStartMs: r1(stallAt), stallDepthMedian: stallDepths.length ? median(stallDepths) : null, stallDepthMax: stallDepths.length ? Math.max(...stallDepths) : null };
    });
    const Z = per.map((p) => p.delivered).filter((z) => z > 0);
    const starved = per.reduce((b, p, i) => ((p.longestNoProgressMs ?? 0) > (per[b]!.longestNoProgressMs ?? 0) ? i : b), 0);
    row.proxy = { connections: n, starvedConnection: { index: starved, stallMs: per[starved]!.longestNoProgressMs, statementsHeldMedian: per[starved]!.stallDepthMedian, statementsHeldMax: per[starved]!.stallDepthMax, startMs: per[starved]!.stallStartMs }, perConn: per, maxOldestAgeMs: Math.max(...per.map((p) => p.maxOldestAgeMs ?? 0)), maxSyncToReadyMs: Math.max(...per.map((p) => p.maxSyncToReadyMs ?? 0)), longestNoProgressMs: Math.max(...per.map((p) => p.longestNoProgressMs ?? 0)), deliveredSpread: Z.length ? Number((Math.max(...Z) / Math.min(...Z)).toFixed(2)) : null, peakTotalDepth: Math.max(0, ...s.map((x) => { let t = 0; for (let c = 0; c < n; c++) t += x[1 + 4 * c] ?? 0; return t; })), stallMs: STALL_MS };
    if (row.load === 'open0.5' && ok.fastP999 > (worst.get(`${row.cell} ${row.config}${row.label === 's3x' ? ' s3x' : ''}`)?.p999 ?? -1)) {
      // downsample to 100 ms: per connection the largest depth and age in the bin, the last cumulative count
      const bins = new Map<number, number[]>();
      for (const x of s) { const b = Math.floor(x[0]! / 100); const cur = bins.get(b) ?? [b * 100, ...Array.from({ length: n }, () => [0, 0, 0]).flat()]; for (let c = 0; c < n; c++) { if (x.length < 1 + 4 * (c + 1)) continue; const o = 1 + 3 * c; cur[o] = Math.max(cur[o]!, x[1 + 4 * c]!); cur[o + 1] = Math.max(cur[o + 1]!, x[2 + 4 * c]!); cur[o + 2] = x[3 + 4 * c]!; } bins.set(b, cur); }
      const cs: number[][] = tr.client.samples; const cb = new Map<number, number[]>(); const w0 = tr.proxy.wall0 as number;
      for (const x of cs) { const b = Math.floor((x[0]! - w0) / 100); const cur = cb.get(b) ?? [b * 100, 0, 0, 0, 0]; cur[1] = Math.max(cur[1]!, x[1]!); cur[2] = Math.max(cur[2]!, ...x.slice(2, 10)); cur[3] = x[10]!; cur[4] = x[12]!; cb.set(b, cur); }
      worst.set(`${row.cell} ${row.config}${row.label === 's3x' ? ' s3x' : ''}`, { p999: ok.fastP999, series: { run: row.run, p999Ms: r1(ok.fastP999), proxyColumns: 'ms, then per connection: max depth, max oldest-Sync age (ms), ReadyForQuery delivered', proxy: [...bins.values()].sort((a, b) => a[0]! - b[0]!), clientColumns: 'ms (proxy clock), callers queued (max), statements in flight on one connection (max), cap, service-time estimate (ms)', client: [...cb.values()].sort((a, b) => a[0]! - b[0]!) } });
    }
  }
  rows.push(row);
}
const key = (r: RunRow) => `${r.cell} ${r.config} ${r.load}${r.label === 's3x' ? ' (s3x)' : ''}`;
const groups = new Map<string, RunRow[]>(); for (const r of rows) (groups.get(key(r)) ?? groups.set(key(r), []).get(key(r))!).push(r);
const md = ['# Depth traces of plan s3 (generated by scripts/pooler/trace.ts from work/trace/)', '', 'median over the runs of a (cell, config, load point). p99.9 is the client\'s, fast statements, ms. Proxy columns exist only through the proxy (loopT, d20); `loop` has the client\'s view only.', '',
  'proxy: held = statements the starved connection holds (median depth over its longest stall); oldest = largest age of a Sync still waiting (ms); s2r = largest Sync-to-ReadyForQuery time (ms); stuck = longest stretch (ms) in which a connection had statements waiting and no ReadyForQuery arrived; spread = most / fewest ReadyForQuery delivered per connection; depth = peak total depth over the 8 connections.',
  'client: cap = policy depth limit (median over the run); rtt, svc = its estimates (ms); queued = callers waiting in the pool queue (max); inflight = most statements in flight on one connection.', '',
  '| cell | config | load | runs | p99.9 | oldest | s2r | stuck | held | spread | depth | cap | rtt | svc | queued | inflight |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |'];
const summary: any[] = [];
for (const [k, rs] of [...groups].sort()) {
  const m = (f: (r: RunRow) => number | null | undefined) => median(rs.map((r) => f(r) ?? NaN));
  const row = { key: k, runs: rs.length, p999: m((r) => r.p999), oldest: m((r) => r.proxy?.maxOldestAgeMs), s2r: m((r) => r.proxy?.maxSyncToReadyMs), stuck: m((r) => r.proxy?.longestNoProgressMs), held: m((r) => r.proxy?.starvedConnection?.statementsHeldMedian), spread: m((r) => r.proxy?.deliveredSpread), depth: m((r) => r.proxy?.peakTotalDepth), cap: m((r) => r.client.capMedian), rtt: m((r) => r.client.rttMsMedian), svc: m((r) => r.client.svcMsMedian), queued: m((r) => r.client.queuedMax), inflight: m((r) => r.client.inFlightMaxPerConn) };
  summary.push(row);
  const f = (x: number) => (Number.isFinite(x) ? String(Number(x.toPrecision(3))) : '-');
  md.push(`| ${k.split(' ')[0]} | ${k.split(' ')[1]} | ${k.split(' ')[2]} | ${rs.length} | ${f(row.p999)} | ${f(row.oldest)} | ${f(row.s2r)} | ${f(row.stuck)} | ${f(row.held)} | ${f(row.spread)} | ${f(row.depth)} | ${f(row.cap)} | ${f(row.rtt)} | ${f(row.svc)} | ${f(row.queued)} | ${f(row.inflight)} |`);
}
writeFileSync(ROOT + 'results/trace-summary.json', JSON.stringify({ everyMs: 20, runs: rows, medians: summary }) + '\n');
writeFileSync(ROOT + 'results/trace-worst.json', JSON.stringify(Object.fromEntries([...worst].map(([k, v]) => [k, v.series]))) + '\n');
writeFileSync(ROOT + 'results/trace-summary.md', md.join('\n') + '\n');
console.log(md.join('\n'), '\n', rows.length, 'runs with a trace in', existsSync(TRACE_DIR) ? readdirSync(TRACE_DIR).length : 0, 'files');
