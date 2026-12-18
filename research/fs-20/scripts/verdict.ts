// Applies the frozen rules.json to results/runs/*.jsonl and writes results/verdict.json and results/verdict.md.
// It refuses to judge when a recorded row carries another rules hash or starts before the freeze. bun scripts/verdict.ts
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { checkFreeze } from './freeze.ts';

const ROOT = new URL('../', import.meta.url).pathname;
const rules = JSON.parse(readFileSync(ROOT + 'rules.json', 'utf8'));
const protocol = JSON.parse(readFileSync(ROOT + 'protocol.json', 'utf8'));
const fr = checkFreeze();
const H12 = fr.rulesSha256.slice(0, 12); const T0 = Date.parse(fr.frozenAt);
const targets: string[] = rules.targets;
const rd = (f: string): any[] => (existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const reps = new Map<string, any[]>(); const aux = new Map<string, any[]>();
for (const t of targets) {
  const a = rd(`${ROOT}results/runs/${t}.jsonl`); const b = rd(`${ROOT}results/runs/${t}.aux.jsonl`);
  for (const r of [...a, ...b]) {
    if (r.kind === 'end' || r.kind === 'meta') { if (r.start && r.start < T0) throw new Error(`${t}: a ${r.kind} row starts before the freeze`); continue; }
    if (r.freeze !== H12) throw new Error(`${t}: a row carries rules hash ${r.freeze}, frozen is ${H12}`);
    if (r.start < T0) throw new Error(`${t}: a row starts before the freeze`);
  }
  for (const r of a) { const k = `${t}|${r.cell}`; (reps.get(k) ?? reps.set(k, []).get(k)!).push(r); }
  aux.set(t, b);
}
const cellDef = Object.fromEntries(protocol.cells.map((c: any) => [c.name, c]));
const num = (x: any) => (typeof x === 'number' ? x : 0);

interface Agg { reps: number; ops: number; expectedOps: number; okFinal: number; e26000: number; e42P05: number; eOther: Record<string, number>; e2nd: Record<string, number>; wrong: number; wrongOps: number; fallbacks: number; fallbackOk: number; typed: number; connLost: number; reconnects: number; closesSent: number; rowsLost: number; ackedButPresent: number; workerErrors: number; samples: any[] }
const merge = (into: Record<string, number>, from: Record<string, number> | undefined) => { for (const [k, v] of Object.entries(from ?? {})) into[k] = (into[k] ?? 0) + v; };
function agg(t: string, cell: string): Agg | null {
  const rows = reps.get(`${t}|${cell}`); if (!rows?.length) return null;
  const a: Agg = { reps: rows.length, ops: 0, expectedOps: rows.length * 6 * cellDef[cell].opsPerClient, okFinal: 0, e26000: 0, e42P05: 0, eOther: {}, e2nd: {}, wrong: 0, wrongOps: 0, fallbacks: 0, fallbackOk: 0, typed: 0, connLost: 0, reconnects: 0, closesSent: 0, rowsLost: 0, ackedButPresent: 0, workerErrors: 0, samples: [] };
  for (const r of rows) {
    const c = r.counts ?? {};
    a.ops += num(c.ops); a.okFinal += num(c.okFinal); a.e26000 += num(c.e26000); a.e42P05 += num(c.e42P05); merge(a.eOther, c.eOther); merge(a.e2nd, c.e2nd);
    a.wrong += num(c.wrong?.columns) + num(c.wrong?.command) + num(c.wrong?.rows) + num(c.wrong?.values); a.wrongOps += num(c.wrongOps);
    a.fallbacks += num(c.fallbacks); a.fallbackOk += num(c.fallbackOk); a.typed += num(c.typed); a.connLost += num(c.connLost); a.reconnects += num(c.reconnects); a.closesSent += num(c.closesSent);
    a.rowsLost += num(r.rowsLost); a.ackedButPresent += num(r.ackedButPresent); a.workerErrors += (r.workerErrors ?? []).length;
    if (a.samples.length < 2) a.samples.push(...(r.samples ?? []).slice(0, 1));
  }
  return a;
}
const sumv = (o: Record<string, number>) => Object.values(o).reduce((x, y) => x + y, 0);

// ---- scheme verdicts
const schemeRes: Record<string, Record<string, any>> = {};
for (const t of targets) {
  schemeRes[t] = {};
  for (const [s, cells] of Object.entries(rules.schemeVerdict.cellsOfScheme as Record<string, string[]>)) {
    let wrong = 0, missing: string[] = [], short: string[] = [], rowsLost = 0, unexpected = 0, ops = 0; const per: Record<string, any> = {};
    for (const c of cells) {
      const a = agg(t, c);
      if (!a) { missing.push(c); continue; }
      wrong += a.wrong; rowsLost += a.rowsLost; ops += a.ops;
      if (a.reps !== cellDef[c].reps || a.ops < a.expectedOps) short.push(`${c}: ${a.reps}/${cellDef[c].reps} reps, ${a.ops}/${a.expectedOps} ops`);
      unexpected += sumv(a.eOther) + sumv(a.e2nd) + a.connLost + a.reconnects + a.workerErrors;
      per[c] = { reps: a.reps, ops: a.ops, wrong: a.wrong, wrongOps: a.wrongOps, e26000: a.e26000, e42P05: a.e42P05, other: a.eOther, second: a.e2nd, fallbacks: a.fallbacks, typed: a.typed, rowsLost: a.rowsLost, connLost: a.connLost };
    }
    const complete = !missing.length && !short.length;
    schemeRes[t]![s] = { verdict: wrong > 0 ? 'FAIL' : complete ? 'PASS' : 'INCOMPLETE', wrong, ops, rowsLost, unexpected, missing, short, per };
  }
}

// ---- round trips of the rt cells
const rtRes: Record<string, any> = {};
for (const t of targets) {
  const cats: Record<string, Record<number, number>> = {}; let flushes = 0, trips = 0, mism = 0;
  for (const c of ['RT-N2fb', 'RT-N2full']) for (const r of reps.get(`${t}|${c}`) ?? []) {
    for (const [cat, h] of Object.entries(r.rt ?? {}) as [string, number[]][]) { const m = (cats[cat] ??= {}); for (let i = 0; i < h.length; i += 2) m[h[i]!] = (m[h[i]!] ?? 0) + h[i + 1]!; }
    flushes += num(r.rtCheck?.clientFlushes); trips += num(r.rtCheck?.traceTrips); mism += num(r.rtCheck?.mismatches);
  }
  const fb = Object.entries(cats).filter(([k]) => k.startsWith('fallback')); const plain = Object.entries(cats).filter(([k]) => !k.startsWith('fallback'));
  const tot = (xs: [string, Record<number, number>][], f: (n: number) => boolean) => xs.reduce((a, [, m]) => a + Object.entries(m).filter(([n]) => f(Number(n))).reduce((x, [, v]) => x + v, 0), 0);
  const fallbackOps = tot(fb, () => true);
  rtRes[t] = { cats, flushes, trips, mism, fallbackOps, fallbackAbove2: tot(fb, (n) => n > 2), fallbackExtra1: tot(fb, (n) => n === 2), plainOps: tot(plain, () => true), plainNot1: tot(plain, (n) => n !== 1),
    ok: mism === 0 && tot(fb, (n) => n > 2) === 0 && tot(plain, (n) => n !== 1) === 0 };
}

// ---- auxiliary runs
const auxOf = (t: string, kind: string) => (aux.get(t) ?? []).filter((r) => r.kind === kind);
const txnRes: Record<string, any> = {}; const decRes: Record<string, any> = {};
for (const t of targets) {
  const x = auxOf(t, 'txn')[0];
  if (x) { const un = x.unavailable26000 + x.unavailable42P05; txnRes[t] = { blocks: x.blocks, unavailable: un, typed: x.typedRaised, next25P02: x.nextStatement25P02, retriedBinds: x.retriedBinds, unnamedParses: x.unnamedParsesInBlock, rolledBack: x.rolledBack, wrongRows: x.wrongRows, other: x.otherErrors, ok: x.typedRaised === un && x.nextStatement25P02 === un && x.retriedBinds === 0 && x.unnamedParsesInBlock === 0 && x.rolledBack === x.blocks && x.wrongRows === 0 && !Object.keys(x.otherErrors).length }; }
  const d = auxOf(t, 'decode')[0];
  if (d) decRes[t] = { runs: d.runs, cells: d.cellsCompared, byteMismatch: d.byteMismatch, formatMismatch: d.formatMismatch, decodeMismatch: d.decodeMismatch, errors: d.errors, fallbacks: d.fallbacks, first: d.firstMismatch, ok: d.byteMismatch + d.formatMismatch + d.decodeMismatch + d.errors === 0 };
}
const boundRes: Record<string, any> = {};
for (const t of targets) {
  const bs = auxOf(t, 'bound'); const out: Record<string, any> = {};
  const get = (shapes: string, cap: string) => bs.find((b) => b.shapes === shapes && b.cap === cap);
  const ratios = (b: any) => {
    const at = (n: number) => b.checkpoints.find((c: any) => c.shapes === n)?.backends ?? [];
    const a = at(rules.bound.referenceCheckpoint), z = at(rules.bound.finalCheckpoint); const r: { pid: number; ratio: number; from: number; to: number }[] = [];
    for (const x of z) { const y = a.find((p: any) => p.pid === x.pid); if (y && y.ctxBytes) r.push({ pid: x.pid, ratio: x.ctxBytes / y.ctxBytes, from: y.ctxBytes, to: x.ctxBytes }); }
    return r;
  };
  for (const [shapes, bcap, unbCap] of [['std', 'count', 'unb'], ['long', 'bytes', 'unb']] as const) {
    const u = get(shapes, unbCap), b = get(shapes, bcap);
    if (!u || !b) continue;
    const ur = ratios(u), br = ratios(b);
    const grows = ur.length > 0 && ur.every((x) => x.ratio >= 1.5);
    const flat = br.length > 0 && br.every((x) => x.ratio <= 1.10);
    const clients = rules.bound.clients; const live = b.liveClientEntries;
    out[`${shapes}/${bcap}`] = {
      instrumentValid: grows, unbMemRatio: ur.map((x) => +x.ratio.toFixed(2)), boundedMemRatio: br.map((x) => +x.ratio.toFixed(2)), flat,
      boundedMB: br.map((x) => +(x.to / 1048576).toFixed(1)), unboundedMB: ur.map((x) => +(x.to / 1048576).toFixed(1)),
      preparedEnd: b.final.preparedTotal, unboundedPreparedEnd: u.final.preparedTotal, live, coverage: `${b.final.coverage}/${b.final.backendsKnown}`,
      bounded: bcap === 'count' ? b.final.preparedTotal <= clients * rules.bound.countCap : null,
      leak: Math.max(0, b.final.preparedTotal - live), fallbacks: b.counters.fallbacks, errors: b.counters.errors, closeSeenAtServerLink: b.server.closeStatementsSeen, closesSent: b.counters.closesSent, wrong: b.counters.wrong, ok: `${b.counters.ok}/${b.counters.ops}`,
    };
  }
  const c = auxOf(t, 'close-rt')[0];
  if (c) {
    const ev = c.categories.evict ?? { trips: {}, c2sChunks: {} };
    const evOps = Object.values(ev.trips as Record<string, number>).reduce((a, b) => a + b, 0);
    out.close = { evictOps: evOps, evictTrips: ev.trips, evictWrites: ev.c2sChunks, hitTrips: c.categories.hit?.trips, fallbackTrips: c.categories.fallback?.trips, closesSent: c.closeStatementsClientSent, closeAtServerLink: c.closeStatementsAtServerLink,
      live: c.liveClientEntries, preparedEnd: c.preparedTotal, leak: Math.max(0, c.preparedTotal - c.liveClientEntries), coverage: `${c.coverage}/${c.backendsKnown}`, costsNoRoundTrip: evOps === 0 ? null : Object.keys(ev.trips).every((k) => k === '1') && Object.keys(ev.c2sChunks).every((k) => k === '1') };
  }
  boundRes[t] = out;
}

// ---- outcome
const reasons: string[] = []; let outcome = 'a'; const n2fail = targets.filter((t) => schemeRes[t]!.N2.verdict === 'FAIL');
for (const t of targets) {
  const s = schemeRes[t]!.N2; if (s.verdict === 'INCOMPLETE') reasons.push(`${t}: N2 incomplete (${[...s.missing, ...s.short].join('; ')})`);
  if (s.unexpected) reasons.push(`${t}: ${s.unexpected} unexpected errors or lost connections under N2`);
  const r = rtRes[t]; if (r && !r.ok) reasons.push(`${t}: round trips (fallback above 2: ${r.fallbackAbove2}, plain not 1: ${r.plainNot1}, client/trace mismatches: ${r.mism})`);
  if (!txnRes[t]) reasons.push(`${t}: no transaction run`); else if (!txnRes[t].ok) reasons.push(`${t}: transaction rule broken`);
  if (!decRes[t]) reasons.push(`${t}: no decode run`); else if (!decRes[t].ok) reasons.push(`${t}: decode rule broken`);
  const b = boundRes[t]!;
  for (const k of ['std/count', 'long/bytes']) {
    const x = b[k]; if (!x) { reasons.push(`${t}: no bound run ${k}`); continue; }
    if (!x.instrumentValid) reasons.push(`${t} ${k}: memory not measurable (unbounded run did not grow 1.5x)`);
    else if (!x.flat) reasons.push(`${t} ${k}: memory not flat (ratios ${x.boundedMemRatio.join(', ')}; ${x.boundedMB.join(', ')} MB against ${x.unboundedMB.join(', ')} MB unbounded)`);
    if (x.bounded === false) reasons.push(`${t} ${k}: not bounded (${x.preparedEnd} statements on backends)`);
    if (x.leak > 0) reasons.push(`${t} ${k}: leak of ${x.leak} statements (${x.preparedEnd} on backends, ${x.live} held by clients)`);
  }
  if (!b.close) reasons.push(`${t}: no close run`); else { if (b.close.costsNoRoundTrip === false) reasons.push(`${t}: Close cost a round trip or a write`); else if (b.close.costsNoRoundTrip === null) reasons.push(`${t}: Close not measured (no operation evicted: every Bind-only failed, so the entry was dropped before the cap)`); if (b.close.leak > 0) reasons.push(`${t} close-rt: leak of ${b.close.leak} statements`); }
}
if (n2fail.length) outcome = 'c'; else if (reasons.length) outcome = 'b';
const result = { rulesSha256: fr.rulesSha256, frozenAt: fr.frozenAt, outcome, n2FailOn: n2fail, reasons, schemes: schemeRes, roundTrips: rtRes, txn: txnRes, decode: decRes, bound: boundRes };
writeFileSync(ROOT + 'results/verdict.json', JSON.stringify(result) + '\n');

// ---- markdown
const L: string[] = [];
L.push(`# FS-20 verdict (generated by scripts/verdict.ts from the frozen rules; rules sha256 ${fr.rulesSha256.slice(0, 12)}...)`, '', `**Outcome: (${outcome})** ${n2fail.length ? `N2 failed on ${n2fail.join(', ')}` : reasons.length ? 'N2 has zero wrong rows on every target; costs and leaks below' : 'candidate confirmed'}`, '');
L.push('## 1. Wrong rows by scheme and target (wrong responses / operations; PASS or FAIL by the hard line)', '', `| target | ${Object.keys(rules.schemeVerdict.cellsOfScheme).map((s) => `${s} (${rules.schemeVerdict.cellsOfScheme[s].join(' ')})`).join(' | ')} |`, `| --- | ${Object.keys(rules.schemeVerdict.cellsOfScheme).map(() => '---').join(' | ')} |`);
for (const t of targets) L.push(`| ${t} | ${Object.keys(rules.schemeVerdict.cellsOfScheme).map((s) => { const x = schemeRes[t]![s]; return `${x.verdict} ${x.wrong}/${x.ops}`; }).join(' | ')} |`);
L.push('', '## 2. Per cell (reps, ops, wrong responses, wrong operations, 26000, 42P05, other SQLSTATEs, second-attempt errors, fallbacks, typed errors, rows lost)', '', '| target | cell | reps | ops | wrong | wrong ops | 26000 | 42P05 | other | 2nd | fallbacks | typed | lost |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const t of targets) for (const c of protocol.cells) { const a = agg(t, c.name); if (!a) continue; L.push(`| ${t} | ${c.name} | ${a.reps} | ${a.ops} | ${a.wrong} | ${a.wrongOps} | ${a.e26000} | ${a.e42P05} | ${sumv(a.eOther)}${sumv(a.eOther) ? ' ' + JSON.stringify(a.eOther) : ''} | ${sumv(a.e2nd)} | ${a.fallbacks} | ${a.typed} | ${a.rowsLost} |`); }
L.push('', '## 3. Round trips per operation (20 ms delay proxy; RT cells)', '', '| target | plain ops (not 1 trip) | fallback ops | of them 2 trips | above 2 | client flushes = proxy trips | categories (trips: count) |', '| --- | --- | --- | --- | --- | --- | --- |');
for (const t of targets) { const r = rtRes[t]!; L.push(`| ${t} | ${r.plainOps} (${r.plainNot1}) | ${r.fallbackOps} | ${r.fallbackExtra1} | ${r.fallbackAbove2} | ${r.flushes} = ${r.trips} (${r.mism} mismatching ops) | ${Object.entries(r.cats).map(([k, m]) => `${k} ${JSON.stringify(m)}`).join('; ')} |`); }
L.push('', '## 4. Fallback inside a transaction block', '', '| target | blocks | unavailable (26000/42P05) | typed errors | next statement 25P02 | retried Binds | unnamed Parses | rolled back | ok |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const t of targets) { const x = txnRes[t]; if (x) L.push(`| ${t} | ${x.blocks} | ${x.unavailable} | ${x.typed} | ${x.next25P02} | ${x.retriedBinds} | ${x.unnamedParses} | ${x.rolledBack} | ${x.ok} |`); }
L.push('', '## 5. Named against unnamed, text against binary', '', '| target | runs | cells compared | byte diffs | format-code diffs | decode diffs | errors | fallbacks | ok |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const t of targets) { const x = decRes[t]; if (x) L.push(`| ${t} | ${x.runs} | ${x.cells} | ${x.byteMismatch} | ${x.formatMismatch} | ${x.decodeMismatch} | ${x.errors} | ${x.fallbacks} | ${x.ok} |`); }
L.push('', '## 6. Bound (1,600 shapes, 4 clients): backend memory (MB, sum of memory contexts) at 1,600 shapes, unbounded against bounded, statements on backends', '', '| target | run | unbounded MB | bounded MB | ratio 1600/800 bounded (unbounded) | statements on backends (unbounded) | held by clients | leak | fallbacks | flat | bounded | measurable |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const t of targets) for (const k of ['std/count', 'long/bytes']) { const x = boundRes[t]![k]; if (x) L.push(`| ${t} | ${k} | ${x.unboundedMB.join(' / ')} | ${x.boundedMB.join(' / ')} | ${x.boundedMemRatio.join(' / ')} (${x.unbMemRatio.join(' / ')}) | ${x.preparedEnd} (${x.unboundedPreparedEnd}) | ${x.live} | ${x.leak} | ${x.fallbacks} | ${x.flat} | ${x.bounded} | ${x.instrumentValid} |`); }
L.push('', '## 7. Pipelined Close (3 clients, count cap 8, 20 ms delay proxy)', '', '| target | evicting ops | their trips | their client writes | Close(statement) sent by clients | Close(statement) seen on the pooler-to-server link | held by clients | on backends | leak | costs no round trip |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const t of targets) { const x = boundRes[t]!.close; if (x) L.push(`| ${t} | ${x.evictOps} | ${JSON.stringify(x.evictTrips)} | ${JSON.stringify(x.evictWrites)} | ${x.closesSent} | ${x.closeAtServerLink ?? 'n/a'} | ${x.live} | ${x.preparedEnd} (${x.coverage} backends read) | ${x.leak} | ${x.costsNoRoundTrip} |`); }
L.push('', '## Reasons for outcome (b), if any', '', ...(reasons.length ? reasons.map((r) => `- ${r}`) : ['- none']));
writeFileSync(ROOT + 'results/verdict.md', L.join('\n') + '\n');
console.log(`outcome (${outcome}); ${reasons.length} reasons; N2 fails on: ${n2fail.join(', ') || 'none'}`);
