// Applies rules.json to results/correctness.json and results/bench.*.json; writes results/verdict.json and results/tables.md.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { median, nullGap } from './lib/stats.ts';
import { CASES } from './lib/corpus.ts';

const res = (f: string) => new URL(`../results/${f}`, import.meta.url);
const rulesText = fs.readFileSync(new URL('../rules.json', import.meta.url));
if (createHash('sha256').update(rulesText).digest('hex') !== fs.readFileSync(res('rules.sha256'), 'utf8').split(/\s+/)[0]) throw new Error('rules.json differs from the frozen hash');
const corr = JSON.parse(fs.readFileSync(res('correctness.json'), 'utf8')) as { counts: Record<string, number>; servers: Record<string, unknown> };
const RUNTIMES = ['node24', 'bun', 'workerd'] as const;
const load = (p: string, rt: string) => JSON.parse(fs.readFileSync(res(`bench.${p}.${rt}.json`), 'utf8')) as Bench;
interface Impl { name: string; wrong: number; A: number[]; B: number[] }
interface Bench { version: string; cells: Record<string, { impls: Impl[] }> }
const bench = Object.fromEntries(RUNTIMES.map((rt) => [rt, { main: load('main', rt), repeat: load('repeat', rt) }]));

// ---- speed (FS-09's comparison)
function cmp(x: Impl, y: Impl) {
  const mx = median(x.A), my = median(y.A);
  const floor = Math.max(0.05, 2 * Math.max(nullGap(x.A, x.B), nullGap(y.A, y.B)));
  const gain = 1 - mx / my;
  return { x: mx, y: my, gain, floor, xWins: gain >= 0.1 - 1e-9 && gain > floor, yWins: 1 - my / mx >= 0.1 - 1e-9 && 1 - my / mx > floor };
}
const side = (c: ReturnType<typeof cmp>) => (c.xWins ? 'B' : c.yWins ? 'T' : '~');
function pair(rt: string, cell: string, backend: string) {
  const [m, r] = (['main', 'repeat'] as const).map((p) => {
    const impls = bench[rt]![p].cells[cell]!.impls;
    return { b: impls.find((i) => i.name === `${backend}-binary`)!, t: impls.find((i) => i.name === `${backend}-text`)! };
  }) as [{ b: Impl; t: Impl }, { b: Impl; t: Impl }];
  const c1 = cmp(m.b, m.t), c2 = cmp(r.b, r.t);
  const equal = !m.b.wrong && !m.t.wrong && !r.b.wrong && !r.t.wrong;
  const a = side(c1), b = side(c2);
  const verdict = a === b ? a : a === '~' || b === '~' ? '?' : '!';
  return { verdict, equal, main: c1, repeat: c2 };
}
const cellIds = Object.keys(bench['bun']!.main.cells);
const speed: Record<string, { stands: boolean; per: Record<string, string>; ns: Record<string, string> }> = {};
for (const cell of cellIds) {
  const per: Record<string, string> = {}, ns: Record<string, string> = {};
  let stands = true;
  for (const rt of RUNTIMES) {
    const ps = ['interp', 'jit'].map((b) => pair(rt, cell, b));
    per[rt] = ps.map((p) => `${p.verdict}${p.equal ? '' : '*'} ${(p.main.gain * 100).toFixed(0)}/${(p.repeat.gain * 100).toFixed(0)}`).join(' · ');
    ns[rt] = ps.map((p) => `${p.main.y.toFixed(0)}/${p.main.x.toFixed(0)}`).join(' · ');
    if (!ps.every((p) => p.verdict === 'B' && p.equal)) stands = false;
  }
  speed[cell] = { stands, per, ns };
}

