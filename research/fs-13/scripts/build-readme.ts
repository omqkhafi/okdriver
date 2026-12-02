// Fills the tables of README.md from the committed result files: every region <!-- table:NAME --> ... <!-- /table:NAME --> is replaced.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tables } from './report.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let text = readFileSync(join(root, 'README.md'), 'utf8');
for (const [name, build] of Object.entries(tables)) {
  const re = new RegExp(`(<!-- table:${name} -->)[\\s\\S]*?(<!-- /table:${name} -->)`);
  if (re.test(text)) text = text.replace(re, (_m, a: string, b: string) => `${a}\n${build()}\n${b}`);
}
writeFileSync(join(root, 'README.md'), text);
console.log('README tables updated');
