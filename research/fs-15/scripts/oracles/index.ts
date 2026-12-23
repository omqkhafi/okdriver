import type { Engine } from '../corpus.ts';
import type { Oracle } from './types.ts';
import { nodePg, postgresJs, psql, typeNames } from './postgres.ts';
import { cli, mariadbConnector, mysql2 } from './mysql.ts';
import { bunSqlite, nodeSqlite, sqliteCli } from './sqlite.ts';

/** A new set of oracles, as one CI job would open them. */
export async function openOracles(e: Engine): Promise<Oracle[]> {
  if (e === 'sqlite') return [sqliteCli(), bunSqlite(), nodeSqlite()];
  if (e === 'postgres') { const t = await typeNames(); return [psql(), await nodePg(t), await postgresJs(t)]; }
  return [cli(e), await mysql2(e), await mariadbConnector(e)];
}
