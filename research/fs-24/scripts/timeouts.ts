// POST HOC, outside the frozen cells: does the server-side statement timeout work through each path, set per statement
// and set per session, and does a session setting reach another client on a shared backend?
//   bun scripts/timeouts.ts        writes results/posthoc.timeouts.json
import { writeFileSync } from 'node:fs';
import { connect, type Connection } from '../wire/connect.ts';
import { RESULTS } from './lib/paths.ts';
import { comQuery, withTimeout } from './lib/kill.ts';
import { bringUp } from './targets.ts';

async function run(c: Connection, sql: string): Promise<string> {
  const t0 = performance.now();
  try {
    await c.send(comQuery(sql), 'query');
    const r = (await withTimeout(c.receive(), 20000))[0]!;
    const what = r.kind === 'err' ? `error ${r.errno}` : r.kind === 'rows' ? `ok ${r.rows[0]?.map(String).join(',') ?? ''}` : 'ok';
    return `${what} after ${Math.round((performance.now() - t0) / 100) / 10} s`;
  } catch (e) { return `no answer: ${String(e)}`; }
}

const out: Record<string, unknown>[] = [];
for (const target of ['direct-my84', 'direct-my97', 'direct-ma114', 'direct-ma131', 'proxysql-my84', 'proxysql-my97', 'proxysql-ma114', 'proxysql-ma131', 'maxscale-ma114', 'maxscale-ma131']) {
  const up = await bringUp(target, 35504);
  const open = async () => { const c = await connect(up.conn); c.strictSeq = false; return c; };
  const a = await open(), b = await open();
  const maria = up.server.family === 'mariadb';
  const limited = (sql: string) => (maria ? `SET STATEMENT max_statement_time=0.3 FOR ${sql}` : sql.replace(/^SELECT/, 'SELECT /*+ MAX_EXECUTION_TIME(300) */'));
  const row: Record<string, unknown> = { target, server: up.serverVersion };
  row.perStatementSelect = await run(a, limited('SELECT SUM(SLEEP(0.5)) FROM t3'));
  if (maria) row.perStatementInsert = await run(a, limited("INSERT INTO w SELECT 'ph', SLEEP(0.5) FROM t3"));
  row.nextOnSameClient = await run(a, 'SELECT SUM(SLEEP(0.2)) FROM t3');
  row.sessionSet = await run(a, maria ? 'SET SESSION max_statement_time=0.3' : 'SET SESSION max_execution_time=300');
  row.sessionSelect = await run(a, 'SELECT SUM(SLEEP(0.5)) FROM t3');
  row.otherClientAfterSessionSet = await run(b, 'SELECT SUM(SLEEP(0.5)) FROM t3');
  console.log(JSON.stringify(row));
  out.push(row);
  await run(a, "DELETE FROM w WHERE tag='ph'");
  a.destroy(); b.destroy();
  await up.down();
}
writeFileSync(RESULTS + 'posthoc.timeouts.json', JSON.stringify({ postHoc: true, finishedAt: new Date().toISOString(), rows: out }, null, 1) + '\n');
process.exit(0);
