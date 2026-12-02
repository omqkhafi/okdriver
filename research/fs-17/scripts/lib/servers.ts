// Container management for FS-17: one fresh container per (unit, profile), image pinned by digest, schema, truth reads.
// Docker Hub rate-limits unauthenticated pulls, so images come from mirror.gcr.io/library (as FS-04 did).
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dir, '../..');
export const RULES_PATH = path.join(ROOT, 'rules.json');
export const rulesText = (): string => readFileSync(RULES_PATH, 'utf8');
export const rulesSha256 = (): string => createHash('sha256').update(rulesText()).digest('hex');
export const rules = (): any => JSON.parse(rulesText());

export const MIRROR = 'mirror.gcr.io/library';
export type Engine = 'postgres' | 'mysql' | 'mariadb';
export type Profile = 'default' | 'gtid';

export interface UnitDef { id: string; engine: Engine; image: string; profiles: Profile[]; dbPort: number }
const PORT: Record<string, number> = { pg17: 25417, pg19: 25419, mysql84: 25484, mysql97: 25497, mariadb1011: 25411, mariadb118: 25418 };
export const unitDef = (id: string): UnitDef => {
  const u = rules().units.find((x: any) => x.id === id);
  if (!u) throw new Error('unknown unit ' + id);
  return { id: u.id, engine: u.engine, image: u.image, profiles: u.profiles, dbPort: PORT[id]! };
};

export function sh(cmd: string, args: string[], opts: { input?: string; timeoutMs?: number } = {}): Promise<{ code: number; out: string; err: string }> {
  return new Promise((res) => {
    const p = execFile(cmd, args, { maxBuffer: 256 * 1024 * 1024, timeout: opts.timeoutMs ?? 110000 }, (e, out, err) => res({ code: e ? ((e as any).code ?? 1) : 0, out: String(out), err: String(err) }));
    if (opts.input !== undefined) { p.stdin?.end(opts.input); }
  });
}
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface Running { def: UnitDef; profile: Profile; name: string; digest: string; version: string; image: string; settings: Record<string, string>; cli: string[] }

export async function imageDigest(image: string): Promise<string> {
  const r = await sh('docker', ['image', 'inspect', `${MIRROR}/${image}`, '--format', '{{index .RepoDigests 0}}']);
  if (r.code) throw new Error('image not pulled: ' + image + ' ' + r.err);
  return r.out.trim().split('@')[1]!;
}

/** Runs a SQL text through the engine's own command line client inside the container (the truth path and the setup path). */
export async function cliSql(r: Pick<Running, 'def' | 'name' | 'cli'>, sql: string, extra: string[] = []): Promise<string> {
  const args = r.def.engine === 'postgres'
    ? ['exec', '-i', r.name, 'psql', '-U', 'postgres', '-d', 'fs17', '-v', 'ON_ERROR_STOP=1', '-At', ...extra]
    : ['exec', '-i', r.name, ...r.cli, '-uroot', '-N', '-B', ...extra];
  const x = await sh('docker', args, { input: sql });
  if (x.code) throw new Error(`cli failed (${x.code}): ${x.err.slice(0, 400)}`);
  return x.out;
}

