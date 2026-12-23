// What the caller sees (direct): error codes per statement shape, transaction state, reuse, KILL's own errors, and
// what the server-side statement timeouts cover.
import { connect, type Connection } from '../wire/connect.ts';
import { STATUS } from '../wire/shared/constants.ts';
import { comQuery, withTimeout } from './lib/kill.ts';
import type { Up } from './targets.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function seen(c: Connection): Promise<string> {
  try {
    const r = (await withTimeout(c.receive(), 15000))[0]!;
    if (r.kind === 'err') return `error ${r.errno} ${r.sqlState} "${r.message}"`;
    if (r.kind === 'rows') return `ok, ${r.rows.length} row(s)${r.rows.length === 1 ? `: ${r.rows[0]!.map(String).join(',')}` : ''}`;
    return `ok, ${r.kind === 'ok' ? r.affectedRows : 0} affected`;
  } catch (e) { return `no answer: ${String(e)}`; }
}
const run = async (c: Connection, sql: string) => { await c.send(comQuery(sql), 'query'); return seen(c); };
const inTx = (c: Connection) => (c.status & STATUS.IN_TRANS ? 'in a transaction' : 'not in a transaction');

export async function behaviour(up: Up): Promise<Record<string, unknown>[]> {
  const a = await connect(up.conn), k = await connect(up.conn), locker = await connect(up.conn);
  const stranger = await connect({ ...up.conn, user: 'other' });
  const out: Record<string, unknown>[] = [];
  const maria = up.server.family === 'mariadb';
  const kill = (how = 'QUERY') => run(k, `KILL ${how} ${a.greeting.connectionId}`);
  const killed = async (name: string, sql: string, how = 'QUERY') => {
    const p = run(a, sql);
    await sleep(150);
    const killAnswer = await kill(how);
    const statement = await p;
    out.push({ name, kill: `KILL ${how}`, killAnswer, statement, next: await run(a, 'SELECT 1') });
  };
  await run(a, 'DELETE FROM w'); await run(a, "INSERT INTO w VALUES ('row',0),('row',0),('row',0)");
  await killed('one-row SLEEP', 'SELECT SLEEP(0.5)');
  await killed('SLEEP over 3 rows', 'SELECT SUM(SLEEP(0.2)) FROM t3');
  await killed('rows streaming', 'SELECT i, SLEEP(0.2) FROM t3');
  await killed('UPDATE', "UPDATE w SET i = i + 1 + SLEEP(0.2) WHERE tag='row'");
  out.push({ name: 'rows changed by the killed UPDATE (autocommit)', statement: await run(a, "SELECT SUM(i) FROM w WHERE tag='row'") });
  await run(locker, 'BEGIN'); await run(locker, "UPDATE w SET i = i + 1 WHERE tag='row'");
  await killed('row lock wait', "UPDATE w SET i = i + 1 WHERE tag='row'");
  await run(locker, 'ROLLBACK');
  if (maria) { await killed('SOFT', 'SELECT SUM(SLEEP(0.2)) FROM t3', 'SOFT QUERY'); await killed('HARD', 'SELECT SUM(SLEEP(0.2)) FROM t3', 'HARD QUERY'); }

  // A transaction: what a killed statement leaves behind.
  await run(a, 'BEGIN'); await run(a, "INSERT INTO w VALUES ('tx',1)");
  await killed('statement inside a transaction', "INSERT INTO w SELECT 'tx', 100 + SLEEP(0.2) FROM t3");
  out.push({ name: 'after it', statement: inTx(a), next: await run(a, "INSERT INTO w VALUES ('tx',2)") });
  await run(a, 'COMMIT');
  out.push({ name: 'committed rows of that transaction', statement: await run(a, "SELECT GROUP_CONCAT(i ORDER BY i) FROM w WHERE tag='tx'") });

  // A prepared statement under KILL.
  const st = await a.prepare('SELECT SUM(SLEEP(?)) FROM t3');
  const p = st.executeAll(['0.2']).then((r) => (r[0]!.kind === 'err' ? `error ${r[0]!.errno}` : 'ok'));
  await sleep(150);
  await kill();
  const first = await p;
  const again = await st.execute(['0']).then((r) => (r.kind === 'rows' ? `ok ${r.rows[0]![0]}` : r.kind));
  out.push({ name: 'prepared execute, then the same handle', statement: first, next: again });

  // KILL's own errors.
  out.push({ name: 'KILL QUERY of an unknown id', statement: await run(k, 'KILL QUERY 999999999') });
  out.push({ name: "KILL QUERY of another user's connection", statement: await run(stranger, `KILL QUERY ${a.greeting.connectionId}`) });
  if (maria) {
    out.push({ name: 'KILL QUERY ID of an unknown query id', statement: await run(k, 'KILL QUERY ID 999999999') });
    const q = run(a, '/*okd-other*/ SELECT SUM(SLEEP(0.2)) FROM t3');
    await sleep(150);
    const info = "SELECT query_id FROM information_schema.processlist WHERE info LIKE '/*okd-other*/%'";
    const seenByStranger = await run(stranger, info);
    await run(k, info);
    out.push({ name: "another user's processlist lookup", statement: seenByStranger });
    await q;
  }

  // The fallback where there is no safe cancel.
  const limit = maria ? 'SET SESSION max_statement_time=0.2' : 'SET SESSION max_execution_time=200';
  await run(a, limit);
  await run(a, "DELETE FROM w WHERE tag<>'row'");
  for (const [name, sql] of [
    ['timeout: SELECT', 'SELECT SUM(SLEEP(0.2)) FROM t3'],
    ['timeout: one-row SLEEP', 'SELECT SLEEP(0.5)'],
    ['timeout: UPDATE', "UPDATE w SET i = i + SLEEP(0.2) WHERE tag='row'"],
    ['timeout: INSERT ... SELECT', "INSERT INTO w SELECT 'to', SLEEP(0.2) FROM t3"],
  ] as const) out.push({ name, statement: await run(a, sql), next: await run(a, 'SELECT 1') });

  for (const c of [a, k, locker, stranger]) c.destroy();
  return out;
}
