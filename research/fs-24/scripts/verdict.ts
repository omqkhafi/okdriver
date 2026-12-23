// Applies rules.json to every results/<target>.<cell>[.<variant>].json and writes results/verdict.md.
//   bun scripts/verdict.ts       Adapted from research/fs-19/scripts/verdict.ts.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { RESULTS, ROOT } from './lib/paths.ts';
import { judge, score, status, reaches, type TargetRows, type Row } from './lib/judge.ts';
import { checkFreeze } from './freeze.ts';

const freeze = checkFreeze();
const P = JSON.parse(readFileSync(ROOT + 'protocol.json', 'utf8'));
type File = { target: string; cell: string; serverVersion: string; proxy: string | null; startedAt: string; finishedAt: string; rulesSha256: string; protocolSha256: string; rows: any[] };
const files: File[] = readdirSync(RESULTS).filter((f) => /^(direct|proxysql|maxscale|maxshared)-.*\.json$/.test(f)).sort().map((f) => JSON.parse(readFileSync(RESULTS + f, 'utf8')));
for (const f of files) {
  if (f.rulesSha256 !== freeze.rulesSha256 || f.protocolSha256 !== freeze.protocolSha256) throw new Error(`${f.target} ${f.cell}: not run under the frozen rule`);
  if (!(Date.parse(f.startedAt) >= Date.parse(freeze.frozenAt))) throw new Error(`${f.target} ${f.cell}: started before the freeze`);
}
const targets: TargetRows[] = (P.targets as string[]).map((t) => ({ target: t, rows: files.filter((f) => f.target === t).flatMap((f) => f.rows as Row[]) })).filter((t) => t.rows.length);
const v = judge(targets, P.requiredTargets);
const VS = ['F0', 'F1', 'F2', 'F3', 'F4', 'F5'];
const rowsOf = (t: TargetRows, cell: string) => t.rows.filter((r) => r.cell === cell) as any[];
const sum = (rs: any[], k: string) => rs.reduce((a, r) => a + (r[k] ?? 0), 0);

const out: string[] = ['# FS-24 verdict', '', `Rule frozen at ${freeze.frozenAt} (rules ${freeze.rulesSha256.slice(0, 12)}, protocol ${freeze.protocolSha256.slice(0, 12)}).`, '',
  `**Outcome (${v.outcome})**${v.variant ? `, common fence on the other targets ${v.variant}` : ''}${v.noSafeCancel.length ? `. No safe server cancel: ${v.noSafeCancel.join(', ')}` : ''}.`];
const table = (title: string, head: string[], rows: unknown[][]) => {
  out.push('', `## ${title}`, '', `| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.join(' | ')} |`));
};

table('Deciding cells: late hits / kills sent (own later statement plus other client)', ['target', ...VS],
  targets.map((t) => [t.target + (reaches(t) ? '' : ' (KILL never reaches)'), ...VS.map((x) => { const s = score(t, x); return s.sent ? `${s.late} / ${s.sent}${status(t, x) === 'fails' ? ' ✗' : ''}` : '-'; })]));

table('Sweep by cancel delay: late / sent', ['target', 'variant', '0 ms (natural)', '5 ms', '20 ms', 'on target, natural'],
  targets.flatMap((t) => VS.flatMap((x) => {
    const rs = rowsOf(t, 'sweep').filter((r) => r.variant === x);
    if (!rs.length) return [];
    const at = (d: number) => rs.filter((r) => r.cancelDelayMs === d);
    return [[t.target, x, ...[0, 5, 20].map((d) => `${sum(at(d), 'late')} / ${sum(at(d), 'sent')}`), sum(at(0), 'onTarget')]];
  })));

table('Another client on the same proxy: its statements interrupted / its statements (A kills sent)', ['target', 'variant', '0 ms', '5 ms', '20 ms', 'server threads of the two clients'],
  targets.flatMap((t) => VS.flatMap((x) => {
    const rs = rowsOf(t, 'cross').filter((r) => r.variant === x);
    if (!rs.length) return [];
    return [[t.target, x, ...[0, 5, 20].map((d) => { const r = rs.find((q) => q.cancelDelayMs === d); return r ? `${r.otherClientHits} / ${r.otherStatements} (${r.sent})` : '-'; }), [...new Set(rs.map((r) => r.serverThreadsOfBothClients))].join(' ')]];
  })));

