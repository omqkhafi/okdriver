// Copied from research/fs-05b (see README); changed for FS-05c: rtt-aware:<DMAX> variants are candidates, E1/E2, the outcomes of protocol.json, the freeze check, a set without fixed rows.
// Applies rules.json to the aggregated rows. No threshold lives here: every number comes from the rules object it is given.
// bun scripts/verdict.ts  ->  results/verdict.json and results/verdict.md   (reads results/runs.jsonl, committed)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { aggregateRuns, fromArray, type A3, type Row } from './results.ts';
import { checkFreeze } from './freeze.ts';

export type Metric = 'thr' | 'p999' | 'sp99' | 'cpu';
export const BETTER: Record<Metric, 'higher' | 'lower'> = { thr: 'higher', p999: 'lower', sp99: 'lower', cpu: 'lower' };
export interface Rules {
  fixedGrid: number[];
  loadPoints: { closedForRule: number };
  toleranceFloor: Record<Metric, number>;
  wins: { margin: number; baseline: { whenNoDefault: 'fixedDStar' } };
  validity: { minFastCompleted: number; clientBoundUtilisation: number; proxyBoundUtilisation: number };
  simplicityOrder: string[]; // policy files, simplest first (results/simplest.json)
}
const policyOf = (k: string) => (k.startsWith('fixed:') ? 'fixed' : k.startsWith('rtt-aware:') ? 'rtt-aware' : k);
export const isVariant = (k: string) => k.startsWith('rtt-aware:');
export const dmaxOf = (k: string) => Number(k.slice(10));
/** A value of `null`/NaN is "no valid value": the worst possible. */
const val = (a: A3 | undefined, i: 0 | 1 | 2): number => { const v = a?.[i]; return v === null || v === undefined || Number.isNaN(v) ? NaN : v; };
const worseThan = (m: Metric, x: number, y: number) => (Number.isNaN(x) ? true : Number.isNaN(y) ? false : BETTER[m] === 'higher' ? x < y : x > y);
export const worst = (m: Metric, a: A3 | undefined) => (BETTER[m] === 'higher' ? val(a, 0) : val(a, 2));
export const best = (m: Metric, a: A3 | undefined) => (BETTER[m] === 'higher' ? val(a, 2) : val(a, 0));
export const med = (r: Row, m: Metric) => val(r[m], 1);
/** A row can take part in a unit: it finished every run, delivered every result to the right caller. */
export const usable = (r: Row | undefined): r is Row => !!r && r.def === 0 && r.dnf === 0 && r.n > 0;

/** Is `cand` within noise of `ref` on metric m? Yes if its median is no worse than the reference's worst finished run (range of the 5 runs),
 *  or no worse than the reference median by the tolerance floor of the metric. */
export function within(rules: Rules, m: Metric, ref: Row, cand: Row): { ok: boolean; via: 'range' | 'floor' | null; gap: number } {
  const c = med(cand, m), rm = med(ref, m);
  const gap = Number.isNaN(c) || Number.isNaN(rm) || rm === 0 || c === 0 ? NaN : BETTER[m] === 'higher' ? rm / c - 1 : c / rm - 1; // ratio gap; positive = candidate worse than the reference median
  if (Number.isNaN(c)) return { ok: false, via: null, gap };
  if (!worseThan(m, c, worst(m, ref[m]))) return { ok: true, via: 'range', gap };
  const f = rules.toleranceFloor[m];
  const lim = BETTER[m] === 'higher' ? rm / (1 + f) : rm * (1 + f); // up to (1 + f) times worse
  if (!worseThan(m, c, lim)) return { ok: true, via: 'floor', gap };
  return { ok: false, via: null, gap };
}

