// Which non-string results follow character_set_results = utf16: stored columns against computed expressions, in
// both protocols. "utf16" means the value bytes start with a NUL.
import fs from 'node:fs';
import type { Rows } from '../wire/shared/result.ts';
import { root, SERVERS } from './lib/env.ts';

const queries: Record<string, string> = {
  'INT column': 'SELECT c FROM fs09b.t_int WHERE id = 1',
  'DECIMAL column': 'SELECT c FROM fs09b.t_decimal WHERE id = 2',
  'COUNT(*)': 'SELECT COUNT(*) FROM fs09b.t_int',
  'INT + 1': 'SELECT c + 1 FROM fs09b.t_int WHERE id = 1',
  'CAST to DECIMAL': 'SELECT CAST(c AS DECIMAL(12,0)) FROM fs09b.t_int WHERE id = 1',
  'DECIMAL / 7': 'SELECT CAST(1 AS DECIMAL(10,2)) / 7',
};
const out: Record<string, Record<string, { text: string; binary: string }>> = {};
for (const s of SERVERS) {
  const c = await root(s);
  await c.query("SET character_set_results = 'utf16'");
  c.rawRows = true;
  out[s.id] = {};
  for (const [name, sql] of Object.entries(queries)) {
    const t = ((await c.query(sql)) as Rows).rows[0]![0] as Buffer;
    const b = ((await (await c.prepare(sql)).execute([])) as Rows).rows[0]![0] as Buffer;
    // text row: length byte then value; binary row: header, one-byte NULL bitmap, then the value
    const kind = (v: Buffer) => (v.includes(Buffer.from([0, 0x30])) || v.includes(Buffer.from([0, 0x31])) || v.includes(Buffer.from([0, 0x2d])) ? 'utf16' : 'unchanged');
    out[s.id]![name] = { text: kind(t), binary: name.startsWith('INT') || name === 'COUNT(*)' ? 'fixed-width integer' : kind(b.subarray(2)) };
  }
  await c.close();
}
fs.writeFileSync(new URL('../results/expr.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify(out));
process.exit(0);
