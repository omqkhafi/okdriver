// Side observation for WR-03, not part of the verdict: does Bun.SQL's retirement cut a statement in flight?
// Usage: bun scripts/retire.ts  → results/retire.json  (the fs22-* containers of run.ts must be running)
import { SQL } from 'bun';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { RESULTS } from './lib/paths.ts';

const ip = (name: string) => spawnSync('docker', ['inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', name], { encoding: 'utf8' }).stdout.trim();
const out: Record<string, unknown>[] = [];
for (const [engine, adapter, port] of [['postgres', 'postgres', 5432], ['mysql', 'mysql', 3306], ['mariadb', 'mariadb', 3306]] as const) {
  for (const option of [{}, { maxLifetime: 1 }, { idleTimeout: 1 }]) {
    const sql = new SQL({ adapter, hostname: ip(`fs22-${engine}`), port, username: 'fs22', database: engine === 'postgres' ? 'fs22' : 'information_schema', max: 1, ...option });
    const id = async () => String(Object.values((await (engine === 'postgres' ? sql`select pg_backend_pid()` : sql`select connection_id()`))[0] as object)[0]);
    const before = await id();
    const started = Date.now();
    let outcome = 'fulfilled';
    try {
      if (engine === 'postgres') await sql`select pg_sleep(3)`;
      else await sql`select sleep(3)`;
    } catch (e) { outcome = `rejected: ${(e as { code?: string }).code ?? (e as Error).message}`; }
    const ms = Date.now() - started;
    await Bun.sleep(500);
    // A new connection id afterwards shows that retirement did fire around the statement.
    const after = await id().catch((e) => `error: ${(e as Error).message}`);
    out.push({ engine, option, outcome, ms, connectionReplaced: before !== after });
    await sql.close({ timeout: 1 }).catch(() => {});
  }
}
writeFileSync(RESULTS + 'retire.json', JSON.stringify({ bun: Bun.version, statementSeconds: 3, cases: out }, null, 1) + '\n');
console.log(out);
process.exit(0);