export interface Unit { c: string; p: string; rows: Map<string, Row>; metrics: Metric[]; valid: boolean; why: string[] }
export function buildUnits(rows: Row[], rules: Rules): Unit[] {
  const g = new Map<string, Row[]>();
  for (const r of rows) (g.get(`${r.c}#${r.p}`) ?? g.set(`${r.c}#${r.p}`, []).get(`${r.c}#${r.p}`)!).push(r);
  const cellInd = new Map<string, boolean>();
  for (const r of rows) if (r.p.startsWith('open') && r.n > 0) {
    const short = r.fo < rules.validity.minFastCompleted || (r.ov === 0 && r.fd < rules.validity.minFastCompleted);
    if (short) cellInd.set(r.c, true);
  }
  const units: Unit[] = [];
  for (const [k, rs] of g) {
    const [c, p] = k.split('#') as [string, string];
    const closed = p.startsWith('closed');
    const metrics: Metric[] = closed ? ['thr', 'cpu'] : ['p999', ...(rs.some((r) => r.sp99) ? ['sp99' as Metric] : []), 'cpu'];
    const why: string[] = [];
    if (cellInd.get(c)) why.push('indicative: fewer than minFastCompleted fast statements in a run of this cell');
    if (closed && p !== `closed${rules.loadPoints.closedForRule}`) why.push('not the rule load point');
    if (rs.some((r) => r.util >= rules.validity.clientBoundUtilisation)) why.push('client-bound');
    if (rs.some((r) => (r.pu ?? 0) >= rules.validity.proxyBoundUtilisation)) why.push('proxy-bound');
    units.push({ c, p, rows: new Map(rs.map((r) => [r.k, r])), metrics, valid: why.length === 0, why });
  }
  return units.sort((a, b) => (a.c + a.p).localeCompare(b.c + b.p));
}

/** Sharing off, standalone statements: one statement per exclusive checkout, so the depth cap never binds and every policy that places by
 *  least-in-flight behaves as `control`. Only `control` and `latency-aware` (a different placement) are run there; the others get control's row, marked alias. */
export function withAliases(rows: Row[], grid: number[]): Row[] {
  const out = [...rows];
  const have = new Set(rows.map((r) => `${r.c}#${r.p}#${r.k}`));
  for (const r of rows) if (r.k === 'control' && r.c.endsWith('|standalone|off')) for (const k of [...grid.map((d) => `fixed:${d}`), 'rtt-aware', 'aimd']) if (!have.has(`${r.c}#${r.p}#${k}`)) out.push({ ...r, k, alias: true });
  return out;
}

