// Container management: one fresh container per unit, image pinned by digest, mirror.gcr.io, engine CLIs for setup and oracles.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Engine } from './types.ts';

export const ROOT = path.resolve(import.meta.dir, '..');
export const rulesText = (): string => readFileSync(path.join(ROOT, 'rules.json'), 'utf8');
export const rulesSha256 = (): string => createHash('sha256').update(rulesText()).digest('hex');
export const rules = (): any => JSON.parse(rulesText());
export const MIRROR = 'mirror.gcr.io/library';

export interface UnitDef { id: string; engine: Engine; image: string; port: number }
export const unitDef = (id: string): UnitDef => {
  const u = rules().units.find((x: any) => x.id === id);
  if (!u) throw new Error('unknown unit ' + id);
  return u;
};
export const allUnits = (): UnitDef[] => rules().units;

export function sh(cmd: string, args: string[], opts: { input?: string | Buffer; timeoutMs?: number } = {}): Promise<{ code: number; out: string; err: string }> {
  return new Promise((res) => {
    const p = execFile(cmd, args, { maxBuffer: 1024 * 1024 * 1024, timeout: opts.timeoutMs ?? 110000, encoding: 'utf8' }, (e, out, err) => res({ code: e ? ((e as any).code ?? 1) : 0, out: String(out), err: String(err) }));
    if (opts.input !== undefined) p.stdin?.end(opts.input);
  });
}
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface Running { def: UnitDef; name: string; digest: string; version: string; image: string; settings: Record<string, string>; cli: string[]; oracleTool: string }

export async function imageDigest(image: string): Promise<string> {
  const r = await sh('docker', ['image', 'inspect', `${MIRROR}/${image}`, '--format', '{{index .RepoDigests 0}}']);
  if (r.code) throw new Error('image not pulled: ' + image + ' ' + r.err);
  return r.out.trim().split('@')[1]!;
}

/** Runs SQL text through the engine's own command line client inside the container. */
export async function cliSql(r: Pick<Running, 'def' | 'name' | 'cli'>, sql: string, extra: string[] = []): Promise<string> {
  const args = r.def.engine === 'postgres'
    ? ['exec', '-i', r.name, 'psql', '-U', 'postgres', '-d', 'fs11', '-v', 'ON_ERROR_STOP=1', '-At', '-q', ...extra]
    : ['exec', '-i', r.name, ...r.cli, '-uroot', '-h127.0.0.1', '-P3306', '--default-character-set=utf8mb4', '-N', '-B', 'fs11', ...extra];
  const x = await sh('docker', args, { input: sql, timeoutMs: 600000 });
  if (x.code) throw new Error(`cli failed (${x.code}): ${x.err.slice(0, 600)}`);
  return x.out;
}

