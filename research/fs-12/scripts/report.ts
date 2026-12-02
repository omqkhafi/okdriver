// Builds every table in the README from the committed result files. Usage: node report.ts > ../results/tables.md
// Sections are written as "<!-- table:NAME -->" blocks; build-readme.ts copies them into README.md.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { median, nullGap } from './lib/stats.ts';
import { evaluate, type Rules } from './rule.ts';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rules = JSON.parse(fs.readFileSync(path.join(root, 'rules.json'), 'utf8')) as Rules & { workloads: Record<string, { cells: string[]; js_candidates?: string[]; accelerator_candidates?: string[] }> };
const RT = ['node22', 'node24', 'node26', 'bun', 'workerd'];
const LABEL: Record<string, string> = { node22: 'Node 22', node24: 'Node 24', node26: 'Node 26', bun: 'Bun 1.4.5', workerd: 'workerd' };
interface Impl { name: string; kind: string; status: string; detail: string; note: string; n?: number; A?: number[]; B?: number[]; cpuNsPerOpInproc?: number | null; cpuNsPerOpTicks?: number | null; timerRatio?: number; retained?: { bytesPerOp: number | null; note: string } | null }
interface Cell { group: string; workload: string; ops: number; opsUnit: string; desc: string; cases: number; oracle: { checked: number; failed: number }; impls: Impl[] }
interface Run { runtime: string; version: string; v8: string | null; ua: string | null; rulesSha: string; probes: Record<string, string>; oneTime: Record<string, { first: number[]; batchMean: number } | string>; cells: Record<string, Cell>; params: { runs: number; targetMs: number } }
const runs: Record<string, Run> = {};
for (const rt of RT) { const f = path.join(root, 'results', `run.${rt}.json`); if (fs.existsSync(f)) runs[rt] = JSON.parse(fs.readFileSync(f, 'utf8')) as Run; }
const present = RT.filter((r) => runs[r]);
const med = (i: Impl | undefined) => (i && i.status === 'ok' && i.A && i.A.length ? median(i.A) : undefined);
const fmt = (x: number | undefined | null) => (x === undefined || x === null || Number.isNaN(x) ? '–' : x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x >= 1 ? x.toFixed(2) : x.toFixed(3));
const pct = (x: number | undefined) => (x === undefined ? '–' : (x * 100).toFixed(1) + '%');
const out: string[] = [];
const section = (name: string, body: string[]) => { out.push(`<!-- table:${name} -->`, ...body, `<!-- /table:${name} -->`, ''); };
const table = (head: string[], rows: string[][]) => ['| ' + head.join(' | ') + ' |', '| ' + head.map(() => '---').join(' | ') + ' |', ...rows.map((r) => '| ' + r.join(' | ') + ' |')];
const cellIds = (w: string) => rules.workloads[w]!.cells;
const impl = (rt: string, cell: string, name: string) => runs[rt]?.cells[cell]?.impls.find((i) => i.name === name);
const gapOf = (i: Impl | undefined) => (i && i.A && i.B ? nullGap(i.A, i.B) : undefined);
const names = (cell: string) => { for (const rt of present) { const c = runs[rt]!.cells[cell]; if (c) return c.impls.map((i) => i.name); } return []; };
const timedKind = (rt: string, cell: string, name: string) => runs[rt]?.cells[cell]?.impls.find((i) => i.name === name)?.kind ?? '';

// 1. runtimes and what they refuse
section('runtimes', table(['runtime', 'build', 'engine', 'one timed run', 'runs per series', 'timer'], present.map((rt) => {
  const r = runs[rt]!;
  return [LABEL[rt]!, r.version.replace(/\s+/g, ' ') + (r.ua ? ` (${r.ua})` : ''), rt === 'bun' ? 'JavaScriptCore' : r.v8 ? `V8 ${r.v8}` : 'V8', `${r.params.targetMs} ms target`, String(r.params.runs), rt === 'workerd' ? 'performance.now(), 1 ms steps' : 'performance.now()'];
})));
const probeNames = [...new Set(present.flatMap((rt) => Object.keys(runs[rt]!.probes)))];
section('probes', table(['probe', ...present.map((r) => LABEL[r]!)], probeNames.map((p) => [p, ...present.map((rt) => (runs[rt]!.probes[p] ?? '–').replace(/\|/g, '/').slice(0, 90))])));

