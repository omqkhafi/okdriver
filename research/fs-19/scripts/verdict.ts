// Applies rules.json to every results/<target>.<cell>[.<variant>].json and writes results/verdict.md.
//   bun scripts/verdict.ts
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { RESULTS, ROOT } from './lib/paths.ts';
import { judge, score, type TargetRows, type Row } from './lib/judge.ts';
import { checkFreeze } from './freeze.ts';

const freeze = checkFreeze();
const P = JSON.parse(readFileSync(ROOT + 'protocol.json', 'utf8'));
type File = { target: string; cell: string; serverVersion: string; startedAt: string; finishedAt: string; rulesSha256: string; protocolSha256: string; rows: any[] };
const files: File[] = readdirSync(RESULTS).filter((f) => /^[a-z].*\.[a-z]+(\.F\d)?\.json$/.test(f)).map((f) => JSON.parse(readFileSync(RESULTS + f, 'utf8')));
for (const f of files) {
  if (f.rulesSha256 !== freeze.rulesSha256 || f.protocolSha256 !== freeze.protocolSha256) throw new Error(`${f.target} ${f.cell}: not run under the frozen rule`);
  if (!(Date.parse(f.startedAt) >= Date.parse(freeze.frozenAt))) throw new Error(`${f.target} ${f.cell}: started before the freeze`);
}
const targets: TargetRows[] = (P.targets as string[]).map((t) => ({ target: t, rows: files.filter((f) => f.target === t).flatMap((f) => f.rows as Row[]) })).filter((t) => t.rows.length);
const v = judge(targets, P.requiredTargets);

const out: string[] = ['# FS-19 verdict', '', `Rule frozen at ${freeze.frozenAt} (rules ${freeze.rulesSha256.slice(0, 12)}, protocol ${freeze.protocolSha256.slice(0, 12)}).`, '',
  `**Outcome (${v.outcome})**${v.variant ? `, variant ${v.variant}` : ''}.`, '', '## Late hits in the deciding cells', '',
  'Late hits / cancels sent (fence-absorbed 57014 in brackets). F0 is the baseline.', '',
  '| target | server | F0 | F1 | F2 | F3 |', '| --- | --- | --- | --- | --- | --- |'];
for (const t of targets) {
  const cells = ['F0', 'F1', 'F2', 'F3'].map((x) => { const s = score(t, x); return `${s.late} / ${s.sent}${s.absorbed ? ` [${s.absorbed}]` : ''}${s.missing.filter((m) => !(x === 'F0' && m === 'freeze')).length ? ' (incomplete)' : ''}`; });
  out.push(`| ${t.target} | ${files.find((f) => f.target === t.target)!.serverVersion} | ${cells.join(' | ')} |`);
}
const table = (title: string, cell: string, cols: [string, (r: any) => unknown][]) => {
  out.push('', `## ${title}`, '', `| target | ${cols.map((c) => c[0]).join(' | ')} |`, `| --- |${cols.map(() => ' --- |').join('')}`);
  for (const t of targets) for (const r of t.rows.filter((r) => r.cell === cell) as any[]) out.push(`| ${t.target} | ${cols.map((c) => c[1](r) ?? '').join(' | ')} |`);
};
const ms = (p: any) => (p ? `${p.p50} / ${p.p99}` : '');
const base: [string, (r: any) => unknown][] = [['sent', (r) => r.sent], ['on target', (r) => r.onTarget], ['late', (r) => r.late], ['absorbed', (r) => r.absorbed], ['no effect', (r) => r.noEffect], ['conn lost', (r) => r.connLost], ['not closed', (r) => r.cancelNotClosed]];
table('Reach: cancel 100 ms into pg_sleep(0.5)', 'reach', [...base, ['cancel to 57014 ms p50/p99', (r) => ms(r.cancelToErrorMs)]]);
table('Sweep', 'sweep', [['variant', (r) => r.variant], ['cancel delay ms', (r) => r.cancelDelayMs], ['statement ms', (r) => r.durationMs], ...base, ['added ms p50/p99', (r) => ms(r.addedMs)]]);
table('Another client on the same pooled backend (pool size 1)', 'cross', [['variant', (r) => r.variant], ['cancel delay ms', (r) => r.cancelDelayMs], ...base, ['other client statements', (r) => r.otherStatements], ['other client hit', (r) => r.otherClientHits]]);
table('POST HOC (outside the frozen rule): another client with 2 ms statements, canceled statement 10 ms', 'crossshort', [['variant', (r) => r.variant], ['cancel delay ms', (r) => r.cancelDelayMs], ...base, ['other client statements', (r) => r.otherStatements], ['other client hit', (r) => r.otherClientHits]]);
table('Inside a transaction (BEGIN + insert in one flight)', 'tx', [['shape', (r) => r.shape], ['variant', (r) => r.variant], ['cancel delay ms', (r) => r.cancelDelayMs], ['statement ms', (r) => r.durationMs], ...base, ['rows persisted after ROLLBACK', (r) => r.rowsPersisted], ['ReadyForQuery status: target>fence>next>sentinel>ROLLBACK', (r) => Object.entries(r.statuses).map(([k, n]) => `${k} x${n}`).join('; ')]]);
table('Boundary: next statement already dispatched (pipelined)', 'pipeline', [['cancel delay ms', (r) => r.cancelDelayMs], ['statement ms', (r) => r.durationMs], ...base]);
table('Frozen backend (direct)', 'freeze', [['case', (r) => r.sub], ['variant', (r) => r.variant], ...base]);
table('Cost over a 20 ms round trip', 'cost', [['cancel', (r) => r.point], ['variant', (r) => r.variant], ['sent', (r) => r.sent], ['on target', (r) => r.onTarget], ['late', (r) => r.late], ['target answer to next dispatch ms p50/p99', (r) => ms(r.addedMs)], ['cancel socket open ms p50/p99', (r) => ms(r.cancelMs)]]);
out.push('', '## Steps', '', '| target | cell | variants | started | finished |', '| --- | --- | --- | --- | --- |', ...files.map((f) => `| ${f.target} | ${f.cell} | ${[...new Set(f.rows.map((r) => r.variant).filter(Boolean))].join(' ') || '-'} | ${f.startedAt} | ${f.finishedAt} |`));
writeFileSync(RESULTS + 'verdict.md', out.join('\n') + '\n');
console.log(JSON.stringify(v));
