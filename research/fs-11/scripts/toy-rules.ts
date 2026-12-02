// The rule on synthetic results with a known answer, run before any real result is read. Writes results/toy-rules.md; exits 1 on any disagreement.
// Usage: bun scripts/toy-rules.ts
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { allFaultsCaught, decideFaults, decideFields, decideResume, type Engine, type FieldRes, type FieldsFile, type ModeRes, type RunsFile, type UnitRef } from '../lib/evaluate.ts';

const units: UnitRef[] = [{ id: 'p1', engine: 'postgres' }, { id: 'p2', engine: 'postgres' }, { id: 'm1', engine: 'mysql' }, { id: 'm2', engine: 'mysql' }, { id: 'b1', engine: 'mariadb' }, { id: 'b2', engine: 'mariadb' }];
const ok: FieldRes = { checked: 100, mismatch: 0, shown: true };
const mk = (override: Record<string, FieldRes> = {}): Record<string, FieldsFile> => Object.fromEntries(units.map((u) => [u.id, { unit: u.id, engine: u.engine, fields: { f: override[u.id] ?? ok } }]));
const rows: { name: string; expect: string; got: string }[] = [];
const check = (name: string, expect: string, got: string) => rows.push({ name, expect, got });
const field = (files: Record<string, FieldsFile>) => decideFields(['f'], units, files)[0]!.decision;

check('every unit verified', 'core', field(mk()));
check('one mismatch on one version of one engine', 'extension', field(mk({ m2: { checked: 100, mismatch: 1, shown: true } })));
check('the oracle does not show the field on one engine', 'extension', field(mk({ b1: { ...ok, shown: false }, b2: { ...ok, shown: false } })));
check('nothing checked on one unit', 'extension', field(mk({ p1: { checked: 0, mismatch: 0, shown: true } })));
check('mismatch on all units of one engine', 'extension', field(mk({ p1: { checked: 5, mismatch: 5, shown: true }, p2: { checked: 5, mismatch: 5, shown: true } })));
const missing = mk(); delete (missing as any)['b2'];
check('a unit has no result file', 'extension', field(missing as any));

const mode = (o: Partial<ModeRes> = {}): ModeRes => ({ policy: 'immediate', fault: null, cuts: 320, lost: 0, duplicate: 0, partial: 0, corrupt: 0, order: 0, rolledBackLeak: 0, ...o });
const runs = (per: Partial<Record<string, Partial<ModeRes>>> = {}): Record<string, RunsFile> => Object.fromEntries(units.map((u) => [u.id, { unit: u.id, engine: u.engine, modes: { immediate: mode(per[u.id]) } }]));
const res = (files: Record<string, RunsFile>, e: Engine) => { const d = decideResume(300, units, files).find((x) => x.engine === e)!; return `${d.correct}/${d.exactlyOnceInOrder}`; };
check('perfect resume, 320 cuts', 'true/true', res(runs(), 'postgres'));
check('299 cuts', 'false/false', res(runs({ p1: { cuts: 299 } }), 'postgres'));
check('one lost transaction', 'false/false', res(runs({ m1: { lost: 1 } }), 'mysql'));
check('one partial transaction', 'false/false', res(runs({ b2: { partial: 1 } }), 'mariadb'));
check('duplicates only: correct, not exactly once', 'true/false', res(runs({ p2: { duplicate: 4 } }), 'postgres'));
check('a bad engine does not spoil another', 'true/true', res(runs({ m1: { lost: 1 } }), 'postgres'));

const withFault = (c: Partial<ModeRes>): Record<string, RunsFile> => { const r = runs(); for (const u of ['p2', 'm2', 'b2']) for (const f of ['a', 'b']) r[u]!.modes[`fault:${f}`] = mode(f === 'b' ? c : { lost: 3 }); return r; };
check('a planted fault with all-zero checks is not caught', 'false', String(allFaultsCaught(['a', 'b'], decideFaults(['a', 'b'], units, withFault({})))));
check('planted faults caught through duplicates alone', 'true', String(allFaultsCaught(['a', 'b'], decideFaults(['a', 'b'], units, withFault({ duplicate: 2 })))));
check('a fault not run on one engine is not caught', 'false', String(allFaultsCaught(['a', 'b'], decideFaults(['a', 'b'], units.filter((u) => u.engine !== 'mariadb'), withFault({ partial: 1 })))));

const md = ['# Toy test of the rules', '', 'Synthetic result sets with a known answer, decided by the same functions that decide the real results (`lib/evaluate.ts`).', '', '| case | expected | got | agree |', '| --- | --- | --- | --- |', ...rows.map((r) => `| ${r.name} | ${r.expect} | ${r.got} | ${r.expect === r.got} |`), ''];
writeFileSync(path.join(import.meta.dir, '..', 'results', 'toy-rules.md'), md.join('\n'));
console.log(md.join('\n'));
if (rows.some((r) => r.expect !== r.got)) process.exit(1);
