import { PgConn } from './lib/client.ts';
import { Session } from './lib/driver.ts';
import { shapeSql } from './bound.ts';
import { bringUp } from './poolers.ts';
import { ctl } from './lib/ctl.ts';
const h = await bringUp('supavisor-on');
try {
  await ctl("CREATE TABLE IF NOT EXISTS kv (id int PRIMARY KEY, v text); TRUNCATE kv; INSERT INTO kv SELECT g, 'v-' || g FROM generate_series(1, 2200) g");
  const s = new Session(await PgConn.connect({ host: h.target.host, port: h.target.port, user: h.target.user, password: h.target.password, database: h.target.database, connectTimeoutMs: 15000 }), { scheme: 'N2', fallback: true, maxStmts: Infinity, maxBytes: Infinity }, { n: 0 });
  let bad = 0;
  for (let k = 0; k < 400 && bad < 6; k++) {
    for (let e = 0; e < 6; e++) {
      const id = 1 + ((k * 7 + e) % 400);
      const ex = await s.exec(shapeSql(k, 'std'), [23], [String(id)]);
      const f = ex.final; const row = f.rawRows[0]?.map((c) => (c === null ? null : new TextDecoder().decode(c)));
      const ok = !f.errors.length && f.cols?.[6] === 'k' && row?.[6] === String(k) && row[0] === String(id);
      if (!ok) { bad++; console.log('BAD', k, e, 'first', ex.firstError, 'types', f.types, 'cols', f.cols, 'row', row, 'errors', f.errors, 'name', ex.name, 'parsed', ex.parsed); }
    }
  }
  console.log('done bad', bad);
  s.close();
} finally { await h.down(); }