// ---- correctness
type Fail = Map<string, Set<string>>;
const fails: Fail = new Map(); // engine|case|format -> failing (server, path, mechanism, profile, outcome)
const why = new Map<string, Map<string, number>>(); // engine|case|format -> "outcome profile" -> count
for (const [k, v] of Object.entries(corr.counts)) {
  const [srv, path, mech, profile, cs, dec, outcome] = k.split('|') as [string, string, string, string, string, string, string];
  if (cs === '_backend' || outcome === 'ok' || dec === 'text-lax') continue;
  const key = `${srv.startsWith('my') ? 'mysql' : 'mariadb'}|${cs}|${dec}`;
  if (!fails.has(key)) fails.set(key, new Set());
  fails.get(key)!.add(`${srv}|${path}|${mech}|${profile}|${outcome}`);
  if (!why.has(key)) why.set(key, new Map());
  const w = why.get(key)!;
  w.set(`${outcome} ${profile}`, (w.get(`${outcome} ${profile}`) ?? 0) + v);
}
/** Which timed cells stand for a type; null = the value bytes are identical in both formats. */
const CELLS_OF: Record<string, string[] | null> = {
  tinyint: ['tinyint'], tinyint_u: ['tinyint'], smallint: ['smallint'], smallint_u: ['smallint'], mediumint: ['mediumint'], mediumint_u: ['mediumint'], int: ['int'], int_u: ['int_u'],
  bigint: ['bigint'], bigint_u: ['bigint_u'], float: ['float'], double: ['double'], year: ['year'],
  date: ['date:string', 'date:parts'], datetime0: ['datetime0:string', 'datetime0:parts'], datetime3: ['datetime6:string', 'datetime6:parts'], datetime6: ['datetime6:string', 'datetime6:parts'],
  timestamp0: ['timestamp6:string', 'timestamp6:parts'], timestamp6: ['timestamp6:string', 'timestamp6:parts'], time0: ['time6:string', 'time6:parts'], time6: ['time6:string', 'time6:parts'],
};
interface Choice { format: 'binary' | 'text'; rule: string; textFails: boolean; binaryFails: boolean }
const choose = (engine: string, cs: string): Choice => {
  const t = fails.get(`${engine}|${cs}|text`) ?? new Set<string>(), b = fails.get(`${engine}|${cs}|binary`) ?? new Set<string>();
  const cells = CELLS_OF[cs] ?? null;
  const onSpeed = cells !== null && cells.every((c) => speed[c]!.stands);
  const bySpeed = (rule: string): Choice => ({ format: onSpeed ? 'binary' : 'text', rule: `${rule}${cells === null ? ' (same bytes)' : ''}`, textFails: t.size > 0, binaryFails: b.size > 0 });
  if (t.size && !b.size) return { format: 'binary', rule: 'C1', textFails: true, binaryFails: false };
  if (!t.size && !b.size) return bySpeed('C2');
  const subset = [...b].every((x) => t.has(x)) && b.size < t.size;
  if (subset) return { format: 'binary', rule: 'C3 subset', textFails: true, binaryFails: true };
  if ([...t].every((x) => b.has(x)) && t.size === b.size) return bySpeed('C3 equal');
  return { format: 'text', rule: 'C3 differ (not chosen)', textFails: true, binaryFails: true };
};
const table: Record<string, Record<string, Choice>> = {};
for (const c of CASES) table[c.id] = Object.fromEntries((c.only === 'mariadb' ? ['mariadb'] : ['mysql', 'mariadb']).map((e) => [e, choose(e, c.id)]));
const control = speed['varchar']!;

