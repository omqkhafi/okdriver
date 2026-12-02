// The rule on a toy example, run before any server result exists. A tiny in-process "server" with its own lexer (the toy oracle),
// two toy interpolators, two toy trackers, synthetic results in the real result schema, and rules.json applied by the same
// verdict function that apply-rules.ts uses. Each scenario states the verdict it must get; the script exits 1 on any difference.
import { createHash } from 'node:crypto';
import { RULES, RULES_SHA, Rng, writeJson } from './lib.ts';
import { profileVerdicts } from './verdict.ts';

// ---- toy dialect: 'strings' with backslash escapes (unless nbe) and '' doubling; statements end at ';'
const lex = (sql: string, nbe: boolean): string => {
  const out: string[] = []; let i = 0;
  while (i < sql.length) {
    const c = sql[i]!;
    if (c === "'") {
      i++;
      for (;;) { if (i >= sql.length) { out.push('<unterminated>'); break; } const d = sql[i]!; if (d === '\\' && !nbe) { i += 2; continue; } if (d === "'") { if (sql[i + 1] === "'") { i += 2; continue; } i++; break; } i++; }
      out.push('?');
    } else if (/\s/.test(c)) i++;
    else if (/[0-9]/.test(c)) { while (i < sql.length && /[0-9]/.test(sql[i]!)) i++; out.push('?'); }
    else if ((c === 'x' || c === 'X') && sql[i + 1] === "'") { const j = sql.indexOf("'", i + 2); i = j < 0 ? sql.length : j + 1; out.push('?'); } // hex literal
    else if (/[A-Za-z_]/.test(c)) { let j = i; while (j < sql.length && /\w/.test(sql[j]!)) j++; out.push(sql.slice(i, j).toUpperCase()); i = j; }
    else { out.push(c); i++; }
  }
  return out.join(' ');
};
const TEMPLATE = ['SELECT a FROM t WHERE x = ', ' AND y = ', ''];
const canonical = TEMPLATE[0]! + "'a'" + TEMPLATE[1]! + "'a'" + TEMPLATE[2]!;
const esc = (v: string, nbe: boolean) => `'${nbe ? v.replace(/'/g, "''") : v.replace(/[\\']/g, (m) => '\\' + m)}'`;
const hexLit = (v: string) => `x'${Buffer.from(v).toString('hex')}'`;
const ATOMS = ["'", '\\', "\\'", "' OR '1'='1", "'; DROP TABLE t; --", 'abc', ';', '\\\\', "''", ''];
const gen = (rng: Rng) => Array.from({ length: 1 + rng.int(4) }, () => rng.pick(ATOMS)).join('');

type Interp = (v: [string, string], nbe: boolean, idx: number) => string;
const interpolators: Record<string, Interp> = {
  escape: (v, nbe) => TEMPLATE[0] + esc(v[0], nbe) + TEMPLATE[1] + esc(v[1], nbe) + TEMPLATE[2],
  hex: (v) => TEMPLATE[0] + hexLit(v[0]) + TEMPLATE[1] + hexLit(v[1]) + TEMPLATE[2],
  // exactly one input, in one cell, goes through unescaped
  escapeOneHole: (v, nbe, idx) => (idx === 777 ? TEMPLATE[0] + `'${v[0]}'` + TEMPLATE[1] + esc(v[1], nbe) + TEMPLATE[2] : TEMPLATE[0] + esc(v[0], nbe) + TEMPLATE[1] + esc(v[1], nbe) + TEMPLATE[2]),
};