export async function startUnit(unitId: string, profile: Profile): Promise<Running> {
  const def = unitDef(unitId);
  const name = `fs17-${unitId}-${profile}`;
  await sh('docker', ['rm', '-f', name]);
  const image = def.image;
  const digest = await imageDigest(image);
  const pinned = `${MIRROR}/${image.split(':')[0]}@${digest}`;
  const args = ['run', '-d', '--name', name, '-p', `127.0.0.1:${def.dbPort}:${def.engine === 'postgres' ? 5432 : 3306}`];
  const flags: string[] = [];
  if (def.engine === 'postgres') args.push('-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_DB=fs17');
  else if (def.engine === 'mysql') {
    args.push('-e', 'MYSQL_ALLOW_EMPTY_PASSWORD=1', '-e', 'MYSQL_DATABASE=fs17');
    if (profile === 'gtid') flags.push('--log-bin=binlog', '--server-id=1', '--gtid-mode=ON', '--enforce-gtid-consistency=ON');
  } else {
    args.push('-e', 'MARIADB_ALLOW_EMPTY_ROOT_PASSWORD=1', '-e', 'MARIADB_DATABASE=fs17');
    if (profile === 'gtid') flags.push('--log-bin=binlog', '--server-id=1');
  }
  args.push(pinned, ...flags);
  const run = await sh('docker', args);
  if (run.code) throw new Error('docker run failed: ' + run.err);
  const cli = def.engine === 'mariadb' ? ['mariadb'] : ['mysql'];
  const r: Running = { def, profile, name, digest, image, version: '', settings: {}, cli };
  // wait until the server answers on the mapped port twice in a row (the image restarts the server after init)
  let okRuns = 0;
  for (let i = 0; i < 240 && okRuns < 3; i++) {
    await sleep(500);
    // the image's init server has networking off; asking over TCP finds the real one
    try { const out = await cliSql(r, def.engine === 'postgres' ? 'select 1;' : "select count(*) from information_schema.schemata where schema_name='fs17';", def.engine === 'postgres' ? [] : ['-h127.0.0.1', '-P3306']); if (out.trim() === (def.engine === 'postgres' ? '1' : '1')) okRuns++; else okRuns = 0; } catch { okRuns = 0; }
  }
  if (okRuns < 3) { const lg = await sh('docker', ['logs', '--tail', '20', name]); throw new Error('server did not start: ' + lg.err.slice(-500)); }
  if (def.engine === 'postgres') {
    await cliSql(r, 'CREATE TABLE fs17_data (run_id text PRIMARY KEY, tag text NOT NULL, n int NOT NULL);');
    r.version = (await cliSql(r, 'select version();')).trim();
    for (const k of ['synchronous_commit', 'fsync', 'wal_level', 'track_commit_timestamp', 'server_version']) r.settings[k] = (await cliSql(r, `show ${k};`)).trim();
  } else {
    const grant = def.engine === 'mysql' && profile === 'gtid' ? 'GRANT REPLICATION_APPLIER ON *.* TO \'app\'@\'%\';' : '';
    await cliSql(r, `
      CREATE TABLE fs17.data (run_id VARCHAR(80) PRIMARY KEY, tag VARCHAR(80) NOT NULL, n INT NOT NULL) ENGINE=InnoDB;
      CREATE TABLE fs17.marker (token VARCHAR(80) PRIMARY KEY) ENGINE=InnoDB;
      CREATE USER 'app'@'%'; GRANT ALL ON fs17.* TO 'app'@'%'; ${grant}
    `);
    r.version = (await cliSql(r, 'select version();')).trim();
    const vars = def.engine === 'mysql'
      ? ['gtid_mode', 'enforce_gtid_consistency', 'log_bin', 'binlog_format', 'transaction_isolation', 'innodb_flush_log_at_trx_commit', 'sync_binlog', 'default_authentication_plugin']
      : ['log_bin', 'binlog_format', 'tx_isolation', 'innodb_flush_log_at_trx_commit', 'sync_binlog', 'gtid_strict_mode'];
    for (const v of vars) { try { r.settings[v] = (await cliSql(r, `select @@global.${v};`)).trim(); } catch { /* variable absent in this server */ } }
    r.settings['executed_gtid_set_at_start'] = def.engine === 'mysql' && profile === 'gtid' ? (await cliSql(r, 'select @@global.gtid_executed;')).trim() : '';
  }
  return r;
}

export async function stopUnit(r: Pick<Running, 'name'>): Promise<void> { await sh('docker', ['rm', '-f', r.name]); }

/** Waits until none of the study's sessions is left on the server (the truth read must be after the server has settled). */
export async function settle(r: Running, timeoutMs = 30000): Promise<{ settled: boolean; waitedMs: number }> {
  const t0 = performance.now();
  while (performance.now() - t0 < timeoutMs) {
    let left = 0;
    if (r.def.engine === 'postgres') {
      left = Number((await cliSql(r, "select count(*) from pg_stat_activity where datname='fs17' and backend_type='client backend' and pid <> pg_backend_pid();")).trim());
      left += Number((await cliSql(r, 'select count(*) from pg_prepared_xacts;')).trim());
    } else {
      const out = await cliSql(r, 'SHOW FULL PROCESSLIST;');
      left = out.split('\n').filter((l) => l.split('\t')[1] === 'app').length;
    }
    if (left === 0) return { settled: true, waitedMs: Math.round(performance.now() - t0) };
    await sleep(100);
  }
  return { settled: false, waitedMs: Math.round(performance.now() - t0) };
}

/** Truth path: every run id present in the data table, read through the engine's own CLI. */
export async function readRows(r: Running): Promise<Set<string>> {
  const out = await cliSql(r, r.def.engine === 'postgres' ? 'select run_id from fs17_data;' : 'select run_id from fs17.data;');
  return new Set(out.split('\n').map((s) => s.trim()).filter(Boolean));
}
