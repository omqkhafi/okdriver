// README.md = scripts/readme.tmpl.md with every {{table:NAME}} and {{fact:NAME}} replaced from results/tables.json and results/facts.json
// (both written by scripts/report.ts from the committed result files). Usage: bun scripts/report.ts && bun scripts/build-readme.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, readJson } from './lib.ts';

const tables = readJson('results/tables.json'), facts = readJson('results/facts.json');
let n = 0;
const out = readFileSync(join(ROOT, 'scripts/readme.tmpl.md'), 'utf8').replace(/\{\{(table|fact):([\w.]+)\}\}/g, (_m, kind: string, name: string) => {
  const v = kind === 'table' ? tables[name] : facts[name];
  if (v === undefined) throw new Error(`no ${kind} named ${name}`);
  n++;
  return String(v);
});
writeFileSync(join(ROOT, 'README.md'), out);
console.log(`wrote README.md (${n} substitutions, ${out.length} bytes)`);