table('Pipelined: the statement behind the target interrupted / kills sent', ['target', 'variant', '0 ms', '5 ms', '20 ms'],
  targets.flatMap((t) => VS.flatMap((x) => {
    const rs = rowsOf(t, 'pipeline').filter((r) => r.variant === x);
    if (!rs.length) return [];
    return [[t.target, x, ...[0, 5, 20].map((d) => { const at = rs.filter((r) => r.cancelDelayMs === d); return `${sum(at, 'late')} / ${sum(at, 'sent')}`; })]];
  })));

table('Reach: kill 100 ms into a 300 ms statement', ['target', 'variant', 'interrupted / sent', 'what the statement and the KILL answered', 'KILL seen at the hop', 'to interrupt ms p50/max'],
  targets.flatMap((t) => rowsOf(t, 'reach').map((r) => [t.target, r.variant, `${r.onTarget} / ${r.sent}`, Object.entries(r.answers).map(([k, n]) => `${k} x${n}`).join('; '), r.killsAtHop, r.cancelToErrorMs ? `${r.cancelToErrorMs.p50} / ${r.cancelToErrorMs.max}` : ''])));

table('Idle: KILL answered, then the next command', ['target', 'late / sent, all kinds and F1 and F2', 'kinds', 'other errors'],
  targets.flatMap((t) => { const rs = rowsOf(t, 'idle'); return rs.length ? [[t.target, `${sum(rs, 'late')} / ${sum(rs, 'sent')}`, [...new Set(rs.map((r) => r.kind))].join(', '), sum(rs, 'otherErrors')]] : []; }));

table('How long the KILL took to answer, natural timing (sweep, per statement duration)', ['target', 'variant', 'p50 ms', 'worst p99 ms', 'max ms'],
  targets.flatMap((t) => VS.flatMap((x) => {
    const rs = rowsOf(t, 'sweep').filter((r) => r.variant === x && r.cancelDelayMs === 0 && r.cancelMs);
    if (!rs.length) return [];
    return [[t.target, x, rs.map((r) => r.cancelMs.p50).join(', '), Math.max(...rs.map((r) => r.cancelMs.p99)), Math.max(...rs.map((r) => r.cancelMs.max))]];
  })));

table('Lost connections and unanswered KILLs', ['target', 'connections lost', 'KILL not answered with OK'],
  targets.map((t) => [t.target, sum(t.rows.filter((r: any) => r.cell !== 'behaviour') as any[], 'connLost'), sum(t.rows as any[], 'cancelNotClosed')]));

table('Behind a proxy: the two ids', ['target', 'CONNECTION_ID() equals greeting id', 'KILL QUERY <CONNECTION_ID()>'],
  targets.flatMap((t) => rowsOf(t, 'ids').map((r) => [t.target, `${r.connectionIdEqualsGreetingId} / ${r.sessions}`, Object.entries(r.killByConnectionId).map(([k, n]) => `${k} x${n}`).join('; ')])));

table('Behaviour (direct)', ['target', 'case', 'KILL', 'statement', 'next'],
  targets.flatMap((t) => rowsOf(t, 'behaviour').map((r) => [t.target, r.name, r.kill ?? '', r.statement ?? '', r.next ?? ''])));

table('Steps', ['target', 'cell', 'variants', 'server', 'started', 'finished'],
  files.map((f) => [f.target, f.cell, [...new Set(f.rows.map((r) => r.variant).filter(Boolean))].join(' ') || '-', f.serverVersion, f.startedAt.slice(11, 19), f.finishedAt.slice(11, 19)]));
writeFileSync(RESULTS + 'verdict.md', out.join('\n') + '\n');
console.log(JSON.stringify(v));
