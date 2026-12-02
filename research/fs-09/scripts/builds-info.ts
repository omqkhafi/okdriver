// Records exactly which builds and which machine the results come from. Usage: node builds-info.ts > results/builds.json
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const work = path.join(root, 'work/rt/node_modules');
const run = (bin: string, args: string[]) => execFileSync(bin, args, { encoding: 'utf8' }).trim();
const pkg = JSON.parse(fs.readFileSync(path.join(root, '../../package.json'), 'utf8')) as { devDependencies: Record<string, string> };
const fx = (JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(root, 'fixtures/pg19.json.gz'))).toString()) as { meta: unknown }).meta;
console.log(JSON.stringify({
  machine: { cpu: os.cpus()[0]!.model, logicalCpus: os.cpus().length, kernel: run('uname', ['-r']), arch: process.arch, memGiB: Math.round(os.totalmem() / 2 ** 30) },
  node22: { role: 'driver only', path: process.execPath, version: process.version, v8: process.versions.v8 },
  node24: { version: run(path.join(work, 'node-linux-x64/bin/node'), ['-p', 'process.version + " v8 " + process.versions.v8']) },
  bun: { version: run(path.join(work, '@oven/bun-linux-x64/bin/bun'), ['--version']), revision: run(path.join(work, '@oven/bun-linux-x64/bin/bun'), ['--revision']), onPath: run('bun', ['--version']) },
  workerd: { pinnedInPackageJson: pkg.devDependencies['workerd'], version: run(path.join(root, '../../node_modules/.bin/workerd'), ['--version']), compatibilityDate: '2026-11-01', compatibilityFlags: [] as string[] },
  docker: run('docker', ['--version']),
  postgres: fx,
}, null, 1));