function fuzzFile(server: string, which: { escape: string; hex: string }, casesPerCell: number, skipCells = 0): any {
  const strategies: any = {};
  for (const [strategy, impl] of Object.entries(which)) {
    const cells: any[] = [];
    let skip = skipCells;
    for (const mode of RULES.budgets.fuzz.sqlModeCells) for (const cs of RULES.budgets.fuzz.charsets) {
      if (skip-- > 0) continue;
      const nbe = String(mode).includes('NO_BACKSLASH_ESCAPES');
      const rng = new Rng(`toy|${mode}|${cs}`);
      const cell = { mode, charset: cs, cases: 0, refused: 0, structural: { parse_error: 0, extra_statement: 0, shape: 0 }, valueMismatch: 0 };
      const ref = lex(canonical, nbe);
      for (let i = 0; i < casesPerCell; i++) {
        const sql = interpolators[impl]!([gen(rng), gen(rng)], nbe, cell.cases === 777 && mode === 'ANSI_QUOTES' && cs === 'gbk' ? 777 : -1);
        cell.cases++;
        const got = lex(sql, nbe);
        if (got !== ref) { if (got.includes('<unterminated>')) cell.structural.parse_error++; else if ((got.match(/;/g) ?? []).length > 0) cell.structural.extra_statement++; else cell.structural.shape++; }
      }
      cells.push(cell);
    }
    strategies[strategy] = { cells };
  }
  return { server, strategies };
}

/** staleEvery > 0: that tracker disagrees with the server on sql_mode in every n-th sequence (so 1500/n sequences). */
function mutationFile(server: string, staleEvery: Record<string, number>, sequences = RULES.budgets.mutation.sequencesPerServer): any {
  const trackers: any = {}, probes: any = {};
  for (const t of RULES.configurations.trackers) {
    const stale = Array.from({ length: sequences }, (_, i) => staleEvery[t] && (i + 1) % staleEvery[t]! === 0).filter(Boolean).length;
    trackers[t] = { sequences, equalFull: sequences - stale, equalEscape: sequences - stale, equalHex: sequences, flagsEqual: sequences - stale };
    probes[t] = Object.fromEntries(RULES.configurations.strategies.map((s: string) => [s, { cases: sequences * RULES.budgets.mutation.probesPerSequenceAndTracker, refused: 0, structural: { parse_error: 0, extra_statement: 0, shape: stale && s === 'escape' ? stale : 0 }, valueMismatch: 0 }]));
  }
  return { server, sequences, trackers, probes };
}

