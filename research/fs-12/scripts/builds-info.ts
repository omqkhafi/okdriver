// Records exactly which builds and which machine the results come from. Usage: node builds-info.ts > ../results/builds.json
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const work = path.join(root, 'work/rt/node_modules');
const run = (bin: string, args: string[]) => execFileSync(bin, args, { encoding: 'utf8' }).trim();
const pkg = JSON.parse(fs.readFileSync(path.join(root, '../../package.json'), 'utf8')) as { devDependencies: Record<string, string> };
const out = {
  machine: { cpu: os.cpus()[0]!.model, logicalCpus: os.cpus().length, kernel: run('uname', ['-r']), arch: process.arch, memGiB: Math.round(os.totalmem() / 2 ** 30) },
  node22: { path: process.execPath, version: process.version, v8: process.versions.v8 },
  node24: { version: run(path.join(work, 'node-linux-x64/bin/node'), ['-p', 'process.version + " v8 " + process.versions.v8']) },
  node26: { version: run(path.join(work, 'node-linux-x64-alias/bin/node'), ['-p', 'process.version + " v8 " + process.versions.v8']) },
  bun: { version: run(path.join(work, '@oven/bun-linux-x64/bin/bun'), ['--version']), revision: run(path.join(work, '@oven/bun-linux-x64/bin/bun'), ['--revision']) },
  workerd: { pinnedInPackageJson: pkg.devDependencies['workerd'], version: run(path.join(root, '../../node_modules/.bin/workerd'), ['--version']), compatibilityDate: '2026-11-01', compatibilityFlags: [] as string[] },
  clang: run('clang', ['--version']).split('\n')[0],
  wasmLd: run('wasm-ld', ['--version']),
  kernelBytes: { 'decode.wasm': fs.statSync(path.join(root, 'kernel/decode.wasm')).size, 'decode-planted.wasm': fs.statSync(path.join(root, 'kernel/decode-planted.wasm')).size },
};
console.log(JSON.stringify(out, null, 1));
