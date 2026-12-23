// Server containers. Pinned by digest; both the server and the CLI clients (run inside it) stay on two CPUs.
import { run } from './proc.ts';
import type { Engine } from '../corpus.ts';

export const PASSWORD = 'fs15'; // a throwaway local container
export const DB = 'fs15';
export const IMAGES = {
  postgres: 'postgres:19.0@sha256:a3b48114862b375a73475637947e96ac529f8833eb805f85e9b3c7257e5f03e8',
  mysql: 'mysql:8.4@sha256:40cbe63f35f4ebcf8261d4bf3eceabce8a7d0043fef38b36315206a0c91a60ea',
  mariadb: 'mariadb:11.8@sha256:2b25eed044d8a905fc485627cd479a424b44561ae5f5a39b63cc3e89edbb20d8',
} as const;
export const PORTS = { postgres: 35432, mysql: 33306, mariadb: 33307 } as const;
export type Server = keyof typeof IMAGES;
export const name = (e: Server) => `fs15-${e}`;
export const isServer = (e: Engine): e is Server => e !== 'sqlite';

const docker = (args: string[], input = '') => run('docker', args, input, 180000);

export async function down(e: Server): Promise<void> { await docker(['rm', '-f', '-v', name(e)]); }

/** Starts a fresh server and returns once a query over TCP succeeds. The images' init servers listen on no TCP port. */
export async function up(e: Server, cpus = '0,1'): Promise<number> {
  const t0 = performance.now();
  await down(e);
  const env = e === 'postgres' ? [`POSTGRES_PASSWORD=${PASSWORD}`, `POSTGRES_DB=${DB}`]
    : e === 'mysql' ? [`MYSQL_ROOT_PASSWORD=${PASSWORD}`, `MYSQL_DATABASE=${DB}`]
    : [`MARIADB_ROOT_PASSWORD=${PASSWORD}`, `MARIADB_DATABASE=${DB}`];
  const port = e === 'postgres' ? 5432 : 3306;
  const r = await docker(['run', '-d', '--name', name(e), '--cpuset-cpus', cpus, '-p', `127.0.0.1:${PORTS[e]}:${port}`,
    ...env.flatMap((v) => ['-e', v]), IMAGES[e]]);
  if (r.code !== 0) throw new Error(`docker run: ${r.stderr}`);
  const probe = e === 'postgres'
    ? ['exec', '-e', `PGPASSWORD=${PASSWORD}`, name(e), 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-d', DB, '-Atc', 'select 1']
    : ['exec', '-e', `MYSQL_PWD=${PASSWORD}`, name(e), e, '--protocol=TCP', '-h', '127.0.0.1', '-uroot', DB, '-N', '-e', 'select 1'];
  for (let i = 0; i < 600; i++) {
    if ((await docker(probe)).stdout.toString().trim() === '1') break;
    if (i === 599) throw new Error(`${e} did not become ready`);
    await Bun.sleep(200);
  }
  if (e === 'postgres') {
    const pins = [`timezone = 'UTC'`, `datestyle = 'ISO, MDY'`, `intervalstyle = 'postgres'`, `bytea_output = 'hex'`, `extra_float_digits = 1`];
    for (const p of pins) {
      const a = await docker(['exec', name(e), 'psql', '-U', 'postgres', '-d', DB, '-qc', `alter database ${DB} set ${p}`]);
      if (a.code !== 0) throw new Error(a.stderr);
    }
  }
  return performance.now() - t0;
}