// ---- tables
let md = '# FS-09b tables (generated by scripts/rule.ts)\n\n## Proposed format per type\n\n| type | MySQL | rule | MariaDB | rule |\n| --- | --- | --- | --- | --- |\n';
for (const [id, v] of Object.entries(table)) md += `| ${id} | ${v['mysql']?.format ?? 'n/a'} | ${v['mysql']?.rule ?? ''} | ${v['mariadb']!.format} | ${v['mariadb']!.rule} |\n`;
md += '\n## Where a format fails (strict decoder): outcome and profile\n\nCounts are values, over servers, paths and mechanisms of the engine.\n\n| engine | type | format | failures |\n| --- | --- | --- | --- |\n';
for (const key of [...why.keys()].sort()) {
  const [e, cs, f] = key.split('|');
  const by = new Map<string, string[]>();
  for (const [k, n] of why.get(key)!) { const [o, p] = k.split(' ') as [string, string]; by.set(o, [...(by.get(o) ?? []), p === undefined ? String(n) : p]); }
  const all18 = (ps: string[]) => (ps.length >= 17 ? `every profile (${ps.length})` : ps.sort().join(', '));
  md += `| ${e} | ${cs} | ${f} | ${[...by].map(([o, ps]) => `${o}: ${all18(ps)}`).join('; ')} |\n`;
}
md += '\n## Lax text parser: wrong or unparsed values (all servers, paths, mechanisms, profiles)\n\n| type | wrong | parse failures |\n| --- | --- | --- |\n';
const lax = new Map<string, Record<string, number>>();
for (const [k, v] of Object.entries(corr.counts)) {
  const p = k.split('|');
  if (p[5] !== 'text-lax') continue;
  if (p[4] === '*') continue;
  const m = lax.get(p[4]!) ?? {};
  m[p[6]!] = (m[p[6]!] ?? 0) + v;
  lax.set(p[4]!, m);
}
for (const [cs, m] of [...lax].sort()) md += `| ${cs} | ${m['wrong'] ?? 0} | ${m['parse_failure'] ?? 0} |\n`;
const sum = (dec: string, o: string) => Object.entries(corr.counts).reduce((a, [k, v]) => { const p = k.split('|'); return p[5] === dec && p[6] === o && p[4] !== '_backend' ? a + v : a; }, 0);
md += `\n## Totals per decoder\n\n| decoder | ok | wrong | refused | parse failure | server error |\n| --- | --- | --- | --- | --- | --- |\n`;
for (const d of ['text', 'binary', 'text-lax']) md += `| ${d} | ${['ok', 'wrong', 'refused', 'parse_failure', 'server_error'].map((o) => sum(d, o)).join(' | ')} |\n`;
md += `\n## ns per row, text / binary (main pass; interp · jit)\n\n| cell | ${RUNTIMES.join(' | ')} | binary stands |\n| --- | --- | --- | --- | --- |\n`;
for (const c of cellIds) md += `| ${c} | ${RUNTIMES.map((r) => speed[c]!.ns[r]).join(' | ')} | ${speed[c]!.stands ? 'yes' : 'no'} |\n`;
md += `\n## Verdict per cell: B binary stands, T text stands, ~ no significant difference, ? one pass only, ! opposite; * a candidate did not equal the server; then the gain of binary in percent, main/repeat (interp · jit)\n\n| cell | ${RUNTIMES.join(' | ')} |\n| --- | --- | --- | --- |\n`;
for (const c of cellIds) md += `| ${c} | ${RUNTIMES.map((r) => speed[c]!.per[r]).join(' | ')} |\n`;
const gaps = RUNTIMES.map((rt) => { const g = (['main', 'repeat'] as const).flatMap((p) => Object.values(bench[rt]![p].cells).flatMap((c) => c.impls.map((i) => nullGap(i.A, i.B)))).sort((a, b) => a - b); return `${rt}: median ${(g[g.length >> 1]! * 100).toFixed(1)} %, p95 ${(g[Math.floor(g.length * 0.95)]! * 100).toFixed(1)} %, max ${(g.at(-1)! * 100).toFixed(1)} %`; });
md += `\n## Null gaps (noise)\n\n${gaps.map((g) => `- ${g}`).join('\n')}\n`;
const versions = Object.fromEntries(RUNTIMES.map((rt) => [rt, bench[rt]!.main.version]));
fs.writeFileSync(res('tables.md'), md);
fs.writeFileSync(res('verdict.json'), JSON.stringify({ rulesSha: fs.readFileSync(res('rules.sha256'), 'utf8').split(/\s+/)[0], versions, control: { stands: control.stands, per: control.per }, speed: Object.fromEntries(Object.entries(speed).map(([k, v]) => [k, v.stands])), types: table }, null, 1) + '\n');
console.log(md);
