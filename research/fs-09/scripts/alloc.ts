// Allocation pass for one runtime: bytes allocated per decoded row for every candidate, with the instrument each runtime allows, after checking the instrument on objects of known size.
//   node24, exact:   heapUsed delta of a run in a heap whose semi-space is larger than the run (no scavenge happens), from `--min/max-semi-space-size=128`.
//   node24, log:     the same calls with a 16 MiB semi-space and `--trace-gc`: bytes = sum over collections of (heap before - heap after the previous one). The method workerd needs.
//   workerd, log:    V8 `--trace-gc` through the config's v8Flags, same arithmetic (the timed passes run without flags).
//   bun, eden count: JavaScriptCore `BUN_JSC_logGC=basic`; eden collections counted, times the bytes per eden collection measured on 32-byte objects.
// Usage: node alloc.ts <node24|bun|workerd> [--cells <regex>] [--mb 48]
import fs from 'node:fs';
import path from 'node:path';
import { fixtureJson, root, start, type Rt, type Server } from './lib/runtimes.ts';
import { median } from './lib/stats.ts';

const args = process.argv.slice(2);
const rt = args[0] as Rt;
const opt = (k: string, d: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1]! : d; };
const cellRe = new RegExp(opt('--cells', '.'));
const BUDGET = Number(opt('--mb', rt === 'bun' ? '192' : '48')) * 1048576;
const MB = 1048576;
const r3 = (x: number) => Number(x.toPrecision(4));

/** Bytes allocated inside one request window from V8 --trace-gc lines. The first collection of the window (the service calls gc() first) is the baseline. */
export function v8LogBytes(lines: string[]): { bytes: number | null; gcs: number } {
  const re = /ms: .*? ([\d.]+) \([\d.]+\) -> ([\d.]+) \([\d.]+\) MB/;
  const gcs = lines.map((l) => re.exec(l)).filter((m): m is RegExpExecArray => !!m).map((m) => [Number(m[1]), Number(m[2])] as const);
  if (gcs.length < 2) return { bytes: null, gcs: gcs.length };
  let total = 0;
  for (let i = 1; i < gcs.length; i++) total += (gcs[i]![0] - gcs[i - 1]![1]) * MB;
  return { bytes: total, gcs: gcs.length };
}
/** Eden collections in a window (full collections are the service's own gc() calls and are not counted). */
export function jscEdenCount(lines: string[]): { eden: number; full: number } {
  let eden = 0; let full = 0;
  for (const l of lines) { if (/\bSTART .*=> EdenCollection/.test(l)) eden++; else if (/\bSTART .*=> FullCollection/.test(l)) full++; }
  return { eden, full };
}

async function windowed<T>(srv: Server, f: () => Promise<T>): Promise<{ res: T; lines: string[] }> {
  const a = srv.log.length;
  const res = await f();
  await new Promise((r) => setTimeout(r, 150));
  return { res, lines: srv.log.slice(a) };
}

interface Pass { name: string; srv: Server; bytes: (calls: (n: number) => Promise<{ heapDelta: number | null }>, n: number) => Promise<number | null> }