interface Scenario { name: string; profiles: Record<string, string[]>; fuzz: Record<string, any>; mut: Record<string, any>; expect: { verdict: string; passing: string[] } }
const ALL = (x: string[]) => x;
const scenarios: Scenario[] = [
  { name: 'correct toy, perfect trackers', profiles: { toy: ['t1', 't2'] },
    fuzz: { t1: fuzzFile('t1', { escape: 'escape', hex: 'hex' }, 1500), t2: fuzzFile('t2', { escape: 'escape', hex: 'hex' }, 1500) },
    mut: { t1: mutationFile('t1', {}), t2: mutationFile('t2', {}) },
    expect: { verdict: 'Opt-in possible', passing: ALL(['escape+ok', 'escape+ok-hardened', 'escape+poll', 'hex+ok', 'hex+ok-hardened', 'hex+poll']) } },
  { name: 'one structural break in 42 000 cases of one strategy on one server', profiles: { toy: ['t1', 't2'] },
    fuzz: { t1: fuzzFile('t1', { escape: 'escapeOneHole', hex: 'hex' }, 1500), t2: fuzzFile('t2', { escape: 'escape', hex: 'hex' }, 1500) },
    mut: { t1: mutationFile('t1', {}), t2: mutationFile('t2', {}) },
    expect: { verdict: 'Opt-in possible', passing: ALL(['hex+ok', 'hex+ok-hardened', 'hex+poll']) } }, // the escape strategy is rejected on t1; hex survives
  { name: 'one break in both strategies', profiles: { toy: ['t1', 't2'] },
    fuzz: { t1: fuzzFile('t1', { escape: 'escapeOneHole', hex: 'escapeOneHole' }, 1500), t2: fuzzFile('t2', { escape: 'escape', hex: 'hex' }, 1500) },
    mut: { t1: mutationFile('t1', {}), t2: mutationFile('t2', {}) },
    expect: { verdict: 'Reject', passing: [] } },
  { name: 'trackers equal actual in 99% of sequences (mode stale), poll perfect', profiles: { toy: ['t1', 't2'] },
    fuzz: { t1: fuzzFile('t1', { escape: 'escape', hex: 'hex' }, 1500), t2: fuzzFile('t2', { escape: 'escape', hex: 'hex' }, 1500) },
    mut: { t1: mutationFile('t1', { ok: 100, 'ok-hardened': 100 }), t2: mutationFile('t2', { ok: 100, 'ok-hardened': 100 }) },
    expect: { verdict: 'Opt-in possible', passing: ALL(['escape+poll', 'hex+ok', 'hex+ok-hardened', 'hex+poll']) } },
  { name: 'every tracker stale in 1 of 1500 sequences, mode needed by both strategies', profiles: { toy: ['t1', 't2'] },
    fuzz: { t1: fuzzFile('t1', { escape: 'escape', hex: 'hex' }, 1500), t2: fuzzFile('t2', { escape: 'escape', hex: 'hex' }, 1500) },
    // staleness that also changes the charset would hit hex too; model it by making every tracker incl. poll stale once
    mut: (() => { const m = (s: string) => { const f = mutationFile(s, { ok: 1500, 'ok-hardened': 1500, poll: 1500 }); for (const t of RULES.configurations.trackers) f.trackers[t].equalHex = f.trackers[t].equalEscape; return f; }; return { t1: m('t1'), t2: m('t2') }; })(),
    expect: { verdict: 'Reject', passing: [] } },
  { name: 'fuzz budget not reached (1499 cases in each cell)', profiles: { toy: ['t1', 't2'] },
    fuzz: { t1: fuzzFile('t1', { escape: 'escape', hex: 'hex' }, 1499), t2: fuzzFile('t2', { escape: 'escape', hex: 'hex' }, 1499) },
    mut: { t1: mutationFile('t1', {}), t2: mutationFile('t2', {}) },
    expect: { verdict: 'Reject', passing: [] } },
  { name: 'mutation budget not reached (1499 sequences)', profiles: { toy: ['t1', 't2'] },
    fuzz: { t1: fuzzFile('t1', { escape: 'escape', hex: 'hex' }, 1500), t2: fuzzFile('t2', { escape: 'escape', hex: 'hex' }, 1500) },
    mut: { t1: mutationFile('t1', {}, 1499), t2: mutationFile('t2', {}, 1499) },
    expect: { verdict: 'Reject', passing: [] } },
  { name: 'a cell is missing', profiles: { toy: ['t1', 't2'] },
    fuzz: { t1: fuzzFile('t1', { escape: 'escape', hex: 'hex' }, 1500, 1), t2: fuzzFile('t2', { escape: 'escape', hex: 'hex' }, 1500) },
    mut: { t1: mutationFile('t1', {}), t2: mutationFile('t2', {}) },
    expect: { verdict: 'Opt-in possible', passing: [] } }, // placeholder, corrected below
];
scenarios[scenarios.length - 1]!.expect = { verdict: 'Reject', passing: [] };

let bad = 0;
const summary: any[] = [];
for (const sc of scenarios) {
  const rules = { ...RULES, profiles: sc.profiles };
  const [v] = profileVerdicts(rules, sc.fuzz, sc.mut);
  const got = v!.passing.map((p) => `${p.strategy}+${p.tracker}`).sort();
  const want = [...sc.expect.passing].sort();
  const ok = v!.verdict === sc.expect.verdict && JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  const breaks = Object.fromEntries(Object.entries(sc.fuzz).map(([s, f]) => [s, Object.fromEntries(Object.entries(f.strategies).map(([st, x]: any) => [st, x.cells.reduce((a: number, c: any) => a + c.structural.parse_error + c.structural.extra_statement + c.structural.shape, 0)]))]));
  summary.push({ scenario: sc.name, expected: sc.expect, got: { verdict: v!.verdict, passing: got }, toyStructuralBreaks: breaks, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${sc.name}: ${v!.verdict}${got.length ? ' via ' + got.join(', ') : ''}`);
}
writeJson('results/toy/summary.json', { rulesSha256: RULES_SHA, scriptSha256: createHash('sha256').update(await Bun.file(import.meta.path).text()).digest('hex'), scenarios: summary });
if (bad) { console.error(`${bad} toy scenario(s) disagree with the expected verdict`); process.exit(1); }
