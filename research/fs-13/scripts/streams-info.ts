// What is in the benchmark streams: message counts, bytes, chunking. usage: node scripts/streams-info.ts (writes results/streams.json)
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCells, counts, dataStream, mixedStream } from '../lib/streams.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { cells } = buildCells();
const c = { data: counts(dataStream()), mixed: counts(mixedStream()) };
mkdirSync(join(root, 'results'), { recursive: true });
writeFileSync(join(root, 'results/streams.json'), JSON.stringify({ cells: cells.map((x) => ({ id: x.id, stream: x.stream, chunking: x.chunking, chunks: x.chunks.length, messages: x.messages, bytes: x.bytes, counts: c[x.stream] })) }, null, 1));
console.log('wrote results/streams.json');
