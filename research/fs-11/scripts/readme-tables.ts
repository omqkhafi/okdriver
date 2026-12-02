// Refills the generated blocks of README.md (between <!-- BEGIN name --> and <!-- END name -->) from the committed result files only.
// Usage: bun scripts/readme-tables.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dir, '..');
const rd = (p: string) => JSON.parse(readFileSync(path.join(ROOT, p), 'utf8'));
const has = (p: string) => existsSync(path.join(ROOT, p));
const rules = rd('rules.json');
const units: { id: string; engine: string; image: string }[] = rules.units;
const engines = ['postgres', 'mysql', 'mariadb'];
const prep: Record<string, any> = {}; const fields: Record<string, any> = {}; const runs: Record<string, any> = {};
for (const u of units) { if (has(`results/prepare/${u.id}.json`)) prep[u.id] = rd(`results/prepare/${u.id}.json`); if (has(`results/fields/${u.id}.json`)) fields[u.id] = rd(`results/fields/${u.id}.json`); if (has(`results/runs/${u.id}.json`)) runs[u.id] = rd(`results/runs/${u.id}.json`); }
const verdicts = has('results/verdicts.json') ? rd('results/verdicts.json') : null;
const counts = has('results/count-lines.json') ? rd('results/count-lines.json') : null;
const blocks: Record<string, string> = {};
const tbl = (head: string[], rows: (string | number)[][]) => [`| ${head.join(' | ')} |`, `|${head.map(() => ' --- |').join('')}`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');

// ---- environment
blocks['env'] = tbl(['unit', 'image (mirror.gcr.io/library)', 'digest', 'version the server reports', 'settings that matter', 'oracle tool'], units.filter((u) => prep[u.id]).map((u) => {
  const p = prep[u.id]; const s = p.settings;
  const set = u.engine === 'postgres' ? `wal_level=${s.wal_level}, max_replication_slots=${s.max_replication_slots}, wal_sender_timeout=${s.wal_sender_timeout}` : u.engine === 'mysql' ? `gtid_mode=${s.gtid_mode}, binlog_format=${s.binlog_format}, binlog_row_image=${s.binlog_row_image}, binlog_row_metadata=${s.binlog_row_metadata}, binlog_checksum=${s.binlog_checksum}` : `binlog_format=${s.binlog_format}, binlog_row_image=${s.binlog_row_image}, binlog_row_metadata=${s.binlog_row_metadata}, binlog_checksum=${s.binlog_checksum}, gtid_strict_mode=${s.gtid_strict_mode}`;
  return [u.id, `\`${p.image}\``, `\`${p.digest}\``, p.version.replace(/ on x86_64.*$/, ''), set, p.oracleTool.replace(/ \(MySQL Community Server - GPL\)| for Linux on x86_64/g, '')];
}));
blocks['workload'] = tbl(['unit', 'oracle transactions', 'oracle row/DDL operations', 'largest stored large value (bytes)', 'TOAST chunks of `item` (PostgreSQL)', 'binlog files'], units.filter((u) => prep[u.id]).map((u) => { const p = prep[u.id]; return [u.id, p.oracleTxns, p.oracleOps, p.evidence.largestDocBytes, p.evidence.toastChunks ?? '-', (p.evidence.binlogFiles ?? []).length || '-']; }));

// ---- core rule
if (verdicts) {
  const short: Record<string, string> = { verified: 'verified', mismatch: 'mismatch', unverifiable: 'unverifiable', missing: 'missing', partial: 'some versions' };
  const desc: Record<string, string> = Object.fromEntries(rules.coreRule.candidates.map((c: any) => [c.id, c.what]));
  blocks['core'] = tbl(['field', 'meaning checked', 'postgres', 'mysql', 'mariadb', 'decision'], verdicts.core.map((d: any) => [`\`${d.id}\``, desc[d.id], ...engines.map((e) => short[d.perEngine[e]]), `**${d.decision}**`]));
  const head = ['field', ...units.map((u) => u.id)];
  blocks['corecounts'] = tbl(head, verdicts.core.map((d: any) => [`\`${d.id}\``, ...units.map((u) => { const f = fields[u.id]?.fields[d.id]; return f ? (f.shown ? `${f.mismatch}/${f.checked}` : `n/a (${f.checked})`) : '-'; })]));
  const ex: string[] = [];
  for (const u of units) for (const [k, f] of Object.entries<any>(fields[u.id]?.fields ?? {})) if (f.examples?.length && ['postgres', 'mysql', 'mariadb'].length) ex.push(`- ${u.id} \`${k}\`: ${f.examples[0]}`);
  blocks['examples'] = ex.join('\n') || '(none)';
}

// ---- information lost
const claimed = (as: string) => [...as.matchAll(/ext\.(\w+)/g)].map((m) => m[1]!);
for (const e of engines) {
  const us = units.filter((u) => u.engine === e && prep[u.id]);
  const keys = new Set<string>();
  for (const u of us) for (const ks of Object.values<string[]>(fields[u.id]?.extKeys ?? {})) for (const k of ks) keys.add(k);
  const rows = rules.inventory[e].map((it: any) => {
    const shown = it.shows === null ? 'no (protocol field)' : us.every((u) => prep[u.id].inventory.hits[it.native] === true) ? 'yes' : us.some((u) => prep[u.id].inventory.hits[it.native] === true) ? 'some servers' : 'not in this workload';
    const cl = claimed(it.as); const carried = it.class === 'extension' && cl.length ? (shown === 'not in this workload' ? 'not exercised' : cl.every((k) => keys.has(k)) ? 'yes' : 'NO: ' + cl.filter((k) => !keys.has(k)).join(',')) : it.class === 'dropped' ? '-' : 'by design';
    return [it.native, shown, it.class, it.as, carried];
  });
  blocks[`lost-${e}`] = tbl(['native field', 'shown by the oracle', 'class', 'carried as', 'ext key present in the delivered events'], rows);
  const c = (k: string) => rules.inventory[e].filter((x: any) => x.class === k).length;
  blocks[`lostcount-${e}`] = `${c('common')} common, ${c('extension')} extension, ${c('dropped')} dropped`;
}

// ---- resume
const rowsOf = (mode: string) => units.filter((u) => runs[u.id]?.modes[mode]).map((u) => { const m = runs[u.id].modes[mode]; const o = m.byObserved ?? {}; return [u.id, m.runs, m.cuts, `${o['before-commit'] ?? 0} / ${o['mid-txn'] ?? 0} / ${o['after-commit'] ?? 0} / ${o['between'] ?? 0}`, m.conns, Object.values<number>(m.errors ?? {}).reduce((a, b) => a + b, 0), m.slotRetries, m.lost, m.partial, m.duplicate, m.corrupt, m.order, m.rolledBackLeak, m.unfinishedRuns ?? 0]; });
const rhead = ['unit', 'runs', 'injected cuts', 'before-commit / mid-txn / after-commit / between', 'connections', 'reader errors', '`slot is active` retries', 'lost', 'partial', 'duplicate', 'corrupt', 'order', 'rolled-back leak', 'runs not finished'];
blocks['resume-immediate'] = tbl(rhead, rowsOf('immediate'));
blocks['resume-batched3'] = tbl(rhead, rowsOf('batched3'));
const frows: (string | number)[][] = [];
for (const u of units) for (const k of Object.keys(runs[u.id]?.modes ?? {})) if (k.startsWith('fault:')) { const m = runs[u.id].modes[k]; frows.push([u.id, k.slice(6), m.cuts, m.lost, m.partial, m.duplicate, m.corrupt, m.order, m.rolledBackLeak, [m.lost, m.partial, m.duplicate, m.corrupt, m.order, m.rolledBackLeak].some((x) => x > 0) ? 'caught' : 'NOT CAUGHT']); }
blocks['faults'] = tbl(['unit', 'planted fault', 'injected cuts', 'lost', 'partial', 'duplicate', 'corrupt', 'order', 'leak', 'verdict'], frows);
if (verdicts) blocks['resume-verdict'] = tbl(['engine', 'units', 'resume correct (zero lost, zero partial, at least 300 cuts per server)', 'exactly once in order with immediate acknowledgement'], verdicts.resume.map((r: any) => [r.engine, Object.keys(r.units).join(', '), r.correct, r.exactlyOnceInOrder]));
blocks['cutsum'] = engines.map((e) => { const us = units.filter((u) => u.engine === e && runs[u.id]); const n = us.reduce((s, u) => s + (runs[u.id].modes['immediate']?.cuts ?? 0), 0); return `${e} ${n}`; }).join(', ');
if (counts) blocks['lines'] = tbl(['file', 'used by', 'code lines'], counts.rows.map((r: any) => [`\`${r.file}\``, r.who, r.lines])) + `\n\nShared binlog code ${counts.binlogShared} lines, MySQL-only ${counts.mysqlOnly}, MariaDB-only ${counts.mariadbOnly}: ${counts.sharedPercentOfBinlogReaderCode}% of the binlog reader code is shared.`;

// ---- proposed decision (nothing is decided)
if (verdicts) {
  const core = verdicts.core.filter((d: any) => d.decision === 'core').map((d: any) => `\`${d.id}\``).join(', ');
  const exts = verdicts.core.filter((d: any) => d.decision === 'extension');
  const extByEngine = (e: string) => exts.map((d: any) => `\`${d.id}\` (${d.perEngine[e]})`).join(', ');
  const seen = (e: string) => new Set(units.filter((u) => u.engine === e).flatMap((u) => Object.values<string[]>(fields[u.id]?.extKeys ?? {}).flat()));
  const natExt = (e: string) => rules.inventory[e].filter((x: any) => x.class === 'extension' && claimed(x.as).length).flatMap((x: any) => claimed(x.as)).filter((k: string) => seen(e).has(k)).map((k: string) => `\`ext.${k}\``).join(', ');
  const pos = rules.eventShape.positions;
  const res = (e: string) => {
    const r = verdicts.resume.find((x: any) => x.engine === e);
    const us = units.filter((u) => u.engine === e && runs[u.id]);
    const cuts = us.map((u) => runs[u.id].modes['immediate']?.cuts).join(' and ');
    const b = us.map((u) => runs[u.id].modes['batched3']).filter(Boolean);
    const dup = b.reduce((s: number, m: any) => s + m.duplicate, 0); const lost = b.reduce((s: number, m: any) => s + m.lost, 0);
    return `${r.correct ? 'Resume correct' : 'Resume NOT correct'} (${cuts} injected cuts, immediate acknowledgement: ${r.exactlyOnceInOrder ? 'no duplicate, no loss, no partial transaction, order kept' : r.reasons.join('; ') || 'duplicates or disorder'}); acknowledging every third commit: ${dup} duplicate transactions, ${lost} lost, so at-least-once if the position is stored after the data.`;
  };
  const fills = (e: string) => exts.filter((d: any) => d.perEngine[e] === 'verified').map((d: any) => `\`${d.id}\``).join(', ') || '-';
  const cannot = (e: string) => exts.filter((d: any) => d.perEngine[e] !== 'verified').map((d: any) => `\`${d.id}\` (${d.perEngine[e] === 'partial' ? 'some versions' : d.perEngine[e]})`).join(', ') || '-';
  blocks['proposed'] = tbl(['item', 'postgres (pgoutput)', 'mysql (binlog, GTID)', 'mariadb (binlog, GTID)'], [
    ['common core fields (verified on all six servers, rule applied by script)', core, 'same', 'same'],
    ['candidate fields outside the core that this engine fills and the oracle verified (typed extension of this engine)', fills('postgres'), fills('mysql'), fills('mariadb')],
    ['candidate fields outside the core that this engine does not fill correctly (mismatch against the oracle)', cannot('postgres'), cannot('mysql'), cannot('mariadb')],
    ['extension carriers delivered (from the inventory; keys seen in the delivered events)', natExt('postgres'), natExt('mysql'), natExt('mariadb')],
    ['position type', `\`${pos.postgres}\``, `\`${pos.mysql}\``, `\`${pos.mariadb}\``],
    ['what the consumer must keep', 'the commit end LSN, and the slot name (the server keeps its own copy of the acknowledged LSN and holds WAL back to it)', 'the executed GTID set after the last committed transaction (the server keeps nothing for a dump connection)', 'the GTID state after the last committed transaction, per domain (the server keeps nothing for a dump connection)'],
    ['resume guarantee measured', res('postgres'), res('mysql'), res('mariadb')],
    ['generic resume token', 'none: three types, three resume rules, no common ordering', 'same', 'same'],
  ]);
}

// ---- findings
if (verdicts) {
  const coreIds = verdicts.core.filter((d: any) => d.decision === 'core').map((d: any) => d.id);
  blocks['findings'] = [
    `- Core rule applied by \`scripts/apply-rules.ts\`: ${coreIds.length} of ${verdicts.core.length} candidate fields are common core (${coreIds.map((x: string) => '`' + x + '`').join(', ')}); the other ${verdicts.core.length - coreIds.length} are typed extensions.`,
    `- Resume: injected cuts ${blocks['cutsum']}. ${verdicts.resume.map((r: any) => `${r.engine} correct=${r.correct}`).join(', ')}. Planted faults: ${verdicts.plantedFaults.filter((p: any) => p.caught).length} of ${verdicts.plantedFaults.length} runs caught${verdicts.allFaultsCaught ? ', every fault on every engine' : ' (NOT all)'}.`,
  ].join('\n');
}

// ---- write into README.md
const readmePath = path.join(ROOT, 'README.md');
if (existsSync(readmePath)) {
  let t = readFileSync(readmePath, 'utf8');
  for (const [k, v] of Object.entries(blocks)) t = t.replace(new RegExp(`(<!-- BEGIN ${k} -->)[\\s\\S]*?(<!-- END ${k} -->)`), (_m, a, b) => `${a}\n${v}\n${b}`);
  writeFileSync(readmePath, t);
}
console.log(Object.keys(blocks).join(' '));