export interface Protocol { outcomes: { gapUnits: string[] } }
export function evaluate(rowsIn: Row[], rules: Rules, title: string, protocol?: Protocol) {
  const rows = withAliases(rowsIn, rules.fixedGrid);
  const units = buildUnits(rows, rules);
  const required = units.filter((u) => u.valid);
  const MARGIN = rules.wins.margin;
  const out: any = { title, units: units.length, validUnits: required.length, excluded: {} as Record<string, number>, unitList: units.map((u) => `${u.c}#${u.p}${u.valid ? '' : ' (' + u.why.join('; ') + ')'}`) };
  for (const u of units) for (const w of u.why) out.excluded[w] = (out.excluded[w] ?? 0) + 1;
  const present = new Set(required.flatMap((u) => [...u.rows.keys()]));
  const fixedKeys = rules.fixedGrid.map((d) => `fixed:${d}`).filter((k) => present.has(k));
  const rank = (k: string) => rules.simplicityOrder.indexOf(policyOf(k));
  const poolOf = (u: Unit, keys: string[]) => keys.filter((k) => usable(u.rows.get(k)));
  const bestRow = (u: Unit, pool: string[], m: Metric): Row | null => { let b: Row | null = null; for (const k of pool) { const x = u.rows.get(k)!; if (!b || worseThan(m, med(b, m), med(x, m))) b = x; } return b; };
  /** within noise of the best row of `pool` on every metric of the unit; DNF or defective rows are never within noise */
  const vsBest = (u: Unit, key: string, pool: string[]) => {
    const r = u.rows.get(key)!; const gaps: Record<string, number> = {}; const bad: string[] = [];
    if (!usable(r)) return { ok: false, gaps, bad: [u.rows.get(key)!.dnf > 0 ? 'did-not-finish' : 'correctness'] };
    for (const m of u.metrics) { const b = bestRow(u, pool, m); if (!b) continue; const w = within(rules, m, b, r); gaps[m] = w.gap; if (!w.ok) bad.push(m); }
    return { ok: bad.length === 0, gaps, bad };
  };
  // 1. D*: most required units within noise of the reference over every config; ties: regret, then smaller D
  const score = fixedKeys.map((k) => {
    let cnt = 0, lr = 0, n = 0;
    for (const u of required) {
      const r = u.rows.get(k); if (!usable(r)) continue;
      const all = poolOf(u, [...u.rows.keys()]);
      if (vsBest(u, k, all).ok) cnt++;
      for (const m of u.metrics) { const b = bestRow(u, all, m); const v = med(r, m); if (b && med(b, m) > 0 && v > 0) { lr += Math.abs(Math.log(v / med(b, m))); n++; } }
    }
    return { k, d: Number(k.slice(6)), within: cnt, regret: n ? Math.exp(lr / n) : Infinity };
  }).sort((a, b) => b.within - a.within || a.regret - b.regret || a.d - b.d);
  const dstar = score[0]?.k;
  out.fixedD = { grid: rules.fixedGrid, score, dstar };
  if (!dstar && fixedKeys.length) return out;
  const variants = [...present].filter(isVariant).sort((a, b) => dmaxOf(a) - dmaxOf(b));
  const cands = ['control', ...(dstar ? [dstar] : []), 'rtt-aware', ...variants, 'latency-aware', 'aimd'].filter((k) => present.has(k)).sort((a, b) => rank(a) - rank(b)); // equal ranks keep this order
  // 2. within noise per unit among the candidates
  const W = new Map<Unit, Set<string>>();
  const fails: Record<string, { unit: string; gaps: Record<string, number>; bad: string[] }[]> = Object.fromEntries(cands.map((c) => [c, []]));
  for (const u of required) {
    const pool = poolOf(u, cands);
    const s = new Set<string>();
    for (const k of cands) {
      if (!u.rows.has(k)) continue;
      const r = vsBest(u, k, pool);
      if (r.ok) s.add(k); else fails[k]!.push({ unit: `${u.c}#${u.p}`, gaps: r.gaps, bad: r.bad });
    }
    W.set(u, s);
  }
  // 3. default: the simplest candidate within noise of the best in every required unit
  const passAll = cands.filter((k) => required.every((u) => W.get(u)!.has(k)));
  out.candidates = cands;
  out.failsPerCandidate = Object.fromEntries(cands.map((k) => [k, fails[k]!.length]));
  out.failsByMetric = Object.fromEntries(cands.map((k) => [k, fails[k]!.reduce<Record<string, number>>((a, f) => { for (const m of f.bad) a[m] = (a[m] ?? 0) + 1; return a; }, {})]));
  out.failingUnitsList = Object.fromEntries(cands.map((k) => [k, fails[k]!.map((f) => `${f.unit} ${f.bad.join('+')} ${Object.entries(f.gaps).map(([m, g]) => `${m}:${Number.isFinite(g) ? (g * 100).toFixed(1) + '%' : 'n/a'}`).join(' ')}`)]));
  out.aliasedUnits = required.filter((u) => [...u.rows.values()].some((r) => r.alias)).length;
  out.default = passAll[0] ?? null;
  if (!out.default) out.noDefault = cands.map((k) => ({ candidate: k, failingUnits: fails[k]!.length, worst: fails[k]!.map((f) => ({ unit: f.unit, bad: f.bad, gaps: f.gaps })).sort((a, b) => Math.max(...Object.values(b.gaps).filter(Number.isFinite)) - Math.max(...Object.values(a.gaps).filter(Number.isFinite))).slice(0, 5) }));
  // 4. wins somewhere, against ONE baseline for the whole evaluation: the default when there is one, else fixed:D*.
  //    X wins on (unit, metric) when its worst run beats the baseline's best run by a factor of at least 1 + max(margin, tolerance floor of the metric).
  const baseline: string = out.default ?? dstar ?? 'rtt-aware';
  const wins: Record<string, { unit: string; metric: string; ratio: number }[]> = Object.fromEntries(cands.map((c) => [c, []]));
  const skipped: string[] = [];
  for (const u of required) {
    const br = u.rows.get(baseline);
    if (!usable(br)) { skipped.push(`${u.c}#${u.p}`); continue; }
    for (const x of cands) {
      if (x === baseline || !usable(u.rows.get(x))) continue;
      for (const m of u.metrics) {
        const xw = worst(m, u.rows.get(x)![m]), bb = best(m, br[m]);
        if (Number.isNaN(xw) || Number.isNaN(bb) || bb === 0) continue;
        const need = Math.max(MARGIN, rules.toleranceFloor[m]);
        const beats = BETTER[m] === 'higher' ? xw >= bb * (1 + need) : xw <= bb / (1 + need); // better by a factor of at least 1 + need
        if (beats) wins[x]!.push({ unit: `${u.c}#${u.p}`, metric: m, ratio: BETTER[m] === 'higher' ? xw / bb : bb / xw });
      }
    }
  }
  out.baseline = baseline;
  out.baselineSkippedUnits = skipped;
  out.wins = Object.fromEntries(Object.entries(wins).map(([k, v]) => [k, { count: v.length, units: new Set(v.map((e) => e.unit)).size, examples: v.sort((a, b) => b.ratio - a.ratio).slice(0, 6) }]));
  // 5. key question: is each fixed D within noise of rtt-aware (the reference here is rtt-aware, not the best of the unit)? FS-05c: also for each variant as the reference
  out.fixedVsVariant = {};
  for (const ref of ['rtt-aware', ...variants]) if (present.has(ref)) {
    const table = Object.fromEntries(fixedKeys.map((k) => {
      const fixedWorse: string[] = [], fixedBetter: string[] = []; let eq = 0, n = 0;
      for (const u of required) {
        const f = u.rows.get(k), r = u.rows.get(ref);
        if (!usable(f) || !usable(r)) continue; n++;
        const fr = u.metrics.map((m) => ({ m, w: within(rules, m, r, f) })), rf = u.metrics.map((m) => ({ m, w: within(rules, m, f, r) }));
        const bad = fr.filter((x) => !x.w.ok);
        if (bad.length === 0) eq++;
        if (bad.length) fixedWorse.push(`${u.c}#${u.p} ${bad.map((x) => `${x.m}:${(x.w.gap * 100).toFixed(1)}%`).join(' ')}`);
        const good = rf.filter((x) => !x.w.ok);
        if (good.length) fixedBetter.push(`${u.c}#${u.p} ${good.map((x) => `${x.m}:${(-x.w.gap * 100).toFixed(1)}%`).join(' ')}`);
      }
      return [k, { units: n, withinNoiseOfRttAware: eq, fixedWorseThanRttAware: fixedWorse, rttAwareWorseThanFixed: fixedBetter }];
    }));
    out.fixedVsVariant[ref] = table;
    if (ref === 'rtt-aware') out.fixedVsRttAware = table;
  }
  // 5b. outcomes of protocol.json for each variant, read from this evaluation
  if (protocol && variants.length) {
    const gap = protocol.outcomes.gapUnits;
    const reqNames = new Set(required.map((u) => `${u.c}#${u.p}`));
    out.outcomes = Object.fromEntries(variants.map((v) => {
      const miss = fails[v]!;
      const missGap = miss.filter((f) => gap.includes(f.unit)), missElse = miss.filter((f) => !gap.includes(f.unit));
      const gapEvaluated = gap.filter((g) => reqNames.has(g));
      const outcome = miss.length === 0 && required.length === 15 ? 'a' : miss.length === 0 ? 'a (fewer than 15 valid units)' : missGap.length === 0 && gapEvaluated.length === gap.length ? 'b' : 'c';
      const fmt = (f: { unit: string; gaps: Record<string, number>; bad: string[] }) => `${f.unit} ${f.bad.join('+')} ${Object.entries(f.gaps).map(([m, g]) => `${m}:${Number.isFinite(g) ? (g * 100).toFixed(1) + '%' : 'n/a'}`).join(' ')}`;
      return [v, { outcome, unitsOutsideNoise: miss.length, validUnits: required.length, gapUnitsOutsideNoise: missGap.map(fmt), otherUnitsOutsideNoise: missElse.map(fmt), gapUnitsNotEvaluated: gap.filter((g) => !reqNames.has(g)) }];
    }));
    const order = (o: string) => (o.startsWith('a') ? 0 : o === 'b' ? 1 : 2);
    out.overallOutcome = [...variants].sort((x, y) => order(out.outcomes[x].outcome) - order(out.outcomes[y].outcome) || out.outcomes[x].unitsOutsideNoise - out.outcomes[y].unitsOutsideNoise || dmaxOf(x) - dmaxOf(y))[0];
    out.chosenVariant = [...variants].sort((x, y) => out.outcomes[x].unitsOutsideNoise - out.outcomes[y].unitsOutsideNoise || dmaxOf(x) - dmaxOf(y))[0];
  }
  // 6. oracle bound: best fixed D median per unit against fixed(D*) (reported, never a candidate)
  const gaps: number[] = [];
  if (dstar) for (const u of required) if (u.p.startsWith('closed')) {
    let b = 0; for (const k of fixedKeys) { const r = u.rows.get(k); if (usable(r)) b = Math.max(b, med(r, 'thr')); }
    const r = u.rows.get(dstar!); if (usable(r) && b > 0) gaps.push(med(r, 'thr') / b);
  }
  out.oracleBound = { unitsCompared: gaps.length, medianRatioOfDstarToBestFixedThroughput: gaps.length ? gaps.sort((a, b) => a - b)[gaps.length >> 1] : null, worstRatio: gaps.length ? Math.min(...gaps) : null };
  return out;
}