async function main() {
  const mode: { name: string; flags: Parameters<typeof start>[1] }[] =
    rt === 'node24' ? [{ name: 'exact', flags: { nodeFlags: ['--min-semi-space-size=128', '--max-semi-space-size=128'] } }, { name: 'log', flags: { nodeFlags: ['--trace-gc', '--min-semi-space-size=16', '--max-semi-space-size=16'] } }]
    : rt === 'workerd' ? [{ name: 'log', flags: { v8Flags: ['--trace-gc', '--expose-gc', '--min-semi-space-size=16', '--max-semi-space-size=16'] } }]
    : [{ name: 'eden', flags: { env: { BUN_JSC_logGC: 'basic' } } }];
  const out: Record<string, unknown> = { runtime: rt, startedAt: new Date().toISOString(), budgetBytes: BUDGET, passes: {} as Record<string, unknown> };
  let plan: { cell: string; impl: string; calls: number }[] | null = null;
  // Call counts: Node's exact pass sizes them (bytes allocated per call are measured there to the byte); the other runtimes reuse them scaled to their own budget.
  // (A first version sized Bun's calls from a 40-call probe that never reached one eden collection, which left Bun's rows quantised; see README, Defects.)
  const sizing = rt !== 'node24' && fs.existsSync(path.join(root, 'results/alloc.node24.json')) ? JSON.parse(fs.readFileSync(path.join(root, 'results/alloc.node24.json'), 'utf8')) : null;
  const nodeBudget = sizing ? sizing.budgetBytes : 1;
  let rowsPerCall = 0;
  for (const m of mode) {
    const srv = await start(rt, m.flags);
    try {
      const info = await srv.call<{ version: string; cells: { id: string; impls: { name: string }[] }[] }>('/info');
      out['version'] = info.version;
      await srv.call('/load', fixtureJson().json);
      rowsPerCall = (await srv.call<{ rowsPerCall: number }>('/info')).rowsPerCall;
      const known = async (kind: string, count: number) => windowed(srv, () => srv.call<{ heapDelta: number | null }>('/alloc-known', { kind, count }));
      // bytes for `calls` decodes of one candidate, by this pass's instrument
      let edenBytes = 0;
      const measure = async (cell: string, impl: string, calls: number): Promise<number | null> => {
        const { res, lines } = await windowed(srv, () => srv.call<{ heapDelta: number | null }>('/alloc', { cell, impl, calls }));
        if (m.name === 'exact') return res.heapDelta;
        if (m.name === 'log') return v8LogBytes(lines).bytes;
        const c = jscEdenCount(lines); return c.eden * edenBytes;
      };
      // ---- instrument check on objects of known size
      const checks: Record<string, unknown>[] = [];
      if (m.name === 'eden') {
        const CAL = 12_000_000;
        const k = await known('obj2', CAL); // objects whose size JavaScriptCore itself reports when they are kept; the bytes per eden collection are what is left over
        const c = jscEdenCount(k.lines);
        const retained = await srv.call<{ bytesPerObject: number }>('/retained-known', { kind: 'obj2', count: 200000 });
        const objBytes = retained.bytesPerObject - 8; // the kept array holds one 8-byte slot per object
        edenBytes = (CAL * objBytes) / c.eden;
        checks.push({ kind: 'obj2 (calibration)', count: CAL, retainedBytesPerObject: r3(objBytes), edenCollections: c.eden, fullCollections: c.full, bytesPerEden: r3(edenBytes) });
      }
      for (const [kind, count] of [['obj2', 2_000_000], ['obj4', 1_500_000], ['u8-100', 400_000]] as const) {
        const k = await known(kind, count);
        let bytes: number | null = null; let note = '';
        if (m.name === 'exact') bytes = k.res.heapDelta;
        else if (m.name === 'log') { const r = v8LogBytes(k.lines); bytes = r.bytes; note = `${r.gcs} gc lines`; }
        else { const c = jscEdenCount(k.lines); bytes = c.eden * edenBytes; note = `${c.eden} eden, ${c.full} full`; }
        const kept = await srv.call<{ bytesPerObject: number | null }>('/retained-known', { kind, count: 200000 });
        checks.push({ kind, count, instrumentBytesPerObject: bytes === null ? null : r3(bytes / count), keptBytesPerObject: kept.bytesPerObject === null ? null : r3(kept.bytesPerObject - 8), note });
      }
      // ---- candidates
      const rows: Record<string, unknown> = {};
      for (const c of info.cells) {
        if (!cellRe.test(c.id)) continue;
        const per: Record<string, unknown> = {};
        for (const i of c.impls) {
          let calls = plan?.find((p) => p.cell === c.id && p.impl === i.name)?.calls;
          if (calls === undefined && sizing) calls = Math.max(40, Math.round((sizing.passes.exact.rows[c.id][i.name].calls * BUDGET) / nodeBudget));
          if (calls === undefined) {
            const probe = await measure(c.id, i.name, 40);
            const perCall = probe && probe > 0 ? probe / 40 : 20000;
            calls = Math.max(40, Math.min(200000, Math.round(BUDGET / perCall)));
          }
          const bytes = await measure(c.id, i.name, calls);
          per[i.name] = { calls, bytesPerRow: bytes === null ? null : r3(bytes / (calls * rowsPerCall)) };
        }
        rows[c.id] = per;
        console.log(`[${rt}/${m.name}] ${c.id}`);
      }
      if (m.name === 'exact') plan = Object.entries(rows).flatMap(([cell, per]) => Object.entries(per as Record<string, { calls: number }>).map(([impl, v]) => ({ cell, impl, calls: v.calls })));
      (out['passes'] as Record<string, unknown>)[m.name] = { checks, rows, edenBytes: edenBytes || null };
    } finally { srv.stop(); }
  }
  const file = path.join(root, 'results', `alloc.${rt}.json`);
  fs.writeFileSync(file, JSON.stringify({ ...out, rowsPerCall }));
  console.log('wrote', file, fs.statSync(file).size, 'bytes');
  void median;
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