// 2. equality gate
{
  const rows = present.map((rt) => {
    let cells = 0, impls = 0, ok = 0, unequal = 0, unavailable = 0, refused = 0, planted = 0, oracleChecked = 0, oracleFailed = 0, caseSum = 0;
    for (const c of Object.values(runs[rt]!.cells)) {
      cells++; oracleChecked += c.oracle.checked; oracleFailed += c.oracle.failed; caseSum += c.cases;
      for (const i of c.impls) {
        if (i.kind === 'ref') continue;
        if (i.kind === 'planted') { planted++; continue; }
        impls++;
        if (i.status === 'ok') ok++; else if (i.status === 'unequal') unequal++; else if (i.status === 'unavailable') unavailable++; else if (i.status === 'refused') refused++;
      }
    }
    return [LABEL[rt]!, String(cells), String(caseSum), String(impls), String(ok), String(unequal), String(unavailable), String(refused), `${oracleChecked} checked, ${oracleFailed} failed`, String(planted)];
  });
  section('equality', table(['runtime', 'cells', 'cases compared (sum over cells)', 'candidate x cell pairs', 'equal, timed', 'unequal, not timed', 'unavailable', 'refused on this input', 'reference vs independent expectation', 'planted pairs (never timed)'], rows));
  const lines: string[][] = [];
  for (const rt of present) for (const [id, c] of Object.entries(runs[rt]!.cells)) for (const i of c.impls) if (i.kind !== 'ref' && i.kind !== 'planted' && i.status !== 'ok') lines.push([LABEL[rt]!, id, i.name, i.status, i.detail.slice(0, 110)]);
  section('not-timed', table(['runtime', 'cell', 'candidate', 'status', 'detail'], lines));
}

// 3. W1 and the rule
const verdict = evaluate(rules, runs);
{
  const rows: string[][] = [];
  for (const cv of verdict.workloads['W1']!.cells) {
    for (const rv of cv.runtimes) {
      if (!runs[rv.runtime]) continue;
      rows.push([cv.cell, LABEL[rv.runtime]!, rv.bestJs ? `${rv.bestJs.name} ${fmt(rv.bestJs.medianNs)}` : '–', rv.bestAcc ? `${rv.bestAcc.name} ${fmt(rv.bestAcc.medianNs)}` : '–', pct(rv.gain), pct(rv.floor), rv.adjustedGain === undefined ? '–' : pct(rv.adjustedGain), rv.throughputGain === undefined ? '–' : pct(rv.throughputGain), rv.qualifies ? 'yes' : 'no']);
    }
  }
  section('w1-rule', table(['cell', 'runtime', 'best JS (ns/row)', 'best accelerator (ns/row)', 'gain (time)', 'noise floor', 'gain with out-of-region time added (report only)', 'throughput reading (report only)', 'qualifies on this runtime'], rows));
  section('w1-cells', table(['cell', 'qualifies on every ship runtime', 'qualifies on'], verdict.workloads['W1']!.cells.map((c) => [c.cell, c.qualifies ? 'yes' : 'no', c.qualifyingRuntimes.map((r) => LABEL[r]).join(', ') || 'none'])));
  const rows2: string[][] = [];
  for (const cell of cellIds('W1')) for (const n of names(cell)) {
    if (n === 'planted-skip') continue;
    rows2.push([cell, `${n} (${timedKind('node22', cell, n) || timedKind(present[0]!, cell, n)})`, ...present.map((rt) => { const i = impl(rt, cell, n); return i && i.status === 'ok' ? `${fmt(med(i))} (±${pct(gapOf(i))})` : i ? i.status : '–'; })]);
  }
  section('w1-detail', table(['cell', 'candidate', ...present.map((r) => `${LABEL[r]} ns/row`)], rows2));
}

