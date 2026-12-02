// Status retention of pg_xact_status: when does a committed transaction's status become NULL?
// Method: commit one transaction and keep its xid8; burn about 1.3 million transaction ids (one pg_xact segment is 1,048,576 ids) with pgbench
// running `SELECT pg_current_xact_id()` under synchronous_commit=off; VACUUM FREEZE every database so datfrozenxid moves and old pg_xact segments
// are removed; ask for the old id again. Output: results/retention.json.
//   bun scripts/retention.ts
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, rulesSha256, startUnit, stopUnit, cliSql, sh } from './lib/servers.ts';

const out: any = { rulesSha256: rulesSha256(), servers: {} };
for (const unit of ['pg17', 'pg19']) {
  const r = await startUnit(unit, 'default');
  const status = async (x: string) => (await cliSql(r, `select coalesce(pg_xact_status('${x}'::xid8), 'NULL');`)).trim();
  const ls = async () => (await sh('docker', ['exec', r.name, 'sh', '-c', 'ls $PGDATA/pg_xact | tr "\\n" " "'])).out.trim();
  const xid = (await cliSql(r, "begin; insert into fs17_data values ('ret','x',1); select pg_current_xact_id()::text; commit;")).split('\n').map((s) => s.trim()).find((s) => /^[0-9]+$/.test(s))!;
  const res: any = { xid, statusFresh: await status(xid), pgXactBefore: await ls() };
  await sh('docker', ['exec', '-i', r.name, 'sh', '-c', 'cat > /tmp/xid.sql'], { input: 'SELECT pg_current_xact_id();\n' });
  const t0 = performance.now();
  const bench = await sh('docker', ['exec', '-e', 'PGOPTIONS=-c synchronous_commit=off', r.name, 'pgbench', '-n', '-U', 'postgres', '-d', 'fs17', '-c', '4', '-j', '4', '-t', '330000', '-f', '/tmp/xid.sql'], { timeoutMs: 600000 });
  res.pgbench = { seconds: Math.round((performance.now() - t0) / 1000), tail: bench.out.split('\n').filter((l) => /number of transactions|tps/.test(l)).join(' | ') };
  res.nextXidAfterBurn = (await cliSql(r, 'select pg_current_xact_id()::text;')).trim();
  res.statusAfterBurnBeforeVacuum = await status(xid);
  // pg_xact is only truncated up to the oldest datfrozenxid of every database; template0 refuses connections and vacuumdb skips it, so it is opened for the vacuum and closed again
  await cliSql(r, 'ALTER DATABASE template0 WITH ALLOW_CONNECTIONS true;');
  res.vacuum = (await sh('docker', ['exec', r.name, 'vacuumdb', '-U', 'postgres', '--all', '--freeze'], { timeoutMs: 300000 })).code;
  await cliSql(r, 'ALTER DATABASE template0 WITH ALLOW_CONNECTIONS false;');
  await cliSql(r, 'CHECKPOINT;');
  res.statusAfterVacuumFreeze = await status(xid);
  res.pgXactAfter = await ls();
  res.datfrozenxid = (await cliSql(r, 'select datname || \':\' || datfrozenxid::text from pg_database order by 1;')).trim().split('\n');
  res.freshIdAfterVacuum = (await cliSql(r, 'select pg_current_xact_id()::text;')).trim();
  res.statusOfFreshIdAfterVacuum = await status(res.freshIdAfterVacuum);
  out.servers[unit] = res;
  console.log(unit, JSON.stringify(res));
  await stopUnit(r);
}
writeFileSync(path.join(ROOT, 'results/retention.json'), JSON.stringify(out, null, 1) + '\n');
process.exit(0);
