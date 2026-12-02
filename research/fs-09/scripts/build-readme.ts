// Replaces every <!-- table:NAME --> block in README.md with the block of the same name in results/tables.md.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tables = fs.readFileSync(path.join(root, 'results/tables.md'), 'utf8');
const block = (name: string) => {
  const m = new RegExp(`<!-- table:${name} -->\\n([\\s\\S]*?)\\n<!-- /table:${name} -->`).exec(tables);
  if (!m) throw new Error(`no table ${name} in results/tables.md`);
  return m[1]!;
};
let readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
let n = 0;
readme = readme.replace(/<!-- table:([\w-]+) -->\n[\s\S]*?\n<!-- \/table:\1 -->/g, (_m, name: string) => { n++; return `<!-- table:${name} -->\n${block(name)}\n<!-- /table:${name} -->`; });
fs.writeFileSync(path.join(root, 'README.md'), readme);
console.log(`replaced ${n} blocks`);