// 3b. W1 repeated later, as a reproducibility check
{
  const reps: Record<string, Run> = {};
  for (const rt of RT) { const f = path.join(root, 'results', `repeat.${rt}.json`); if (fs.existsSync(f)) reps[rt] = JSON.parse(fs.readFileSync(f, 'utf8')) as Run; }
  if (Object.keys(reps).length) {
    const v2 = evaluate(rules, reps);
    const rows: string[][] = [];
    for (const cv of verdict.workloads['W1']!.cells) {
      const c2 = v2.workloads['W1']!.cells.find((c) => c.cell === cv.cell)!;
      for (const rv of cv.runtimes) {
        const r2 = c2.runtimes.find((x) => x.runtime === rv.runtime)!;
        if (!reps[rv.runtime]) continue;
        rows.push([cv.cell, LABEL[rv.runtime]!, `${rv.bestJs?.name ?? '–'} / ${rv.bestAcc?.name ?? '–'}`, pct(rv.gain), rv.qualifies ? 'yes' : 'no', `${r2.bestJs?.name ?? '–'} / ${r2.bestAcc?.name ?? '–'}`, pct(r2.gain), r2.qualifies ? 'yes' : 'no']);
      }
    }
    const rng = (v: typeof verdict, rt: string) => { const g = v.workloads['W1']!.cells.map((c) => c.runtimes.find((x) => x.runtime === rt)?.gain).filter((x): x is number => x !== undefined).sort((a, b) => a - b); return g.length ? `${pct(g[0])} to ${pct(g[g.length - 1])}, median ${pct(median(g))}` : '–'; };
    section('w1-gain-range', table(['runtime', 'gain of the best accelerator over the best JS, six cells, main run', 'repeat run'], present.map((rt) => [LABEL[rt]!, rng(verdict, rt), reps[rt] ? rng(v2, rt) : '–'])));
    { const d: number[] = []; for (const cv of verdict.workloads['W1']!.cells) { const c2 = v2.workloads['W1']!.cells.find((c) => c.cell === cv.cell)!; for (const rv of cv.runtimes) { const r2 = c2.runtimes.find((x) => x.runtime === rv.runtime); if (rv.gain !== undefined && r2?.gain !== undefined) d.push(Math.abs(rv.gain - r2.gain)); } } d.sort((a, b) => a - b); section('w1-repeat-spread', table(['difference in gain between the main run and the repeat, same cell and runtime', 'value'], [['median', pct(median(d))], ['95th percentile', pct(d[Math.floor(d.length * 0.95)])], ['largest', pct(d[d.length - 1])], ['pairs', String(d.length)]])); }
    section('w1-repeat', table(['cell', 'runtime', 'main run: best JS / best accelerator', 'gain', 'qualifies', 'repeat run: best JS / best accelerator', 'gain', 'qualifies'], rows));
    section('w1-repeat-cells', table(['cell', 'main run: qualifies on every ship runtime', 'repeat run: qualifies on every ship runtime', 'main: qualifies on', 'repeat: qualifies on'], verdict.workloads['W1']!.cells.map((c) => { const c2 = v2.workloads['W1']!.cells.find((x) => x.cell === c.cell)!; return [c.cell, c.qualifies ? 'yes' : 'no', c2.qualifies ? 'yes' : 'no', c.qualifyingRuntimes.map((r) => LABEL[r]).join(', ') || 'none', c2.qualifyingRuntimes.map((r) => LABEL[r]).join(', ') || 'none']; })));
  } else { section('w1-repeat', ['(no repeat run)']); section('w1-repeat-cells', ['(no repeat run)']); }
}
// 4. per-workload compact views and full tables
function compact(w: string, unit: string) {
  const rows: string[][] = [];
  for (const cell of cellIds(w)) {
    const cands = names(cell).filter((n) => n !== 'planted-skip');
    const ref = cands.find((n) => timedKind(present[0]!, cell, n) === 'ref')!;
    const row = [cell, ref];
    for (const rt of present) {
      const refMed = med(impl(rt, cell, ref));
      const all = cands.map((n) => ({ n, m: med(impl(rt, cell, n)), i: impl(rt, cell, n) })).filter((x) => x.m !== undefined && x.i!.kind !== 'report') as { n: string; m: number; i: Impl }[];
      all.sort((a, b) => a.m - b.m);
      const b = all[0];
      if (!b || !refMed) { row.push('–'); continue; }
      const second = all[1];
      const floor = Math.max(0.05, 2 * Math.max(gapOf(b.i) ?? 0, second ? (gapOf(second.i) ?? 0) : 0));
      const clear = !second || second.m > b.m * (1 + floor);
      row.push(`${fmt(refMed)} → **${b.n}** ${fmt(b.m)}${b.n === ref ? '' : ` (${(b.m / refMed).toFixed(2)}x)`}${clear ? '' : ' ≈ ' + second!.n}`);
    }
    rows.push(row);
  }
  return table(['cell', 'reference', ...present.map((r) => `${LABEL[r]}: ref → best ${unit}`)], rows);
}
function full(w: string, unit: string) {
  const rows: string[][] = [];
  for (const cell of cellIds(w)) for (const n of names(cell)) {
    if (n === 'planted-skip') continue;
    rows.push([cell, `${n} (${timedKind(present[0]!, cell, n)})`, ...present.map((rt) => { const i = impl(rt, cell, n); return i && i.status === 'ok' ? fmt(med(i)) : i ? i.status : '–'; })]);
  }
  return table(['cell', 'candidate', ...present.map((r) => `${LABEL[r]} ${unit}`)], rows);
}
const UNITS: Record<string, string> = { W1: 'ns/row', W2: 'ns/string', W3: 'ns/value', W4: 'ns/object', W5: 'ns/op', B: 'ns/op' };
for (const w of ['W1', 'W2', 'W3', 'W4', 'W5', 'B']) {
  section(`${w.toLowerCase()}-compact`, compact(w, UNITS[w]!));
  section(`${w.toLowerCase()}-full`, full(w, UNITS[w]!));
}
// W2 and W5 slices in the shapes the README discusses: ns and rank
// 5. boundary
{
  const rows: string[][] = [];
  for (const cell of cellIds('B')) {
    for (const n of names(cell)) {
      const sizeMatch = /B-copy-(\d+)(k|m)?/.exec(cell);
      const bytes = sizeMatch ? Number(sizeMatch[1]) * (sizeMatch[2] === 'k' ? 1024 : sizeMatch[2] === 'm' ? 1048576 : 1) : 0;
      rows.push([cell, n, ...present.map((rt) => { const i = impl(rt, cell, n); const m = med(i); if (m === undefined) return i ? i.status : '–'; return bytes ? `${fmt(m)} (${(bytes / m).toFixed(1)} GB/s)` : fmt(m); })]);
    }
  }
  section('boundary', table(['cell', 'candidate', ...present.map((r) => `${LABEL[r]} ns/op`)], rows));
  const keys = [...new Set(present.flatMap((rt) => Object.keys(runs[rt]!.oneTime)))];
  section('one-time', table(['one-time cost (ms)', ...present.map((r) => `${LABEL[r]}: median of 15 single shots / batch mean`)], keys.map((k) => [k, ...present.map((rt) => { const v = runs[rt]!.oneTime[k]; if (v === undefined) return '–'; if (typeof v === 'string') return v.slice(0, 60); return `${median(v.first) < 0.0005 ? '< 0.001' : median(v.first)} / ${v.batchMean}`; })])));
}
// 6. CPU and retained memory for chosen cells
{
  const picks: [string, string[]][] = [['W1-n1000-m4', ['js-ref', 'js-lit', 'js-gen', 'wasm', 'wasm-lit']], ['W1-n20000-m8', ['js-ref', 'js-lit', 'js-gen', 'wasm-lit']], ['W2-s16', ['textdecoder-shared', 'ascii-apply', 'ascii-array', 'buffer-utf8']], ['W2-l16k', ['textdecoder-shared', 'ascii-apply', 'buffer-latin1-checked']], ['W3-parse-m', ['str-BigInt', 'num-BigInt', 'number-only']], ['W4-m4', ['literal', 'class', 'assign-loop', 'generated']], ['W5-slice-256', ['subarray', 'slice', 'buffer-copy']]];
  const rows: string[][] = [];
  for (const [cell, ns] of picks) for (const n of ns) {
    rows.push([cell, n, ...present.map((rt) => {
      const i = impl(rt, cell, n);
      if (!i || i.status !== 'ok') return i ? i.status : '–';
      const cpu = i.cpuNsPerOpInproc ?? i.cpuNsPerOpTicks;
      const src = i.cpuNsPerOpInproc !== null && i.cpuNsPerOpInproc !== undefined ? '' : ' t';
      const ret = i.retained?.bytesPerOp;
      return `${fmt(med(i))} / ${fmt(cpu)}${src} / ${ret === null || ret === undefined ? '–' : ret.toFixed(0)}`;
    })]);
  }
  section('cpu-alloc', table(['cell', 'candidate', ...present.map((r) => `${LABEL[r]}: wall ns / CPU ns / retained B per op`)], rows));
  const tr = present.map((rt) => { const rs: number[] = []; for (const c of Object.values(runs[rt]!.cells)) for (const i of c.impls) if (i.timerRatio !== undefined) rs.push(i.timerRatio); return [LABEL[rt]!, fmt(Math.min(...rs)), fmt(median(rs)), fmt(Math.max(...rs))]; });
  section('timer-check', table(['runtime', 'min (in-runtime ms / driver wall ms)', 'median', 'max'], tr));
  const nrow = present.map((rt) => { let lo = Infinity, hi = 0; const gaps: number[] = []; for (const c of Object.values(runs[rt]!.cells)) for (const i of c.impls) { if (i.status === 'ok' && i.A && i.B) { gaps.push(nullGap(i.A, i.B)); } if (i.n) { /* run length */ } } for (const g of gaps) { lo = Math.min(lo, g); hi = Math.max(hi, g); } return [LABEL[rt]!, String(gaps.length), pct(median(gaps)), pct([...gaps].sort((a, b) => a - b)[Math.floor(gaps.length * 0.95)]), pct(hi)]; });
  section('null-gaps', table(['runtime', 'candidate x cell series pairs', 'median null gap', '95th percentile', 'largest'], nrow));
}
// 6b. where the time goes in the accelerated path (report only)
{
  const bd: Record<string, Run> = {};
  for (const rt of RT) { const f = path.join(root, 'results', `breakdown.${rt}.json`); if (fs.existsSync(f)) bd[rt] = JSON.parse(fs.readFileSync(f, 'utf8')) as Run; }
  const rts = RT.filter((x) => bd[x]);
  if (rts.length) {
    const rows: string[][] = [];
    const ids = Object.keys(bd[rts[0]!]!.cells);
    for (const id of ids) for (const n of bd[rts[0]!]!.cells[id]!.impls.map((i) => i.name)) {
      rows.push([id, n, ...rts.map((rt) => { const c = bd[rt]!.cells[id]!; const i = c.impls.find((x) => x.name === n); const full = med(c.impls.find((x) => x.name === 'full')); const m = med(i); if (m === undefined) return i ? i.status : '–'; return n === 'full' ? fmt(m) : `${fmt(m)} (${((m / full!) * 100).toFixed(0)}%)`; })]);
    }
    const crow = ids.map((id) => [id, ...rts.map((rt) => { const c = bd[rt]!.cells[id]!; const rb = med(c.impls.find((x) => x.name === 'read-back-only')); const jl = med(c.impls.find((x) => x.name === 'js-lit')); const kc = med(c.impls.find((x) => x.name === 'copy-in+call')); const full = med(c.impls.find((x) => x.name === 'full')); return rb && jl && kc && full ? `${pct(1 - rb / jl)} (kernel stages ${(kc / full * 100).toFixed(0)}% of full)` : '–'; })]);
    section('w1-ceiling', table(['cell', ...rts.map((r) => `${LABEL[r]}: 1 - read-back / js-lit`)], crow));
    section('w1x', table(['cell', 'stage', ...rts.map((r) => `${LABEL[r]} ns/row (share of full)`)], rows));
  } else section('w1x', ['(no breakdown run)']);
}
// 6c. derived ratios quoted in the README
{
  const m = (rt: string, c: string, n: string) => med(impl(rt, c, n));
  const rg = (xs: number[]) => `${Math.min(...xs).toFixed(2)} to ${Math.max(...xs).toFixed(2)}, median ${median(xs).toFixed(2)}`;
  const W1c = cellIds('W1');
  const pairs = <T>(f: (rt: string, c: string) => T | undefined, rts = present) => rts.flatMap((rt) => W1c.map((c) => f(rt, c))).filter((x): x is T => x !== undefined);
  const lit = pairs((rt, c) => { const a = m(rt, c, 'js-ref'), b = m(rt, c, 'js-lit'); return a && b ? { a, b } : undefined; });
  const gen = pairs((rt, c) => { const a = m(rt, c, 'js-lit'), b = m(rt, c, 'js-gen'); return a && b ? { a, b } : undefined; });
  const rows: string[][] = [
    ['W1: js-lit faster than js-ref, (cell, runtime) pairs', `${lit.filter((x) => x.b < x.a).length} of ${lit.length}`],
    ['W1: js-ref / js-lit time ratio', rg(lit.map((x) => x.a / x.b))],
    ['W1: js-gen faster than js-lit, pairs where both exist', `${gen.filter((x) => x.b < x.a).length} of ${gen.length}`],
    ['W1: js-lit / js-gen time ratio', rg(gen.map((x) => x.a / x.b))],
    ['W1: wasm / wasm-lit time ratio (generic against literal read-back)', rg(pairs((rt, c) => { const a = m(rt, c, 'wasm'), b = m(rt, c, 'wasm-lit'); return a && b ? a / b : undefined; }))],
    ['W1: wasm-lit / wasm-nocopy time ratio (what copy-in costs)', rg(pairs((rt, c) => { const a = m(rt, c, 'wasm-lit'), b = m(rt, c, 'wasm-nocopy'); return a && b ? a / b : undefined; }))],
    ['W1: gain of the best accelerator over js-ref, the reference decoder, 30 pairs', (() => { const g = pairs((rt, c) => { const a = m(rt, c, 'js-ref'), b = Math.min(m(rt, c, 'wasm') ?? Infinity, m(rt, c, 'wasm-lit') ?? Infinity); return a && Number.isFinite(b) ? 1 - b / a : undefined; }); return `${pct(Math.min(...g))} to ${pct(Math.max(...g))}, median ${pct(median(g))}; at least 30% in ${g.filter((x) => x >= 0.3).length} of ${g.length}`; })()],
    ['W1: process CPU time / wall time, Node and Bun, all W1 candidates', (() => { const q: number[] = []; for (const rt of ['node22', 'node24', 'node26', 'bun']) for (const c of W1c) for (const i of runs[rt]?.cells[c]?.impls ?? []) if (i.status === 'ok' && i.cpuNsPerOpInproc && i.A) q.push(i.cpuNsPerOpInproc / median(i.A)); return q.length ? rg(q) : '–'; })()],
    ['W2 short strings: textdecoder-shared / buffer-utf8 time ratio, s4 s8 s16 s32, five runtimes', rg(['W2-s4', 'W2-s8', 'W2-s16', 'W2-s32'].flatMap((c) => present.map((rt) => { const a = m(rt, c, 'textdecoder-shared'), b = m(rt, c, 'buffer-utf8'); return a && b ? a / b : undefined; })).filter((x): x is number => x !== undefined))],
    ['W3 text parse: str-BigInt / best of num-BigInt and halves, s m l', ['W3-parse-s', 'W3-parse-m', 'W3-parse-l'].map((c) => rg(present.map((rt) => { const a = m(rt, c, 'str-BigInt'); const b = Math.min(m(rt, c, 'num-BigInt') ?? Infinity, m(rt, c, 'halves') ?? Infinity); return a! / b; }))).join('; ')],
    ['W3: best text parse (halves) / dv-getBigInt64, full 64-bit range', rg(present.map((rt) => m(rt, 'W3-parse-l', 'halves')! / m(rt, 'W3-bytes-l', 'dv-getBigInt64')!))],
    ['W2, cells of 1 KiB and more, ASCII: best scan-based candidate / best TextDecoder-family candidate (scan: ascii-*, td-latin1-checked, buffer-latin1-checked; family: textdecoder-shared, textdecoder-new, buffer-utf8)', rg(['W2-l1k', 'W2-l4k', 'W2-l16k', 'W2-l64k'].flatMap((c) => present.map((rt) => { const f = (ns: string[]) => Math.min(...ns.map((n) => m(rt, c, n) ?? Infinity)); return f(['ascii-concat', 'ascii-apply', 'ascii-array', 'td-latin1-checked', 'buffer-latin1-checked']) / f(['textdecoder-shared', 'textdecoder-new', 'buffer-utf8']); })))],
    ['W2, 16 KiB strings with multi-byte characters: textdecoder-shared ns per string', present.map((rt) => `${LABEL[rt]} ${fmt(m(rt, 'W2-l16k-na', 'textdecoder-shared'))}`).join(', ')],
    ['W3: best text parse / dv-getBigInt64, values within 32 bits (W3-parse-s against W3-bytes-s)', rg(present.map((rt) => Math.min(m(rt, 'W3-parse-s', 'num-BigInt') ?? Infinity, m(rt, 'W3-parse-s', 'halves') ?? Infinity) / m(rt, 'W3-bytes-s', 'dv-getBigInt64')!))],
    ['W3: dv-getBigInt64 ns per value, full range', present.map((rt) => `${LABEL[rt]} ${fmt(m(rt, 'W3-bytes-l', 'dv-getBigInt64'))}`).join(', ')],
    ['W5 int16 on Bun: dv-shared / shifts and dv-shared / buffer-readInt', `${(m('bun', 'W5-int16', 'dv-shared')! / m('bun', 'W5-int16', 'shifts')!).toFixed(2)} and ${(m('bun', 'W5-int16', 'dv-shared')! / m('bun', 'W5-int16', 'buffer-readInt')!).toFixed(2)}`],
    ['W5 int32 dv-shared ns: V8 runtimes and Bun', present.map((rt) => `${LABEL[rt]} ${fmt(m(rt, 'W5-int32', 'dv-shared'))}`).join(', ')],
    ['W5 concat-64: buffer-concat / concat-set', present.map((rt) => `${LABEL[rt]} ${(m(rt, 'W5-concat-64', 'buffer-concat')! / m(rt, 'W5-concat-64', 'concat-set')!).toFixed(2)}`).join(', ')],
    ['W3: best bigint parse / number-only parse, 10 to 15 digits', rg(present.map((rt) => Math.min(m(rt, 'W3-parse-m', 'num-BigInt') ?? Infinity, m(rt, 'W3-parse-m', 'halves') ?? Infinity) / m(rt, 'W3-parse-m', 'number-only')!))],
    ['W3: sum-bigint / sum-number', rg(present.map((rt) => m(rt, 'W3-sum', 'sum-bigint')! / m(rt, 'W3-sum', 'sum-number')!))],
    ['W4: assign-loop / literal, m4 and m8', rg(['W4-m4', 'W4-m8'].flatMap((c) => present.map((rt) => m(rt, c, 'assign-loop')! / m(rt, c, 'literal')!)))],
    ['W4: fromEntries / literal, m4 and m8', rg(['W4-m4', 'W4-m8'].flatMap((c) => present.map((rt) => m(rt, c, 'fromEntries')! / m(rt, c, 'literal')!)))],
    ['W4: generated / literal, where Function is allowed', rg(['W4-m4', 'W4-m8'].flatMap((c) => present.map((rt) => { const g = m(rt, c, 'generated'); return g ? g / m(rt, c, 'literal')! : undefined; })).filter((x): x is number => x !== undefined))],
    ['W5 int32: dv-shared / shifts and dv-shared / buffer-readInt, Bun only', `${(m('bun', 'W5-int32', 'dv-shared')! / m('bun', 'W5-int32', 'shifts')!).toFixed(2)} and ${(m('bun', 'W5-int32', 'dv-shared')! / m('bun', 'W5-int32', 'buffer-readInt')!).toFixed(2)}`],
    ['W5 int32: dv-new / dv-shared, five runtimes', rg(present.map((rt) => m(rt, 'W5-int32', 'dv-new')! / m(rt, 'W5-int32', 'dv-shared')!))],
    ['W5 slice-64k: slice / subarray (copy against view)', rg(present.map((rt) => m(rt, 'W5-slice-64k', 'slice')! / m(rt, 'W5-slice-64k', 'subarray')!))],
    ['B: wasm-id / js-id (one extra boundary crossing per call), ns difference', present.map((rt) => `${LABEL[rt]} +${(m(rt, 'B-call', 'wasm-id')! - m(rt, 'B-call', 'js-id')!).toFixed(1)}`).join(', ')],
  ];
  section('summary', table(['statement (from the main run files)', 'value'], rows));
}
// 7. planted
{
  const rows: string[][] = [];
  for (const rt of present) {
    const f = path.join(root, 'results', `planted.${rt}.json`);
    if (!fs.existsSync(f)) continue;
    const p = JSON.parse(fs.readFileSync(f, 'utf8')) as Run;
    for (const [id, c] of Object.entries(p.cells)) {
      const pl = c.impls.find((i) => i.name === 'planted-skip')!;
      const lit = c.impls.find((i) => i.name === 'js-lit');
      const gen = c.impls.find((i) => i.name === 'js-gen' && i.status === 'ok');
      const bj = gen && med(gen)! < med(lit)! ? gen : lit;
      const plm = pl.A?.length ? median(pl.A) : undefined;
      rows.push([LABEL[rt]!, id, pl.status + ': ' + pl.detail, fmt(plm), `${bj?.name} ${fmt(med(bj))}`, plm !== undefined && med(bj) ? pct(1 - plm / med(bj)!) : '–']);
    }
  }
  section('planted', table(['runtime', 'cell', 'equality gate on the planted kernel', 'planted ns/row if timed', 'best JS ns/row', 'gain it would claim'], rows));
}
console.log(out.join('\n'));
