// The node:sqlite oracle: one JSON statement per line in, one canonical result per line out.
import { DatabaseSync } from 'node:sqlite';
import { createInterface } from 'node:readline';

const f8 = (n) => { const b = Buffer.alloc(8); if (Number.isNaN(n)) return 'f8:7ff8000000000000'; b.writeDoubleBE(n); return 'f8:' + b.toString('hex'); };
const cell = (v) => v === null ? null : typeof v === 'bigint' ? 'i:' + v : typeof v === 'number' ? f8(v)
  : typeof v === 'string' ? 't:' + Buffer.from(v, 'utf8').toString('hex') : 'b:' + Buffer.from(v).toString('hex');

for await (const line of createInterface({ input: process.stdin })) {
  const s = JSON.parse(line);
  const db = new DatabaseSync(':memory:');
  let out;
  try {
    for (const q of s.setup ?? []) db.exec(q);
    const st = db.prepare(s.sql);
    st.setReadBigInts(true);
    if (s.kind === 'write') out = { kind: 'done', affected: Number(st.run().changes) };
    else {
      st.setReturnArrays(true);
      out = { kind: 'rows', columns: st.columns().map((c) => ({ name: c.name, type: '' })), rows: st.all().map((r) => r.map(cell)) };
    }
  } catch (e) {
    out = typeof e.errcode === 'number' ? { kind: 'error', code: String(e.errcode & 0xff) } : { harnessError: String(e) };
  }
  db.close();
  process.stdout.write(JSON.stringify(out) + '\n');
}