export function render(results: any[], rulesSha: string): string {
  const md: string[] = ['# Verdict (generated by scripts/verdict.ts from rules.json and results/runs.jsonl)', '', `rules.json sha256 ${rulesSha}`, ''];
  for (const r of results) {
    md.push(`## ${r.title}`, '', `units ${r.units}, valid ${r.validUnits}; excluded: ${JSON.stringify(r.excluded)}`, '');
    if (!r.candidates) { md.push('no valid unit with a candidate row', ''); continue; }
    md.push(r.fixedD.dstar ? `fixed D*: **${r.fixedD.dstar}** (within noise of the best in ${r.fixedD.score[0].within} of ${r.validUnits} units); candidates ${r.candidates.join(', ')}` : `no fixed rows in this set; candidates ${r.candidates.join(', ')}`, '');
    md.push(`default: **${r.default ?? 'none'}**; units each candidate is outside noise: ${JSON.stringify(r.failsPerCandidate)}`, '');
    if (!r.default) for (const k of r.candidates) { const l = r.failingUnitsList[k] as string[]; if (l.length) md.push(`- ${k} outside noise in: ${l.join('; ')}`); }
    md.push('', `wins somewhere against the baseline **${r.baseline}** (worst run beats the baseline's best run by a factor of at least 1 + max(margin, floor)):`, '');
    for (const [k, v] of Object.entries(r.wins) as [string, any][]) md.push(`- ${k}: ${v.count} unit-metrics in ${v.units} units${v.count ? '; e.g. ' + v.examples.slice(0, 4).map((e: any) => `${e.unit} ${e.metric} x${e.ratio.toFixed(2)}`).join('; ') : ''}`);
    if (r.outcomes) {
      md.push('', 'outcomes of protocol.json per variant (a: within noise in every valid unit; b: closes the 19.64 ms gap units, misses elsewhere; c: outside noise in a gap unit):', '');
      for (const [v, o] of Object.entries(r.outcomes) as [string, any][]) md.push(`- **${v}: ${o.outcome}**; outside noise in ${o.unitsOutsideNoise} of ${o.validUnits} valid units. gap units outside noise: ${o.gapUnitsOutsideNoise.length ? o.gapUnitsOutsideNoise.join('; ') : 'none'}. other units outside noise: ${o.otherUnitsOutsideNoise.length ? o.otherUnitsOutsideNoise.join('; ') : 'none'}${o.gapUnitsNotEvaluated.length ? '. gap units not evaluated: ' + o.gapUnitsNotEvaluated.join(', ') : ''}`);
      md.push('', `overall outcome: **${r.overallOutcome}: ${r.outcomes[r.overallOutcome].outcome}**; variant for plan s3 (fewest units outside noise, ties the smaller DMAX): **${r.chosenVariant}**`);
    }
    for (const [ref, table] of Object.entries(r.fixedVsVariant ?? {}) as [string, any][]) {
      md.push('', `each fixed depth against ${ref} (${ref} as the reference, same within-noise test):`, '');
      for (const [k, v] of Object.entries(table) as [string, any][]) md.push(`- ${k}: within noise of ${ref} in ${v.withinNoiseOfRttAware} of ${v.units} units; worse than ${ref}: ${v.fixedWorseThanRttAware.length ? v.fixedWorseThanRttAware.join('; ') : 'none'}; ${ref} worse than it: ${v.rttAwareWorseThanFixed.length ? v.rttAwareWorseThanFixed.join('; ') : 'none'}`);
    }
    md.push('', `units each candidate is outside noise, by metric: ${JSON.stringify(r.failsByMetric)}; units with aliased rows: ${r.aliasedUnits}`);
    if (r.fixedD.dstar) md.push('', `oracle bound (best fixed D per unit, throughput): D* reaches median ${r.oracleBound.medianRatioOfDstarToBestFixedThroughput?.toFixed(3)} of it, worst ${r.oracleBound.worstRatio?.toFixed(3)} over ${r.oracleBound.unitsCompared} units`);
    md.push('');
  }
  return md.join('\n') + '\n';
}

