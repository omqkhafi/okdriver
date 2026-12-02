// Refills the generated blocks of README.md (<!-- BEGIN name --> ... <!-- END name -->) from the committed result files only.
//   bun scripts/readme-tables.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadDir } from './lib/load.ts';
import { ROOT } from './lib/servers.ts';

const rd = (f: string) => JSON.parse(readFileSync(path.join(ROOT, f), 'utf8'));
const loaded = loadDir(path.join(ROOT, 'results'));
const verdicts = rd('results/verdicts.json');
const pct = (x: number, d = 1) => (x * 100).toFixed(d) + '%';
const median = (a: number[]) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]!; };
const POINTS = ['before-commit', 'commit-lost', 'commit-late', 'ok-dropped', 'ok-delivered'];
const blocks: Record<string, string> = {};

// env
{
  const seen = new Set<string>(); const L = ['| unit | profile | image (from `mirror.gcr.io/library`) | digest | version reported by the server | settings that matter |', '| --- | --- | --- | --- | --- | --- |'];
  for (const { meta } of loaded) {
    const k = meta.unit + '/' + meta.profile; if (seen.has(k)) continue; seen.add(k);
    const s = meta.settings; const keep = meta.engine === 'postgres' ? ['synchronous_commit', 'fsync', 'wal_level', 'track_commit_timestamp'] : ['log_bin', 'gtid_mode', 'enforce_gtid_consistency', 'binlog_format', 'innodb_flush_log_at_trx_commit', 'sync_binlog'];
    L.push(`| ${meta.unit} | ${meta.profile} | \`${meta.image}\` | \`${meta.digest}\` | ${String(meta.version).split(' on ')[0]} | ${keep.filter((x) => s[x] !== undefined).map((x) => `${x}=${s[x]}`).join(', ')} |`);
  }
  blocks.env = L.join('\n');
}
// decisions
{
  const L = ['| engine | shape | mechanism | decision under the frozen rule | cells | min cuts per cell | wrong verdicts (all cells) | worst decisive share | worst unknown share |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |'];
  const ds = [...verdicts.decisions].sort((a: any, b: any) => a.engine.localeCompare(b.engine) || a.shape.localeCompare(b.shape) || Number(a.planted) - Number(b.planted) || a.mechanism.localeCompare(b.mechanism));
  for (const d of ds) {
    const cs = verdicts.cells.filter((c: any) => c.mechanism === d.mechanism && c.shape === d.shape && ((d.engine === 'postgres') === c.unit.startsWith('pg')) && (d.engine === 'postgres' || (d.engine === 'mariadb') === c.unit.startsWith('mariadb')));
    const worstU = cs.length ? Math.max(...cs.map((c: any) => c.unknownShare)) : 0;
    L.push(`| ${d.engine} | ${d.shape} | ${d.mechanism}${d.planted ? ' (planted fault)' : ''} | ${d.planted ? (d.offered ? '**NOT CAUGHT**' : 'rejected') : d.offered ? '**offered**' : 'not offered'} | ${d.cells} | ${d.minCuts} | ${d.wrongTotal} | ${pct(d.worstDecisive)} | ${pct(worstU)} |`);
  }
  blocks.decisions = L.join('\n');
}
// unknown share per point
{
  const L = ['| engine | shape | mechanism | ' + POINTS.join(' | ') + ' |', '| --- | --- | --- | ' + POINTS.map(() => '---').join(' | ') + ' |'];
  const real = verdicts.decisions.filter((d: any) => !d.planted).sort((a: any, b: any) => a.engine.localeCompare(b.engine) || a.shape.localeCompare(b.shape) || a.mechanism.localeCompare(b.mechanism));
  for (const d of real) {
    const cells = verdicts.cells.filter((c: any) => c.mechanism === d.mechanism && c.shape === d.shape && ((d.engine === 'postgres') === c.unit.startsWith('pg')) && (d.engine === 'postgres' || (d.engine === 'mariadb') === c.unit.startsWith('mariadb')));
    L.push(`| ${d.engine} | ${d.shape} | ${d.mechanism} | ${POINTS.map((p) => { const cs = cells.filter((c: any) => c.point === p); if (!cs.length) return '-'; const lo = Math.min(...cs.map((c: any) => c.unknownShare)), hi = Math.max(...cs.map((c: any) => c.unknownShare)); return lo === hi ? pct(lo) : `${pct(lo)} to ${pct(hi)}`; }).join(' | ')} |`);
  }
  blocks.unknown = L.join('\n');
}
// truth sources
{
  const L = ['| engine | runs | decided by row and trace in agreement | by row only (trace unknown) | by trace only | conflicts | units settled | invariant violations | harness errors |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |'];
  for (const e of ['postgres', 'mysql', 'mariadb']) {
    const ms = loaded.map((l) => l.meta).filter((m) => m.engine === e);
    const sum = (f: (m: any) => number) => ms.reduce((a, m) => a + f(m), 0);
    L.push(`| ${e} | ${sum((m) => m.runs)} | ${sum((m) => m.truthBy.both)} | ${sum((m) => m.truthBy.row)} | ${sum((m) => m.truthBy.trace)} | ${sum((m) => m.truthBy.conflict)} | ${ms.filter((m) => m.settle.settled).length} of ${ms.length} | ${sum((m) => m.invariantViolations)} | ${sum((m) => m.harnessErrors)} |`);
  }
  blocks.truth = L.join('\n');
}
// truth at commit-late, and gap
{
  const L = ['| engine | shape | commit-late cuts | truth committed | truth not committed |', '| --- | --- | --- | --- | --- |'];
  for (const e of ['postgres', 'mysql', 'mariadb']) for (const shape of ['staged', 'staged-fenced', 'pipelined-flush']) {
    const rows = loaded.filter((l) => l.meta.engine === e && l.meta.shape === shape).flatMap((l) => l.runs.filter((r) => r.point === 'commit-late'));
    if (!rows.length) continue;
    const c = rows.filter((r) => r.truth === 'C').length;
    L.push(`| ${e} | ${shape} | ${rows.length} | ${c} (${pct(c / rows.length)}) | ${rows.length - c} (${pct(1 - c / rows.length)}) |`);
  }
  blocks.late = L.join('\n');
  const G = ['| engine | ' + POINTS.join(' | ') + ' |', '| --- | ' + POINTS.map(() => '---').join(' | ') + ' |'];
  for (const e of ['postgres', 'mysql', 'mariadb']) {
    const cell = (p: string) => { const g = loaded.filter((l) => l.meta.engine === e).flatMap((l) => l.runs.filter((r) => r.point === p && r.gapMs !== null).map((r) => r.gapMs!)); return g.length ? `${median(g)} ms (max ${Math.max(...g)})` : '-'; };
    G.push(`| ${e} | ${POINTS.map(cell).join(' | ')} |`);
  }
  blocks.gap = G.join('\n');
  const I = ['| engine | shape | before-commit | commit-lost | commit-late | ok-dropped | ok-delivered |', '| --- | --- | --- | --- | --- | --- | --- |'];
  for (const shape of ['staged', 'pipelined-flush']) {
    const rows = loaded.filter((l) => l.meta.engine === 'postgres' && l.meta.shape === shape).flatMap((l) => l.runs);
    I.push(`| postgres | ${shape} | ${POINTS.map((p) => { const r = rows.filter((x) => x.point === p); return pct(r.filter((x) => x.idCaptured).length / r.length); }).join(' | ')} |`);
  }
  blocks.idcaptured = I.join('\n');
}
// sweep
if (existsSync(path.join(ROOT, 'results/sweep.json'))) {
  const s = rd('results/sweep.json');
  const L = ['| unit | profile | shape | mechanism | cuts | truth committed | said committed | said not committed | unknown | said C wrong | said N wrong |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |'];
  for (const r of s) L.push(`| ${r.unit} | ${r.profile} | ${r.shape} | ${r.mechanism} | ${r.n} | ${r.truthC} | ${r.C} | ${r.N} | ${r.U} | ${r.wrongSaidCommitted} | ${r.wrongSaidNot} |`);
  const tot = (m: string) => { const rs = s.filter((r: any) => r.mechanism === m); return { n: rs.reduce((a: number, r: any) => a + r.n, 0), wrong: rs.reduce((a: number, r: any) => a + r.wrongSaidCommitted + r.wrongSaidNot, 0), truthC: rs.reduce((a: number, r: any) => a + r.truthC, 0), U: rs.reduce((a: number, r: any) => a + r.U, 0) }; };
  const T = ['', '| mechanism | cuts (all units) | truth committed | unknown | wrong |', '| --- | --- | --- | --- | --- |'];
  for (const m of [...new Set<string>(s.map((r: any) => r.mechanism))]) { const t = tot(m); T.push(`| ${m} | ${t.n} | ${t.truthC} | ${t.U} | ${t.wrong} |`); }
  blocks.sweep = L.join('\n') + '\n' + T.join('\n');
}
// cost
if (existsSync(path.join(ROOT, 'results/cost.json'))) {
  const c = rd('results/cost.json'); const L: string[] = [];
  for (const [unit, s] of Object.entries<any>(c.servers)) {
    L.push(`**${unit}** (${s.version.split(' on ')[0]})`, '', '| shape | round trips (median) | wall ms median, no delay | wall ms median, 2 ms each way | extra vs baseline-staged at 2 ms | extra vs baseline-pipelined at 2 ms | ids captured (of ' + c.n + ' per delay) |', '| --- | --- | --- | --- | --- | --- | --- |');
    const d0 = s.byDelay['0'], d2 = s.byDelay['2'];
    for (const shape of c.shapes) L.push(`| ${shape} | ${d2[shape].roundTripsMedian} | ${d0[shape].wallMsMedian} | ${d2[shape].wallMsMedian} | ${(d2[shape].wallMsMedian - d2['baseline-staged'].wallMsMedian).toFixed(2)} | ${(d2[shape].wallMsMedian - d2['baseline-pipelined'].wallMsMedian).toFixed(2)} | ${shape.startsWith('capture') ? 'all' : '-'} |`);
    const x = s.xidsConsumedBy300ReadOnlyTransactions;
    L.push('', `Transaction ids consumed by 300 read-only transactions: ${x.plain} plain, ${x.withPgCurrentXactId} with \`pg_current_xact_id()\`, ${x.withPgCurrentXactIdIfAssigned} with \`pg_current_xact_id_if_assigned()\`.`, '');
  }
  blocks.cost = L.join('\n');
}
// retention
if (existsSync(path.join(ROOT, 'results/retention.json'))) {
  const r = rd('results/retention.json');
  const L = ['| server | id | status when fresh | next id after the burn | status after the burn, before VACUUM FREEZE | status after VACUUM FREEZE of every database | status of an id taken after the vacuum | pg_xact segments before | after |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |'];
  for (const [u, s] of Object.entries<any>(r.servers)) L.push(`| ${u} | ${s.xid} | ${s.statusFresh} | ${s.nextXidAfterBurn} | ${s.statusAfterBurnBeforeVacuum} | ${s.statusAfterVacuumFreeze} | ${s.statusOfFreshIdAfterVacuum} | ${s.pgXactBefore} | ${s.pgXactAfter} |`);
  blocks.retention = L.join('\n');
}
// findings (numbers for the prose)
{
  const eng = (u: string) => (u.startsWith('pg') ? 'postgres' : u.startsWith('mariadb') ? 'mariadb' : 'mysql');
  const agg = (e: string, m: string, shape: string, point?: string) => {
    const cs = verdicts.cells.filter((c: any) => eng(c.unit) === e && c.mechanism === m && c.shape === shape && (!point || c.point === point));
    return { cells: cs.length, n: cs.reduce((a: number, c: any) => a + c.n, 0), wrong: cs.reduce((a: number, c: any) => a + c.wrong, 0), wc: cs.reduce((a: number, c: any) => a + c.wrongSaidCommitted, 0), wn: cs.reduce((a: number, c: any) => a + c.wrongSaidNot, 0), U: cs.reduce((a: number, c: any) => a + c.U, 0), C: cs.reduce((a: number, c: any) => a + c.C, 0), N: cs.reduce((a: number, c: any) => a + c.N, 0) };
  };
  const L: string[] = [];
  for (const sh of ['staged', 'pipelined-flush']) { const a = agg('postgres', 'xact-status', sh); L.push(`- PostgreSQL \`xact-status\`, shape ${sh}: ${a.n} cuts on 2 servers, ${a.wrong} wrong, ${a.U} unknown.`); }
  for (const e of ['mysql', 'mariadb']) {
    const a = agg(e, 'marker-naive', 'staged'), l = agg(e, 'marker-naive', 'staged', 'commit-late');
    L.push(`- ${e} \`marker-naive\`: ${a.n} cuts, ${a.wrong} wrong; at commit-late ${l.wn} of ${l.n} said not committed although the late COMMIT landed (${l.wc} the other way); at the other four points ${a.wrong - l.wrong} wrong.`);
  }
  for (const e of ['mysql', 'mariadb']) { const a = agg(e, 'marker-fenced', 'staged-fenced'); const lr = loaded.filter((l) => eng(l.meta.unit) === e && l.meta.shape === 'staged-fenced').flatMap((l) => l.runs.filter((r) => r.point === 'commit-late')); const won = lr.filter((r) => r.truth === 'C').length; L.push(`- ${e} \`marker-fenced\`: ${a.n} cuts on ${a.cells / 5} unit-profiles, ${a.wrong} wrong, ${a.U} unknown; at commit-late the KILL lost the race to the late COMMIT in ${won} of ${lr.length} cuts and the verdict was committed in each.`); }
  { const a = agg('mysql', 'gtid-next', 'staged'); L.push(`- mysql \`gtid-next\`: ${a.n} cuts on ${a.cells / 5} unit-profiles, ${a.wrong} wrong, ${a.U} unknown.`); }
  for (const e of ['mysql', 'mariadb']) { const a = agg(e, 'gtid-ok-packet', 'staged'), k = agg(e, 'gtid-ok-packet', 'staged', 'ok-delivered'); L.push(`- ${e} \`gtid-ok-packet\`: ${a.n} cuts, ${a.wrong} wrong, ${a.U} unknown; unknown at every point except ok-delivered (${k.U} unknown of ${k.n} there).`); }
  { const ps = verdicts.decisions.filter((d: any) => d.planted); L.push(`- Planted faults: ${ps.length} decisions, ${ps.filter((d: any) => d.rejected && d.wrongTotal > 0).length} rejected with at least one wrong verdict, ${ps.filter((d: any) => !d.rejected || d.wrongTotal === 0).length} not caught.`); }
  blocks.findings = L.join('\n');
}
// proposed decision
{
  const pre: Record<string, string> = {
    'xact-status': 'Capture `pg_current_xact_id()` (xid8) after the first write and before COMMIT is sent, in the same batch as the write (no extra round trip, three round trips per transaction in the staged shape). Lookup on a fresh connection by `pg_xact_status`; in progress and NULL both map to unknown. Same server instance as the transaction (failover not tested).',
    'marker-fenced:mysql': 'A client-written marker row (client token) in the same transaction, in an InnoDB table. The lookup connects as the same account, reads the marker, and if absent runs `KILL CONNECTION <old id>` (id from the server greeting, no extra statement), waits until the id is gone from the process list, reads again. No GTID mode needed; passed with GTID off (8.4) and on, with the binary log on in both profiles (the image default). A different account cannot kill (probe).',
    'marker-fenced:mariadb': 'A client-written marker row (client token) in the same transaction, in an InnoDB table. The lookup connects as the same account, reads the marker, and if absent runs `KILL CONNECTION <old id>` (id from the server greeting, no extra statement), waits until the id is gone from the process list, reads again. No binary log or GTID needed; passed with the binary log off (image default) and on. A different account cannot kill (probe).',
    'gtid-next': 'MySQL only. gtid_mode=ON, enforce_gtid_consistency=ON, binary log on; the account needs REPLICATION_APPLIER (or SESSION_VARIABLES_ADMIN, SYSTEM_VARIABLES_ADMIN, SUPER); the client supplies a unique GTID per transaction (a reused GTID silently skips the whole transaction, probe); lookup reads `@@GLOBAL.gtid_owned` first, then `GTID_SUBSET` against `@@GLOBAL.gtid_executed`.',
  };
  const dec = (e: string, shape: string, m: string) => verdicts.decisions.find((d: any) => d.engine === e && d.shape === shape && d.mechanism === m);
  const row = (e: string, shape: string, m: string, note = '') => { const d = dec(e, shape, m); if (!d) return `| ${m} (${shape}) | not run | ${note} |`; return `| ${m} (${shape}) | ${d.offered ? '**offered**' : 'not offered'} | ${d.offered ? (pre[`${m}:${e}`] ?? pre[m] ?? '') : note || d.reasons[0]?.replace(/\|/g, '/') || ''} |`; };
  const L: string[] = [];
  L.push('**PostgreSQL**', '', '| mechanism (shape) | proposal | precondition, or why not |', '| --- | --- | --- |', row('postgres', 'staged', 'xact-status'), row('postgres', 'pipelined-flush', 'xact-status', 'The one-round-trip shape: the id is usually not in the client\'s hands when the connection dies (see the table of captured ids), so the lookup cannot be asked.'), '');
  L.push('**MySQL**', '', '| mechanism (shape) | proposal | precondition, or why not |', '| --- | --- | --- |', row('mysql', 'staged-fenced', 'marker-fenced'), row('mysql', 'staged', 'gtid-next'), row('mysql', 'staged', 'marker-naive', 'Says not committed while a late COMMIT is still on its way, then the COMMIT lands.'), row('mysql', 'staged', 'gtid-ok-packet', 'The GTID arrives only in the OK of COMMIT, the packet that is lost; it can only confirm what the OK already said.'), '');
  L.push('**MariaDB**', '', '| mechanism (shape) | proposal | precondition, or why not |', '| --- | --- | --- |', row('mariadb', 'staged-fenced', 'marker-fenced'), row('mariadb', 'staged', 'marker-naive', 'Says not committed while a late COMMIT is still on its way, then the COMMIT lands.'), row('mariadb', 'staged', 'gtid-ok-packet', 'last_gtid arrives only in the OK of COMMIT, the packet that is lost; it can only confirm what the OK already said.'), '| client-assigned GTID | not run | MariaDB has no in-progress/executed/neither answer for a client-chosen GTID; the probe shows the binlog position moving backwards when seq numbers are set (see probes). Not run through the cut points. |');
  blocks.proposed = L.join('\n');
}

const readme = path.join(ROOT, 'README.md');
let text = readFileSync(readme, 'utf8');
for (const [k, v] of Object.entries(blocks)) {
  const re = new RegExp(`(<!-- BEGIN ${k} -->)[\\s\\S]*?(<!-- END ${k} -->)`);
  if (re.test(text)) text = text.replace(re, `$1\n${v}\n$2`);
  else console.log(`README has no block "${k}"`);
}
writeFileSync(readme, text);
console.log('blocks filled:', Object.keys(blocks).join(', '));
