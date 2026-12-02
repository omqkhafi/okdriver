// Code size of every core: source bytes and lines, gzip of the source, and the minified bundle (bun 1.4.5 build --minify) with its gzip.
// usage: node scripts/sizes.ts   (writes results/sizes.json)
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CORES } from '../lib/registry.ts';
import { BUN145 } from './lib/targets.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const stripTypes = (path: string): string => execFileSync(BUN145, ['build', join(root, path), '--target=browser', '--format=esm', '--minify'], { maxBuffer: 1 << 26 }).toString();
const plain = (path: string): string => execFileSync(BUN145, ['build', join(root, path), '--target=browser', '--format=esm'], { maxBuffer: 1 << 26 }).toString();
const rows = CORES.filter((c) => c.kind !== 'plant').map((c) => {
  const src = readFileSync(join(root, c.path), 'utf8');
  const js = plain(c.path), min = stripTypes(c.path);
  return {
    core: c.id, path: c.path, sourceBytes: Buffer.byteLength(src), sourceLines: src.split('\n').length - 1, sourceGzip: gzipSync(src).length,
    jsBytes: Buffer.byteLength(js), minBytes: Buffer.byteLength(min), minGzip: gzipSync(min).length,
  };
});
const gen = readFileSync(join(root, 'gen/generate.ts'), 'utf8'), table = readFileSync(join(root, 'table/messages.json'), 'utf8');
const doc = { bundler: 'bun build --target=browser --format=esm (1.4.5), types erased by the bundler', rows, generator: { path: 'gen/generate.ts', bytes: Buffer.byteLength(gen), lines: gen.split('\n').length - 1 }, table: { path: 'table/messages.json', bytes: Buffer.byteLength(table), lines: table.split('\n').length - 1 } };
mkdirSync(join(root, 'results'), { recursive: true });
writeFileSync(join(root, 'results/sizes.json'), JSON.stringify(doc, null, 1));
for (const r of rows) console.log(r.core.padEnd(16), String(r.sourceBytes).padStart(6), 'B src', String(r.sourceLines).padStart(4), 'lines', String(r.minBytes).padStart(6), 'B min', String(r.minGzip).padStart(5), 'B min+gz');
