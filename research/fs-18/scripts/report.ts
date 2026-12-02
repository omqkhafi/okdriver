// Every table in the README comes from here, from the committed result files. Writes results/tables.json (name -> markdown) and
// results/summary.md. Usage: bun scripts/report.ts
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, RULES, SERVERS, readJson, writeJson } from './lib.ts';
import { writeFileSync } from 'node:fs';

const has = (rel: string) => existsSync(join(ROOT, rel));
const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
const md = (head: string[], rows: (string | number)[][]) => [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
const T: Record<string, string> = {};
const F: Record<string, string | number> = {};
/** A code span that may contain backticks and pipes. */
const cs = (x: string) => '`` ' + x.replace(/\|/g, '\\|') + ' ``';
const ids = SERVERS.map((s) => s.id);

// servers
if (has('results/servers.json')) {
  const sv = readJson('results/servers.json');
  T.servers = md(['id', 'profile', 'exact version', 'image digest', 'default sql_mode', 'default session_track_system_variables'], sv.map((s: any) => [s.id, s.profile, s.version, '`' + s.imageDigest + '`', '`' + s.defaults.sql_mode + '`', '`' + s.defaults.session_track_system_variables + '`']));
}

// fuzz
const fuzz = Object.fromEntries(ids.map((i) => [i, has(`results/fuzz/${i}.json`) ? readJson(`results/fuzz/${i}.json`) : null]));
{
  const rows: (string | number)[][] = [];
  for (const i of ids) { const f = fuzz[i]; if (!f) continue; for (const [st, v] of Object.entries<any>(f.strategies)) {
    const c = v.cells as any[]; const tot = (k: string) => c.reduce((a, x) => a + x[k], 0); const s3 = (k: string) => c.reduce((a, x) => a + x.structural[k], 0);
    rows.push([i, st, c.length, tot('cases'), tot('refused'), s3('parse_error'), s3('extra_statement'), s3('shape'), tot('valueMismatch')]);
  } }
  T.fuzz = md(['server', 'strategy', 'cells', 'cases', 'refused', 'parse_error', 'extra_statement', 'shape', 'value mismatches'], rows);
}
{ // refused reasons
  const rows: (string | number)[][] = [];
  for (const i of ids) { const f = fuzz[i]; if (!f) continue; for (const [st, v] of Object.entries<any>(f.strategies)) {
    const agg: Record<string, number> = {}; for (const c of v.cells) for (const [k, n] of Object.entries<number>(c.refusedReasons)) agg[k] = (agg[k] ?? 0) + n;
    rows.push([i, st, Object.entries(agg).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}: ${n}`).join('; ')]);
  } }
  T.refused = md(['server', 'strategy', 'refused by reason'], rows);
}
{ // value mismatch classes, per profile pair, escape strategy
  const classOf = (key: string) => { const [tpl, kinds, errs] = key.split('|'); const [ei, eb] = errs!.split('/'); const fam = tpl!.startsWith('W:') ? `write ${tpl!.slice(2)}` : tpl!.startsWith('U') ? 'update/insert into fz_rows, fz_log' : tpl!.startsWith('S') ? 'scan template' : 'read'; void kinds;
    const how = ei !== '0' && eb === '0' ? `interpolated fails (${ei}), binding ok` : ei === '0' && eb !== '0' ? `binding fails (${eb}), interpolated ok` : ei === '0' && eb === '0' ? 'both ok, values differ' : `both fail (${ei}/${eb})`; return `${fam}: ${how}`; };
  const rows: (string | number)[][] = [];
  for (const st of ['escape', 'hex']) {
    const per: Record<string, Record<string, number>> = {};
    for (const i of ids) { const f = fuzz[i]; if (!f) continue; for (const c of f.strategies[st].cells) for (const [k, n] of Object.entries<number>(c.valueMismatchBy)) { const cl = classOf(k); (per[cl] ??= {})[i] = (per[cl]![i] ?? 0) + n; } }
    for (const [cl, m] of Object.entries(per).sort((a, b) => sum(b[1]) - sum(a[1])).slice(0, 14)) rows.push([st, cl, ...ids.map((i) => m[i] ?? 0)]);
  }
  T.valueMismatch = md(['strategy', 'class (template family: how the two paths differ)', ...ids], rows);
}

// mutation
const mut = Object.fromEntries(ids.map((i) => [i, has(`results/mutation/${i}.json`) ? readJson(`results/mutation/${i}.json`) : null]));
{
  const rows: (string | number)[][] = [];
  for (const i of ids) { const m = mut[i]; if (!m) continue; for (const [t, r] of Object.entries<any>(m.trackers)) rows.push([i, t, r.sequences, r.equalFull, r.equalEscape, r.equalHex, r.flagsEqual, `${r.stepsDiverged}/${r.steps}`, `${(100 * r.equalEscape / r.sequences).toFixed(2)}%`]); }
  T.tracking = md(['server', 'tracker', 'sequences', 'sql_mode and both character sets equal', 'sql_mode and client charset equal (escape needs)', 'client charset equal (hex needs)', 'derived flags equal', 'steps diverged', 'escape-needs equal %'], rows);
}
{
  const rows: (string | number)[][] = [];
  for (const i of ids) { const m = mut[i]; if (!m) continue; for (const t of ['ok', 'ok-hardened']) { const d = m.trackers[t].divergedByOp as Record<string, number>; rows.push([i, t, Object.entries(d).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}: ${n}`).join('; ') || 'none']); } }
  T.divergence = md(['server', 'tracker', 'steps where tracked state differed from the server, by the operation just performed'], rows);
}
if (ids.every((i) => mut[i]?.statusFlag)) {
  T.statusFlag = md(['server', 'steps', 'status-flag bit equals actual NO_BACKSLASH_ESCAPES', 'sequences where it did after every step', 'sequences where NBE from the flag + ANSI_QUOTES and client charset from OK-packet tracking were all right', 'sequences where the `ok` tracker alone had NBE, ANSI_QUOTES and client charset right', 'steps where the flag was wrong, by the operation just performed'],
    ids.map((i) => { const f = mut[i].statusFlag; return [i, f.steps, `${f.nbeEqual} (${(100 * f.nbeEqual / f.steps).toFixed(2)}%)`, `${f.sequencesNbeEqual} of ${f.sequences}`, `${f.sequencesOkStatusFlagsEqual} of ${f.sequences}`, `${mut[i].trackers.ok.flagsEqual} of ${mut[i].trackers.ok.sequences}`, Object.entries(f.divergedByOp as Record<string, number>).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}: ${n}`).join('; ') || 'none']; }));
}
{
  const rows: (string | number)[][] = [];
  for (const i of ids) { const m = mut[i]; if (!m) continue; for (const [t, byS] of Object.entries<any>(m.probes)) for (const [st, p] of Object.entries<any>(byS)) rows.push([i, t, st, p.cases, p.refused, p.structural.parse_error, p.structural.extra_statement, p.structural.shape, p.valueMismatch]); }
  T.probes = md(['server', 'state from', 'strategy', 'probe cases', 'refused', 'parse_error', 'extra_statement', 'shape', 'value mismatches'], rows);
}

// tracking probe
if (ids.every((i) => has(`results/tracking/${i}.json`))) {
  const tp = Object.fromEntries(ids.map((i) => [i, readJson(`results/tracking/${i}.json`)]));
  T.trackingDefaults = md(['server', 'default session_track_system_variables', 'variables in the handshake OK packet', 'SET sql_mode reported under the default list', 'state after init_connect (non-SUPER user)'],
    ids.map((i) => [i, '`' + tp[i].defaultTrackList + '`', '`' + Object.keys(tp[i].handshakeOkEntries).join(',') + '`', Object.keys(tp[i].setSqlModeWithDefaultTracking.entries).includes('sql_mode') ? 'yes' : 'no',
      tp[i].initConnect.notMeasured ? 'not measured' : `\`${tp[i].initConnect.actualAfterConnect.sqlMode}\` / ${tp[i].initConnect.actualAfterConnect.clientCharset}; handshake OK reported: ${Object.entries(tp[i].initConnect.handshakeOkEntries).filter(([k]) => k.startsWith('character_set_c')).map(([k, v]) => `\`${k.replace('character_set_', 'cs_')}=${v}\``).join(' ') || 'nothing'}`]));
  const names: string[] = tp[ids[0]!].mechanisms.map((m: any) => m.name);
  const short = (m: string) => { const t = m.split(',').filter(Boolean); return t.length <= 3 ? (m || "''") : `${t.slice(0, 2).join(',')},…(${t.length} flags)`; };
  const cell = (m: any) => { const rep = m.reportedPerStep.map((r: any) => Object.entries(r).sort().map(([a, b]) => `${String(a).replace('character_set_', 'cs_')}=${a === 'sql_mode' ? short(String(b)) : b}`).join(',') || '∅').join(' ; '); return `reported ${rep}${m.errors.length ? ' + ERR' + m.errors.join(',') : ''}; actual after: mode ${short(m.after.sqlMode)}, client ${m.after.clientCharset}${m.trackListAfter === '' ? '; tracking list now empty' : ''}`; };
  const canon = (m: any) => JSON.stringify({ r: m.reportedPerStep.map((r: any) => Object.entries(r).sort()), e: m.errors, a: [m.after.sqlMode.split(',').sort(), m.after.clientCharset, m.after.connCharset], t: m.trackListAfter === '' });
  const same = (a: string, b: string) => names.every((_n, k) => canon(tp[a].mechanisms[k]) === canon(tp[b].mechanisms[k]));
  const profSame = same('my84', 'my97') && same('ma1011', 'ma118');
  F.trackingProfileNote = profSame ? 'MySQL 9.7 gave the same answer as 8.4, and MariaDB 11.8 the same as 10.11, on every row (the order of the variables inside one OK packet and the default modes differ and are not compared).' : 'The servers of a profile did not all agree; all four columns are shown.';
  const shown = profSame ? ['my84', 'ma118'] : ids;
  T.trackingMechanisms = md(['mechanism', ...shown.map((i) => i + ': what the OK packets reported, and the server afterwards')], names.map((n, k) => [n, ...shown.map((i) => cell(tp[i].mechanisms[k]))]));
}
// oracle probe
if (ids.every((i) => has(`results/oracle/${i}.json`))) {
  const op = Object.fromEntries(ids.map((i) => [i, readJson(`results/oracle/${i}.json`)]));
  const forms = op[ids[0]!].literalDigests.map((d: any) => d.literal);
  T.oracleDigests = md(['literal in `WHERE a = <literal> AND b = 2`', ...ids.map((i) => i + ' digest of the predicate')], forms.map((f: string, k: number) => ['`' + f + '`', ...ids.map((i) => { const d = op[i].literalDigests[k]; return d.event === 'statement/sql/error' ? '**statement/sql/error** (' + d.errno + ')' : cs(String(d.raw).replace(/^SELECT `a` FROM `d1` WHERE /, '')); })]));
  T.oracleLists = md(['statement', ...ids.map((i) => i + ' digest')], op[ids[0]!].listContexts.map((l: any, k: number) => ['`' + l.sql + '`', ...ids.map((i) => cs(String(op[i].listContexts[k].digest)))]));
  T.oracleMulti = md(['server', 'statement events for one COM_QUERY of three statements', 'general-log rows for the same text'], ids.map((i) => [i, op[i].multiStatement.statementEvents.map((e: any) => `${e.name.replace('statement/sql/', '')}`).join(', '), `${op[i].multiStatement.generalLogRows.length} row(s): ${op[i].multiStatement.generalLogRows.slice().reverse().map((r: any) => '`' + r.argument.slice(0, 44).replace(/\|/g, '/') + '`').join(' ; ')}`]));
  T.oraclePrepared = md(['server', 'COM_STMT_PREPARE and COM_STMT_EXECUTE events', 'parse error event', 'STATEMENT_DIGEST_TEXT with ?'], ids.map((i) => [i, op[i].preparedPath.events.map((e: any) => `${e.name.replace('statement/', '')} digest ${e.digest === null ? 'NULL' : 'present'}`).join('; '), op[i].parseError.events.map((e: any) => `${e.name} errno ${e.errno} digest ${e.digest === null ? 'NULL' : 'present'}`).join('; '), typeof op[i].statementDigestTextWithPlaceholder === 'string' ? 'works' : 'error ' + op[i].statementDigestTextWithPlaceholder.errno]));
}
// plants
if (has('results/plants/summary.json')) {
  const ps = readJson('results/plants/summary.json').checks as any[];
  T.plants = md(['plant', 'server', 'result', 'evidence'], ps.map((l) => [l.plant, l.server, l.status, l.plant === 'stale-mode-after-hidden-mutation' ? `tracked = actual in ${l.trackedEqualsActualPercent}% of ${l.sequences} sequences; ${l.probeBreaksWithStaleState} structural breaks from probes with the stale state; poll tracker ${l.pollPercent}%` : `${l.structuralBreaksInTargetCells} structural breaks in the target cells ${JSON.stringify(l.classes)}; ${l.structuralBreaksElsewhere} elsewhere; correct interpolator ${l.correctInterpolatorBreaksInAllCells} in all cells`]));
}
// multi-statements off (observation)
if (ids.every((i) => has(`results/observations/multi-off-no-ansi-quotes-${i}.json`))) {
  const rows: (string | number)[][] = [];
  for (const [plant, cell] of [['backslash-under-no-backslash-escapes', 'NO_BACKSLASH_ESCAPES/binary'], ['no-ansi-quotes', 'NO_BACKSLASH_ESCAPES,ANSI_QUOTES/sjis']] as const) for (const i of ids) {
    const on = readJson(`results/plants/${plant}-${i}.json`).strategies.escape.cells.find((c: any) => `${c.mode}/${c.charset}` === cell);
    const off = readJson(`results/observations/multi-off-${plant}-${i}.json`).strategies.escape.cells[0];
    const f = (c: any) => `${c.structural.parse_error} / ${c.structural.extra_statement} / ${c.structural.shape}`;
    rows.push([plant, i, cell, f(on), f(off)]);
  }
  T.multiOff = md(['planted fault', 'server', 'cell', 'multi-statements ON: parse_error / extra_statement / shape', 'multi-statements OFF: parse_error / extra_statement / shape'], rows);
}
// toy
if (has('results/toy/summary.json')) {
  const ty = readJson('results/toy/summary.json').scenarios as any[];
  T.toy = md(['scenario', 'expected', 'got', 'toy structural breaks (escape, hex per server)', 'ok'], ty.map((s) => [s.scenario, `${s.expected.verdict}${s.expected.passing.length ? ': ' + s.expected.passing.join(', ') : ''}`, `${s.got.verdict}${s.got.passing.length ? ': ' + s.got.passing.join(', ') : ''}`, Object.entries(s.toyStructuralBreaks).map(([sv, o]: any) => `${sv} ${Object.values(o).join('/')}`).join('; '), s.ok ? 'yes' : 'NO']));
}
// verdict
if (has('results/verdict.json')) {
  const vv = readJson('results/verdict.json').verdicts as any[];
  T.verdictConfigs = md(['profile', 'server', 'strategy', 'state source', 'result', 'fuzz breaks / cases', 'probe breaks / cases', 'tracked = actual', 'why not'],
    vv.flatMap((v) => Object.entries<any[]>(v.servers).flatMap(([s, cfgs]) => cfgs.map((c) => [v.profile, s, c.strategy, c.tracker, c.pass ? 'pass' : 'fail', `${c.fuzzBreaks} / ${c.fuzzCases}`, `${c.probeBreaks} / ${c.probeCases}`, `${c.trackedEqualPercent.toFixed(2)}%`, c.why.join('; ') || '-']))));
  T.verdict = md(['profile', 'rule result', 'configurations that pass on every server of the profile', 'default configuration (escape + ok-packet tracking) passes'], vv.map((v) => [v.profile, v.verdict, v.passing.map((p: any) => `${p.strategy} + ${p.tracker}`).join(', ') || 'none', v.defaultConfig.pass ? 'yes' : 'no']));
}
// facts quoted in the README prose
{
  let cases = 0, refusedN = 0, structural = 0, vm = 0, probeCases = 0, probeStruct: Record<string, number> = {};
  for (const i of ids) { const f = fuzz[i]; if (f) for (const v of Object.values<any>(f.strategies)) for (const c of v.cells) { cases += c.cases; refusedN += c.refused; structural += sum(c.structural); vm += c.valueMismatch; } }
  F.fuzzCasesAll = cases.toLocaleString('en-US'); F.fuzzRefusedAll = refusedN.toLocaleString('en-US'); F.fuzzStructuralAll = structural; F.fuzzValueMismatchAll = vm.toLocaleString('en-US');
  for (const i of ids) { const m = mut[i]; if (m) for (const [t, byS] of Object.entries<any>(m.probes)) for (const p of Object.values<any>(byS)) { probeCases += p.cases; probeStruct[t] = (probeStruct[t] ?? 0) + sum(p.structural); } }
  F.probeCasesAll = probeCases.toLocaleString('en-US');
  for (const t of RULES.configurations.trackers) F[`probeBreaks_${t}`] = probeStruct[t] ?? 0;
  F.sequencesPerServer = RULES.budgets.mutation.sequencesPerServer;
  F.fuzzPerServerStrategy = (RULES.budgets.fuzz.casesPerCell * RULES.budgets.fuzz.cellsPerServerAndStrategy).toLocaleString('en-US');
  F.frozenAt = RULES.frozenAt;
}
{
  const prof = (p: string) => SERVERS.filter((x) => x.profile === p).map((x) => x.id);
  const rng = (vals: number[], f: (x: number) => string) => { const lo = Math.min(...vals), hi = Math.max(...vals); return lo === hi ? f(lo) : `${f(lo)} to ${f(hi)}`; };
  const pct = (x: number) => `${x.toFixed(2)}%`, int = (x: number) => x.toLocaleString('en-US');
  for (const p of ['mysql', 'mariadb']) {
    const sv = prof(p).filter((i) => mut[i]);
    if (!sv.length) continue;
    F[`okPct_${p}`] = rng(sv.map((i) => 100 * mut[i].trackers.ok.equalEscape / mut[i].trackers.ok.sequences), pct);
    F[`okHexPct_${p}`] = rng(sv.map((i) => 100 * mut[i].trackers.ok.equalHex / mut[i].trackers.ok.sequences), pct);
    F[`hardPct_${p}`] = rng(sv.map((i) => 100 * mut[i].trackers['ok-hardened'].equalEscape / mut[i].trackers['ok-hardened'].sequences), pct);
    F[`hardHexPct_${p}`] = rng(sv.map((i) => 100 * mut[i].trackers['ok-hardened'].equalHex / mut[i].trackers['ok-hardened'].sequences), pct);
    F[`okProbe_${p}`] = rng(sv.map((i) => sum(mut[i].probes.ok.escape.structural)), int);
    F[`hardProbe_${p}`] = rng(sv.map((i) => sum(mut[i].probes['ok-hardened'].escape.structural)), int);
    F[`okProbeHex_${p}`] = rng(sv.map((i) => sum(mut[i].probes.ok.hex.structural)), int);
    F[`pollProbe_${p}`] = rng(sv.map((i) => sum(mut[i].probes.poll.escape.structural) + sum(mut[i].probes.poll.hex.structural)), int);
    if (sv.every((i) => mut[i].statusFlag)) {
      F[`flagStepPct_${p}`] = rng(sv.map((i) => 100 * mut[i].statusFlag.nbeEqual / mut[i].statusFlag.steps), pct);
      F[`flagSeqPct_${p}`] = rng(sv.map((i) => 100 * mut[i].statusFlag.sequencesNbeEqual / mut[i].statusFlag.sequences), pct);
      F[`flagCombinedPct_${p}`] = rng(sv.map((i) => 100 * mut[i].statusFlag.sequencesOkStatusFlagsEqual / mut[i].statusFlag.sequences), pct);
      F[`okFlagsPct_${p}`] = rng(sv.map((i) => 100 * mut[i].trackers.ok.flagsEqual / mut[i].trackers.ok.sequences), pct);
    }
    const fz = prof(p).filter((i) => fuzz[i]);
    F[`vmEscape_${p}`] = rng(fz.map((i) => fuzz[i].strategies.escape.cells.reduce((a: number, c: any) => a + c.valueMismatch, 0)), int);
    F[`vmHex_${p}`] = rng(fz.map((i) => fuzz[i].strategies.hex.cells.reduce((a: number, c: any) => a + c.valueMismatch, 0)), int);
  }
  const rf = (st: string) => { const x = ids.filter((i) => fuzz[i]).map((i) => fuzz[i].strategies[st].cells.reduce((a: number, c: any) => a + c.refused, 0) / fuzz[i].strategies[st].cells.reduce((a: number, c: any) => a + c.cases, 0)); return pct(100 * x[0]!); };
  F.refusedEscapePct = rf('escape'); F.refusedHexPct = rf('hex');
}
void RULES;
writeJson('results/facts.json', F);
writeJson('results/tables.json', T);
writeFileSync(join(ROOT, 'work/summary.md'), Object.entries(T).map(([k, v]) => `## ${k}\n\n${v}\n`).join('\n'));
console.log(`wrote results/tables.json (${Object.keys(T).length} tables) and work/summary.md (scratch)`);