export async function startUnit(unitId: string): Promise<Running> {
  const def = unitDef(unitId);
  const name = `fs11-${unitId}`;
  await sh('docker', ['rm', '-f', name]);
  const digest = await imageDigest(def.image);
  const pinned = `${MIRROR}/${def.image.split(':')[0]}@${digest}`;
  const args = ['run', '-d', '--name', name, '-p', `127.0.0.1:${def.port}:${def.engine === 'postgres' ? 5432 : 3306}`];
  const flags: string[] = [];
  if (def.engine === 'postgres') {
    args.push('-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_DB=fs11');
    flags.push('-c', 'wal_level=logical', '-c', 'max_replication_slots=64', '-c', 'max_wal_senders=64', '-c', 'wal_sender_timeout=2s');
  } else if (def.engine === 'mysql') {
    args.push('-e', 'MYSQL_ALLOW_EMPTY_PASSWORD=1', '-e', 'MYSQL_DATABASE=fs11');
    flags.push('--log-bin=binlog', '--server-id=1', '--gtid-mode=ON', '--enforce-gtid-consistency=ON', '--binlog-format=ROW', '--binlog-row-image=FULL', '--binlog-row-metadata=FULL');
  } else {
    args.push('-e', 'MARIADB_ALLOW_EMPTY_ROOT_PASSWORD=1', '-e', 'MARIADB_DATABASE=fs11');
    flags.push('--log-bin=binlog', '--server-id=1', '--binlog-format=ROW', '--binlog-row-image=FULL');
    if (def.image === 'mariadb:11.8') flags.push('--binlog-row-metadata=FULL');
  }
  args.push(pinned, ...flags);
  const run = await sh('docker', args);
  if (run.code) throw new Error('docker run failed: ' + run.err);
  const cli = def.engine === 'mariadb' ? ['mariadb'] : ['mysql'];
  const r: Running = { def, name, digest, image: def.image, version: '', settings: {}, cli, oracleTool: def.engine === 'mariadb' ? 'mariadb-binlog' : 'mysqlbinlog' };
  let okRuns = 0;
  for (let i = 0; i < 240 && okRuns < 3; i++) {
    await sleep(500);
    try {
      const out = await cliSql(r, def.engine === 'postgres' ? 'select 1;' : 'select 1;', def.engine === 'postgres' ? ['-h', '127.0.0.1'] : []);
      if (out.trim() === '1') okRuns++; else okRuns = 0;
    } catch { okRuns = 0; }
  }
  if (okRuns < 3) { const lg = await sh('docker', ['logs', '--tail', '20', name]); throw new Error('server did not start: ' + lg.err.slice(-600) + lg.out.slice(-300)); }
  if (def.engine === 'postgres') {
    await sh('docker', ['exec', name, 'sh', '-c', 'echo "host replication all all trust" >> "$PGDATA/pg_hba.conf"']);
    await cliSql(r, 'select pg_reload_conf();');
    r.version = (await cliSql(r, 'select version();')).trim();
    for (const k of ['wal_level', 'max_replication_slots', 'wal_sender_timeout', 'server_version', 'synchronous_commit']) r.settings[k] = (await cliSql(r, `show ${k};`)).trim();
  } else {
    r.version = (await cliSql(r, 'select version();')).trim();
    const vars = def.engine === 'mysql'
      ? ['gtid_mode', 'enforce_gtid_consistency', 'log_bin', 'binlog_format', 'binlog_row_image', 'binlog_row_metadata', 'binlog_checksum', 'server_id']
      : ['log_bin', 'binlog_format', 'binlog_row_image', 'binlog_row_metadata', 'binlog_checksum', 'server_id', 'gtid_strict_mode', 'binlog_annotate_row_events'];
    for (const v of vars) { try { r.settings[v] = (await cliSql(r, `select @@global.${v};`)).trim(); } catch { r.settings[v] = 'n/a'; } }
  }
  return r;
}

export async function stopUnit(r: Pick<Running, 'name'>): Promise<void> { await sh('docker', ['rm', '-f', r.name]); }

/** Installs the vendor's mysqlbinlog (extracted by scripts/fetch-oracle.ts) into a MySQL container. */
export async function installMysqlBinlog(r: Running): Promise<string> {
  if (r.def.engine !== 'mysql') return '';
  const line = r.def.image === 'mysql:8.4' ? '84' : '97';
  const src = path.join(ROOT, 'work', 'oracle', `mysqlbinlog${line}`);
  const cp = await sh('docker', ['cp', src, `${r.name}:/usr/local/bin/mysqlbinlog`]);
  if (cp.code) throw new Error('docker cp mysqlbinlog failed: ' + cp.err);
  await sh('docker', ['exec', r.name, 'chmod', '+x', '/usr/local/bin/mysqlbinlog']);
  return (await sh('docker', ['exec', r.name, 'mysqlbinlog', '--version'])).out.trim();
}
export async function oracleVersion(r: Running): Promise<string> {
  if (r.def.engine === 'postgres') return 'test_decoding in ' + r.version.split(' ').slice(0, 2).join(' ');
  return (await sh('docker', ['exec', r.name, r.oracleTool, '--version'])).out.trim();
}