if (import.meta.main) {
  const ROOT = new URL('../', import.meta.url).pathname;
  const raw = readFileSync(ROOT + 'rules.json', 'utf8');
  const rules = JSON.parse(raw) as Rules;
  const protocol = JSON.parse(readFileSync(ROOT + 'protocol.json', 'utf8')) as Protocol;
  const fr = checkFreeze(); // rules.json and protocol.json are the frozen ones
  if (existsSync(ROOT + 'results/run-times.json')) {
    const t = JSON.parse(readFileSync(ROOT + 'results/run-times.json', 'utf8')) as Record<string, { first: number }>;
    // mc and null belong to the first freeze (results/freeze-1.json, protocol 1); every other plan must start after the last one
    const f1 = existsSync(ROOT + 'results/freeze-1.json') ? (JSON.parse(readFileSync(ROOT + 'results/freeze-1.json', 'utf8')) as { frozenAt: string }).frozenAt : fr.frozenAt;
    for (const [plan, v] of Object.entries(t)) { const at = plan === 'mc' || plan === 'null' ? f1 : fr.frozenAt; if (v.first < Date.parse(at)) throw new Error(`plan ${plan} has a run that starts before its freeze (${at})`); }
  }
  const order: string[] = JSON.parse(readFileSync(ROOT + 'results/simplest.json', 'utf8')).order.map((r: { policy: string }) => r.policy);
  (rules as any).simplicityOrder = order;
  const lines = readFileSync(ROOT + 'results/runs.jsonl', 'utf8').split('\n').slice(1).filter(Boolean).map((l) => fromArray(JSON.parse(l)));
  const rows = aggregateRuns(lines);
  const s2 = rows.filter((r) => r.l === 's2');
  const sets: [string, string, Row[]][] = [['s2', 'E1: real, direct to PostgreSQL 19.0, sharing on, with the rtt-aware variants as candidates', s2], ['s2-E2', 'E2: the same data, FS-05b candidates only (no variant rows)', s2.filter((r) => !isVariant(r.k))], ['s3', 'real, behind PgBouncer 1.26.1, sharing on: rtt-aware and the chosen variant', rows.filter((r) => r.l === 's3')]];
  // the same E1 under FS-05b's floors (rules-fs05b.json), reported next to the rule of this study (protocol.json "floors"); outcomes are read from the first
  const rules5b = JSON.parse(readFileSync(ROOT + 'rules-fs05b.json', 'utf8')) as Rules; (rules5b as any).simplicityOrder = order;
  const results = [...sets.map(([l, t, rs]) => ({ set: l, ...evaluate(rs, rules, t, l === 's2' ? protocol : undefined) })), { set: 's2-F5b', ...evaluate(s2, rules5b, 'E1 under FS-05b\'s floors (rules-fs05b.json), for comparison', protocol) }].filter((r) => r.units > 0);
  const e1 = results.find((r) => r.set === 's2');
  if (e1?.chosenVariant) writeFileSync(ROOT + 'results/variant.json', JSON.stringify({ variant: e1.chosenVariant, rule: 'protocol.json variantForPooler: fewest valid units outside noise in E1, ties the smaller DMAX', unitsOutsideNoise: Object.fromEntries(Object.entries(e1.outcomes).map(([k, o]: [string, any]) => [k, o.unitsOutsideNoise])) }, null, 1) + '\n');
  writeFileSync(ROOT + 'results/verdict.json', JSON.stringify({ rulesSha256: fr.rulesSha256, protocolSha256: fr.protocolSha256, frozenAt: fr.frozenAt, results }, null, 1) + '\n');
  writeFileSync(ROOT + 'results/rows.json', JSON.stringify({ note: 'aggregated rows made from results/runs.jsonl by scripts/results.ts: [min, median, max] of the finished runs', rows }) + '\n');
  const md = render(results, `${fr.rulesSha256} (protocol.json ${fr.protocolSha256}, frozen ${fr.frozenAt})`);
  writeFileSync(ROOT + 'results/verdict.md', md);
  console.log(md);
}
